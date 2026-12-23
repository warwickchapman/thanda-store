#!/usr/bin/env node

// This monitor deliberately reads PostgreSQL only. It must never consume a
// Xero call merely to check Xero's remaining allowance.
import fs from 'node:fs/promises';
import path from 'node:path';
import { hubStatus } from '../src/lib/xero/hub.mjs';
import { publishAllowance } from '../src/lib/xero/allowance-snapshot.mjs';

const ALERT_FILE = process.env.CODEX_ALERT_FILE || path.resolve(process.cwd(), '../runtime/CODEX_ALERTS.md');
const WARNING_REMAINING = 300;
const CRITICAL_REMAINING = 150;


function sameSastDay(value) {
  if (!value) return false;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  return formatter.format(new Date(value)) === formatter.format(new Date());
}

async function writeAlert(contents) {
  await fs.mkdir(path.dirname(ALERT_FILE), { recursive: true });
  const temporary = `${ALERT_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temporary, contents, { mode: 0o640 });
  await fs.rename(temporary, ALERT_FILE);
}

async function main() {
  {
    const status = await hubStatus();
    const sources = { rows: status.by_source };
    const current = status.budget ? { day_limit_remaining: status.budget.day_remaining,
      minute_limit_remaining: status.budget.minute_remaining, observed_at: status.budget.observed_at,
      next_allowed_at: status.budget.blocked_until, source: 'Xero Hub' } : null;
    const remaining = current?.day_limit_remaining == null ? NaN : Number(current.day_limit_remaining);
    const fresh = current?.observed_at && sameSastDay(current.observed_at);
    let level = 'OK';
    let message = 'No fresh Xero allowance observation yet today. This monitor did not call Xero to obtain one.';
    if (fresh && Number.isFinite(remaining) && remaining <= 0) {
      level = 'CRITICAL';
      message = 'Xero daily allowance is exhausted. Do not run non-essential Xero work; use cached portal data only.';
    } else if (fresh && Number.isFinite(remaining) && remaining <= CRITICAL_REMAINING) {
      level = 'CRITICAL';
      message = `Only ${remaining} Xero calls remain. Non-essential Xero work must stay paused.`;
    } else if (fresh && Number.isFinite(remaining) && remaining <= WARNING_REMAINING) {
      level = 'WARNING';
      message = `Only ${remaining} Xero calls remain. Review source breakdown before approving further Xero work.`;
    } else if (fresh) {
      message = `${Number.isFinite(remaining) ? remaining : 'Unknown'} Xero calls remain according to the latest response headers.`;
    }
    const timestamp = new Date().toISOString();
    const sourceSummary = sources.rows.length
      ? sources.rows.map((entry) => `- ${entry.source || 'unknown'}: ${entry.calls} observed calls`).join('\n')
      : '- No source history recorded for the current SAST day.';
    await writeAlert(`# Codex Production Alerts\n\nStatus: **${level}**\nChecked: ${timestamp}\n\n${message}\n\n## Latest Xero observation\n\n- Observed: ${current?.observed_at || 'none'}\n- Source: ${current?.source || 'unknown'}\n- Remaining today: ${Number.isFinite(remaining) ? remaining : 'unknown'}\n- Remaining this minute: ${current?.minute_limit_remaining ?? 'unknown'}\n- Retry after: ${current?.next_allowed_at || 'none'}\n\n## Today by source\n\n${sourceSummary}\n\n## Required Codex action\n\nWhen status is WARNING or CRITICAL, do not add, retry, or manually trigger Xero work until the source has been investigated and the allowance is safe.\n`);
    console.log(`Wrote ${ALERT_FILE}: ${level}`);
    // Keep the operational alert independent of the Admin display.
    await publishAllowance(status.budget).catch(() => {
      console.error('Unable to publish the Admin Xero allowance snapshot.');
      process.exitCode = 1;
    });
  }
}

main().catch(async (error) => {
  await writeAlert(`# Codex Production Alerts\n\nStatus: **WARNING**\n\nThe local Xero allowance monitor failed: ${String(error instanceof Error ? error.message : error).slice(0, 500)}\n\nDo not infer that the Xero allowance is healthy until this monitor is repaired.\n`).catch(() => {});
  console.error(error);
  process.exitCode = 1;
});
