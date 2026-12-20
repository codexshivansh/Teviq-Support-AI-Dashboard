import { useEffect, useId, useState } from 'react';
import { api } from '../services/api';
import { formatBillingDate, formatRupees } from '../lib/creditPresentation';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const categories = [
  ['subscription', 'Monthly subscription'],
  ['manualRecharge', 'Manual recharge'],
  ['autoRecharge', 'Automatic recharge']
];

export function CreditCycleSpending({ brandId, revision }) {
  const headingId = useId();
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState({ status: 'loading' });

  useEffect(() => {
    const controller = startWorkspaceAccessCheck(() => setReport({ status: 'failed' }));
    setReport({ status: 'loading' });
    api.creditSpending(brandId, { signal: controller.signal }).then(({ spending }) => {
      if (!controller.signal.aborted) setReport({ status: 'ready', period: spending.period });
    }).catch(() => {
      if (!controller.signal.aborted) setReport({ status: 'failed' });
    }).finally(controller.finish);
    return () => controller.abort();
  }, [brandId, revision, attempt]);

  const { status, period } = report;
  return <section aria-labelledby={headingId} className="rounded-2xl border border-line p-4 sm:p-5">
    <h3 id={headingId} className="font-semibold">{period?.mode === 'grace' ? 'Renewal grace spending' : 'Billing cycle spending'}</h3>
    {status === 'loading' && <p role="status" className="mt-2 text-sm text-muted">Loading billing cycle spending…</p>}
    {status === 'failed' && <div className="mt-2 space-y-2">
      <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Could not load billing cycle spending.</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}
        className="rounded-lg border border-line px-3 py-2 text-sm font-semibold">Retry spending summary</button>
    </div>}
    {status === 'ready' && !period && <p className="mt-2 text-sm text-muted">Spending appears here once you have a verified paid billing cycle.</p>}
    {period && <>
      <p className="mt-2 text-sm text-muted">
        <time dateTime={period.startsAt}>{formatBillingDate(period.startsAt)}</time>
        {' to '}
        <time dateTime={period.endsAt}>{formatBillingDate(period.endsAt)}</time>
      </p>
      <table className="mt-4 w-full table-fixed text-sm">
        <thead className="text-muted">
          <tr>
            <th scope="col" className="w-2/5 pb-2 text-left font-medium">Category</th>
            <th scope="col" className="pb-2 text-right font-medium">Verified payments</th>
            <th scope="col" className="pb-2 text-right font-medium">Refunds recorded</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line">
          {categories.map(([id, label]) => <tr key={id}>
            <th scope="row" className="py-2 pr-1 text-left font-medium">{label}</th>
            <td className="break-words py-2 pl-1 text-right tabular-nums">{formatRupees(period.payments[id])}</td>
            <td className="break-words py-2 pl-1 text-right tabular-nums">{formatRupees(period.refunds[id])}</td>
          </tr>)}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="pt-2 text-left">Total</th>
            <td className="break-words pt-2 text-right tabular-nums">{formatRupees(period.payments.total)}</td>
            <td className="break-words pt-2 text-right tabular-nums">{formatRupees(period.refunds.total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-3 text-sm text-muted">Refunds recorded during this period may include earlier payments.</p>
      {period.refunds.uncreditedRecharge !== '0' && <p className="mt-1 text-sm text-muted">
        Includes {formatRupees(period.refunds.uncreditedRecharge)} refunded before credits were added.
      </p>}
    </>}
  </section>;
}
