import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const displayDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

function displayAmount(amountMinor, currency) {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency', currency, currencyDisplay: 'code'
  }).format(amountMinor / 100);
}

function validPaymentEvidence(result) {
  return Array.isArray(result?.payments) && result.payments.length <= 25 &&
    typeof result.hasOlderPayments === 'boolean' &&
    result.payments.every(payment => {
      if (!payment || !['INR', 'USD'].includes(payment.currency)) return false;
      const { netMinor, taxMinor, totalMinor, periodStart, periodEnd, paidAt } = payment;
      return [netMinor, taxMinor, totalMinor].every(Number.isSafeInteger) && netMinor > 0 &&
        taxMinor >= 0 && netMinor + taxMinor === totalMinor &&
        [periodStart, periodEnd, paidAt].every(value => typeof value === 'string' && Number.isFinite(Date.parse(value)));
    });
}

export function RegionalPaymentEvidence({ brandId, onOwnerAccessDenied }) {
  const [history, setHistory] = useState(undefined);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setHistory({ error: true }), 10000);
    api.regionalPaymentEvidence(brandId, { signal: request.signal }).then(result => {
      if (!request.signal.aborted) {
        setHistory(validPaymentEvidence(result) ? result : { error: true });
      }
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied();
      else setHistory(error.status === 404 ? null : { error: true });
    }).finally(request.finish);
    return () => request.abort();
  }, [brandId, onOwnerAccessDenied]);

  if (history === null) return null;
  return <section aria-labelledby="regional-payment-evidence" className="space-y-3 rounded-2xl border border-line bg-panel p-5 text-sm">
    <h2 id="regional-payment-evidence" className="text-lg font-semibold">Regional Test Mode payments</h2>
    {history === undefined ? <p role="status">Loading payment evidence…</p>
      : history.error ? <p role="status">Could not load regional payment evidence.</p>
      : <>
        <p className="text-muted">Recorded amounts are shown in the original billing currency. Dates are in UTC.</p>
        {history.payments.length === 0 ? <p>No verified regional Test Mode payments yet.</p>
          : <ul className="divide-y divide-line">
            {history.payments.map((payment, index) => <li key={`${payment.paidAt}-${index}`} className="space-y-2 py-3">
              <p className="font-semibold">Paid {displayDate.format(new Date(payment.paidAt))}</p>
              <p className="text-muted">{displayDate.format(new Date(payment.periodStart))} to {displayDate.format(new Date(payment.periodEnd))}</p>
              <dl className="grid gap-2 sm:grid-cols-3">
                <div><dt className="text-muted">Subscription</dt><dd>{displayAmount(payment.netMinor, payment.currency)}</dd></div>
                <div><dt className="text-muted">Recorded tax</dt><dd>{displayAmount(payment.taxMinor, payment.currency)}</dd></div>
                <div><dt className="text-muted">Total paid</dt><dd className="font-semibold">{displayAmount(payment.totalMinor, payment.currency)}</dd></div>
              </dl>
            </li>)}
          </ul>}
        {history.hasOlderPayments && <p className="text-muted">Showing the latest 25 verified regional payments.</p>}
      </>}
  </section>;
}
