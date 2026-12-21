import { useEffect, useRef, useState } from 'react';
import { formatCreditUnits } from '../lib/creditPresentation';
import { api } from '../services/api';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';

const money = paise => (paise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
const date = value => new Date(value).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
}) + ' IST';
const channels = { widget: 'Website widget', whatsapp: 'WhatsApp', instagram: 'Instagram' };
const button = 'rounded-xl border border-line px-4 py-2 font-semibold disabled:opacity-50';
const primary = 'rounded-xl bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50';
const waiting = new Set(['checkout', 'checking_payment', 'closing', 'applying', 'deadline_passed']);
const cancellable = new Set(['authorize', 'payment', 'checkout']);
const statusCopy = {
  deadline_passed: ['Checking the upgrade deadline', 'The displayed deadline has passed. Check status for the latest payment and renewal details.'],
  authorize: ['Authorize new AutoPay', 'Authorize the new monthly amount in Razorpay. Teviq will verify it before you can pay for the upgrade.'],
  payment: ['AutoPay verified', 'Review the one-time total and continue to the upgrade payment.'],
  checkout: ['Upgrade payment ready', 'Complete the payment in Razorpay, then come back here to check its status.'],
  checking_payment: ['Checking upgrade payment', 'Teviq is checking whether Razorpay captured a payment. Check status before opening another checkout.'],
  applying: ['Payment verified', 'Teviq is applying the upgrade and updating the renewal mandate.'],
  closing: ['Checking cancellation or expiry', 'Teviq is confirming the payment status and restoring the previous renewal when eligible.'],
  closed: ['Upgrade closed', 'The requested upgrade was closed. Your billing summary shows your current plan.'],
  review: ['Upgrade needs review', 'Contact Teviq support to review the payment and renewal status.'],
  applied: ['Plan upgraded', 'The upgrade was applied to this billing cycle.']
};

function consent(quote, version) {
  return { consentVersion: version, totalPaise: quote.totalPaise, currency: quote.currency };
}

async function requestWithDeadline(request, timeoutMs) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      request(controller.signal),
      new Promise((_, reject) => {
        timer = window.setTimeout(() => {
          reject(new Error('The status check is taking longer than expected. Check the latest status before continuing.'));
          controller.abort();
        }, timeoutMs);
      })
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

function readUpgradeStatus(brandId) {
  return requestWithDeadline(signal => api.paidUpgradeStatus(brandId, { signal }), 8000);
}

function QuoteSummary({ quote, usage, paymentExpiresAt }) {
  const amount = money(quote.totalPaise);
  return <>
    <h3 className="text-lg font-semibold">{quote.currentPlan} to {quote.targetPlan}</h3>
    {quote.addedFeatures.length > 0 && <p className="text-muted">Adds {quote.addedFeatures.map(feature => channels[feature] || feature).join(', ')}.</p>}
    <dl className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-2">
      <div><dt className="text-muted">One-time upgrade total</dt><dd className="text-xl font-semibold">{amount}</dd>
        <dd className="text-muted">{money(quote.subtotalPaise)} for the rest of this cycle + {money(quote.taxPaise)} tax</dd></div>
      <div><dt className="text-muted">Next monthly charge</dt><dd className="font-semibold">{money(quote.nextMonthlyPaise)}</dd>
        <dd>{date(quote.renewalAt)}</dd></div>
      <div><dt className="text-muted">Included credits added this cycle</dt><dd className="font-semibold">{formatCreditUnits(BigInt(quote.includedTokenIncrement))}</dd></div>
      {usage && <div><dt className="text-muted">Estimated credits available after upgrade</dt><dd className="font-semibold">{formatCreditUnits(BigInt(usage.projectedAvailable))}</dd>
        <dd className="text-muted">{formatCreditUnits(BigInt(usage.used))} used, {formatCreditUnits(BigInt(usage.reserved))} reserved, {formatCreditUnits(BigInt(usage.available))} available now</dd></div>}
    </dl>
    {paymentExpiresAt && <p className="text-muted">Payment link expires {date(paymentExpiresAt)}.</p>}
  </>;
}

export function PaidUpgradePanel({ brandId, targetPlan, onApplied }) {
  const [, setClockTick] = useState(0);
  const [available, setAvailable] = useState(false);
  const [draft, setDraft] = useState(null);
  const [upgrade, setUpgrade] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [paymentAccepted, setPaymentAccepted] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState('');
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [authorizationCheck, setAuthorizationCheck] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const running = useRef(false);
  const previousApplied = useRef(null);
  const alive = useRef(true);
  const checkoutLifecycle = useCheckoutLifecycle(brandId);
  const notifyApplied = useRef(onApplied);
  useEffect(() => { notifyApplied.current = onApplied; }, [onApplied]);

  useEffect(() => {
    let active = true;
    alive.current = true;
    readUpgradeStatus(brandId).then(result => {
      if (!active) return;
      setAvailable(result.available);
      setUpgrade(result.upgrade);
    }).catch(() => { if (active) setStatusUnavailable(true); });
    return () => { active = false; alive.current = false; };
  }, [brandId]);

  const selectedDraft = draft?.targetId === targetPlan?.id ? draft : null;
  const providerStage = upgrade?.stage;
  let deadline = selectedDraft?.quote.expiresAt;
  if (providerStage === 'checkout') deadline = upgrade.paymentExpiresAt;
  if (providerStage === 'authorize' || providerStage === 'payment') deadline = upgrade.quote.expiresAt;
  const deadlineMs = Date.parse(deadline);
  const expired = Date.now() >= deadlineMs;
  const stage = expired && ['authorize', 'payment', 'checkout'].includes(providerStage)
    ? 'deadline_passed' : providerStage;
  const watchingAuthorization = stage === 'authorize' && authorizationCheck === upgrade.quote.id;

  useEffect(() => {
    if (!Number.isFinite(deadlineMs)) return;
    const updateTime = () => setClockTick(tick => tick + 1);
    const timer = window.setTimeout(updateTime, Math.max(0, deadlineMs - Date.now()));
    document.addEventListener('visibilitychange', updateTime);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', updateTime);
    };
  }, [deadlineMs]);
  const appliedId = upgrade?.applied ? upgrade.quote.id : null;
  useEffect(() => {
    if (appliedId && previousApplied.current !== appliedId) {
      previousApplied.current = appliedId;
      notifyApplied.current();
    }
  }, [appliedId]);

  useEffect(() => {
    if ((!waiting.has(stage) && !watchingAuthorization) || pending) return;
    let active = true;
    let inFlight = false;
    let checks = 0;
    const timer = window.setInterval(async () => {
      if (inFlight || document.visibilityState === 'hidden') return;
      if (++checks >= 6) window.clearInterval(timer);
      inFlight = true;
      try {
        const result = await readUpgradeStatus(brandId);
        if (active && !running.current) {
          setAvailable(result.available);
          setUpgrade(result.upgrade);
          if (result.upgrade?.stage !== 'checkout') setCheckoutUrl('');
          if (watchingAuthorization && result.upgrade?.stage !== 'authorize') setMessage('');
        }
      } catch { /* Check status remains available after the polling window. */ }
      finally { inFlight = false; }
    }, watchingAuthorization ? 5000 : 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [brandId, pending, stage, watchingAuthorization]);

  useEffect(() => {
    setDraft(null);
    setAccepted(false);
  }, [targetPlan?.id]);

  async function run(label, work, expectedStageChangeFrom) {
    if (running.current) return;
    running.current = true;
    setPending(label);
    setMessage('');
    try { await work(); }
    catch (error) {
      if (alive.current) setMessage(error.message);
      try {
        const result = await readUpgradeStatus(brandId);
        if (alive.current) {
          setStatusUnavailable(false);
          setAvailable(result.available);
          setUpgrade(result.upgrade);
          if (result.upgrade?.stage !== 'checkout') setCheckoutUrl('');
          if (expectedStageChangeFrom && result.upgrade?.quote.id === expectedStageChangeFrom &&
              result.upgrade.stage !== 'authorize') setMessage('');
        }
      } catch { /* Preserve the last verified view. */ }
    } finally {
      running.current = false;
      if (alive.current) setPending('');
    }
  }

  function requestQuote() {
    setDraft(null);
    setAccepted(false);
    return run('Calculating the exact upgrade total…', async () => {
      const result = await requestWithDeadline(signal => api.paidUpgradeQuote(brandId, targetPlan.id, { signal }), 15_000);
      if (alive.current) setDraft({ ...result, targetId: targetPlan.id });
    });
  }

  function sendAction(quoteId, operation, terms) {
    // An HTTP timeout doesn't cancel server-side reconciliation. Recover
    // through a fresh status read without repeating consent or creating a link.
    return requestWithDeadline(signal => api.paidUpgradeAction(brandId, quoteId, operation, terms, { signal }), 15_000);
  }

  function reloadStatus() {
    return run('Loading upgrade status…', async () => {
      const result = await readUpgradeStatus(brandId);
      if (!alive.current) return;
      setAvailable(result.available);
      setUpgrade(result.upgrade);
      setStatusUnavailable(false);
    });
  }

  function checkStatus(quoteId, operation = 'refresh', afterAuthorization = false) {
    return run(operation === 'cancel' ? 'Asking Razorpay to close the upgrade…' : 'Checking with Razorpay…', async () => {
      const result = await sendAction(quoteId, operation);
      if (!alive.current) return;
      setUpgrade(result.upgrade);
      if (result.upgrade.stage !== 'checkout' || operation === 'cancel') setCheckoutUrl('');
      setConfirmCancel(false);
    }, afterAuthorization ? quoteId : undefined);
  }

  function deadlinePassed(value) {
    if (Date.now() < Date.parse(value)) return false;
    setClockTick(tick => tick + 1);
    return true;
  }

  function startAuthorization(quote) {
    if (deadlinePassed(quote.expiresAt)) return;
    const scope = checkoutLifecycle.current;
    return run('Preparing secure AutoPay authorization…', async () => {
      const result = await sendAction(quote.id, 'confirm', consent(quote, quote.consentVersion));
      if (!scope.active) return;
      setUpgrade(result.upgrade);
      setDraft(null);
      setPaymentAccepted(false);
      if (!result.authorization) return;
      await loadCheckout();
      if (!scope.active) return;
      if (deadlinePassed(quote.expiresAt)) return;
      const checkout = scope.prepare({
        key: result.authorization.keyId, subscription_id: result.authorization.providerSubscriptionId,
        name: 'Teviq',
        description: 'Authorize the new monthly plan from the original renewal date',
        handler: () => {
          setModalOpen(false);
          setAuthorizationCheck(quote.id);
          void checkStatus(quote.id, 'refresh', true);
        },
        modal: { ondismiss: () => {
          setModalOpen(false);
          setAuthorizationCheck(quote.id);
          setMessage('AutoPay window closed. Continue authorization or check its status.');
        } }
      });
      setModalOpen(true);
      try { checkout.open(); }
      catch (error) { setModalOpen(false); throw error; }
    });
  }

  function preparePayment(quote) {
    if (deadlinePassed(stage === 'checkout' ? upgrade.paymentExpiresAt : quote.expiresAt)) return;
    return run('Preparing your exact Razorpay payment…', async () => {
      const result = await sendAction(quote.id, 'payment', consent(quote, quote.paymentConsentVersion));
      if (!alive.current) return;
      setUpgrade(result.upgrade);
      setCheckoutUrl(result.checkoutUrl || '');
    });
  }

  const busy = Boolean(pending) || modalOpen;
  const terminal = !stage || stage === 'closed' || stage === 'applied';
  const canSelect = Boolean(available && targetPlan && terminal &&
    (stage !== 'applied' || upgrade.quote.targetPlanId !== targetPlan.id));
  if (!upgrade && !canSelect && !pending && !message && !statusUnavailable) return null;
  return <section className="space-y-4 rounded-3xl border border-line bg-panel p-6 text-sm text-ink" aria-label="Paid plan upgrade" aria-busy={Boolean(pending)}>
    <h2 className="text-xl font-semibold">Upgrade plan <span className="text-sm font-normal text-muted">Test mode</span></h2>
    {pending ? <p role="status" className="flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />{pending}</p> : null}
    {message ? <p role="status" className="rounded-xl border border-line p-3">{message}</p> : null}
    {statusUnavailable && <div className="space-y-2">
      <p role="status">Upgrade status is temporarily unavailable.</p>
      <button type="button" className={button} disabled={busy} onClick={reloadStatus}>Retry loading upgrade status</button>
    </div>}
    {upgrade && <>
      <div role="status"><h3 className="font-semibold">{statusCopy[stage][0]}</h3><p className="text-muted">{statusCopy[stage][1]}</p></div>
      {!terminal && <QuoteSummary quote={upgrade.quote} paymentExpiresAt={upgrade.paymentExpiresAt} />}
      {stage === 'applied' && <dl className="grid gap-3 sm:grid-cols-2">
        <div><dt className="text-muted">Verified upgrade payment</dt><dd>{money(upgrade.quote.totalPaise)} for {upgrade.quote.targetPlan}</dd></div>
        <div><dt className="text-muted">Included credits added</dt><dd>{formatCreditUnits(BigInt(upgrade.quote.includedTokenIncrement))}</dd></div>
        <div><dt className="text-muted">Renewal agreed at upgrade</dt><dd>{money(upgrade.quote.nextMonthlyPaise)} on {date(upgrade.quote.renewalAt)}</dd></div>
      </dl>}
      {(stage === 'authorize' || stage === 'payment') && <p>
        Authorize AutoPay and prepare the one-time payment by <strong>{date(upgrade.quote.expiresAt)}</strong>.
      </p>}
      {stage === 'authorize' && <button type="button" className={primary} disabled={busy} onClick={() => startAuthorization(upgrade.quote)}>Continue AutoPay authorization</button>}
      {stage === 'payment' && <>
        <label className="flex items-start gap-2"><input type="checkbox" checked={paymentAccepted} onChange={event => setPaymentAccepted(event.target.checked)} />I agree to pay {money(upgrade.quote.totalPaise)} once for this upgrade.</label>
        <button type="button" className={primary} disabled={busy || !paymentAccepted} onClick={() => preparePayment(upgrade.quote)}>Prepare Razorpay payment</button>
      </>}
      {stage === 'checkout' && (checkoutUrl && !busy
        ? <a className={primary + ' inline-block'} target="_blank" rel="noopener noreferrer" href={checkoutUrl} onClick={event => {
          if (deadlinePassed(upgrade.paymentExpiresAt)) event.preventDefault();
        }}>Open Razorpay in a new tab</a>
        : <button type="button" className={primary} disabled={busy} onClick={() => preparePayment(upgrade.quote)}>Recover Razorpay payment link</button>)}
      {!terminal && <div className="flex flex-wrap gap-3">
        <button type="button" className={button} disabled={busy} onClick={() => checkStatus(upgrade.quote.id)}>Check upgrade status</button>
        {cancellable.has(stage) && !confirmCancel && <button type="button" className={button} disabled={busy} onClick={() => setConfirmCancel(true)}>Cancel upgrade</button>}
      </div>}
      {!terminal && cancellable.has(stage) && confirmCancel && <div className="space-y-3 rounded-xl border border-line p-4">
        <p>Teviq will check the Razorpay payment before closing the upgrade. If a payment was captured, the payment needs review.</p>
        <div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={busy} onClick={() => checkStatus(upgrade.quote.id, 'cancel')}>Confirm upgrade cancellation</button>
          <button type="button" className={button} disabled={busy} onClick={() => setConfirmCancel(false)}>Keep upgrade</button></div>
      </div>}
    </>}
    {canSelect && !selectedDraft && <button type="button" className={primary} disabled={busy} onClick={requestQuote}>Get exact quote for {targetPlan.name}</button>}
    {canSelect && selectedDraft && expired && <>
      <p role="status">This quote has expired. Get a fresh quote to review the updated amount and credit allowance.</p>
      <button type="button" className={primary} disabled={busy} onClick={requestQuote}>Get fresh quote for {targetPlan.name}</button>
    </>}
    {canSelect && selectedDraft && !expired && <>
      <QuoteSummary quote={selectedDraft.quote} usage={selectedDraft.usage} />
      <p className="text-muted">Authorize AutoPay and prepare the one-time payment by {date(selectedDraft.quote.expiresAt)}. Your existing renewal is paused during setup. Razorpay may show a separate authorization amount.</p>
      <label className="flex items-start gap-2"><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} />I agree to set up the displayed monthly AutoPay. I will confirm the one-time upgrade payment separately.</label>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={primary} disabled={busy || !accepted} onClick={() => startAuthorization(selectedDraft.quote)}>Continue to AutoPay</button>
        <button type="button" className={button} disabled={busy} onClick={() => { setDraft(null); setAccepted(false); }}>Back</button>
      </div>
    </>}
  </section>;
}
