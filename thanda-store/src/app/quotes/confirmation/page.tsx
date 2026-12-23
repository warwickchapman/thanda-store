import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { currentUser } from '@/lib/auth/server';
import pool from '@/lib/db';
import { validRequestId } from '@/lib/commerce/quote-requests.mjs';

export default async function QuoteConfirmationPage({ searchParams }: { searchParams: Promise<{ requestId?: string }> }) {
  const user=await currentUser();
  if (!user) redirect('/login');
  const {requestId}=await searchParams;
  if (!validRequestId(requestId)) redirect('/accounts');
  const result=await pool.query(`SELECT r.quote_id,r.quote_payload,r.context->>'quotePdf' AS quote_pdf,n.state FROM portal_quote_requests r
    LEFT JOIN portal_quote_notifications n ON n.request_id=r.id AND n.audience='buyer'
    WHERE r.id=$1 AND r.contact_id=$2 AND r.completed_at IS NOT NULL`,[requestId,user.xeroContactId]);
  const row=result.rows[0];
  if (!row) notFound();
  const quote=row.quote_payload;
  const priced = row.quote_pdf === 'true' && quote.Status === 'SENT';
  const email = priced ? 'quote email with the priced PDF' : 'confirmation email';
  const receipt = row.state === 'delivered' ? `The recipient’s mail server accepted the ${email}.`
    : row.state === 'accepted' ? `The ${email} has been submitted for delivery.`
    : row.state === 'pending' || row.state === 'preparing' ? `The ${email} is queued.`
    : 'We could not confirm email delivery. The sales team can check the issue.';
  return <main className="min-h-screen bg-zinc-50 px-4 py-5 sm:py-12"><section className="mx-auto max-w-xl rounded-2xl border border-zinc-200 bg-white p-4 sm:p-8">
    <p className="text-xs font-semibold uppercase tracking-widest text-amber-700">{priced ? 'Quote created' : 'Quote request received'}</p>
    <h1 className="mt-2 text-2xl font-bold sm:text-3xl">{priced ? 'Your quote is ready.' : 'Thank you for your quote request.'}</h1>
    <dl className="mt-6 space-y-2 rounded-xl bg-amber-50 p-5"><dt>Quote number</dt><dd className="text-xl font-bold">{quote.QuoteNumber || quote.QuoteID}</dd><dt>Your reference</dt><dd className="font-semibold">{quote.Reference || 'Not supplied'}</dd></dl>
    {!priced && <p className="mt-6 text-sm leading-6 text-zinc-600">The Thanda sales team will send the final quotation shortly and confirm acceptance with you.</p>}
    <p className="mt-3 text-sm text-zinc-600">{receipt}</p>
    <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
      {priced && <Link href={`/accounts?quote=${encodeURIComponent(row.quote_id)}`} className="inline-flex items-center justify-center rounded-lg bg-zinc-950 px-4 py-3 text-sm font-semibold text-white">View quote</Link>}
      <Link href="/" className={priced ? 'inline-flex items-center justify-center text-sm font-semibold underline' : 'inline-flex items-center justify-center rounded-lg bg-zinc-950 px-4 py-3 text-sm font-semibold text-white'}>Continue shopping</Link>
    </div>
  </section></main>;
}
