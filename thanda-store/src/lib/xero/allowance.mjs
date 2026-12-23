// Thanda's Starter allowance. The Hub's source counts include attempts and
// OAuth traffic, so only Xero's remaining header can establish consumption.
export const DAILY_LIMIT = 1000;

export function allowanceObservation(budget, checkedAt = new Date().toISOString()) {
  return {
    day_limit_remaining: budget?.day_remaining ?? null,
    minute_limit_remaining: budget?.minute_remaining ?? null,
    next_allowed_at: budget?.blocked_until ?? null,
    rate_limit_problem: budget?.limit_problem ?? null,
    source: 'Xero Hub',
    observed_at: budget?.observed_at ?? null,
    checked_at: checkedAt,
  };
}

/**
 * @returns {{level: 'unknown' | 'stale', percent?: undefined} |
 *   {level: 'normal' | 'warning' | 'critical' | 'exhausted', percent: number, used: number, remaining: number}}
 */
export function dailyUsage(observation, now = Date.now()) {
  const remaining = observation?.day_limit_remaining;
  const observed = Date.parse(observation?.observed_at);
  const checked = Date.parse(observation?.checked_at);
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > DAILY_LIMIT
    || !Number.isFinite(observed) || !Number.isFinite(checked)
    || observed > checked || checked > now + 60_000) return { level: 'unknown' };
  // Same observation window as the PDF worker. A missed monitor cycle is
  // tolerated, but a stalled monitor must never look like a current reading.
  if (now - checked > 15 * 60_000 || now - observed > 2 * 3600_000
    || Math.floor(observed / 86400_000) !== Math.floor(now / 86400_000)) {
    return { level: 'stale' };
  }
  const used = DAILY_LIMIT - remaining;
  const percent = used * 100 / DAILY_LIMIT;
  const level = remaining === 0 ? 'exhausted' : percent >= 90 ? 'critical' : percent >= 75 ? 'warning' : 'normal';
  return { level, percent, used, remaining };
}
