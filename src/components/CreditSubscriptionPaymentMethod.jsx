import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { formatBillingDate, upcomingDebitLabel } from '../lib/creditPresentation';
import { loadCheckout } from '../lib/razorpayCheckout';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const methods = { card: 'Card', upi: 'UPI AutoPay', emandate: 'Bank eMandate' };
const statuses = {
  setup_required: 'Authorization pending',
  authorized: 'Authorized for the trial',
  active: 'Active',
  payment_due: 'Payment needs attention',
  paused: 'Paused',
  cancellation_pending: 'Cancellation pending',
  cancelled: 'Cancelled',
  ended: 'Ended',
  under_review: 'Under review'
};
const button = 'rounded-xl border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50';

export function CreditSubscriptionPaymentMethod({
  brandId, subscription, needsRecovery, busy, checkoutLifecycle, onCheckoutOpen, onReconcile
}) {
  const [started, setStarted] = useState(false);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState({ status: 'loading' });
  const [checkoutState, setCheckoutState] = useState(null);
  const preparation = useRef(null);
  const methodCheckout = useRef(null);
  const shouldLoad = started || needsRecovery;
  const snapshotKey = [subscription.providerSubscriptionId, subscription.status, subscription.paidUntil,
    subscription.accessStartedAt, subscription.firstChargeAt, subscription.retryRequired,
    subscription.cancelRequested, subscription.cancelled, subscription.reviewRequired,
    subscription.renewalChargeReviewRequired, subscription.subscriptionRefundReviewRequired].join(':');

  useEffect(() => {
    if (!shouldLoad) return;
    const request = startWorkspaceAccessCheck(() => setView({ status: 'failed' }), 30000);
    setView({ status: 'loading' });
    api.creditPaymentMethod(brandId, { signal: request.signal }).then(details => {
      if (!request.signal.aborted) setView({ status: 'ready', details, snapshotKey });
    }).catch(() => {
      if (!request.signal.aborted) setView({ status: 'failed' });
    }).finally(request.finish);
    return () => request.abort();
  }, [brandId, shouldLoad, revision, snapshotKey]);

  useEffect(() => () => {
    preparation.current?.abort();
    methodCheckout.current?.dispose();
  }, []);

  async function changeCard() {
    if (busy || preparation.current || methodCheckout.current) return;
    const scope = checkoutLifecycle.current;
    const request = startWorkspaceAccessCheck(() => {
      preparation.current = null;
      if (!scope.active) return;
      onCheckoutOpen(false);
      setCheckoutState('failed');
    }, 30000);
    preparation.current = request;
    onCheckoutOpen(true);
    setCheckoutState('opening');
    try {
      await loadCheckout();
      if (!scope.active || request.signal.aborted) return;
      const { keyId, subscriptionId } = await api.prepareCreditCardChange(brandId, { signal: request.signal });
      if (!scope.active || request.signal.aborted) return;
      if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) {
        throw new Error('Invalid test checkout scope');
      }
      const checkout = scope.prepare({
        key: keyId,
        subscription_id: subscriptionId,
        subscription_card_change: true,
        name: 'Teviq',
        description: 'Update your subscription card',
        handler: async () => {
          setCheckoutState('checking');
          try { await onReconcile(); }
          finally {
            if (scope.active) {
              setCheckoutState('returned');
              setRevision(value => value + 1);
            }
          }
        },
        modal: { ondismiss: () => setCheckoutState('dismissed') }
      }, () => {
        methodCheckout.current = null;
        if (scope.active) onCheckoutOpen(false);
      });
      methodCheckout.current = checkout;
      checkout.open();
      if (methodCheckout.current === checkout) setCheckoutState('open');
    } catch (error) {
      if (!scope.active || request.signal.aborted) return;
      onCheckoutOpen(false);
      setCheckoutState([401, 403, 409].includes(error.status) ? 'changed' : 'failed');
      setRevision(value => value + 1);
    } finally {
      request.finish();
      if (preparation.current === request) preparation.current = null;
    }
  }

  const details = view.snapshotKey === snapshotKey ? view.details : null;
  const payment = details?.lastPayment;
  const debitLabel = upcomingDebitLabel(details?.nextDebit);
  return <details open={needsRecovery || undefined} className="rounded-2xl border border-line bg-panel p-4 text-ink sm:p-5"
    onToggle={event => { if (event.currentTarget.open) setStarted(true); }}>
    <summary className="cursor-pointer font-semibold">Subscription payment method</summary>
    {shouldLoad && <div className="mt-3 space-y-3 text-sm">
      {view.status === 'loading' && <p role="status" className="text-muted">Checking payment method with Razorpay…</p>}
      {view.status === 'failed' && <p role="alert" className="text-amber-700 dark:text-amber-300">Could not verify your subscription payment method.</p>}
      {details && <>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div><dt className="text-muted">AutoPay status</dt><dd className="font-medium">{statuses[details.status]}</dd></div>
          <div><dt className="text-muted">Current AutoPay method</dt><dd className="font-medium">
            {details.method ? methods[details.method] : 'Details unavailable'}
          </dd></div>
          {debitLabel && <div>
            <dt className="text-muted">{debitLabel}</dt>
            <dd className="font-medium"><time dateTime={details.nextDebit.at}>{formatBillingDate(details.nextDebit.at)}</time></dd>
          </div>}
          {payment && <div className="sm:col-span-2">
            <dt className="text-muted">Last verified payment on this AutoPay</dt>
            <dd className="font-medium">{payment.network || methods[payment.method]}{payment.last4 && ` ending in ${payment.last4}`}</dd>
            <dd className="text-muted">{formatBillingDate(payment.paidAt)}</dd>
          </div>}
        </dl>
        {details.managedByOtherOwner && <p className="text-muted">A previous billing owner authorized this AutoPay. Contact Teviq support for help with the next payment.</p>}
        {details.supportedMethods.length > 0 && <p className="text-muted">
          Subscription methods reported by Razorpay · {details.supportedMethods.map(method => methods[method]).join(', ')}.
          Razorpay shows the available options at checkout.
        </p>}
        {details.recoveryUrl && <a href={details.recoveryUrl} target="_blank" rel="noopener noreferrer"
          className="inline-block font-semibold text-indigo-700 underline underline-offset-2 dark:text-indigo-300">Open Razorpay payment recovery</a>}
        {details.status === 'payment_due' && !details.recoveryUrl && !details.managedByOtherOwner &&
          <p className="text-muted">Check your Razorpay email for payment instructions or contact Teviq support.</p>}
        {details.canChangeCard && <div className="space-y-2">
          <button type="button" className={button} disabled={busy || checkoutState === 'checking'} onClick={changeCard}>
            Update card in Razorpay
          </button>
          <p className="text-muted">Razorpay will show any authorization amount before you confirm.</p>
        </div>}
      </>}
      {checkoutState === 'opening' && <p role="status">Opening Razorpay card update…</p>}
      {checkoutState === 'open' && <p role="status">Follow the steps in Razorpay to update your card.</p>}
      {checkoutState === 'checking' && <p role="status">Checking subscription status with Razorpay…</p>}
      {checkoutState === 'returned' && <p role="status">Razorpay checkout returned. Review the refreshed payment details.</p>}
      {checkoutState === 'dismissed' && <p role="status">Razorpay checkout closed.</p>}
      {checkoutState === 'changed' && <p role="alert">Card update is unavailable for the current AutoPay.</p>}
      {checkoutState === 'failed' && <p role="alert">Could not open Razorpay card update. Try again.</p>}
      <button type="button" className={button} disabled={busy || view.status === 'loading' || checkoutState === 'checking'}
        onClick={() => { setCheckoutState(null); setRevision(value => value + 1); }}>Refresh payment method</button>
    </div>}
  </details>;
}
