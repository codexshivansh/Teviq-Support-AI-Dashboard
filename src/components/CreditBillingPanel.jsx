import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { billingRange, creditUnits, estimateConversations, formatBillingDate, formatCredits, formatCreditUnits, includedUsagePercentage } from '../lib/creditPresentation';
import { CreditUsageReport } from './CreditUsageReport';
import { CreditRecharge } from './CreditRecharge';
import { CreditCycleSpending } from './CreditCycleSpending';
import { CreditBillingHistory } from './CreditBillingHistory';
import { CreditSpendingLimits } from './CreditSpendingLimits';
import { CreditNotifications } from './CreditNotifications';

const button = 'rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50';

export function CreditBillingPanel({ brandId, paidThrough, onOwnerAccessDenied }) {
  const [snapshot, setSnapshot] = useState({ data: null, status: 'loading' });
  const [report, setReport] = useState({ data: null, status: 'loading' });
  const [range, setRange] = useState(30);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    setSnapshot({ data: null, status: 'loading' });
    api.creditBalance(brandId, request.signal).then(({ balance }) => {
      if (!request.signal.aborted) setSnapshot({ data: balance, status: 'ready' });
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied?.();
      setSnapshot({ data: null, status: 'failed' });
    });
    return () => request.abort();
  }, [brandId, onOwnerAccessDenied, revision]);

  useEffect(() => {
    const request = new AbortController();
    const { from, to } = billingRange(range);
    setReport({ data: null, status: 'loading' });
    api.creditUsage(brandId, from, to, request.signal).then(({ usage }) => {
      if (!request.signal.aborted) setReport({ data: usage, status: 'ready' });
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied?.();
      setReport({ data: null, status: 'failed' });
    });
    return () => request.abort();
  }, [brandId, onOwnerAccessDenied, range, revision]);

  function refresh() { setRevision(value => value + 1); }

  const balance = snapshot.data;
  const usage = report.data;
  const conversations = usage?.conversations;
  const included = balance?.includedCredits;
  const cycleUsed = included ? creditUnits(included.used) + creditUnits(included.purchasedUsed) : 0n;
  const estimate = balance ? estimateConversations(balance.totalAvailableCredits, conversations?.averageCredits) : null;

  return <section aria-labelledby="credit-balance-heading" className="space-y-5 rounded-3xl border border-line bg-panel p-4 text-ink sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="credit-balance-heading" className="text-xl font-semibold">AI credit balance</h2>
      <button type="button" className={button} disabled={snapshot.status === 'loading'} onClick={refresh}>Refresh credits</button>
    </header>
    {snapshot.status === 'loading' && <p role="status" className="text-sm text-muted">Loading credit balance…</p>}
    {snapshot.status === 'failed' && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Could not load your balance. Refresh to try again.</p>}
    {balance && <>
      <div className="grid gap-3 rounded-2xl border border-line p-4 sm:grid-cols-2 sm:p-5">
        <div>
          <p className="text-sm font-medium text-muted">Available credits</p>
          <p className="mt-1 break-words text-3xl font-semibold tabular-nums">{formatCredits(balance.totalAvailableCredits)}</p>
          {estimate && <p className="mt-2 text-sm text-muted">{estimate} · {conversations?.averageCredits
            ? 'based on usage in the selected period' : 'depends on conversation length and complexity'}</p>}
        </div>
        <div className="space-y-1 text-sm">
          <p>Included credits available <strong className="tabular-nums">{formatCredits(included?.available || '0')}</strong></p>
          <p>Purchased credits available <strong className="tabular-nums">{formatCredits(balance.purchasedCredits.available)}</strong></p>
          {creditUnits(balance.reservedCredits) > 0n && <p className="text-muted">Reserved for AI requests {formatCredits(balance.reservedCredits)}</p>}
          {balance.paidThrough && <p className="text-muted">Paid access through {formatBillingDate(balance.paidThrough)}</p>}
        </div>
      </div>
      {included && <div className="rounded-2xl border border-line p-4 sm:p-5">
        <h3 className="font-semibold">{balance.mode === 'trial' ? 'Trial allowance' : 'Monthly allowance'}</h3>
        <p className="mt-1 text-sm text-muted">{formatCredits(included.used)} of {formatCredits(included.allowance)} included credits used</p>
        <progress value={includedUsagePercentage(included)} max={100} aria-label="Included credits used"
          className="mt-3 h-2 w-full appearance-none overflow-hidden rounded-full bg-line accent-indigo-600
            [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-600" />
        <p className="mt-2 text-sm text-muted">{formatCreditUnits(cycleUsed)} credits used in this period</p>
      </div>}
      {balance.paymentReview && <p role="status" className="rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-sm">
        A payment is under review. {formatCredits(balance.purchasedCredits.onHold)} purchased credits are on hold.
      </p>}
      {balance.mode === 'grace' && <p role="status" className="rounded-xl border border-line p-3 text-sm">
        Renewal grace lasts until {formatBillingDate(balance.graceEndsAt)}. AI requests use purchased credits during this period.
      </p>}
      {balance.mode === 'inactive' && <p role="status" className="rounded-xl border border-line p-3 text-sm">
        AI credit spending is paused. {formatCredits(balance.purchasedCredits.retained)} purchased credits are saved for eligible access.
      </p>}
    </>}
    <CreditRecharge key={brandId} brandId={brandId} available={snapshot.status === 'failed' ? false : balance?.manualRechargeAvailable}
      pendingRechargeId={balance?.pendingRechargeId} averageCredits={conversations?.averageCredits} onUpdate={refresh}
      onOwnerAccessDenied={onOwnerAccessDenied} />
    {balance && <p className="text-sm text-muted"><strong className="font-medium text-ink">Auto Recharge</strong> · Unavailable for this plan</p>}
    <CreditCycleSpending brandId={brandId} revision={revision} />
    <CreditSpendingLimits brandId={brandId} />
    <CreditUsageReport report={report} range={range} onRange={setRange} />
    <CreditNotifications brandId={brandId} revision={revision} paidThrough={paidThrough} />
    <CreditBillingHistory brandId={brandId} revision={revision} paidThrough={paidThrough} />
  </section>;
}
