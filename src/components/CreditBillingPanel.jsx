import { useEffect, useId, useState } from 'react';
import { api } from '../services/api';
import { billingRange, creditUnits, estimateConversations, formatBillingDate, formatCredits, formatCreditUnits, formatRupees, groupCreditUsage } from '../lib/creditPresentation';
import { CreditRecharge } from './CreditRecharge';
import { CreditCycleSpending } from './CreditCycleSpending';
import { CreditSpendingLimits } from './CreditSpendingLimits';

const button = 'rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50';
const channels = [['website', 'Website'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram']];
const paymentStatus = { paid: 'Paid', pending: 'Pending', refunded: 'Refunded', review: 'Under review' };
const month = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function CreditBillingPanel({ brandId }) {
  const rangeId = useId();
  const intervalId = useId();
  const [snapshot, setSnapshot] = useState({ data: null, status: 'loading' });
  const [report, setReport] = useState({ data: null, status: 'loading' });
  const [range, setRange] = useState(30);
  const [interval, setInterval] = useState('day');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setSnapshot({ data: null, status: 'loading' });
    api.creditBalance(brandId).then(({ balance }) => {
      if (active) setSnapshot({ data: balance, status: 'ready' });
    }).catch(() => {
      if (active) setSnapshot({ data: null, status: 'failed' });
    });
    return () => { active = false; };
  }, [brandId, revision]);

  useEffect(() => {
    let active = true;
    const { from, to } = billingRange(range);
    setReport({ data: null, status: 'loading' });
    api.creditUsage(brandId, from, to).then(({ usage }) => {
      if (active) setReport({ data: usage, status: 'ready' });
    }).catch(() => {
      if (active) setReport({ data: null, status: 'failed' });
    });
    return () => { active = false; };
  }, [brandId, range, revision]);

  function refresh() { setRevision(value => value + 1); }

  const balance = snapshot.data;
  const usage = report.data;
  const conversations = usage?.conversations;
  const included = balance?.includedCredits;
  const allowance = included ? creditUnits(included.allowance) : 0n;
  const cycleUsed = included ? creditUnits(included.used) + creditUnits(included.purchasedUsed) : 0n;
  const percentage = allowance ? Number(creditUnits(included.used) * 10_000n / allowance) / 100 : 0;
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
        <progress value={percentage} max={100} aria-label="Included credits used"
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
      pendingRechargeId={balance?.pendingRechargeId} onUpdate={refresh} />
    {balance && <p className="text-sm text-muted"><strong className="font-medium text-ink">Auto Recharge</strong> · Unavailable for this plan</p>}
    <CreditCycleSpending brandId={brandId} revision={revision} />
    <CreditSpendingLimits brandId={brandId} />
    <section aria-labelledby="credit-usage-heading" className="rounded-2xl border border-line p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="credit-usage-heading" className="font-semibold">Credit usage</h3>
          <p className="mt-1 text-sm text-muted">Credits are used when Teviq AI handles customer conversations. Longer or more complex conversations may use more credits.</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor={rangeId}>Usage range</label>
          <select id={rangeId} value={range} onChange={event => setRange(Number(event.target.value))}
            className="ml-2 rounded-lg border border-line bg-panel p-2">
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
          </select>
        </div>
      </div>
      {report.status === 'loading' && <p role="status" className="mt-4 text-sm text-muted">Loading usage…</p>}
      {report.status === 'failed' && <p role="alert" className="mt-4 text-sm text-amber-700 dark:text-amber-300">Could not load credit usage.</p>}
      {usage && <>
        <p className="mt-4 text-lg font-semibold">{formatCredits(usage.consumedCredits)} credits used</p>
        <p className="text-sm text-muted">{usage.completedRequests} settled AI requests{usage.pendingRequests > 0 && ` · ${usage.pendingRequests} pending`}</p>
        {conversations && <div className="mt-4 space-y-2 border-t border-line pt-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-muted">AI-handled conversations</dt>
              <dd className="font-semibold">{conversations.ai.toLocaleString('en-IN')}</dd></div>
            <div><dt className="text-muted">Conversations with team replies</dt>
              <dd className="font-semibold">{conversations.human.toLocaleString('en-IN')}</dd></div>
          </dl>
          <p className="text-sm text-muted">{conversations.aiReplies.toLocaleString('en-IN')} AI replies · {conversations.humanReplies.toLocaleString('en-IN')} team replies</p>
          {conversations.averageCredits && <p className="text-sm text-muted">Average {formatCredits(conversations.averageCredits)} credits per AI conversation</p>}
          {creditUnits(conversations.playgroundCredits) > 0n && <p className="text-sm text-muted">AI Playground usage {formatCredits(conversations.playgroundCredits)} credits</p>}
          {creditUnits(conversations.otherCredits) > 0n && <p className="text-sm text-muted">{formatCredits(conversations.otherCredits)} credits without a matched AI reply</p>}
        </div>}
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          {channels.map(([id, label]) => <div key={id} className="rounded-lg border border-line p-3">
            <dt className="text-sm text-muted">{label}</dt><dd className="font-semibold">{formatCredits(usage.channels[id])} credits</dd>
          </div>)}
        </dl>
        {usage.daily.length > 0 ? <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold">Usage history</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={intervalId}>Group by</label>
            <select id={intervalId} value={interval} onChange={event => setInterval(event.target.value)}
              className="rounded-lg border border-line bg-panel p-2">
              <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
            </select>
          </div>
          <ul className="mt-2 divide-y divide-line text-sm">{groupCreditUsage(usage.daily, interval).map(row => <li key={row.start} className="flex justify-between gap-3 py-2">
            <time dateTime={interval === 'month' ? row.start.slice(0, 7) : row.start}>
              {interval === 'month' ? month.format(new Date(`${row.start}T00:00:00Z`)) : interval === 'week' ? `Week of ${row.start}` : row.start}
            </time><span>{formatCreditUnits(row.units)} credits</span>
          </li>)}</ul>
        </details> : <p className="mt-3 text-sm text-muted">No settled usage in this period.</p>}
      </>}
    </section>
    {balance && <section aria-labelledby="credit-history-heading" className="rounded-2xl border border-line p-4 sm:p-5">
      <h3 id="credit-history-heading" className="font-semibold">Billing history</h3>
      {balance.billingHistory.length === 0 ? <p className="mt-2 text-sm text-muted">No payments yet.</p>
        : <ul className="mt-2 divide-y divide-line">{balance.billingHistory.map((row, index) => <li key={index} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
          <span><span>{row.kind === 'recharge' ? `${formatCredits(row.credits)}-credit recharge` : 'Monthly subscription'}</span>
            <time className="block text-muted" dateTime={row.occurred_at}>{formatBillingDate(row.occurred_at)}</time></span>
          <span className="text-right"><strong>{formatRupees(row.amount_paise)}</strong><span className="block text-muted">{paymentStatus[row.status]}</span></span>
        </li>)}</ul>}
    </section>}
  </section>;
}
