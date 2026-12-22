// Durable quote submission and local cache/outbox transaction. Hub owns Xero.
export function validRequestId(value) { return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
export class QuoteRequestLimitError extends Error {}
function sendsQuotePdf(quote, context) {
  // The setting is frozen when the customer submits. Older requests retain
  // their receipt workflow, including when a missing notification is repaired.
  return context.quotePdf === true && quote.Status === 'SENT';
}
export function quoteNotificationPayloads(quote, context) {
  const quoteNumber = String(quote.QuoteNumber || quote.QuoteID);
  const reference = String(quote.Reference || '');
  const common = `Company: ${context.companyName}\nQuote: ${quoteNumber}\nReference: ${reference}`;
  const priced = sendsQuotePdf(quote, context);
  const link = `${context.baseUrl}/accounts?quote=${encodeURIComponent(quote.QuoteID)}`;
  const salesAction = priced
    ? 'The Store has queued the priced PDF for the customer. Check delivery below before sending another copy.'
    : 'Review the quote in Xero and contact the customer.';
  return {
    buyer: { from:'Thanda Store <sales@thanda.solar>',to:context.buyerEmail,
      subject: priced ? `Your Thanda Solar quote ${quoteNumber}` : `We received your Thanda Store quote request (${quoteNumber})`,
      text: priced
        ? `Hello,\n\n${context.actingAdminEmail ? 'Thanda prepared this quote on your behalf.' : 'Thank you for requesting a quote.'} The attached PDF includes your prices and VAT.\n\n${common}\n\nSign in to view or accept your quote in Thanda Store.\n${link}\n\nRegards,\nThanda Sales`
        : `Hello,\n\n${context.actingAdminEmail ? 'Thanda created this quote request on your behalf.' : 'Thank you for your quote request.'}\n${common}\n\n${context.actingAdminEmail ? 'Requested products' : 'You requested'}:\n${quote.LineItems.map(l=>`- ${l.Quantity} x ${l.Description}${l.ItemCode ? ` (${l.ItemCode})` : ''}`).join('\n')}\n\nThe Thanda sales team will send the final quotation shortly and confirm acceptance with you.\n\nVisit Thanda Store: ${context.baseUrl}\n\nRegards,\nThanda Sales` },
    sales: { from:'Thanda Store <sales@thanda.solar>',to:context.salesEmail,
      subject:`New Thanda Store quote ${quoteNumber} - ${context.companyName}`,
      text:`${context.actingAdminEmail ? 'Thanda staff created a quote request on behalf of a customer' : 'A customer submitted a quote request'} from ${context.source === 'cart' ? 'their cart' : 'a copied quote'}.\n\n${common}\nPortal user: ${context.buyerEmail}${context.actingAdminEmail ? `\nActing administrator: ${context.actingAdminEmail}` : ''}\nXero status: ${quote.Status}\n\n${salesAction}\nNotification status: ${context.baseUrl}/admin/quote-requests` },
  };
}
// Call inside the request's local transaction. Missing audiences are mandatory;
// existing jobs retain their payload, delivery state and provider history.
export async function ensureQuoteNotifications(db, id, quote, context) {
  for (const [audience,payload] of Object.entries(quoteNotificationPayloads(quote,context))) {
    const state = audience === 'buyer' && sendsQuotePdf(quote, context) ? 'preparing' : 'pending';
    await db.query(`INSERT INTO portal_quote_notifications(request_id,audience,email_payload,state)
      VALUES($1,$2,$3::jsonb,$4) ON CONFLICT(request_id,audience) DO NOTHING`,[id,audience,JSON.stringify(payload),state]);
  }
}
function confirmedQuote(quote, contactId, expectedId) {
  return typeof quote?.QuoteID === 'string' && Boolean(quote.QuoteID) && quote.QuoteID === expectedId
    && quote.Contact?.ContactID === contactId && !quote.HasErrors && Array.isArray(quote.LineItems)
    && (!quote.ValidationErrors || (Array.isArray(quote.ValidationErrors) && quote.ValidationErrors.length === 0));
}
export async function recordQuoteRequest(pool, user, id, payload, context) {
  if (!validRequestId(id)) throw new Error('A valid quote request ID is required.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialise only the local allowance check, never a Xero request. Existing
    // idempotency keys can still resume without consuming a new slot.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['portal-quote-allowance']);
    const existing = await client.query('SELECT 1 FROM portal_quote_requests WHERE id=$1', [id]);
    if (!existing.rowCount) {
      const usage = await client.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE contact_id=$1)::int AS customer
        FROM portal_quote_requests WHERE created_at > now() - interval '24 hours'`, [user.xeroContactId]);
      if (usage.rows[0].total >= 200 || usage.rows[0].customer >= 50) {
        throw new QuoteRequestLimitError('The daily quote request limit has been reached. Contact sales with your cart details.');
      }
      const frozenContext = { ...context, quotePdf: payload.Quotes[0].Status === 'SENT' };
      await client.query(`INSERT INTO portal_quote_requests(id,user_id,contact_id,source,request_payload,context)
        VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
        [id,user.id,user.xeroContactId,context.source,JSON.stringify(payload),JSON.stringify(frozenContext)]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
export async function resumeQuoteRequest(pool, user, id, hubFetch) {
  if (!validRequestId(id)) throw new Error('A valid quote request ID is required.');
  const client = await pool.connect();
  let acquired = false;
  try {
    // Lock one operation, not the whole customer's checkout. Never keep a DB
    // transaction open while the Hub is writing to Xero.
    const lock = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired', [`quote:${id}`]);
    acquired = lock.rows[0].acquired;
    if (!acquired) throw new Error('This request is already being processed. Retry the same request shortly.');
    const found = await client.query('SELECT * FROM portal_quote_requests WHERE id=$1', [id]);
    const row = found.rows[0];
    if (!row) return null;
    if (Number(row.user_id) !== user.id || row.contact_id !== user.xeroContactId) throw new Error('Quote request not found for your account.');
    if (row.completed_at) {
      if (!confirmedQuote(row.quote_payload,row.contact_id,row.quote_id)) throw new Error('The saved quote needs review before notifications can be queued. Contact sales with the request reference.');
      // Reconcile missing jobs without repeating a Hub command, cart changes,
      // cache publication or activity events from the completed request.
      await client.query('BEGIN');
      try {
        await ensureQuoteNotifications(client,id,row.quote_payload,row.context);
        await client.query('COMMIT');
      } catch(error) { await client.query('ROLLBACK'); throw error; }
      return quoteResult(row.quote_payload, id);
    }
    let quote;
    try {
      const response = await hubFetch('/Quotes', {
        method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':`portal-quote:${id}`,'X-Hub-Actor':`portal-user:${user.id}`,'X-Hub-Contact':user.xeroContactId},
        body:JSON.stringify(row.request_payload),
      });
      if (!response.ok) {
        const hubError = await response.json().catch(() => null);
        const detail = typeof hubError?.detail === 'string' ? hubError.detail : '';
        const reason = detail ? ` ${detail}` : '';
        throw new Error(`Quote request ${id} needs review (Hub ${response.status}).${reason} Do not start a new request; contact sales with this request ID.`);
      }
      const payload = await response.json();
      quote = payload.Quotes?.[0];
      if (!confirmedQuote(quote,user.xeroContactId,quote?.QuoteID)) throw new Error('The Hub has not confirmed a valid quote. Contact sales with the request reference.');
    } catch(error) {
      await client.query('UPDATE portal_quote_requests SET last_error=$2 WHERE id=$1',[id,error instanceof Error ? error.message : 'Hub outcome unconfirmed']);
      throw error;
    }
    await client.query('BEGIN');
    try {
      await client.query(`UPDATE portal_quote_requests SET quote_id=$2,quote_payload=$3::jsonb,completed_at=now(),last_error=NULL WHERE id=$1`,[id,quote.QuoteID,JSON.stringify(quote)]);
      await cacheCreatedQuote(client,user.xeroContactId,quote);
      await ensureQuoteNotifications(client,id,quote,row.context);
      // A concurrent cart edit must survive completing an earlier checkout.
      for (const line of row.context.cart || []) await client.query(`DELETE FROM portal_cart_lines WHERE user_id=$1 AND product_id=$2 AND quantity=$3 AND updated_at=$4`,[user.id,line.product_id,line.quantity,line.updated_at]);
      await client.query(`INSERT INTO portal_activity_log(user_id,organisation_id,action,resource_type,resource_id,metadata)
        VALUES($1,$2,'quote_requested','quote',$3,$4::jsonb)`,[user.id,user.organisationId,quote.QuoteID,JSON.stringify({requestId:id,source:row.source,quoteNumber:quote.QuoteNumber,actingAdminId:row.context.actingAdminId ?? null})]);
      await client.query('COMMIT');
    } catch(error) { await client.query('ROLLBACK'); throw error; }
    return quoteResult(quote,id);
  } finally {
    try { if (acquired) await client.query('SELECT pg_advisory_unlock(hashtext($1))',[`quote:${id}`]); }
    finally { client.release(); }
  }
}
function quoteResult(quote,id) {
  return {requestId:id,quoteId:quote.QuoteID,quoteNumber:quote.QuoteNumber,quoteStatus:quote.Status,quoteReference:quote.Reference || '',notificationStatus:'pending',cart:{lines:[],itemCount:0,subtotalExVat:0}};
}
export async function cacheCreatedQuote(db,contactId,quote) {
  await db.query(`INSERT INTO xero_customer_documents(contact_id,document_type,document_id,document_number,status,document_date,reference,currency_code,total,payload,synced_at)
    VALUES($1,'quote',$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now()) ON CONFLICT(contact_id,document_type,document_id)
    DO UPDATE SET document_number=EXCLUDED.document_number,status=EXCLUDED.status,document_date=EXCLUDED.document_date,
      reference=EXCLUDED.reference,currency_code=EXCLUDED.currency_code,total=EXCLUDED.total,payload=EXCLUDED.payload,synced_at=now()`,
  [contactId,quote.QuoteID,quote.QuoteNumber || '',quote.Status,String(quote.DateString || quote.Date || '').slice(0,10).match(/^\d{4}-\d{2}-\d{2}$/)?.[0] || null,quote.Reference || '',quote.CurrencyCode || 'ZAR',Number(quote.Total || 0),JSON.stringify(quote)]);
}
