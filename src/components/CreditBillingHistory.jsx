import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api } from '../services/api';
import { formatBillingDate, formatCredits, formatRupees } from '../lib/creditPresentation';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const labels = {
  subscription: 'Monthly subscription',
  manual_recharge: 'Manual recharge',
  auto_recharge: 'Automatic recharge',
  subscription_refund: 'Subscription refund',
  manual_recharge_refund: 'Manual recharge refund',
  uncredited_recharge_refund: 'Recharge refunded before credits were added',
  auto_recharge_refund: 'Automatic recharge refund'
};
const statuses = { paid: 'Paid', pending: 'Pending payment', review: 'Under review', refunded: 'Refund recorded' };
const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' });
const textButton = 'font-semibold text-indigo-700 underline underline-offset-2 dark:text-indigo-300 disabled:opacity-50';

function SubscriptionInvoice({ brandId, invoiceId }) {
  const inFlight = useRef(null);
  const [invoice, setInvoice] = useState(null);

  useEffect(() => () => inFlight.current?.abort(), []);

  async function verify() {
    if (inFlight.current) return;
    const request = startWorkspaceAccessCheck(() => {
      inFlight.current = null;
      setInvoice({ status: 'failed' });
    }, 15000);
    inFlight.current = request;
    setInvoice({ status: 'loading' });
    try {
      const { url } = await api.creditInvoice(brandId, invoiceId, { signal: request.signal });
      if (!request.signal.aborted) setInvoice({ status: 'ready', url });
    } catch (error) {
      if (request.signal.aborted) return;
      setInvoice({ status: [401, 403, 404, 409].includes(error.status) ? 'unavailable' : 'failed' });
    } finally {
      request.finish();
      if (inFlight.current === request) inFlight.current = null;
    }
  }

  if (invoice?.status === 'ready') return <a href={invoice.url} className={textButton}
    target="_blank" rel="noopener noreferrer">Open Razorpay invoice</a>;
  return <div className="space-y-1">
    <button type="button" className={textButton} disabled={invoice?.status === 'loading'} onClick={verify}>
      {invoice?.status === 'loading' ? 'Checking invoice…' : 'Find Razorpay invoice'}
    </button>
    {invoice?.status === 'unavailable' && <p role="status" className="text-muted">A verified invoice link is unavailable.</p>}
    {invoice?.status === 'failed' && <p role="alert" className="text-amber-700 dark:text-amber-300">Could not check the invoice. Try again.</p>}
  </div>;
}

function BillingEntry({ entry, brandId }) {
  const creditQuantity = entry.kind === 'manual_recharge' && entry.credits;
  return <li className="space-y-2 py-3 text-sm">
    <div className="flex flex-wrap justify-between gap-2">
      <div className="min-w-0">
        <h4 className="font-medium">{creditQuantity ? `${formatCredits(creditQuantity)}-credit recharge` : labels[entry.kind]}</h4>
        <time className="text-muted" dateTime={entry.occurredAt}>{formatBillingDate(entry.occurredAt)}</time>
      </div>
      <div className="text-right">
        <strong className="break-words tabular-nums">{entry.status === 'refunded' && '−'}{formatRupees(entry.amountMinor)}</strong>
        <p className="text-muted">{statuses[entry.status]}</p>
      </div>
    </div>
    {entry.underReview && <p className="text-amber-700 dark:text-amber-300">Payment under review</p>}
    {entry.periodStart && <p className="text-muted">
      Coverage from {day.format(new Date(entry.periodStart))} until {day.format(new Date(entry.periodEnd))}
    </p>}
    {entry.netMinor !== null && entry.taxMinor !== null && <p className="text-muted">
      {formatRupees(entry.netMinor)} subtotal · {formatRupees(entry.taxMinor)} tax
    </p>}
    {entry.invoiceId && <SubscriptionInvoice brandId={brandId} invoiceId={entry.invoiceId} />}
  </li>;
}

export function CreditBillingHistory({ brandId, revision, paidThrough }) {
  const headingId = useId();
  const inFlight = useRef(null);
  const [history, setHistory] = useState({ entries: [], next: null, status: 'loading' });

  const load = useCallback(async (cursor) => {
    inFlight.current?.abort();
    const request = startWorkspaceAccessCheck(() => {
      inFlight.current = null;
      setHistory(current => ({ ...current, status: 'failed' }));
    });
    inFlight.current = request;
    setHistory(current => cursor ? { ...current, status: 'loading' } : { entries: [], next: null, status: 'loading' });
    try {
      const page = await api.creditBillingHistory(brandId, { cursor, signal: request.signal });
      if (request.signal.aborted) return;
      setHistory(current => ({
        entries: cursor ? [...current.entries, ...page.entries.filter(row => !current.entries.some(entry => entry.id === row.id))]
          : page.entries,
        next: page.next, status: 'ready'
      }));
    } catch (error) {
      if (request.signal.aborted) return;
      setHistory(current => [401, 403, 404].includes(error.status)
        ? { entries: [], next: null, status: 'failed' } : { ...current, status: 'failed' });
    } finally {
      request.finish();
      if (inFlight.current === request) inFlight.current = null;
    }
  }, [brandId]);

  useEffect(() => {
    void load();
    return () => inFlight.current?.abort();
  }, [load, revision, paidThrough]);

  return <section aria-labelledby={headingId} className="rounded-2xl border border-line p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={headingId} className="font-semibold">Billing history</h3>
      <button type="button" className={textButton + ' text-sm'} disabled={history.status === 'loading'}
        onClick={() => load()}>Refresh history</button>
    </div>
    {history.entries.length > 0 && <ul className="mt-2 divide-y divide-line">
      {history.entries.map(entry => <BillingEntry key={entry.id} entry={entry} brandId={brandId} />)}
    </ul>}
    {history.status === 'ready' && history.entries.length === 0 && <p className="mt-2 text-sm text-muted">No billing activity yet.</p>}
    {history.status === 'loading' && <p role="status" className="mt-2 text-sm text-muted">Loading billing history…</p>}
    {history.status === 'failed' && <p role="alert" className="mt-2 text-sm text-amber-700 dark:text-amber-300">
      Could not load billing history. Try again.
    </p>}
    {history.next && <button type="button" className={textButton + ' mt-2 text-sm'} disabled={history.status === 'loading'}
      onClick={() => load(history.next)}>Load older activity</button>}
  </section>;
}
