'use client';

import Link from 'next/link';
import { createContext, useContext } from 'react';
import { DAILY_LIMIT, dailyUsage } from '@/lib/xero/allowance.mjs';

export type XeroObservation = {
  day_limit_remaining: number | null;
  minute_limit_remaining: number | null;
  next_allowed_at: string | null;
  observed_at: string | null;
  checked_at: string;
};

export const XeroUsageContext = createContext<XeroObservation | null | undefined>(undefined);

const tones = {
  normal: 'border-zinc-200 bg-white text-zinc-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-950',
  critical: 'border-red-300 bg-red-50 text-red-950',
  exhausted: 'border-red-300 bg-red-50 text-red-950',
};
const titles = { normal: 'Daily usage', warning: 'Warning', critical: 'Critical', exhausted: 'Daily limit reached' };

function sast(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }) + ' SAST';
}

export function XeroUsageBanner({ observation, unavailable }: {
  observation: XeroObservation | null;
  unavailable: boolean;
}) {
  const usage = dailyUsage(observation);
  if (!observation || usage.percent == null || usage.level === 'normal') return null;
  const level = usage.level;
  return <aside role={level === 'warning' ? 'status' : 'alert'} aria-label="Xero API usage" className={`border-b px-4 py-2 text-sm ${tones[level]}`}>
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 sm:px-2">
      <strong>Xero API · {titles[level]}</strong>
      <span>{unavailable && 'Last known usage · '}{usage.percent}% used today · {usage.remaining} {usage.remaining === 1 ? 'call' : 'calls'} left</span>
      <Link href="/admin/settings" className="font-semibold underline underline-offset-2 sm:ml-auto">Review usage</Link>
    </div>
  </aside>;
}

export function XeroUsageMeter({ latest }: { latest: XeroObservation | null }) {
  const snapshot = useContext(XeroUsageContext);
  const observation = snapshot && (!latest || Date.parse(snapshot.checked_at) > Date.parse(latest.checked_at)) ? snapshot : latest;
  const usage = dailyUsage(observation);
  if (snapshot === undefined) return null;
  const level = usage.percent == null ? 'normal' : usage.level;
  const observed = observation?.observed_at;
  const retry = observation?.next_allowed_at;
  const minute = observation?.minute_limit_remaining;
  return <section id="xero-usage" aria-label="Daily Xero API usage" aria-live="polite"
    className={`mb-4 rounded-lg border p-4 text-sm shadow-sm ${tones[level]}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">Xero API usage today</h2>
      {usage.percent != null && <strong>{level !== 'normal' && `${titles[level]} · `}{usage.percent}% used</strong>}
    </div>
    {usage.percent != null ? <>
      <div role="meter" aria-label="Daily Xero API usage" aria-valuemin={0} aria-valuemax={DAILY_LIMIT}
        aria-valuenow={usage.used} aria-valuetext={`${usage.percent}% used`} className="my-3 h-2 overflow-hidden rounded-full bg-zinc-200">
        <div className={`h-full ${level === 'normal' ? 'bg-zinc-700' : level === 'warning' ? 'bg-amber-600' : 'bg-red-700'}`}
          style={{ width: `${usage.percent}%` }} />
      </div>
      <div className="flex flex-wrap justify-between gap-1">
        <span>{usage.used} of {DAILY_LIMIT.toLocaleString('en-US')} calls used</span>
        <strong>{usage.remaining} remaining</strong>
      </div>
      {level !== 'normal' && <p className="mt-2">Automatic quote PDFs pause when fewer than 302 calls remain. Review usage by source before running extra syncs.</p>}
    </> : <p className="mt-2">{usage.level === 'stale' ? 'The last reading is out of date.' : 'The current daily allowance is unavailable.'}</p>}
    {observed && Number.isFinite(Date.parse(observed)) && <p className="mt-2 text-xs">
      Last observed {sast(observed)}{minute != null && ` · ${minute} calls remained in that minute`}
    </p>}
    {retry && observation && Date.parse(retry) > Date.parse(observation.checked_at) &&
      <p className="mt-1 font-medium">Xero requested a pause until {sast(retry)}.</p>}
  </section>;
}
