import { QuotePdfError } from './quote-pdf.mjs';

// The original recipient is immutable. Recheck their current access both
// before fetching the PDF and before each submission, including retries.
async function buyerQuote(db, job) {
  const { rows } = await db.query(`SELECT r.quote_id, r.contact_id, r.user_id,
      r.quote_payload->>'QuoteNumber' AS number,
      (r.context->>'quotePdf' = 'true' AND r.quote_payload->>'Status' = 'SENT') AS priced,
      (u.is_active AND u.archived_at IS NULL AND o.xero_contact_id = r.contact_id
        AND u.email = r.context->>'buyerEmail' AND u.email = $2
        AND r.completed_at IS NOT NULL AND r.quote_id = r.quote_payload->>'QuoteID'
        AND r.contact_id = r.quote_payload #>> '{Contact,ContactID}') AS authorised
    FROM portal_quote_requests r JOIN portal_users u ON u.id=r.user_id
    JOIN organisations o ON o.id=u.organisation_id WHERE r.id=$1`,
  [job.request_id, job.email_payload.to]);
  return rows[0];
}

async function holdForReview(db, job, message) {
  await db.query(`UPDATE portal_quote_notifications SET state=$2,last_error=$3,updated_at=now() WHERE id=$1`,
    [job.id, job.attempts ? 'unconfirmed' : 'failed', message]);
  return false;
}

export async function readyToSendBuyerEmail(db, job) {
  const quote = await buyerQuote(db, job);
  const attachments = job.email_payload.attachments;
  if (!quote?.priced && !attachments) return true; // Draft or pre-rollout receipt.
  if (!quote?.priced || !quote.authorised || !Array.isArray(attachments)
    || attachments.length !== 1 || !attachments[0]?.content) {
    return holdForReview(db, job, 'Quote PDF or buyer access could not be verified. Check before sending.');
  }
  return true;
}

// Called once per worker run under the existing notification worker lock.
// Preparation never consumes a Resend attempt or blocks the sales job.
export async function prepareNextQuotePdf(db, fetchPdf) {
  const { rows: [job] } = await db.query(`SELECT id,request_id,email_payload,attempts
    FROM portal_quote_notifications WHERE audience='buyer' AND state='preparing'
      AND next_attempt_at<=now() ORDER BY next_attempt_at,id LIMIT 1`);
  if (!job) return;
  const quote = await buyerQuote(db, job);
  if (!quote?.priced || !quote.authorised || job.attempts) {
    return holdForReview(db, job, 'Could not verify the quote and buyer. Check customer access before sending.');
  }
  const { rows: [usage] } = await db.query(`SELECT
      count(*) FILTER (WHERE notification_id=$1)::int AS attempts,
      count(*) FILTER (WHERE started_at>now()-interval '24 hours')::int AS daily,
      min(started_at) FILTER (WHERE started_at>now()-interval '24 hours') + interval '24 hours' AS next_slot,
      max(retry_at) FILTER (WHERE retry_at>now()) AS cooldown
    FROM portal_quote_pdf_attempts
    WHERE notification_id=$1 OR started_at>now()-interval '24 hours' OR retry_at>now()`, [job.id]);
  if (usage.attempts >= 5) return holdForReview(db, job, 'Quote PDF preparation reached its retry limit.');
  if (usage.cooldown || usage.daily >= 200) {
    await db.query(`UPDATE portal_quote_notifications SET next_attempt_at=GREATEST($2::timestamptz,$3::timestamptz),
      last_error='Quote PDF waiting for the shared allowance or retry deadline.',updated_at=now() WHERE id=$1`,
    [job.id, usage.cooldown, usage.daily >= 200 ? usage.next_slot : null]);
    return;
  }
  // Count a dispatch even if this process exits before receiving its response.
  const { rows: [attempt] } = await db.query(
    'INSERT INTO portal_quote_pdf_attempts(notification_id) VALUES($1) RETURNING id', [job.id]);
  let pdf;
  try {
    pdf = await fetchPdf({ quoteId: quote.quote_id, contactId: quote.contact_id, userId: quote.user_id });
  } catch (error) {
    const failure = error instanceof QuotePdfError ? error : new QuotePdfError('Could not prepare the quote PDF.');
    if (failure.retryAfterSeconds != null) {
      await db.query(`UPDATE portal_quote_pdf_attempts SET retry_at=now()+$2*interval '1 second' WHERE id=$1`,
        [attempt.id, failure.retryAfterSeconds]);
    }
    if (failure.permanent || usage.attempts >= 4) return holdForReview(db, job, failure.message);
    const delay = Math.max(failure.retryAfterSeconds ?? 0, [120, 600, 1800, 7200][usage.attempts]);
    await db.query(`UPDATE portal_quote_notifications SET next_attempt_at=now()+$2*interval '1 second',
      last_error=$3,updated_at=now() WHERE id=$1`, [job.id, delay, failure.message]);
    return;
  }
  const filename = String(quote.number || quote.quote_id).replace(/[^a-zA-Z0-9._-]/g, '_') + '.pdf';
  // Freeze the exact bytes before the first Resend request. Never re-fetch a
  // changed document under the same idempotency key after an uncertain send.
  const attachment = { filename, content: pdf.toString('base64') };
  await db.query(`UPDATE portal_quote_notifications SET state='pending',last_error=NULL,updated_at=now(),
    email_payload=jsonb_set(email_payload,'{attachments}',$2::jsonb)
    WHERE id=$1 AND state='preparing' AND attempts=0`, [job.id, JSON.stringify([attachment])]);
}
