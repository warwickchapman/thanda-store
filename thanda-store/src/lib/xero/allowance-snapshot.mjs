import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { allowanceObservation } from './allowance.mjs';

const file = path.join(path.dirname(process.env.CODEX_ALERT_FILE || path.resolve('../runtime/CODEX_ALERTS.md')), 'xero-allowance.json');

// Publish only allowance fields from the existing five-minute Hub read.
export async function publishAllowance(budget) {
  const temp = file + '.' + process.pid + '.tmp';
  await writeFile(temp, JSON.stringify(allowanceObservation(budget)), { mode: 0o640 });
  await rename(temp, file);
}

export async function readAllowance() {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    return value?.checked_at ? value : null;
  } catch {
    // A missing snapshot must not hide an unrelated supplier incident.
    return null;
  }
}
