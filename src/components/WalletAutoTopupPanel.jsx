import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { loadCheckout } from '../lib/razorpayCheckout';

const fields = [
  ['threshold', 'Low-balance threshold (₹)'],
  ['recharge', 'Recharge amount before tax (₹)'],
  ['cycleCap', 'Auto Top-up cap per billing cycle (₹)']
];
const inputClass = 'block w-full rounded-xl border border-line bg-panel px-3 py-2';
const secondary = 'rounded-xl border border-line px-4 py-2 font-medium disabled:opacity-50';
const primary = 'rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50';
const messages = {
  awaiting_authorization: 'Open Razorpay to authorize the UPI mandate, then check its status here.',
  authorization_pending: 'Razorpay is still confirming the mandate. Check again before starting another setup.',
  authorized: 'The UPI mandate is verified. Automatic debits are disabled in this preview.',
  creation_unconfirmed: 'We’re checking whether Razorpay created the link. Check status before starting another setup.',
  disabled: 'Auto Top-up is off.',
  expired: 'This authorization has expired.',
  cancelled: 'Razorpay closed this registration.',
  paused: 'This mandate is paused in Razorpay.',
  rejected: 'Razorpay did not approve this mandate.',
  cancellation_initiated: 'Razorpay is processing cancellation.',
  checkout_closed: 'This setup is closed. Check its status before continuing.',
  review_required: 'A registration payment needs review. Auto Top-up cannot activate from this payment.',
  late_revocation_pending: 'Razorpay received the registration after setup closed. Auto Top-up is off while we verify that the mandate is closed.',
  registration_refunded: 'Razorpay refunded the registration payment. Auto Top-up is unavailable on this setup.'
};
const errors = {
  wallet_mandate_unavailable: 'Auto Top-up setup is paused or temporarily unavailable.',
  wallet_mandate_quote_changed: 'The recharge terms changed. Review the current total and give fresh consent.',
  wallet_mandate_paid_cycle_required: 'Auto Top-up setup requires a verified paid subscription.',
  wallet_mandate_consent_already_open: 'An earlier setup is open. Check its status before trying again.',
  wallet_mandate_earlier_registration_unresolved: 'An earlier Razorpay link is still within its checkout window. Wait for it to expire.',
  wallet_mandate_earlier_standard_checkout_unresolved: 'An earlier Razorpay checkout still needs to be resolved. Contact Teviq support before starting a new setup.',
  wallet_mandate_earlier_mandate_revocation_unconfirmed: 'Cancellation of the previous UPI mandate still needs confirmation. Check its status before starting a new setup.',
  wallet_mandate_provider_evidence_mismatch: 'Razorpay has not confirmed the exact mandate details. Check again before using Auto Top-up.',
  wallet_mandate_disabled: 'This setup was turned off. Refresh its status.'
};
const cancellationMessages = {
  confirmed: 'Razorpay confirmed the UPI mandate was cancelled.',
  pending: 'Razorpay is still processing mandate cancellation.',
  unconfirmed: 'Mandate cancellation has yet to be confirmed by Razorpay.'
};

function paise(input) {
  const value = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter amounts in rupees with up to two decimal places.');
  const [whole, decimals = ''] = value.split('.');
  const integer = BigInt(whole) * 100n + BigInt(decimals.padEnd(2, '0'));
  if (integer > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Enter a smaller amount.');
  return Number(integer);
}

function money(value) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value / 100);
}

function date(value) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) + ' IST';
}

function validCheckout(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://rzp.io' && !url.username && !url.password && /^\/(?:i|rzp)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ? url.href : '';
  } catch { return ''; }
}

export function WalletAutoTopupPanel({ brandId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [amounts, setAmounts] = useState({ threshold: '100', recharge: '500', cycleCap: '2000' });
  const [contact, setContact] = useState({ name: '', email: '', contact: '' });
  const [review, setReview] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [, setDeadlineTick] = useState(0);
  const createId = useRef(null);
  const openedCheckout = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 12000);
    api.walletAutoTopupCurrent(brandId, { signal: controller.signal })
      .then(data => { if (active) setSnapshot(data); })
      .catch(issue => {
        const hidden = issue.status === 403 || issue.status === 404 || (issue.status === 503 && !issue.data?.error);
        if (active && !hidden) setError('Auto Top-up status could not be loaded.');
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [brandId]);

  const saved = snapshot?.consent;
  const progress = view?.consentId ? view : saved;
  const checkout = progress?.checkoutExpiresAt;
  const status = progress?.status || 'off';
  const expiredCheckout = checkout && Date.parse(checkout) <= Date.now();
  const mandateExpired = progress?.verifiedExpiresAt && Date.parse(progress.verifiedExpiresAt) <= Date.now();
  const hasPriorCheckout = ['earlier_standard_checkout_unresolved', 'earlier_registration_unresolved'].includes(snapshot?.setupBlock);
  const hasPriorMandate = snapshot?.setupBlock === 'earlier_mandate_revocation_unconfirmed';
  const canCheckClosure = hasPriorCheckout && status === 'disabled' && progress?.registrationCheckout === 'unconfirmed';
  const coolingDown = !hasPriorCheckout && status === 'disabled' && progress?.verifiedExpiresAt == null &&
    progress?.registrationCheckout !== 'closed' && checkout && !expiredCheckout;
  const canStart = snapshot?.canRegister && !coolingDown && !snapshot.pendingDebit && !modalOpen &&
    ['off', 'disabled'].includes(status);
  const checkoutPaused = progress?.checkoutPaused ?? snapshot?.enrollmentPaused;
  const canAuthorize = status === 'awaiting_authorization' && !expiredCheckout && !checkoutPaused;
  const canOpenStandard = canAuthorize && progress?.checkoutKind === 'standard_checkout';
  const link = canAuthorize ? validCheckout(progress?.checkoutUrl) : '';

  useEffect(() => {
    if (!checkout) return;
    const remaining = Date.parse(checkout) - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => setDeadlineTick(value => value + 1), remaining);
    return () => clearTimeout(timer);
  }, [checkout]);

  function run(label, operation) {
    if (busy) return;
    setError('');
    setBusy(label);
    return operation().catch(async issue => {
      setError(errors[issue.data?.error] || (issue.status || issue.name === 'TimeoutError'
        ? 'We couldn’t confirm the update. Check the status and try again.'
        : issue.message));
      if (issue.data?.error === 'wallet_mandate_quote_changed') {
        setReview(null);
        setAccepted(false);
        createId.current = null;
      }
      if (issue.data?.error === 'wallet_mandate_earlier_mandate_revocation_unconfirmed') {
        setEditing(false);
        setReview(null);
        setAccepted(false);
        setContact({ name: '', email: '', contact: '' });
        createId.current = null;
        setView(null);
        setSnapshot(previous => ({ ...previous, canRegister: false, setupBlock: 'earlier_mandate_revocation_unconfirmed' }));
        try {
          setSnapshot(await api.walletAutoTopupCurrent(brandId, { signal: AbortSignal.timeout(12000) }));
        } catch {
          // Leave setup blocked until eligibility can be checked again.
        }
      }
    }).finally(() => setBusy(''));
  }

  function readCurrent() {
    return run('status', async () => {
      const data = await api.walletAutoTopupCurrent(brandId, { signal: AbortSignal.timeout(12000) });
      setSnapshot(data);
      setView(null);
      if (data.consent) {
        setEditing(false);
        setReview(null);
        setAccepted(false);
        setContact({ name: '', email: '', contact: '' });
      }
    });
  }

  function checkAuthorization() {
    if (!progress?.consentId) return;
    return run('status', async () => {
      const next = await api.walletAutoTopupAction(brandId, progress.consentId, 'refresh', { signal: AbortSignal.timeout(40000) });
      setView({ ...saved, ...progress, checkoutUrl: undefined, ...next });
      if (hasPriorCheckout || hasPriorMandate || next.status === 'disabled') {
        const current = await api.walletAutoTopupCurrent(brandId, { signal: AbortSignal.timeout(12000) });
        setSnapshot(current);
        if (current.consent?.consentId !== progress.consentId) setView(null);
      }
    });
  }

  function openStandard() {
    if (!canOpenStandard || modalOpen) return;
    return run('checkout', async () => {
      await loadCheckout();
      const next = await api.walletAutoTopupAction(brandId, progress.consentId, 'checkout', { signal: AbortSignal.timeout(40000) });
      setView({ ...progress, ...next, standardCheckout: undefined });
      if (!next.standardCheckout) return;
      const { keyId, orderId, customerId } = next.standardCheckout;
      if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !/^order_[A-Za-z0-9]+$/.test(orderId) || !/^cust_[A-Za-z0-9]+$/.test(customerId)) {
        throw new Error('Razorpay test checkout details could not be verified.');
      }
      const checkout = new window.Razorpay({
        key: keyId, order_id: orderId, customer_id: customerId, recurring: '1', name: 'Teviq',
        handler: () => { setModalOpen(false); void checkAuthorization(); },
        modal: { ondismiss: () => { setModalOpen(false); void checkAuthorization(); } }
      });
      setModalOpen(true);
      try { checkout.open(); } catch (issue) { setModalOpen(false); throw issue; }
    });
  }

  useEffect(() => {
    function returned() {
      if (!openedCheckout.current || busy) return;
      openedCheckout.current = false;
      checkAuthorization();
    }
    window.addEventListener('focus', returned);
    return () => window.removeEventListener('focus', returned);
  });

  function getQuote(event) {
    event.preventDefault();
    return run('quote', async () => {
      const thresholdPaise = paise(amounts.threshold);
      const rechargePaise = paise(amounts.recharge);
      const cycleCapPaise = paise(amounts.cycleCap);
      if (rechargePaise < 10000) throw new Error('Enter a recharge amount of at least ₹100.');
      const { quote } = await api.walletAutoTopupQuote(brandId, rechargePaise, { signal: AbortSignal.timeout(12000) });
      if (cycleCapPaise < quote.totalPaise) throw new Error('The cycle cap must cover at least one recharge, including tax.');
      setReview({ ...quote, thresholdPaise, cycleCapPaise });
      setAccepted(false);
      createId.current = null;
    });
  }

  function submitRegistration(event) {
    event.preventDefault();
    if (!review || !accepted) return;
    return run('create', async () => {
      const consentId = createId.current ||= crypto.randomUUID();
      const next = await api.createWalletAutoTopup(brandId, {
        consentId, ...contact, netPaise: review.netPaise, thresholdPaise: review.thresholdPaise, cycleCapPaise: review.cycleCapPaise,
        expectedTotalPaise: review.totalPaise, expectedTaxBps: review.taxBps, taxPolicyVersion: review.taxPolicyVersion,
        consentVersion: review.consentVersion, registrationAmountPaise: review.registrationAmountPaise
      }, { signal: AbortSignal.timeout(25000) });
      setView({
        consentId, thresholdPaise: review.thresholdPaise, netPaise: review.netPaise,
        totalPaise: review.totalPaise, cycleCapPaise: review.cycleCapPaise, ...next
      });
      setEditing(false);
      setReview(null);
      setAccepted(false);
      setContact({ name: '', email: '', contact: '' });
    });
  }

  function disable() {
    return run('disable', async () => {
      const next = await api.walletAutoTopupAction(brandId, progress.consentId, 'disable', { signal: AbortSignal.timeout(40000) });
      setView({ ...progress, status: 'disabled', checkoutUrl: undefined, ...next });
      setConfirmDisable(false);
      setSnapshot(previous => ({ ...previous, canRegister: false }));
      setSnapshot(await api.walletAutoTopupCurrent(brandId, { signal: AbortSignal.timeout(12000) }));
    });
  }

  const waitingForStatus = loadingStatus || (!snapshot && busy === 'status');
  if (!snapshot && !error && !waitingForStatus) return null;
  return <section className="mt-5 rounded-2xl border border-line p-4 sm:p-5" aria-label="Auto Top-up">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-semibold">Auto Top-up <span className="ml-2 text-sm font-normal text-muted">Test mode</span></h3>
        <p className="mt-1 text-muted">Authorize a separate UPI mandate for wallet recharges.</p>
      </div>
      {canStart && !editing && <button type="button" className={primary} onClick={() => setEditing(true)} disabled={!!busy}>Set up Auto Top-up</button>}
    </div>

    {waitingForStatus && <p role="status" className="mt-4 flex items-center gap-3 text-muted">
      <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
      Checking Auto Top-up status…
    </p>}
    {snapshot && !editing && <div className="mt-4 space-y-3">
      {progress?.consentId && <dl className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-panel p-3 sm:grid-cols-3">
        <div><dt className="text-sm text-muted">Low-balance threshold</dt><dd className="font-medium">{money(progress.thresholdPaise)}</dd></div>
        <div><dt className="text-sm text-muted">Recharge including tax</dt><dd className="font-medium">{money(progress.totalPaise)}</dd></div>
        <div><dt className="text-sm text-muted">Auto Top-up cycle cap</dt><dd className="font-medium">{money(progress.cycleCapPaise)}</dd></div>
      </dl>}
      {status !== 'off' && <p role="status" aria-live="polite">{expiredCheckout && status === 'awaiting_authorization'
        ? 'The checkout link has expired. Check status to verify whether authorization finished.'
        : checkoutPaused && status === 'awaiting_authorization'
          ? 'Checkout is paused. You can check authorization or turn off Auto Top-up.'
          : messages[status] || 'Check the current Razorpay mandate status.'}</p>}
      {status === 'authorized' && progress.verifiedExpiresAt && <p className="text-muted">Mandate valid until {date(progress.verifiedExpiresAt)}.</p>}
      {hasPriorMandate && ['disabled', 'off'].includes(status) && !['pending','unconfirmed'].includes(progress?.mandateCancellation) &&
        <div className="space-y-2">
          <p className="text-muted">Cancellation of an earlier UPI mandate still needs confirmation.</p>
          <button type="button" className={secondary} disabled={!!busy} onClick={readCurrent}>
            {busy === 'status' ? 'Checking setup…' : 'Refresh setup eligibility'}
          </button>
        </div>}
      {progress?.lateMandateClosed && !hasPriorCheckout && snapshot.canRegister && <p className="text-muted">Razorpay confirmed the previous mandate is closed. You can start a new setup.</p>}
      {hasPriorCheckout && ['disabled', 'off'].includes(status) && <div className="space-y-2">
        <p role="status" className="text-muted">Razorpay still needs to confirm closure of an earlier checkout before you can set up Auto Top-up again.</p>
        {!progress?.mandateCancellation && <button type="button" className={secondary} disabled={!!busy}
          onClick={canCheckClosure ? checkAuthorization : readCurrent}>
          {busy === 'status' ? 'Checking checkout…' : canCheckClosure ? 'Check checkout closure' : 'Refresh setup eligibility'}
        </button>}
      </div>}
      {status === 'disabled' && progress.mandateCancellation && <div className="space-y-2">
        <p role="status" className="text-muted">{mandateExpired && progress.mandateCancellation !== 'confirmed'
          ? 'The previous mandate has expired.' : cancellationMessages[progress.mandateCancellation]}</p>
        {hasPriorMandate && progress.mandateCancellation !== 'confirmed' && <p className="text-muted">
          You can set up Auto Top-up again once Razorpay confirms cancellation or the previous mandate expires.
        </p>}
        {!mandateExpired && progress.mandateCancellation !== 'confirmed' && <button type="button" className={secondary} disabled={!!busy}
          onClick={checkAuthorization}>{busy === 'status' ? 'Checking cancellation…' : 'Check mandate cancellation'}</button>}
      </div>}
      {coolingDown && <p className="text-muted">The earlier checkout expires at {date(checkout)}. Wait for it to expire before setting up a new mandate.</p>}
      {snapshot.enrollmentPaused && status !== 'awaiting_authorization' && <p className="text-muted">New Auto Top-up setup is paused.</p>}
      {!snapshot.canRegister && !snapshot.enrollmentPaused && !hasPriorCheckout && !hasPriorMandate && status === 'off' &&
        <p className="text-muted">Setup is available with a verified paid subscription.</p>}
      {snapshot.pendingDebit && <p className="text-muted">Pending recharge: {money(snapshot.pendingDebit.totalPaise)} · {snapshot.pendingDebit.status === 'review' ? 'Under review' : 'Awaiting confirmation'}</p>}
      {snapshot.lastRecharge && <p className="text-muted">Last captured recharge: {money(snapshot.lastRecharge.totalPaise)} on {date(snapshot.lastRecharge.completedAt)}.</p>}
      {snapshot.lastUncreditedRefund && <p role="status" className="text-muted">
        Razorpay confirmed the {money(snapshot.lastUncreditedRefund.totalPaise)} refund. The recharge closed before wallet credit.
      </p>}
      {link && <a className={primary + ' inline-flex'} href={link} target="_blank" rel="noopener noreferrer"
        onClick={() => { openedCheckout.current = true; }}>Open Razorpay in a new tab</a>}
      {canOpenStandard && <button type="button" className={primary} disabled={!!busy || modalOpen} onClick={openStandard}>
        {busy === 'checkout' ? 'Opening Razorpay…' : 'Authorize in Razorpay'}
      </button>}
      {progress?.consentId && status !== 'disabled' && <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} disabled={!!busy || modalOpen} onClick={checkAuthorization}>
          {status === 'late_revocation_pending' ? (busy === 'status' ? 'Checking mandate closure…' : 'Check mandate closure')
            : (busy === 'status' ? 'Checking authorization…' : 'Check authorization')}
        </button>
        {!confirmDisable && status !== 'late_revocation_pending' && <button type="button" className={secondary} disabled={!!busy || modalOpen} onClick={() => setConfirmDisable(true)}>Turn off Auto Top-up</button>}
      </div>}
      {confirmDisable && <div className="rounded-xl border border-line p-3">
        <p>Existing prepaid credit stays available. A submitted debit may still finish.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={!!busy} onClick={disable}>{busy === 'disable' ? 'Turning off…' : 'Confirm turn off'}</button>
          <button type="button" className={secondary} disabled={!!busy} onClick={() => setConfirmDisable(false)}>Keep Auto Top-up</button>
        </div>
      </div>}
    </div>}

    {editing && <div className="mt-4">
      {!review ? <form onSubmit={getQuote} className="space-y-3">
        <fieldset disabled={!!busy} className="grid gap-3 sm:grid-cols-3">
          {fields.map(([key,label]) => <label key={key} className="space-y-1 font-medium">{label}
            <input inputMode="decimal" required value={amounts[key]} className={inputClass}
              onChange={event => setAmounts({ ...amounts, [key]: event.target.value })} />
          </label>)}
        </fieldset>
        <p className="text-sm text-muted">This cap covers automatic recharges, including tax. Your additional AI spending caps are separate.</p>
        <button type="submit" className={primary} disabled={!!busy}>{busy === 'quote' ? 'Getting total…' : 'Review mandate'}</button>
      </form> : <form onSubmit={submitRegistration} className="space-y-4">
        <h4 className="font-semibold">Review your UPI mandate</h4>
        <dl className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-panel p-3 sm:grid-cols-3">
          <div><dt className="text-sm text-muted">Threshold</dt><dd className="font-medium">{money(review.thresholdPaise)}</dd></div>
          <div><dt className="text-sm text-muted">Total per recharge</dt><dd className="font-medium">{money(review.totalPaise)}</dd>
            <dd className="text-sm text-muted">{money(review.netPaise)} credit + {money(review.taxPaise)} tax</dd></div>
          <div><dt className="text-sm text-muted">Auto Top-up cycle cap</dt><dd className="font-medium">{money(review.cycleCapPaise)}</dd></div>
        </dl>
        <p className="text-sm text-muted">Razorpay Test Mode shows a {money(review.registrationAmountPaise)} authorization. The mandate lasts up to {review.mandateDurationDays} days.</p>
        <fieldset disabled={!!busy} className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-2 font-medium">Contact details for Razorpay</legend>
          <label className="space-y-1">Name<input autoComplete="name" maxLength={80} required className={inputClass} value={contact.name}
            onChange={event => setContact({ ...contact, name: event.target.value })} /></label>
          <label className="space-y-1">Email<input type="email" autoComplete="email" maxLength={254} required className={inputClass}
            value={contact.email} onChange={event => setContact({ ...contact, email: event.target.value })} /></label>
          <label className="space-y-1">Indian mobile number<input type="tel" autoComplete="tel-national" pattern="[6-9][0-9]{9}" inputMode="numeric"
            maxLength={10} required className={inputClass} value={contact.contact} onChange={event => setContact({ ...contact, contact: event.target.value })} /></label>
        </fieldset>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" disabled={!!busy} checked={accepted} onChange={event => setAccepted(event.target.checked)} />
          <span>I authorize Razorpay to register a UPI mandate for Teviq wallet recharges up to {money(review.totalPaise)} each, within my {money(review.cycleCapPaise)} cycle cap.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primary} disabled={!accepted || !!busy}>{busy === 'create' ? 'Preparing Razorpay…' : 'Create Razorpay authorization link'}</button>
          <button type="button" className={secondary} disabled={!!busy} onClick={() => { setReview(null); setAccepted(false); }}>Edit amounts</button>
        </div>
      </form>}
      <button type="button" className="mt-3 text-sm font-medium text-muted underline" disabled={!!busy}
        onClick={() => { setEditing(false); setReview(null); setAccepted(false); setContact({ name: '', email: '', contact: '' }); }}>Close setup</button>
    </div>}
    {error && <div className="mt-3 space-y-2">
      <p role="alert" className="text-rose-700 dark:text-rose-300">{error}</p>
      <button type="button" className={secondary} disabled={!!busy} onClick={readCurrent}>
        {busy === 'status' ? 'Checking status…' : snapshot ? 'Check setup status' : 'Retry status check'}
      </button>
    </div>}
  </section>;
}
