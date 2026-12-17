import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { loadCheckout } from '../lib/razorpayCheckout';
import { billingTestAvailable } from '../lib/billingTest';
import { walletUsageStatus } from '../lib/walletUsageStatus';
import { WalletAutoTopupPanel } from './WalletAutoTopupPanel';

function money(subpaise) {
  const value = BigInt(subpaise || '0');
  const absolute = value < 0n ? -value : value;
  const rupees = (absolute / 1000000n).toLocaleString('en-IN');
  const decimals = (absolute % 1000000n).toString().padStart(6, '0');
  return `${value < 0n ? '−' : ''}₹${rupees}.${decimals}`;
}
function tokens(value) { return new Intl.NumberFormat('en-IN').format(BigInt(value || '0')); }
function localDay(value) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  const byType = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}
function date(value) { return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }); }
function decimal(subpaise) {
  if (subpaise === null) return '';
  const value = BigInt(subpaise);
  const fraction = (value % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${value / 1000000n}${fraction ? `.${fraction}` : ''}`;
}
function parseCap(text) {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) throw new Error('Enter a non-negative amount with up to six decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const subpaise = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  if (subpaise > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('This spending limit is too large.');
  return Number(subpaise);
}

const usageMessages = {
  50: 'Half your included tokens have been used.',
  80: 'You have used 80% or more of your included tokens.',
  90: 'You are close to your included token limit.',
  95: 'Your included tokens are almost exhausted.',
  100: 'Your included tokens for this cycle are exhausted.'
};

const fundingAlertMessages = {
  low_prepaid: 'Prepaid balance fell below ₹100.',
  daily_spending_cap: 'An AI request exceeded your remaining daily prepaid limit.',
  cycle_spending_cap: 'An AI request exceeded your remaining billing-cycle prepaid limit.',
  insufficient_credit: 'An AI request needed more prepaid credit than your wallet held.'
};

export function WalletUsagePanel({ brandId, trialOnly = false }) {
  const [wallet, setWallet] = useState(null);
  const [usage, setUsage] = useState(null);
  const [usageError, setUsageError] = useState('');
  const [usageLoading, setUsageLoading] = useState(true);
  const [usageRange, setUsageRange] = useState('30');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [capMessage, setCapMessage] = useState('');
  const [dailyCap, setDailyCap] = useState('');
  const [cycleCap, setCycleCap] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [saving, setSaving] = useState(false);
  const [rechargeAmount, setRechargeAmount] = useState('100');
  const [rechargeQuote, setRechargeQuote] = useState(null);
  const [rechargeId, setRechargeId] = useState('');
  const [rechargeMessage, setRechargeMessage] = useState('');
  const [rechargeBusy, setRechargeBusy] = useState(false);
  const [refreshKey, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.walletSummary(brandId).then(({ wallet: result }) => {
      if (active) {
        setWallet(result);
        setDailyCap(decimal(result.spendingCaps.dailyCapSubpaise));
        setCycleCap(decimal(result.spendingCaps.cycleCapSubpaise));
        setTimezone(result.spendingCaps.businessTimezone);
      }
    }).catch(() => {
      if (active) setError('Wallet details could not be loaded.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [brandId, refreshKey]);
  useEffect(() => {
    let active = true;
    const days = Number(usageRange);
    const now = new Date();
    const from = localDay(new Date(now.getTime() - (days - 1) * 86400000));
    const to = localDay(now);
    setUsageLoading(true);
    setUsageError('');
    api.walletAnalytics(brandId, from, to).then(({ analytics }) => {
      if (active) setUsage(analytics);
    }).catch(() => { if (active) { setUsage(null); setUsageError('Usage breakdown could not be loaded.'); } })
      .finally(() => { if (active) setUsageLoading(false); });
    return () => { active = false; };
  }, [brandId, refreshKey, usageRange]);
  async function saveCaps(event) {
    event.preventDefault();
    setCapMessage('');
    try {
      const dailyCapSubpaise = parseCap(dailyCap);
      const cycleCapSubpaise = parseCap(cycleCap);
      new Intl.DateTimeFormat('en', { timeZone: timezone });
      setSaving(true);
      await api.updateSpendingCaps(brandId, { dailyCapSubpaise, cycleCapSubpaise,
        businessTimezone: timezone });
      setCapMessage('Spending limits saved. New reservations use these limits.');
      refresh(value => value + 1);
    } catch (issue) {
      setCapMessage(issue instanceof RangeError ? 'Enter a valid timezone, such as Asia/Kolkata.' : issue.message);
    } finally { setSaving(false); }
  }
  const openRecharge = wallet?.recharges.find(row =>
    ['intent', 'order_created'].includes(row.status));
  const lastRechargeRefundedBeforeCredit = wallet?.recharges[0]?.status === 'refunded';
  const rechargeStatusMessage = rechargeMessage || (lastRechargeRefundedBeforeCredit
    ? 'Razorpay refunded your last recharge before wallet credit was added.' : '');
  async function quoteRecharge(event) {
    event.preventDefault();
    setRechargeMessage('');
    setRechargeQuote(null);
    const amount = rechargeAmount.trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
      setRechargeMessage('Enter an amount in rupees with up to two decimal places.');
      return;
    }
    const [whole, fraction = ''] = amount.split('.');
    const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
    if (paise < 10000n || paise > BigInt(Number.MAX_SAFE_INTEGER)) {
      setRechargeMessage('Minimum recharge is ₹100. Enter a smaller valid amount if needed.');
      return;
    }
    setRechargeBusy(true);
    try {
      const { quote } = await api.walletRechargeQuote(brandId, String(paise));
      setRechargeQuote(quote);
    } catch (error) { setRechargeMessage(error.message); }
    finally { setRechargeBusy(false); }
  }
  async function checkRecharge(id) {
    setRechargeBusy(true);
    setRechargeMessage('Checking captured payment with Razorpay…');
    try {
      const { recharge } = await api.walletRechargeStatus(brandId, id);
      if (recharge.refundedAt) {
        setRechargeMessage(recharge.refundedBeforeCredit
          ? 'Razorpay refunded this recharge before wallet credit was added.'
          : 'Full refund verified. The recharge credit has been reversed.');
        setRechargeId('');
        refresh(value => value + 1);
        return;
      }
      setRechargeMessage(recharge.status === 'paid'
        ? 'Payment verified. Your prepaid balance has been updated.'
        : 'Payment is still pending. Do not start another recharge. Check again shortly.');
      if (recharge.status === 'paid') setRechargeId('');
      refresh(value => value + 1);
    } catch (error) { setRechargeMessage(error.message); }
    finally { setRechargeBusy(false); }
  }
  async function startRecharge() {
    if (!rechargeQuote || openRecharge) return;
    setRechargeBusy(true);
    setRechargeMessage('Creating a secure Razorpay test order…');
    try {
      await loadCheckout();
      const { recharge, keyId } = await api.createWalletRecharge(brandId, rechargeQuote);
      setRechargeId(recharge.id);
      setRechargeQuote(null);
      if (recharge.netPaise !== rechargeQuote.netPaise || recharge.taxPaise !== rechargeQuote.taxPaise ||
          recharge.totalPaise !== rechargeQuote.totalPaise || recharge.currency !== rechargeQuote.currency) {
        setRechargeMessage('The order total differs from your quote. Contact support before paying.');
        return;
      }
      setRechargeMessage('Order created. Complete payment in Razorpay, then check its status here.');
      const checkout = new window.Razorpay({
        key: keyId, order_id: recharge.orderId, amount: recharge.totalPaise,
        currency: recharge.currency, name: 'Teviq', description: 'Test prepaid AI credit recharge',
        handler: () => { void checkRecharge(recharge.id); },
        modal: { ondismiss: () => setRechargeMessage('Checkout closed. Check this order before attempting another recharge.') }
      });
      checkout.open();
    } catch (error) {
      if (error.data?.code === 'recharge_quote_changed') {
        setRechargeQuote(null);
        setRechargeMessage(error.message);
      } else {
        setRechargeMessage(`${error.message} If an order was created, refresh and check its status before retrying.`);
      }
      refresh(value => value + 1);
    } finally { setRechargeBusy(false); }
  }
  const funding = wallet ? walletUsageStatus(wallet) : null;
  return <section className="rounded-3xl border border-line bg-panel p-6 text-sm text-ink" aria-label={trialOnly ? "Trial token usage" : "Token usage and prepaid balance"}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">{trialOnly ? "Trial token usage" : "Token usage & prepaid balance"}</h2></div>
      <button type="button" onClick={() => refresh(value => value + 1)} disabled={loading}
        className="rounded-xl border border-line px-4 py-2 disabled:opacity-50">Refresh</button>
    </div>
    {loading && <p role="status" className="mt-5 flex items-center gap-3"><span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />Loading wallet details…</p>}
    {error && !loading && <p role="alert" className="mt-5 text-amber-700 dark:text-amber-300">{error}</p>}
    {wallet && !loading && !error && <>
      {!trialOnly && wallet.prepaidSpendHold && <p role="alert" className="mt-5 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">A prepaid payment needs review. Additional prepaid-funded AI usage is paused; contact Teviq support. Included tokens remain available while your plan allows them.</p>}
      {wallet.mode === 'grace' && <p className="mt-5 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">
        {wallet.graceEndsAt ? <>Renewal grace ends {new Date(wallet.graceEndsAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST. </> : 'Renewal grace is active. '}
        The previous cycle’s included tokens have expired. Eligible AI requests can use prepaid credit within your spending limits until grace ends.
      </p>}
      {wallet.mode === 'inactive' && !trialOnly && <p className="mt-5 rounded-xl border border-line p-3">AI automation is paused until eligible paid access is verified. Your prepaid credit is preserved.</p>}
      {funding.includedThreshold !== null && <div role="status" className="mt-5 rounded-xl border border-line p-3">
        <p className="font-medium">{usageMessages[funding.includedThreshold]}</p>
        {funding.includedThreshold === 100 && <p className="mt-1 text-muted">
          {wallet.cycle.kind === 'trial' ? 'AI replies are paused until you have eligible paid access.'
            : 'New AI requests require available prepaid credit within your spending limits.'}
        </p>}
        {wallet.manualRechargeAvailable && !funding.prepaidStatus && !funding.dailyCapReached && !funding.cycleCapReached && funding.includedThreshold >= 80 && <a href="#wallet-recharge" className="mt-2 inline-block font-semibold underline">Add prepaid balance</a>}
      </div>}
      {(funding.dailyCapReached || funding.cycleCapReached) && <div role="status" className="mt-3 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">
        <p>{funding.dailyCapReached && funding.cycleCapReached ? 'Your daily and billing-cycle prepaid spending caps are reached.'
          : funding.dailyCapReached ? 'Your daily prepaid spending cap is reached.' : 'Your billing-cycle prepaid spending cap is reached.'}</p>
        <p className="mt-1">New prepaid-funded requests can resume when existing holds are released, the cap resets, or you raise the cap. Spending caps only apply to prepaid usage.</p>
        <a href="#wallet-spending-limits" className="mt-2 inline-block font-semibold underline">Review spending limits</a>
      </div>}
      {!trialOnly && funding.prepaidStatus && <div role="status" className="mt-3 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3">
        <p>{funding.prepaidStatus === 'low' ? 'Your available prepaid balance is low.'
          : funding.prepaidStatus === 'reserved' ? 'All prepaid balance is currently reserved for ongoing requests.'
          : 'There is no available prepaid balance.'}</p>
        {wallet.manualRechargeAvailable && <a href="#wallet-recharge" className="mt-2 inline-block font-semibold underline">Add prepaid balance</a>}
      </div>}
      {funding.includedFullyReserved && <p className="mt-3 text-muted">Remaining included tokens are reserved for ongoing requests.</p>}
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {!trialOnly && <div className="rounded-2xl border border-line p-4"><p className="text-muted">Available prepaid credit</p><p className="mt-1 text-2xl font-semibold">{money(wallet.balance.availableSubpaise)}</p><p className="mt-1 text-muted">Reserved for ongoing requests: {money(wallet.balance.reservedSubpaise)}</p>
          {wallet.prepaidRateSubpaisePerMillion && <p className="mt-1 text-muted">{money(wallet.prepaidRateSubpaisePerMillion)} per million prepaid tokens</p>}
        </div>}
        <div className="rounded-2xl border border-line p-4"><p className="text-muted">Included tokens remaining</p><p className="mt-1 text-2xl font-semibold">{wallet.cycle ? tokens(wallet.cycle.includedRemaining) : '—'}</p><p className="mt-1 text-muted">{wallet.cycle ? `${tokens(wallet.cycle.includedUsed)} used of ${tokens(wallet.cycle.includedAllowance)} · resets ${date(wallet.cycle.endAt)} IST` : 'No active included-token cycle'}</p>
          {funding.includedPercent !== null && <progress className="mt-3 w-full accent-indigo-600" max={100} value={funding.includedPercent} aria-label="Included tokens used" />}
        </div>
      </div>
      {wallet.usageAlerts?.length > 0 && <details className="mt-5 rounded-2xl border border-line p-4">
        <summary className="cursor-pointer font-semibold">Recent usage alerts</summary>
        <ul className="mt-2 divide-y divide-line">
          {wallet.usageAlerts.map(alert => <li key={alert.id} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{alert.kind === 'included_usage' ? usageMessages[alert.threshold_percent]
              : fundingAlertMessages[alert.kind] || 'Prepaid usage was paused.'}</span>
            <time dateTime={alert.created_at} className="text-muted">{date(alert.created_at)} IST</time>
          </li>)}
        </ul>
      </details>}
      <div className="mt-5 rounded-2xl border border-line p-4" aria-label="Token usage breakdown">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h3 className="font-semibold">Usage by channel</h3><p className="mt-1 text-muted">Settled AI tokens only. Pending and unknown requests are shown separately.</p></div>
          <label className="text-muted">Time range <select value={usageRange} onChange={event => setUsageRange(event.target.value)} className="ml-2 rounded-xl border border-line bg-panel px-3 py-2 text-ink"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>
        </div>
        {usageLoading && <p role="status" className="mt-4">Loading usage…</p>}
        {usageError && !usageLoading && <p role="alert" className="mt-4 text-amber-700 dark:text-amber-300">{usageError}</p>}
        {usage && !usageLoading && <>
          <p className="mt-4 text-2xl font-semibold">{tokens(usage.totalTokens)} <span className="text-sm font-normal text-muted">tokens · {usage.completedRequests} settled requests</span></p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3" aria-label="Usage funding breakdown">
            <div className="rounded-xl border border-line p-3"><p className="text-muted">Included plan tokens</p><p className="mt-1 text-lg font-semibold">{tokens(usage.funding.includedTokens)}</p></div>
            <div className="rounded-xl border border-line p-3"><p className="text-muted">Prepaid tokens</p><p className="mt-1 text-lg font-semibold">{tokens(usage.funding.prepaidTokens)}</p><p className="text-muted">Credit used: {money(usage.funding.creditSpentSubpaise)}</p></div>
            <div className="rounded-xl border border-line p-3"><p className="text-muted">Historical unclassified</p><p className="mt-1 text-lg font-semibold">{tokens(usage.funding.unclassifiedTokens)}</p><p className="text-muted">Earlier usage without a verified funding split.</p></div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">{[['widget', 'Website'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram']].map(([key, label]) => <div key={key} className="rounded-xl border border-line p-3"><p className="text-muted">{label}</p><p className="mt-1 text-lg font-semibold">{tokens(usage.channels[key])}</p></div>)}</div>
          {usage.channels.unattributed !== '0' && <p className="mt-3 text-muted">Other or unattributed: {tokens(usage.channels.unattributed)} tokens</p>}
          {usage.pendingRequests > 0 && <p className="mt-3 text-amber-700 dark:text-amber-300">{usage.pendingRequests} requests are pending or need review; their usage is not counted above yet.</p>}
          <details className="mt-4"><summary className="cursor-pointer font-medium">Daily usage</summary><ul className="mt-2 max-h-64 overflow-y-auto divide-y divide-line">{usage.daily.map(row => <li key={row.day} className="flex justify-between gap-3 py-2"><span>{row.day}</span><strong>{tokens(row.tokens)}</strong></li>)}</ul>{!usage.daily.length && <p className="mt-2 text-muted">No settled usage in this period.</p>}</details>
        </>}
      </div>
      {!trialOnly && billingTestAvailable() && (wallet.manualRechargeAvailable || openRecharge || rechargeId) && <div id="wallet-recharge" className="mt-5 scroll-mt-4 rounded-2xl border border-line p-4">
        <h3 className="font-semibold">Add prepaid balance · test mode</h3>
        <p className="mt-1 text-muted">Available for eligible paid subscriptions, including renewal grace. The minimum is ₹100. Credit appears only after captured payment verification.</p>
        {openRecharge || rechargeId ? <div className="mt-3 space-y-2">
          <p role="status">{openRecharge ? `Existing recharge: ${openRecharge.status}.` : 'Check your latest recharge.'} Do not create a second order while payment is pending.</p>
          <button type="button" disabled={rechargeBusy || (!openRecharge && !rechargeId)} onClick={() => checkRecharge(openRecharge?.id || rechargeId)} className="rounded-xl border border-line px-4 py-2 disabled:opacity-50">{rechargeBusy ? 'Checking…' : 'Check payment status'}</button>
        </div> : <>
          <form onSubmit={quoteRecharge} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="space-y-1">Recharge amount (₹)<input inputMode="decimal" value={rechargeAmount} onChange={event => { setRechargeAmount(event.target.value); setRechargeQuote(null); }} className="block w-44 rounded-xl border border-line bg-panel px-3 py-2" /></label>
            <button type="submit" disabled={rechargeBusy} className="rounded-xl border border-line px-4 py-2 disabled:opacity-50">Get total</button>
          </form>
          {rechargeQuote && <div className="mt-3 space-y-2">
            <p>Credit: ₹{(rechargeQuote.netPaise / 100).toFixed(2)} · Tax: ₹{(rechargeQuote.taxPaise / 100).toFixed(2)} · Pay: <strong>₹{(rechargeQuote.totalPaise / 100).toFixed(2)}</strong></p>
            <button type="button" disabled={rechargeBusy} onClick={startRecharge} className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{rechargeBusy ? 'Preparing…' : 'Continue to Razorpay test checkout'}</button>
          </div>}
        </>}
        {rechargeStatusMessage && <p role="status" aria-live="polite" className="mt-3">{rechargeStatusMessage}</p>}
      </div>}
      {!trialOnly && billingTestAvailable() && <WalletAutoTopupPanel key={brandId} brandId={brandId} />}
      {!trialOnly && <>
        <div id="wallet-spending-limits" className="mt-5 scroll-mt-4 rounded-2xl border border-line p-4">
          <h3 className="font-semibold">Additional spending limits</h3>
          <p className="mt-2 text-muted">Daily: {wallet.spendingCaps.dailyCapSubpaise === null ? 'No cap' : money(wallet.spendingCaps.dailyCapSubpaise)} · Billing cycle: {wallet.spendingCaps.cycleCapSubpaise === null ? 'No cap' : money(wallet.spendingCaps.cycleCapSubpaise)}</p>
          {wallet.spendingCapacity?.dailyRemainingSubpaise != null && <p className="mt-1 text-muted">Daily spending capacity remaining: {money(wallet.spendingCapacity.dailyRemainingSubpaise)}{wallet.spendingCapacity.dailyResetAt ? ` · resets ${date(wallet.spendingCapacity.dailyResetAt)} IST` : ''}</p>}
          {wallet.spendingCapacity?.cycleRemainingSubpaise != null && <p className="mt-1 text-muted">Billing-cycle spending capacity remaining: {money(wallet.spendingCapacity.cycleRemainingSubpaise)}</p>}
          <p className="mt-1 text-muted">These limits apply only to prepaid-funded AI usage. Leave a field blank for no cap; enter 0 to block additional spending. Included tokens remain available.</p>
          <form onSubmit={saveCaps} className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="space-y-1">Daily cap (₹)<input aria-label="Daily additional spending cap in rupees" inputMode="decimal" value={dailyCap} onChange={event => setDailyCap(event.target.value)} className="block w-full rounded-xl border border-line bg-panel px-3 py-2" placeholder="No cap" /></label>
            <label className="space-y-1">Billing-cycle cap (₹)<input aria-label="Billing-cycle additional spending cap in rupees" inputMode="decimal" value={cycleCap} onChange={event => setCycleCap(event.target.value)} className="block w-full rounded-xl border border-line bg-panel px-3 py-2" placeholder="No cap" /></label>
            <label className="space-y-1">Daily reset timezone<input aria-label="Daily spending reset timezone" value={timezone} onChange={event => setTimezone(event.target.value)} className="block w-full rounded-xl border border-line bg-panel px-3 py-2" /></label>
            <button type="submit" disabled={saving || loading} className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save limits'}</button>
          </form>
          {capMessage && <p role="status" aria-live="polite" className="mt-3">{capMessage}</p>}
        </div>
        <div className="mt-5"><h3 className="font-semibold">Recent credit transactions</h3>
          {wallet.transactions.length ? <ul className="mt-2 divide-y divide-line">{wallet.transactions.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2"><span className="capitalize">{row.entry_type} · {date(row.created_at)} IST</span><strong>{money(row.amount_subpaise)}</strong></li>)}</ul> : <p className="mt-2 text-muted">No credit transactions yet.</p>}
        </div>
      </>}
    </>}
  </section>;
}
