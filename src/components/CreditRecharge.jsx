import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { estimateConversations, formatRupees } from '../lib/creditPresentation';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const secondary = 'rounded-xl border border-line px-4 py-2 font-semibold disabled:opacity-50';
const primary = 'rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50';
const verificationPending = 'Payment verification is still pending. Check again before paying.';

function verifiedCheckout({ recharge, keyId }) {
  return recharge?.status === 'order_created' && recharge.id && recharge.priceVersion &&
    Number.isSafeInteger(recharge.credits) && recharge.credits > 0 &&
    Number.isSafeInteger(recharge.netPaise) && recharge.netPaise > 0 &&
    Number.isSafeInteger(recharge.taxPaise) && recharge.taxPaise >= 0 &&
    Number.isSafeInteger(recharge.totalPaise) && recharge.netPaise + recharge.taxPaise === recharge.totalPaise &&
    recharge.currency === 'INR' && /^rzp_test_[a-zA-Z0-9]+$/.test(keyId || '') &&
    /^order_[a-zA-Z0-9]+$/.test(recharge.orderId || '');
}

function RechargeTotal({ credits, netMinor, taxMinor, totalMinor, averageCredits }) {
  const estimate = estimateConversations(String(credits), averageCredits);
  return <div>
    <p className="font-semibold">{credits.toLocaleString('en-IN')} credits</p>
    <p className="mt-1 text-sm">{formatRupees(netMinor)} subtotal + {formatRupees(taxMinor)} tax · <strong>{formatRupees(totalMinor)} total</strong></p>
    {estimate && <p className="mt-1 text-sm text-muted">{estimate} · {averageCredits
      ? 'based on usage in the selected period' : 'depends on conversation length and complexity'}</p>}
  </div>;
}

export function CreditRecharge({ brandId, available, pendingRechargeId, averageCredits, onUpdate, onOwnerAccessDenied }) {
  const lifecycle = useCheckoutLifecycle(brandId);
  const heading = useRef(null);
  const paymentCheck = useRef(null);
  const [offer, setOffer] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [quote, setQuote] = useState(null);
  const [createdId, setCreatedId] = useState(null);
  const [pendingReview, setPendingReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pendingId = createdId || pendingRechargeId;
  const current = useRef({ available, pendingId });

  useEffect(() => {
    if (window.location.hash === '#credit-recharge') heading.current?.focus();
  }, []);

  useEffect(() => () => paymentCheck.current?.abort(), []);

  useLayoutEffect(() => {
    current.current = { available, pendingId };
    if (available === false) {
      lifecycle.current.checkout?.dispose();
      setQuote(null);
      setPendingReview(null);
    }
  }, [available, pendingId, lifecycle]);

  async function chooseCredits() {
    const scope = lifecycle.current;
    setChoosing(true);
    setBusy(true);
    setNotice('Loading recharge options…');
    try {
      const { recharge } = await api.creditOffer();
      if (!scope.active) return;
      if (!recharge.taxConfigured) {
        setNotice('Recharge options are temporarily unavailable.');
        return;
      }
      setOffer(recharge);
      setQuantity(String(recharge.recommendedQuantity));
      setNotice('');
    } catch {
      if (scope.active) setNotice('Could not load recharge options. Try again.');
    } finally {
      if (scope.active) setBusy(false);
    }
  }

  function changeQuantity(value) {
    setQuantity(value);
    setQuote(null);
    setNotice('');
  }

  async function reviewRecharge(event) {
    event.preventDefault();
    const scope = lifecycle.current;
    const credits = Number(quantity);
    if (!/^\d+$/.test(quantity) || !Number.isSafeInteger(credits) || credits < offer.minimumCredits || credits > offer.maximumCredits) {
      setNotice(`Enter a whole quantity between ${offer.minimumCredits} and ${offer.maximumCredits} credits.`);
      return;
    }
    setBusy(true);
    setQuote(null);
    setNotice('Checking the total…');
    try {
      const result = await api.creditRechargeQuote(credits);
      if (!scope.active) return;
      if (result.credits !== credits) {
        setNotice('The quote is unavailable. Refresh the options and try again.');
        return;
      }
      setQuote(result);
      setNotice('');
    } catch {
      if (scope.active) setNotice('Could not calculate the total. Try again.');
    } finally {
      if (scope.active) setBusy(false);
    }
  }

  async function checkPayment(id) {
    const scope = lifecycle.current;
    if (!scope.active || paymentCheck.current) return;
    const check = startWorkspaceAccessCheck(() => {
      paymentCheck.current = null;
      if (!scope.active) return;
      setNotice(verificationPending);
      setBusy(false);
    });
    paymentCheck.current = check;
    setPendingReview(null);
    setBusy(true);
    setNotice('Verifying payment…');
    try {
      const response = await api.walletRechargeStatus(brandId, id, { signal: check.signal });
      if (!scope.active || check.signal.aborted) return;
      const { recharge } = response ?? {};
      if (recharge?.id !== id) {
        setNotice('Could not verify this recharge. Check its status again before paying.');
        return;
      }
      if (recharge.refundedAt || recharge.status === 'paid') {
        setCreatedId(null);
        setChoosing(false);
        setOffer(null);
        setQuote(null);
        setNotice(recharge.refundedAt ? 'Refund verified.' : 'Payment verified. Recharge recorded.');
        onUpdate();
      } else {
        setNotice('Payment is awaiting confirmation. If an attempt failed, review the pending recharge to continue.');
      }
    } catch (error) {
      if (!scope.active || check.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied?.();
      setNotice(verificationPending);
    } finally {
      check.finish();
      if (paymentCheck.current === check) {
        paymentCheck.current = null;
        if (scope.active) setBusy(false);
      }
    }
  }

  function launchCheckout(scope, { recharge, keyId }) {
    setNotice('Complete the payment in Razorpay to add credits.');
    scope.prepare({
      key: keyId, order_id: recharge.orderId, amount: recharge.totalPaise, currency: recharge.currency,
      name: 'Teviq', description: 'AI credit recharge · test mode',
      handler: () => { void checkPayment(recharge.id); },
      modal: { ondismiss: () => setNotice('Checkout closed. Review the pending recharge or check payment status.') }
    }).open();
  }

  async function resumeCheckout(open) {
    const scope = lifecycle.current;
    const stillEligible = () => scope.active && current.current.available && current.current.pendingId === pendingId;
    if (!stillEligible() || busy || scope.checkout || !pendingId) return;
    setBusy(true);
    setNotice(open ? 'Preparing secure checkout…' : 'Checking the pending recharge…');
    try {
      if (open) await loadCheckout();
      if (!stillEligible()) return;
      const checkout = await api.creditRechargeCheckout(brandId, pendingId);
      if (!stillEligible()) return;
      if (!verifiedCheckout(checkout) || checkout.recharge.id !== pendingId) throw new Error('invalid_checkout');
      const { recharge, keyId } = checkout;
      if (!open) {
        setPendingReview(checkout);
        setNotice('');
        return;
      }
      const reviewedFields = ['id', 'orderId', 'credits', 'priceVersion', 'netPaise', 'taxPaise', 'totalPaise', 'currency'];
      if (pendingReview?.keyId !== keyId ||
          reviewedFields.some(field => pendingReview.recharge[field] !== recharge[field])) {
        setPendingReview(null);
        setNotice('Recharge details changed. Review the pending recharge before paying.');
        return;
      }
      setPendingReview(null);
      launchCheckout(scope, checkout);
    } catch {
      if (!stillEligible()) return;
      setPendingReview(null);
      setNotice('Checkout is unavailable for this recharge. Check payment status before trying again.');
    } finally {
      if (scope.active) setBusy(false);
    }
  }

  async function openCheckout() {
    const scope = lifecycle.current;
    if (!available || !quote || pendingId || busy || scope.checkout) return;
    setBusy(true);
    setNotice('Preparing secure checkout…');
    try {
      await loadCheckout();
      if (!scope.active || !current.current.available || current.current.pendingId) return;
      const checkout = await api.createCreditRecharge(brandId, quote);
      if (!scope.active) return;
      const { recharge } = checkout;
      setCreatedId(recharge?.id ?? null);
      setQuote(null);
      if (!current.current.available) return;
      if (!verifiedCheckout(checkout) || recharge.credits !== quote.credits || recharge.priceVersion !== quote.priceVersion ||
          recharge.netPaise !== quote.netMinor || recharge.taxPaise !== quote.taxMinor ||
          recharge.totalPaise !== quote.totalMinor || recharge.currency !== quote.currency) {
        setNotice('Checkout details could not be verified. Check the order before paying.');
        return;
      }
      launchCheckout(scope, checkout);
    } catch (error) {
      if (!scope.active) return;
      setQuote(null);
      setNotice(error.data?.code === 'recharge_quote_changed'
        ? 'The price changed. Review the updated total before paying.'
        : 'Checkout could not open. Check for a pending order before trying again.');
      onUpdate();
    } finally {
      if (scope.active) setBusy(false);
    }
  }

  const reviewed = pendingId && pendingReview?.recharge.id === pendingId ? pendingReview.recharge : null;
  return <section id="credit-recharge" aria-labelledby="credit-recharge-heading" className="scroll-mt-4 rounded-2xl border border-line p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id="credit-recharge-heading" ref={heading} tabIndex={-1} className="font-semibold">Recharge credits</h3>
        <p className="mt-1 text-sm text-muted">{pendingId ? 'A recharge is awaiting payment verification.'
          : available === undefined ? 'Checking recharge eligibility…'
          : available ? 'Choose a credit pack or enter a quantity.' : 'Manual recharge is currently unavailable.'}</p>
      </div>
      {pendingId ? <div className="flex flex-wrap gap-2">
        {available && !reviewed && <button type="button" disabled={busy} className={secondary} onClick={() => resumeCheckout(false)}>Review pending recharge</button>}
        <button type="button" disabled={busy} className={secondary} onClick={() => checkPayment(pendingId)}>Check payment status</button>
      </div>
        : available && !offer && <button type="button" disabled={busy} className={primary} onClick={chooseCredits}>
          {choosing ? 'Load recharge options' : 'Choose credits'}
        </button>}
    </div>
    {available && reviewed && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
      <RechargeTotal credits={reviewed.credits} netMinor={reviewed.netPaise} taxMinor={reviewed.taxPaise}
        totalMinor={reviewed.totalPaise} averageCredits={averageCredits} />
      <button type="button" disabled={busy} className={primary} onClick={() => resumeCheckout(true)}>Resume Razorpay test checkout</button>
    </div>}
    {available && offer && !pendingId && <div className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-2" aria-label="Credit packs">
        {offer.packages.map(pack => <button key={pack.credits} type="button" disabled={busy}
          aria-pressed={Number(quantity) === pack.credits} onClick={() => changeQuantity(String(pack.credits))}
          className="rounded-lg border border-line px-3 py-2 text-sm aria-pressed:border-indigo-500 aria-pressed:bg-indigo-500/10 disabled:opacity-50">
          {pack.credits.toLocaleString('en-IN')} · {formatRupees(pack.totalMinor)}
        </button>)}
      </div>
      <form onSubmit={reviewRecharge} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Credit quantity
          <input value={quantity} onChange={event => changeQuantity(event.target.value)} disabled={busy}
            inputMode="numeric" className="mt-1 block w-36 rounded-xl border border-line bg-panel px-3 py-2" />
        </label>
        <button disabled={busy} className={secondary}>Review total</button>
      </form>
      {quote && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
        <RechargeTotal {...quote} averageCredits={averageCredits} />
        <button type="button" disabled={busy} className={primary} onClick={openCheckout}>Continue to Razorpay test checkout</button>
      </div>}
    </div>}
    {notice && <p role="status" className="mt-3 text-sm text-muted">{notice}</p>}
  </section>;
}
