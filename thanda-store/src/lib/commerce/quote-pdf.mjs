import { hubRequest } from '../xero/hub.mjs';

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

// Only these bounded errors can be recorded on the email job. Never forward a
// provider body, service credentials or a transport exception to the operator.
export class QuotePdfError extends Error {
  constructor(message, { permanent = false, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'QuotePdfError';
    this.permanent = permanent;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function retryAfter(value, now) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number.isSafeInteger(Number(value)) ? Number(value) : null;
  if (!value.includes(':')) return null;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - now) / 1000)) : null;
}

// The Hub treats interactive PDFs as essential. The email worker must protect
// the shared reserve itself. Its status read consumes no Xero allowance.
function checkBudget({ connected, budget }, now) {
  if (connected !== true || !budget) throw new QuotePdfError('Xero Hub allowance unavailable.');
  const pauses = [budget.blocked_until, budget.reserve_until].filter(v => v != null).map(Date.parse);
  const resume = Math.max(now, ...pauses);
  if (resume > now) {
    throw new QuotePdfError('Xero Hub has paused requests.', { retryAfterSeconds: Math.ceil((resume - now) / 1000) });
  }
  const observed = Date.parse(budget.observed_at);
  const day = 86_400_000;
  if (!Number.isFinite(resume) || Math.floor(observed / day) !== Math.floor(now / day)
    || observed > now || now - observed > 2 * 60 * 60 * 1000
    || !Number.isInteger(budget.day_remaining) || !Number.isInteger(budget.minute_remaining)
    || (budget.app_remaining != null && !Number.isInteger(budget.app_remaining))) {
    throw new QuotePdfError('No recent, complete Xero allowance observation.');
  }
  // A cold PDF requires two GET /Quotes/{QuoteID} calls (ownership check
  // followed by application/pdf). Leave at least the Store warning level.
  if (budget.day_remaining < 302) {
    throw new QuotePdfError('Xero daily allowance protected.', { retryAfterSeconds: Math.ceil((day - now % day) / 1000) });
  }
  if (budget.minute_remaining < 2 || (budget.app_remaining != null && budget.app_remaining < 2)) {
    throw new QuotePdfError('Xero minute allowance protected.', { retryAfterSeconds: 60 });
  }
}

async function readPdf(response) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const tooLarge = new QuotePdfError('Quote PDF exceeds the 10 MiB attachment limit.', { permanent: true });
  const invalid = new QuotePdfError('Xero Hub returned an invalid quote PDF.', { permanent: true });
  if (type !== 'application/pdf' || !response.body) {
    await response.body?.cancel();
    throw invalid;
  }
  if (Number(response.headers.get('content-length')) > MAX_PDF_BYTES) {
    await response.body.cancel();
    throw tooLarge;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > MAX_PDF_BYTES) throw tooLarge;
    chunks.push(chunk);
  }
  const pdf = Buffer.concat(chunks, length);
  if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')) || !pdf.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')) {
    throw invalid;
  }
  return pdf;
}

// The queue owns pacing and retries. One deadline covers the preflight,
// the ownership-checked Hub command and the complete attachment download.
export async function fetchQuotePdf({ quoteId, contactId, userId }, { request = hubRequest, now = Date.now } = {}) {
  if (!UUID.test(quoteId) || !UUID.test(contactId) || !/^[1-9]\d*$/.test(userId)) {
    throw new QuotePdfError('Invalid quote, customer or buyer identity.', { permanent: true });
  }
  const signal = AbortSignal.timeout(22_000);
  async function checkedRequest(path, options) {
    const response = await request(path, { ...options, signal, redirect: 'error' });
    if (response.status === 200) return response;
    await response.body?.cancel();
    const status = response.status;
    throw new QuotePdfError(`Quote PDF request failed at Xero Hub (HTTP ${status}).`, {
      permanent: [400, 401, 403, 404, 422].includes(status),
      retryAfterSeconds: retryAfter(response.headers.get('retry-after'), now()) ?? (status === 429 ? 60 : null),
    });
  }
  try {
    const status = await checkedRequest('status', { method: 'GET' });
    checkBudget(await status.json(), now());
    const pdf = await checkedRequest(`documents/Quotes/${quoteId}/pdf`, {
      method: 'POST',
      headers: { Accept: 'application/pdf', 'X-Hub-Contact': contactId, 'X-Hub-Actor': `portal-user:${userId}` },
    });
    return await readPdf(pdf);
  } catch (error) {
    if (error instanceof QuotePdfError) throw error;
    throw new QuotePdfError(signal.aborted ? 'Quote PDF request timed out.' : 'Unable to retrieve quote PDF from Xero Hub.');
  }
}
