import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { formatRupees } from '../lib/creditPresentation';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';

const secondary = 'rounded-xl border border-line px-4 py-2 font-semibold disabled:opacity-50';
const primary = 'rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50';

export function CreditRecharge({ brandId, available, pendingRechargeId, onUpdate }) {
  const lifecycle = useCheckoutLifecycle(brandId);
  const heading = useRef(null);
  const [offer, setOffer] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [quote, setQuote] = useState(null);
  const [createdId, setCreatedId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const pendingId = createdId || pendingRechargeId;

  useEffect(() => {
    if (window.location.hash === '#credit-recharge') heading.current?.focus();
  }, []);

  useEffect(() => {
    if (available === false) {
      lifecycle.current.checkout?.dispose();
      setQuote(null);
    }
  }, [available, lifecycle]);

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
    setBusy(true);
    setNotice('Verifying payment…');
    try {
      const { recharge } = await api.walletRechargeStatus(brandId, id);
      if (!scope.active) return;
      if (recharge.refundedAt || recharge.status === 'paid') {
        setCreatedId(null);
        setChoosing(false);
        setOffer(null);
        setQuote(null);
        setNotice(recharge.refundedAt ? 'Refund verified.' : 'Payment verified. Recharge recorded.');
        onUpdate();
      } else {
        setNotice('Payment is pending. Check again before starting another recharge.');
      }
    } catch {
      if (scope.active) setNotice('Payment verification is still pending. Check again before paying.');
    } finally {
      if (scope.active) setBusy(false);
    }
  }

  async function openCheckout() {
    const scope = lifecycle.current;
    if (!available || !quote || pendingId) return;
    setBusy(true);
    setNotice('Preparing secure checkout…');
    try {
      await loadCheckout();
      if (!scope.active) return;
      const { recharge, keyId } = await api.createCreditRecharge(brandId, quote);
      if (!scope.active) return;
      setCreatedId(recharge.id);
      setQuote(null);
      if (recharge.credits !== quote.credits || recharge.priceVersion !== quote.priceVersion ||
          recharge.netPaise !== quote.netMinor || recharge.taxPaise !== quote.taxMinor ||
          recharge.totalPaise !== quote.totalMinor || recharge.currency !== quote.currency ||
          !/^rzp_test_[a-zA-Z0-9]+$/.test(keyId || '') || !/^order_[a-zA-Z0-9]+$/.test(recharge.orderId || '')) {
        setNotice('Checkout details could not be verified. Check the order before paying.');
        return;
      }
      setNotice('Complete the payment in Razorpay to add credits.');
      scope.prepare({
        key: keyId, order_id: recharge.orderId, amount: recharge.totalPaise, currency: recharge.currency,
        name: 'Teviq', description: 'AI credit recharge · test mode',
        handler: () => { void checkPayment(recharge.id); },
        modal: { ondismiss: () => setNotice('Checkout closed. Check payment status before starting another recharge.') }
      }).open();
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

  return <section id="credit-recharge" aria-labelledby="credit-recharge-heading" className="scroll-mt-4 rounded-2xl border border-line p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id="credit-recharge-heading" ref={heading} tabIndex={-1} className="font-semibold">Recharge credits</h3>
        <p className="mt-1 text-sm text-muted">{pendingId ? 'A recharge is awaiting payment verification.'
          : available === undefined ? 'Checking recharge eligibility…'
          : available ? 'Choose a credit pack or enter a quantity.' : 'Manual recharge is currently unavailable.'}</p>
      </div>
      {pendingId ? <button type="button" disabled={busy} className={secondary} onClick={() => checkPayment(pendingId)}>Check payment status</button>
        : available && !offer && <button type="button" disabled={busy} className={primary} onClick={chooseCredits}>
          {choosing ? 'Load recharge options' : 'Choose credits'}
        </button>}
    </div>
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
        <p>{quote.credits.toLocaleString('en-IN')} credits {formatRupees(quote.netMinor)} + tax {formatRupees(quote.taxMinor)} · <strong>{formatRupees(quote.totalMinor)} total</strong></p>
        <button type="button" disabled={busy} className={primary} onClick={openCheckout}>Continue to Razorpay test checkout</button>
      </div>}
    </div>}
    {notice && <p role="status" className="mt-3 text-sm text-muted">{notice}</p>}
  </section>;
}
