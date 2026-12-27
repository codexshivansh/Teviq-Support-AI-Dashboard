import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { verifiedInrPrepaidQuote, verifiedInrPrepaidWindow } from '../lib/inrPrepaidCheckout';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';
import { getBillingAttemptId } from '../lib/billingAttemptId';
import { formatMinorCurrency } from '../lib/minorCurrency';

export function InrPrepaidCheckout({ brandId, packageVersion, onOwnerAccessDenied }) {
  const lifecycle = useCheckoutLifecycle(brandId);
  const pending = useRef(null);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => () => pending.current?.abort(), [brandId, packageVersion]);

  async function continueRecharge() {
    const scope = lifecycle.current;
    if (!scope?.active || scope.checkout || pending.current || submitted) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    setBusy(true);
    setNotice('');
    try {
      const id = getBillingAttemptId(`teviq:inr-prepaid:${brandId}:${packageVersion}`);
      if (!quote) {
        const response = await api.quoteInrPrepaidRecharge(brandId, id, packageVersion, signal);
        const reviewedQuote = verifiedInrPrepaidQuote(response, id, packageVersion);
        if (!reviewedQuote || signal.aborted || !scope.active) throw new Error('Quote could not be verified');
        setQuote(reviewedQuote);
        return;
      }
      if (quote.quoteId !== id || Date.parse(quote.expiresAt) <= Date.now()) throw new Error('Quote expired');
      const consent = await api.acceptInrPrepaidQuote(brandId, quote, signal);
      if (consent?.checkoutAvailable !== false || !['accepted', 'already_accepted'].includes(consent?.status)) {
        throw new Error('Quote acceptance unconfirmed');
      }
      const order = await api.prepareInrPrepaidOrder(brandId, id, signal);
      if (order?.checkoutAvailable !== false || !['bound', 'already_bound'].includes(order?.status)) {
        throw new Error('Order setup unconfirmed');
      }
      await loadCheckout();
      if (signal.aborted || !scope.active) throw new Error('Recharge setup timed out');
      const checkout = verifiedInrPrepaidWindow(await api.authorizeInrPrepaidWindow(brandId, id, signal), quote);
      if (!checkout || signal.aborted || !scope.active) throw new Error('Checkout window unconfirmed');

      scope.prepare({
        key: checkout.publicKeyId,
        order_id: checkout.orderId,
        amount: checkout.amountMinor,
        currency: checkout.currency,
        name: 'Teviq',
        description: '1,000 prepaid credits',
        handler() {
          setSubmitted(true);
          setNotice('Razorpay returned a payment result. Credits appear after Teviq verifies and posts the payment.');
        },
        modal: { ondismiss() { setNotice('Checkout closed. Retry the same quote while it is valid.'); } }
      }).open();
    } catch (error) {
      if (!scope.active) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied();
      else setNotice('Recharge could not be confirmed. Retry the same quote or contact support before paying again.');
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
      if (scope.active) setBusy(false);
    }
  }

  return <div className="space-y-2">
    {quote && <p className="text-sm">1,000 prepaid credits. Total {formatMinorCurrency(String(quote.totalMinor), 'INR')}. GST collected ₹0.</p>}
    {!submitted && <button type="button" disabled={busy} onClick={continueRecharge}
      className="rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">
      {busy ? 'Verifying recharge…' : quote ? 'Accept quote and open Test Mode Checkout' : 'Review Test Mode recharge'}
    </button>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </div>;
}
