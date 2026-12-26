import { useEffect, useState } from 'react';
import { formatCreditUnits } from '../lib/creditPresentation';
import { readRegionalPrepaidBalance } from '../lib/regionalPrepaidBalance';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { api } from '../services/api';
import { InrPrepaidCheckout } from './InrPrepaidCheckout';
import { verifiedInrPrepaidCapability } from '../lib/inrPrepaidCheckout';

const categories = [
  ['availableTokens', 'Available'],
  ['heldTokens', 'Held for AI requests'],
  ['consumedTokens', 'Consumed'],
  ['adjustmentBlockedTokens', 'Blocked by payment adjustments'],
  ['reviewBlockedTokens', 'Blocked pending review'],
  ['postedTokens', 'Total posted']
];

export function RegionalPrepaidBalance({ brandId, onOwnerAccessDenied }) {
  const [view, setView] = useState({ state: 'loading' });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setView({ state: 'failed' }));
    api.regionalPrepaidBalance(brandId, request.signal).then(response => {
      if (request.signal.aborted) return;
      const balance = readRegionalPrepaidBalance(response);
      setView(balance ? { state: 'ready', balance, checkout: verifiedInrPrepaidCapability(response, balance) } : { state: 'failed' });
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) {
        setView({ state: 'unavailable' });
        onOwnerAccessDenied();
      } else {
        setView({ state: error.status === 404 ? 'unavailable' : 'failed' });
      }
    }).finally(request.finish);
    return () => request.abort();
  }, [brandId, onOwnerAccessDenied, revision]);

  if (view.state === 'unavailable') return null;
  const balance = view.balance;

  return <section aria-labelledby="regional-prepaid-balance-title" className="space-y-3 rounded-2xl border border-line bg-panel p-5">
    <h2 id="regional-prepaid-balance-title" className="text-lg font-semibold">Regional prepaid credit balance · Staging</h2>
    {view.state === 'loading' && <p role="status" className="text-sm">Loading prepaid balance…</p>}
    {view.state === 'failed' && <p role="alert" className="text-sm">Could not verify the regional prepaid balance.</p>}
    {balance && <>
      <p className="text-sm text-muted">Original billing currency {balance.currency}. Each credit represents 1,000 tokens.</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {categories.map(([field, label]) => <div key={field} className="min-w-0 rounded-xl border border-line p-3">
          <dt className="text-muted">{label}</dt>
          <dd className="mt-1 break-all font-semibold">{formatCreditUnits(balance[field])} credits</dd>
        </div>)}
      </dl>
    </>}
    {view.checkout && <InrPrepaidCheckout key={view.checkout.packageVersion} brandId={brandId}
      packageVersion={view.checkout.packageVersion} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {view.state !== 'loading' && <button type="button" className="rounded-xl border border-line px-4 py-2 text-sm font-semibold" onClick={() => {
      setView({ state: 'loading' });
      setRevision(value => value + 1);
    }}>Refresh prepaid balance</button>}
  </section>;
}
