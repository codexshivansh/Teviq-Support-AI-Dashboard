import { useCallback, useEffect, useRef, useState } from 'react';
import { rememberPurchase } from '../services/billingJourney';
import { api } from '../services/api';
import { formatCreditUnits } from '../lib/creditPresentation';
import { billingTestAvailable } from '../lib/billingTest';
import { workspaceTeamAvailable } from '../lib/workspaceTeam';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { WalletUsagePanel } from '../components/WalletUsagePanel';
import { CreditBillingPanel } from '../components/CreditBillingPanel';
import { RegionalCreditPricingPreview } from '../components/RegionalCreditPricingPreview';
import { RegionalMandateConsent } from '../components/RegionalMandateConsent';
import { RegionalPaymentEvidence } from '../components/RegionalPaymentEvidence';
import { RegionalSpendingCaps } from '../components/RegionalSpendingCaps';
import { RegionalPrepaidBalance } from '../components/RegionalPrepaidBalance';
import { RegionalWebsiteUsage } from '../components/RegionalWebsiteUsage';
import { CreditSubscriptionPaymentMethod } from '../components/CreditSubscriptionPaymentMethod';
import { PaidUpgradePanel } from '../components/PaidUpgradePanel';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';
import { scheduledDowngradeOptions, awaitingDowngradePayment, downgradeRenewalFailed } from '../lib/scheduledDowngrade';
import { watchTrialCheckout, refreshedSubscriptionMessage } from '../lib/trialCheckoutStatus';

const eligibilityMessages = {
  verification_required: 'Verify this business before starting a free trial. Contact Teviq support for verification.',
  used: 'This business has already used its free trial. Contact Teviq support for paid setup.',
  checkout_pending: 'A trial checkout is already open for this business. Close it before starting another.',
  unavailable: 'Teviq could not verify trial eligibility for this workspace.'
};
const eligibilityErrors = {
  verified_business_trial_required: 'verification_required',
  verified_business_trial_already_used: 'used',
  verified_business_trial_checkout_pending: 'checkout_pending',
  trial_eligibility_unavailable: 'unavailable'
};

export function Billing({ brandId }) {
  if (!billingTestAvailable()) {
    return <p role="status" className="rounded-2xl border border-line p-5 text-ink">Billing test is unavailable on this site.</p>;
  }
  return workspaceTeamAvailable()
    ? <OwnerBilling key={brandId} brandId={brandId} />
    : <TrialBilling key={brandId} brandId={brandId} />;
}

function OwnerBilling({ brandId }) {
  const [mode, setMode] = useState(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const ownerCheck = useRef(null);

  const hideBilling = useCallback(message => {
    ownerCheck.current?.abort();
    ownerCheck.current = null;
    setMode(null);
    setChecking(false);
    setError(message);
  }, []);
  const denyBilling = useCallback(() => hideBilling('The workspace owner manages billing.'), [hideBilling]);

  useEffect(() => {
    function verifyAccess() {
      if (ownerCheck.current || document.visibilityState !== 'visible') return;
      const controller = startWorkspaceAccessCheck(() => hideBilling('Billing access could not be checked.'));
      ownerCheck.current = controller;
      api.checkBillingOwnerAccess(brandId, controller.signal).then(access => {
        if (controller.signal.aborted) return;
        setMode(access?.billingMode === 'regional-inr-qa' ? 'regional-inr-qa' : 'legacy');
        setChecking(false);
        setError('');
      }).catch(failure => {
        if (controller.signal.aborted) return;
        hideBilling([401, 403].includes(failure.status)
          ? 'The workspace owner manages billing.'
          : 'Billing access could not be checked.');
      }).finally(() => {
        controller.finish();
        if (ownerCheck.current === controller) ownerCheck.current = null;
      });
    }

    function handleVisibility() {
      setChecking(true);
      setError('');
      ownerCheck.current?.abort();
      ownerCheck.current = null;
      verifyAccess();
    }

    document.addEventListener('visibilitychange', handleVisibility);
    const timer = window.setInterval(verifyAccess, 30000);
    verifyAccess();
    return () => {
      ownerCheck.current?.abort();
      ownerCheck.current = null;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(timer);
    };
  }, [brandId, hideBilling, revision]);

  return <>
    {checking && <p role="status" className="rounded-2xl border border-line p-5 text-ink">Checking billing access…</p>}
    {!checking && error && <section className="space-y-3 rounded-2xl border border-line p-5 text-ink">
      <p role="alert">{error}</p>
      <button type="button" className="rounded-xl border border-line px-4 py-2" onClick={() => {
        setChecking(true);
        setRevision(value => value + 1);
      }}>Check billing access again</button>
    </section>}
    {mode && <div hidden={checking}>
      {mode === 'regional-inr-qa'
        ? <RegionalQaBilling brandId={brandId} onOwnerAccessDenied={denyBilling} />
        : <TrialBilling brandId={brandId} onOwnerAccessDenied={denyBilling} />}
    </div>}
  </>;
}

function RegionalQaBilling({ brandId, onOwnerAccessDenied }) {
  return <section className="mx-auto max-w-5xl space-y-5 px-2 py-5 text-ink sm:px-6">
    <h1 className="text-3xl font-semibold tracking-tight">India billing · Test Mode</h1>
    {import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED === 'true' && <RegionalCreditPricingPreview />}
    {import.meta.env.VITE_REGIONAL_MANDATE_CONSENT_TEST_ENABLED === 'true' &&
      <RegionalMandateConsent brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {import.meta.env.VITE_REGIONAL_PREPAID_BALANCE_TEST_ENABLED === 'true' &&
      <RegionalPrepaidBalance brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {import.meta.env.VITE_REGIONAL_WEBSITE_USAGE_TEST_ENABLED === 'true' &&
      <RegionalWebsiteUsage brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {import.meta.env.VITE_REGIONAL_PAID_HISTORY_TEST_ENABLED === 'true' &&
      <RegionalPaymentEvidence brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
  </section>;
}

function WorkspaceRetention({ brandId, subscription }) {
  const [retention, setRetention] = useState(null);
  useEffect(() => {
    const request = new AbortController();
    setRetention(null);
    api.workspaceRetention(brandId, { signal: request.signal }).then(({ retention: next }) => {
      if (!request.signal.aborted) setRetention(next);
    }).catch(error => {
      if (!request.signal.aborted && error.status !== 404) setRetention({ status: 'unavailable' });
    });
    return () => request.abort();
  }, [brandId, subscription]);

  if (!retention) return null;
  const date = retention.retainUntil || retention.graceEndsAt;
  const label = date ? new Date(date).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
  }) + ' IST' : '';
  const message = {
    retained: `Your workspace configuration and conversations are in the 90-day retention window through ${label}. Paid reactivation during this window restores access to retained data.`,
    review_due: `The 90-day retention window ended ${label}. Contact Teviq support about your workspace data.`,
    grace: `Your current grace period is scheduled through ${label}. The retention window starts when access ends.`,
    needs_review: 'Contact Teviq support to confirm your workspace’s retention dates.',
    unavailable: 'Retention status is temporarily unavailable. Refresh billing to check again.'
  }[retention.status];
  if (!message) return null;
  return <section aria-label="Workspace data retention" className="space-y-1 rounded-2xl border border-line bg-panel p-5 text-sm">
    <h2 className="font-semibold">Workspace data retention</h2>
    <p role="status" className="text-muted">{message}</p>
  </section>;
}

function TrialBilling({ brandId, onOwnerAccessDenied }) {
  const selected = rememberPurchase(window.location.search, sessionStorage);
  const [plans, setPlans] = useState([]);
  const [confirmTrialCancel, setConfirmTrialCancel] = useState(false);
  const [reviewRestart, setReviewRestart] = useState(false);
  const [chosenPlan, choosePlan] = useState('');
  const [consentVersion, setConsentVersion] = useState('');
  const [subscription, setSubscription] = useState(null);
  const [trialEligibility, setTrialEligibility] = useState(null);
  const [renewal, setRenewal] = useState(null);
  const [renewalConsentVersion, setRenewalConsentVersion] = useState('');
  const [reactivationConsentVersion, setReactivationConsentVersion] = useState('');
  const [downgradeConsentVersion, setDowngradeConsentVersion] = useState('');
  const [activeDowngradeConsentVersion, setActiveDowngradeConsentVersion] = useState('');
  const [nextRenewalPlanId, setNextRenewalPlanId] = useState('');
  const [renewalConsent, setRenewalConsent] = useState(false);
  const [recoveryUrl, setRecoveryUrl] = useState('');
  const [payments, setPayments] = useState([]);
  const [paymentHistoryError, setPaymentHistoryError] = useState(false);
  const [statusLoad, setStatusLoad] = useState('pending');
  const [catalogLoad, setCatalogLoad] = useState('pending');
  const [statusRevision, setStatusRevision] = useState(0);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [targetPlanId, setTargetPlanId] = useState('');
  const [planChangeEstimate, setPlanChangeEstimate] = useState(null);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [requestPending, setBusy] = useState(false);
  const [openingPlan, setOpeningPlan] = useState(null);
  const [authorizationOpen, setAuthorizationOpen] = useState(false);
  const busy = requestPending || authorizationOpen;
  const statusReady = statusLoad === 'ready';
  const catalogReady = catalogLoad === 'ready';
  const creditPlan = subscription?.planId === 'credit-subscription-inr-v1';
  const checkoutLifecycle = useCheckoutLifecycle(brandId);
  const initialRenewalRead = useRef(null);

  const handlePaymentHistoryError = useCallback(error => {
    if ([401, 403, 409].includes(error.status)) setPayments([]);
    setPaymentHistoryError(true);
  }, []);
  const applyRenewalStatus = useCallback(status => {
    setRenewal(status.renewal);
    setRenewalConsentVersion(status.consentVersion || '');
    setReactivationConsentVersion(status.reactivationConsentVersion || '');
    setDowngradeConsentVersion(status.downgradeConsentVersion || '');
    setActiveDowngradeConsentVersion(status.activeDowngradeConsentVersion || '');
  }, []);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setStatusLoad('failed'), 20000);
    api.subscriptionStatus(brandId, { signal: request.signal }).then(status => {
      if (request.signal.aborted) return;
      if (!status || !Object.hasOwn(status, 'subscription')) {
        setStatusLoad('failed');
        return;
      }
      setSubscription(status.subscription);
      setTrialEligibility(status.trialEligibility);
      setStatusLoad('ready');
    }).catch(() => { if (!request.signal.aborted) setStatusLoad('failed'); }).finally(request.finish);
    return () => request.abort();
  }, [brandId, statusRevision]);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setCatalogLoad('failed'), 20000);
    api.subscriptionPlans(brandId, { signal: request.signal }).then(catalog => {
      if (request.signal.aborted) return;
      if (catalog?.checkoutAvailability === 'unavailable') {
        setPlans([]);
        choosePlan('');
        setConsentVersion(null);
        setConsent(false);
        setCatalogLoad('unavailable');
        return;
      }
      if (!Array.isArray(catalog?.plans) || !catalog.plans.length || !catalog.consentVersion) {
        setCatalogLoad('failed');
        return;
      }
      setPlans(catalog.plans);
      choosePlan(catalog.plans.length === 1 ? catalog.plans[0].id
        : catalog.plans.find(plan => plan.name.toLowerCase() === selected)?.id || '');
      setConsentVersion(catalog.consentVersion);
      setCatalogLoad('ready');
    }).catch(() => { if (!request.signal.aborted) setCatalogLoad('failed'); }).finally(request.finish);
    return () => request.abort();
  }, [brandId, selected, catalogRevision]);

  useEffect(() => {
    const request = new AbortController();
    initialRenewalRead.current = request;
    api.subscriptionRenewalStatus(brandId, { signal: request.signal }).then(status => {
      if (!request.signal.aborted) applyRenewalStatus(status);
    }).catch(() => {});
    return () => request.abort();
  }, [brandId, applyRenewalStatus]);

  const legacySubscriptionId = creditPlan ? null : subscription?.id;
  useEffect(() => {
    if (!legacySubscriptionId) return;
    const request = startWorkspaceAccessCheck(() => setPaymentHistoryError(true));
    api.subscriptionPayments(brandId, { signal: request.signal }).then(history => {
      if (!request.signal.aborted) {
        setPayments(history.payments || []);
        setPaymentHistoryError(false);
      }
    }).catch(error => { if (!request.signal.aborted) handlePaymentHistoryError(error); }).finally(request.finish);
    return () => request.abort();
  }, [brandId, legacySubscriptionId, handlePaymentHistoryError]);

  async function openAuthorization(scope, current, keyId) {
    setMessage('Opening Razorpay checkout…');
    await loadCheckout();
    if (!scope.active) return;
    let stopWatching;
    const checkout = scope.prepare({
      key: keyId,
      subscription_id: current.providerSubscriptionId,
      name: 'Teviq',
      description: 'Authorize monthly autopay from the displayed first-charge date',
      handler: () => {
        setAuthorizationOpen(false);
        void act('refresh');
      },
      modal: { ondismiss: () => {
        setAuthorizationOpen(false);
        void act('refresh');
      } }
    }, () => {
      stopWatching?.();
    });
    setAuthorizationOpen(true);
    try {
      checkout.open();
      if (scope.checkout === checkout) {
        stopWatching = watchTrialCheckout({
          providerSubscriptionId: current.providerSubscriptionId,
          readStatus: signal => api.subscriptionStatus(brandId, { signal }),
          onConfirmed(subscription, state) {
            if (!checkout.finish()) return;
            setSubscription(subscription);
            setAuthorizationOpen(false);
            setMessage(state === 'authorized' ? 'Authorization confirmed. Your access dates are shown below.'
              : state === 'review' ? 'Contact Teviq support to review this payment.'
              : 'This authorization has ended. Review your billing status below.');
            checkout.close();
          }
        });
        setMessage('Complete authorization in Razorpay. Teviq is checking for confirmation.');
      }
    } catch (error) {
      setAuthorizationOpen(false);
      throw error;
    }
  }

  async function recheckTrialEligibility() {
    setBusy(true);
    setMessage('Checking trial eligibility…');
    try {
      const status = await api.subscriptionStatus(brandId);
      setSubscription(status.subscription);
      setTrialEligibility(status.trialEligibility);
      setMessage('');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshCancellationDetails(scope, current) {
    initialRenewalRead.current?.abort();
    const message = current?.cancelled ? 'This mandate’s cancellation is confirmed.'
      : current?.cancelRequested ? 'Cancellation requested. Refresh status to check for Razorpay confirmation.'
      : 'Cancellation could not be confirmed. Refresh billing status before trying again.';
    setRenewalConsent(false);
    setMessage(message);
    try {
      const status = await api.subscriptionRenewalStatus(brandId, { signal: AbortSignal.timeout(10000) });
      if (!scope.active) return;
      applyRenewalStatus(status);
      if (renewal?.scheduledDowngrade && !status.renewal) setNextRenewalPlanId('');
      if (status.renewal?.cancelRequested) setMessage('Cancellation of the new mandate is still pending with Razorpay.');
      else if (current?.cancelled && status.renewal) setMessage(message + ' Review the separate renewal mandate below.');
    } catch {
      if (scope.active) setMessage(message + ' Renewal details could not be refreshed.');
    }
  }

  async function act(action, planId) {
    const scope = checkoutLifecycle.current;
    setRecoveryUrl('');
    if (action === 'start' || action === 'restart') {
      setOpeningPlan(planId);
      setConsent(false);
    }
    setBusy(true);
    setMessage(action === 'cancel' ? 'Requesting cancellation…' : action === 'refresh' ? 'Checking billing status with Razorpay…' : 'Preparing your autopay setup…');
    try {
      const expectedTrialCredits = subscription && subscription.planId === planId
        ? subscription.trialCredits : plans.find(option => option.id === planId)?.trialCredits;
      const result = action === 'start'
        ? await api.startSubscription(brandId, planId, consentVersion, expectedTrialCredits)
        : await api.subscriptionAction(brandId, action, action === 'restart' ? { consentVersion, planId, expectedTrialCredits } : undefined);
      if (!scope.active) return;
      setSubscription(result.subscription);
      if (action === 'restart') setReviewRestart(false);
      if (action === 'refresh' && result.subscription?.planId !== 'credit-subscription-inr-v1') {
        try {
          const history = await api.subscriptionPayments(brandId, { signal: AbortSignal.timeout(10000) });
          if (!scope.active) return;
          setPayments(history.payments || []);
          setPaymentHistoryError(false);
        } catch (error) {
          if (scope.active) handlePaymentHistoryError(error);
        }
      }
      if (!scope.active) return;
      if (['start', 'restart'].includes(action) && result.subscription?.providerSubscriptionId) {
        await openAuthorization(scope, result.subscription, result.keyId);
      } else if (action === 'cancel' || (action === 'refresh' &&
        (result.subscription?.cancelRequested || result.subscription?.cancelled || renewal?.cancelRequested))) {
        await refreshCancellationDetails(scope, result.subscription);
      } else {
        setMessage(refreshedSubscriptionMessage(result.subscription));
      }
    } catch (error) {
      if (!scope.active) return;
      if ((action === 'cancel' || action === 'refresh') && (!error.status || error.status >= 500)) {
        try {
          const status = await api.subscriptionStatus(brandId, { signal: AbortSignal.timeout(10000) });
          if (!scope.active) return;
          if (status?.subscription?.cancelRequested || status?.subscription?.cancelled) {
            setSubscription(status.subscription);
            setTrialEligibility(status.trialEligibility);
            await refreshCancellationDetails(scope, status.subscription);
            return;
          }
        } catch { /* Keep the last verified status visible until the next check. */ }
        if (!scope.active) return;
        if (action === 'cancel') {
          setMessage('Cancellation could not be confirmed. Refresh billing status before trying again.');
          return;
        }
      }
      if (!scope.active) return;
      const nextEligibility = eligibilityErrors[error.data?.error];
      if (nextEligibility) {
        setTrialEligibility(nextEligibility);
        setMessage('');
      } else setMessage(error.message);
    } finally {
      if (scope.active) {
        setOpeningPlan(null);
        setBusy(false);
      }
    }
  }

  async function refreshRenewal() {
    setRecoveryUrl('');
    setBusy(true);
    setMessage('Checking the new mandate with the payment provider…');
    try {
      const result = await api.refreshSubscriptionRenewal(brandId);
      setRenewal(result.renewal?.authorized || result.renewal?.closed ? null : result.renewal);
      const status = await api.subscriptionStatus(brandId);
      setSubscription(status.subscription);
      if (result.renewal?.scheduledDowngrade && (result.renewal.authorized || result.renewal.closed)) {
        setNextRenewalPlanId('');
        setRenewalConsent(false);
      }
      if (result.renewal?.scheduledDowngrade && result.renewal.authorized) {
        try {
          const history = await api.subscriptionPayments(brandId);
          setPayments(history.payments || []);
          setPaymentHistoryError(false);
        } catch (error) {
          handlePaymentHistoryError(error);
        }
      }
      setMessage(result.renewal?.authorized
        ? result.renewal.scheduledDowngrade ? 'Payment verified. Your new plan is active.'
          : result.renewal.immediateCharge ? 'Payment verified. Your paid access has restarted.' : 'New mandate authorized. Your current paid access dates are unchanged.'
        : result.renewal?.cancelRequested ? 'Renewal cancellation is pending provider confirmation.'
        : result.renewal?.paymentFailed ? 'Razorpay could not collect the scheduled payment. Check the available recovery options.'
        : awaitingDowngradePayment(result.renewal) ? 'Authorization recorded. The lower plan takes effect after the next payment is verified.'
        : result.renewal?.scheduledDowngrade && result.renewal.closed ? 'The new mandate has closed.'
        : result.renewal?.immediateCharge && !result.renewal.closed ? 'Waiting for Razorpay to verify the payment.'
        : 'Renewal mandate status updated.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function startRenewal() {
    if (!renewalConsentCurrent) return;
    const scope = checkoutLifecycle.current;
    setBusy(true);
    setMessage(immediateRenewal ? 'Preparing your new paid subscription…' : 'Preparing a fresh mandate for the next billing cycle…');
    try {
      const planId = immediateRenewal ? reactivationPlanId : scheduledDowngrade ? downgradePlanId : undefined;
      const expectedPaidUntil = scheduledDowngrade ? renewalConsent.paidUntil : undefined;
      const result = await api.startSubscriptionRenewal(brandId, activeRenewalConsentVersion, planId, expectedPaidUntil);
      if (!scope.active) return;
      setRenewal(result.renewal);
      if (awaitingDowngradePayment(result.renewal)) {
        setMessage('AutoPay is already authorized. Waiting for the next verified payment.');
        return;
      }
      if (!result.renewal?.providerSubscriptionId) {
        setMessage(result.renewal?.activeDowngrade && !result.renewal.predecessorClosed
          ? 'Waiting for Razorpay to confirm closure of the old AutoPay. Refresh renewal status to continue.'
          : 'Mandate creation is being verified. Refresh renewal status before continuing.');
        return;
      }
      await loadCheckout();
      if (!scope.active) return;
      const checkout = scope.prepare({
        key: result.keyId,
        subscription_id: result.renewal.providerSubscriptionId,
        name: 'Teviq',
        description: result.renewal.immediateCharge ? 'Pay for a new monthly subscription cycle'
          : result.renewal.scheduledDowngrade ? 'Authorize the selected plan for the next billing cycle'
          : 'Authorize the same monthly plan for the next billing cycle',
        handler: () => { setAuthorizationOpen(false); void refreshRenewal(); },
        modal: { ondismiss: () => {
          setAuthorizationOpen(false);
          setMessage(result.renewal.immediateCharge ? 'Checkout closed. Refresh status if you completed payment.' : 'Authorization closed. Your current verified paid access remains available until its displayed end time.');
        } }
      });
      setAuthorizationOpen(true);
      checkout.open();
      if (scope.checkout === checkout) {
        setMessage(result.renewal.immediateCharge ? 'Confirm the monthly price and authorize payment in Razorpay.' : 'Complete fresh authorization for the next billing cycle. Check any upfront amount shown by Razorpay.');
      }
    } catch (error) {
      setAuthorizationOpen(false);
      setMessage(error.message);
      const billingDateChanged = error.data?.error === 'downgrade_billing_date_changed';
      if (billingDateChanged) setRenewalConsent(false);
      if (activeDowngrade || billingDateChanged) {
        try {
          const [status, billing] = await Promise.all([api.subscriptionRenewalStatus(brandId), api.subscriptionStatus(brandId)]);
          setRenewal(status.renewal);
          setSubscription(billing.subscription);
        } catch { /* Keep the current status and the server error visible. */ }
      }
    } finally { setBusy(false); }
  }

  async function previewPlanChange() {
    setBusy(true);
    setPlanChangeEstimate(null);
    try {
      const result = await api.planChangeQuote(brandId, targetPlanId);
      setPlanChangeEstimate({ ...result, brandId: result.brandId ?? brandId });
      setMessage('Plan-change estimate loaded. Payment and activation are not available from this preview.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const trialEndAt = subscription?.trialAccessEndsAt || subscription?.trialEndsAt;
  const firstChargeAt = subscription?.firstChargeAt || subscription?.trialEndsAt;
  const end = trialEndAt ? new Date(trialEndAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
  const firstCharge = firstChargeAt ? new Date(firstChargeAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
  const authorizationDeadline = subscription?.authorizationDeadlineAt ? new Date(subscription.authorizationDeadlineAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
  const trialStarted = subscription?.accessStartedAt ? new Date(subscription.accessStartedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
  const isPaidPeriod = Boolean(subscription?.paidUntil && Date.parse(subscription.paidUntil) > Date.now());
  const closed = subscription?.cancelled || ['cancelled', 'expired', 'completed'].includes(subscription?.status);
  const cancellationPending = subscription?.cancelRequested && !subscription.cancelled;
  const trialInterrupted = Boolean(trialStarted && !subscription.paidUntil && (subscription.cancelRequested || closed));
  const activeUnpaidTrial = Boolean(trialStarted && !subscription.paidUntil &&
    !trialInterrupted && Date.parse(trialEndAt) > Date.now());
  const resumingAutoPay = subscription?.status === 'cancelled' && subscription.cancelled;
  const usedTrialCheckout = Boolean(subscription?.accessStartedAt && !subscription.paidUntil &&
    (resumingAutoPay || Date.parse(subscription.trialAccessEndsAt) <= Date.now()));
  const expiredPaidCheckout = Boolean(subscription?.paidUntil && Date.parse(subscription.paidUntil) <= Date.now());
  const expiredCheckoutAvailable = Boolean(!renewal && reactivationConsentVersion && (usedTrialCheckout || expiredPaidCheckout) &&
    (resumingAutoPay || subscription?.status === 'completed'));
  const immediateRenewal = Boolean(renewal?.immediateCharge || expiredCheckoutAvailable);
  const downgradeOptions = creditPlan ? [] : scheduledDowngradeOptions(subscription, renewal, plans,
    downgradeConsentVersion, Date.now(), activeDowngradeConsentVersion);
  const activeDowngrade = Boolean(renewal?.activeDowngrade ||
    (!renewal && subscription?.status === 'active' && downgradeOptions.length));
  const handoffPending = Boolean(renewal?.activeDowngrade && !renewal.providerSubscriptionId);
  const scheduledDowngrade = !immediateRenewal && Boolean(renewal?.scheduledDowngrade || (!renewal && nextRenewalPlanId));
  const downgradePlanId = renewal?.scheduledDowngrade ? renewal.planId : nextRenewalPlanId;
  const downgradePlan = (renewal?.scheduledDowngrade ? plans : downgradeOptions).find(option => option.id === downgradePlanId);
  const awaitingScheduledPayment = awaitingDowngradePayment(renewal);
  const quotePlans = creditPlan ? [] : plans.filter(option => option.id !== subscription?.planId &&
    !downgradeOptions.some(downgrade => downgrade.id === option.id));
  const activeRenewalConsentVersion = immediateRenewal ? reactivationConsentVersion
    : scheduledDowngrade ? activeDowngrade ? activeDowngradeConsentVersion : downgradeConsentVersion
    : renewalConsentVersion;
  const renewalConsentCurrent = Boolean(renewalConsent && renewalConsent.brandId === brandId &&
    renewalConsent.version === activeRenewalConsentVersion &&
    (!scheduledDowngrade || (renewalConsent.paidUntil === subscription?.paidUntil && renewalConsent.planId === downgradePlanId)));
  const reactivationPlanId = renewal?.immediateCharge ? renewal.planId : targetPlanId || subscription?.planId;
  const reactivationPlan = plans.find(option => option.id === reactivationPlanId);
  const reactivationAmount = renewal?.amount ?? reactivationPlan?.amount_paise ??
    (reactivationPlanId === subscription?.planId ? subscription?.amount : null);
  const renewalDeadline = renewal?.authorizationDeadlineAt
    ? Date.parse(renewal.authorizationDeadlineAt)
    : immediateRenewal ? Infinity : Date.parse(subscription?.paidUntil) - 72 * 3600000;
  const renewalAuthorizationClosed = Date.now() >= renewalDeadline;
  const refundNeedsReview = subscription?.subscriptionRefundReviewRequired;
  const renewalNeedsReview = subscription?.reviewRequired || subscription?.renewalChargeReviewRequired || refundNeedsReview;
  const upgradeTarget = isPaidPeriod && subscription?.status === 'active' && !renewal && !renewalNeedsReview &&
    !subscription.cancelRequested && !subscription.cancelled
    ? quotePlans.find(option => option.id === targetPlanId && option.amount_paise > subscription.amount)
    : null;
  const downgradePaymentFailed = downgradeRenewalFailed(renewal);
  const renewalPastDue = expiredPaidCheckout && (downgradePaymentFailed ||
    (['pending', 'halted'].includes(subscription?.status) && !subscription.cancelRequested && !subscription.cancelled));
  const creditPaymentNeedsAttention = creditPlan && ['pending', 'halted'].includes(subscription.status) &&
    (renewalPastDue || (trialStarted && !subscription.paidUntil && !activeUnpaidTrial)) &&
    !renewalNeedsReview && !subscription.cancelRequested && !subscription.cancelled;
  const paidUntil = subscription?.paidUntil ? new Date(subscription.paidUntil).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '';
  const quote = planChangeEstimate?.quote;
  const currentQuote = quote && planChangeEstimate.brandId === brandId && quote.targetPlanId === targetPlanId &&
    quote.currentPlanId === subscription?.planId &&
    quote.currentAccessEndsAt === subscription?.paidUntil &&
    !renewalNeedsReview && !subscription?.cancelRequested && !subscription?.cancelled
    ? quote : null;
  const awaitingAuthorization = subscription && !closed && !subscription.accessStartedAt &&
    !subscription.cancelRequested && !subscription.retryRequired && !subscription.reviewRequired &&
    (!authorizationDeadline || Date.now() < Date.parse(subscription.authorizationDeadlineAt)) &&
    ['created', 'creating', 'pending'].includes(subscription.status);
  const trialBlocked = Boolean(eligibilityMessages[trialEligibility]) && !subscription?.accessStartedAt && !subscription?.paidUntil;
  const canRestart = !trialBlocked && subscription && !subscription.reviewRequired && !subscription.accessStartedAt && !subscription.paidUntil &&
    (subscription.retryRequired || subscription.cancelled) && ['cancelled', 'expired'].includes(subscription.status);
  const plan = plans.find(item => item.id === (subscription?.planId || chosenPlan));
  const restartPlan = plans.find(item => item.id === chosenPlan);
  const singleCreditOffer = plans.length === 1 && Number.isSafeInteger(plans[0].trialCredits);
  const creditOfferUnavailable = !subscription && (catalogLoad === 'unavailable' ||
    (catalogReady && selected === 'teviq' && !singleCreditOffer));
  async function findRenewalRecovery() {
    setBusy(true);
    setRecoveryUrl('');
    setMessage('Checking Razorpay for a recovery link…');
    try {
      const result = await api.subscriptionRenewalRecovery(brandId);
      setRecoveryUrl(result.checkoutUrl || '');
      setMessage(result.checkoutUrl ? '' : 'No recovery link is available. Check your Razorpay email or contact Teviq support.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  function journeyTitle() {
    if (!subscription) return statusReady && catalogReady && !creditOfferUnavailable
      ? singleCreditOffer ? 'Start your 3-day trial' : 'Choose your trial plan'
      : 'Plans & payment';
    if (subscription.reviewRequired) return 'Payment needs review';
    if (cancellationPending) return 'Confirming cancellation';
    if (subscription.retryRequired) return 'Authorization window closed';
    if (downgradePaymentFailed && expiredPaidCheckout) return 'Renewal needs attention';
    if (subscription.cancelled || subscription.status === 'cancelled') return 'Autopay cancelled';
    if (closed) return 'Autopay ' + subscription.status;
    if (isPaidPeriod) return 'Paid access confirmed';
    if (renewalPastDue) return subscription.status === 'halted' ? 'Renewal needs attention' : 'Renewal payment pending';
    if (expiredPaidCheckout) return 'Paid access ended';
    if (trialStarted && Date.parse(trialEndAt) > Date.now()) return 'Your trial has started';
    if (trialStarted && !isPaidPeriod) return 'Your trial has ended';
    if (awaitingAuthorization) return 'Authorize your plan in Razorpay';
    return 'Check your billing status';
  }
  const loadingDetails = statusLoad === 'pending' || catalogLoad === 'pending';
  const loadingMessage = statusLoad === 'pending'
    ? catalogLoad === 'pending' ? 'Loading billing details…' : 'Checking workspace billing status…'
    : 'Loading current plans…';
  return <section className="mx-auto max-w-5xl space-y-5 px-2 py-5 text-ink sm:px-6">
    <header className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-widest text-indigo-600 dark:text-indigo-300">Plans & payment · Test mode</p>
      <h1 className="text-3xl font-semibold tracking-tight">{journeyTitle()}</h1>
    </header>
    {(message || loadingDetails) && <div role="status" aria-live="polite" className="rounded-2xl border border-indigo-200 bg-indigo-50 px-5 py-4 text-sm leading-6 text-indigo-950 dark:border-indigo-400/30 dark:bg-indigo-400/10 dark:text-indigo-100">
      <span className="flex items-center gap-3">
        {(requestPending || loadingDetails) && <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />}
        {message || loadingMessage}
      </span>
    </div>}
    {statusLoad === 'failed' && <section className="space-y-3 rounded-2xl border border-line bg-panel p-5">
      <p role="alert">Could not verify this workspace’s billing status.</p>
      <button type="button" className="rounded-xl border border-line px-4 py-2" onClick={() => {
        setStatusLoad('pending');
        setStatusRevision(value => value + 1);
      }}>Retry billing status</button>
    </section>}
    {catalogLoad === 'failed' && <section className="space-y-3 rounded-2xl border border-line bg-panel p-5">
      <p role="alert">Could not load the current plans.</p>
      <button type="button" className="rounded-xl border border-line px-4 py-2" onClick={() => {
        setCatalogLoad('pending');
        setCatalogRevision(value => value + 1);
      }}>Retry loading plans</button>
    </section>}
    {onOwnerAccessDenied && statusReady && !subscription &&
      import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED === 'true' && <RegionalCreditPricingPreview />}
    {onOwnerAccessDenied && statusReady && !subscription && brandId !== 'teviq' &&
      import.meta.env.VITE_REGIONAL_MANDATE_CONSENT_TEST_ENABLED === 'true' &&
      <RegionalMandateConsent brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {statusReady && creditOfferUnavailable && <p role="status" className="rounded-2xl border border-line bg-panel p-5">
      Trial checkout is currently unavailable for this workspace.
    </p>}
    {trialBlocked && <section aria-label="Trial eligibility" className="space-y-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-5 text-sm">
      <p role="status">{eligibilityMessages[trialEligibility]}</p>
      <button type="button" disabled={busy} onClick={recheckTrialEligibility}
        className="rounded-xl border border-line px-4 py-2 font-semibold disabled:opacity-50">Check trial eligibility</button>
    </section>}
    {renewalPastDue && !renewalNeedsReview && !creditPlan && <section className="space-y-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-5" aria-labelledby="renewal-recovery-title">
      <h2 id="renewal-recovery-title" className="text-lg font-semibold">Resolve your existing renewal</h2>
      <p className="text-sm">Your last verified paid period ended {paidUntil} IST. Use Razorpay to see the available payment options, then refresh billing status here.</p>
      {recoveryUrl ? <a href={recoveryUrl} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Open Razorpay recovery</a>
        : <button type="button" disabled={busy} onClick={findRenewalRecovery} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Check payment options</button>}
    </section>}
    {creditPlan && <CreditSubscriptionPaymentMethod brandId={brandId} subscription={subscription}
      needsRecovery={creditPaymentNeedsAttention} busy={busy} checkoutLifecycle={checkoutLifecycle}
      onCheckoutOpen={setAuthorizationOpen} onReconcile={() => act('refresh')} />}
    {(expiredPaidCheckout || (trialStarted && !subscription.paidUntil && !activeUnpaidTrial)) &&
      <WorkspaceRetention key={`${subscription.id}:${subscription.paidUntil || trialEndAt}:${subscription.cancelled}:${subscription.cancelRequested}`}
        brandId={brandId} subscription={subscription} />}
    {creditPlan ? <CreditBillingPanel key={brandId} brandId={brandId} paidThrough={subscription.paidUntil}
      onOwnerAccessDenied={onOwnerAccessDenied} />
      : (subscription?.paidUntil || activeUnpaidTrial) && <WalletUsagePanel
      key={`${brandId}:${subscription.planId}:${subscription.paidUntil}:${subscription.status}:${renewalNeedsReview}:${downgradePaymentFailed}`}
      brandId={brandId} trialOnly={activeUnpaidTrial} />}
    {subscription ? <div className="rounded-3xl border border-line bg-panel p-6 text-sm text-ink">
      <h2 className="text-xl font-semibold">{creditPlan ? 'Teviq'
        : plans.find(plan => plan.id === subscription.planId)?.name || subscription.planId} plan</h2>
      <p className="mt-1 text-muted">₹{(subscription.amount / 100).toLocaleString('en-IN')} / month</p>
      {creditPlan && <p className="mt-1 text-muted">Website, WhatsApp and Instagram included.</p>}
      <div className="my-5 border-y border-line py-4 space-y-2">
        {closed && !cancellationPending && <p>This mandate has ended. No further charges are scheduled on it.</p>}
        {cancellationPending && <p>{closed
          ? 'The provider has closed this mandate. Teviq is still verifying its payment history.'
          : 'Razorpay has yet to confirm cancellation. A scheduled charge can still go through.'}</p>}
        {awaitingAuthorization && <p>Continue to Razorpay by <strong>{authorizationDeadline} IST</strong> to authorize autopay.</p>}
        {closed && !trialStarted && !paidUntil && <p>Trial access did not start.</p>}
        {trialInterrupted ? <p>Trial access has ended.</p> : trialStarted && <p>Trial period · {trialStarted} – {end} IST</p>}
        {!paidUntil && firstCharge && !closed && <p>{cancellationPending || Date.parse(firstChargeAt) <= Date.now()
          ? 'Original first charge date' : 'First monthly charge'} · {firstCharge} IST</p>}
        {paidUntil && !renewalPastDue && <p>{isPaidPeriod ? 'Verified paid access until' : 'Last verified paid period ended'} {paidUntil} IST</p>}
        {!closed && !trialStarted && !paidUntil && !awaitingAuthorization && !subscription.cancelRequested && <p>Refresh status to check the latest provider update.</p>}
      </div>
      {confirmTrialCancel && <div className="mt-4 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4">
        <h3 className="font-semibold">Cancel your free trial?</h3>
        <p className="mt-2">Cancelling AutoPay ends your free trial immediately. You will not be eligible for another free trial.</p>
        <div className="mt-3 flex gap-3"><button type="button" disabled={busy} onClick={() => { setConfirmTrialCancel(false); act('cancel'); }} className="rounded-xl bg-amber-700 px-4 py-2 text-white">End trial and cancel AutoPay</button><button type="button" onClick={() => setConfirmTrialCancel(false)} className="rounded-xl border border-line px-4 py-2">Keep trial</button></div>
      </div>}
      {subscription.reviewRequired ? <p className="mt-2 text-amber-700 dark:text-amber-300">Payment needs manual review. Contact Teviq support before retrying.</p> : null}
      {refundNeedsReview && !subscription.reviewRequired && <p role="status" className="mt-2 text-amber-700 dark:text-amber-300">
        Teviq is reviewing a refund. Contact support before switching plans or setting up a new AutoPay mandate.
      </p>}
      {canRestart && (!creditPlan || singleCreditOffer) && <div className="mt-4">
        {reviewRestart ? <div className="space-y-3">
          <h3 className="font-semibold">Review your new autopay</h3>
          {!singleCreditOffer && <label className="block">Monthly plan
            <select value={chosenPlan} disabled={busy} onChange={event => { choosePlan(event.target.value); setConsent(false); }} className="mt-1 block w-full rounded-xl border border-line bg-panel p-3 text-ink">
              {plans.map(item => <option key={item.id} value={item.id}>{item.name} · ₹{(item.amount_paise / 100).toLocaleString('en-IN')} / month</option>)}
            </select>
          </label>}
          {singleCreditOffer && restartPlan && <p>{restartPlan.trialCredits.toLocaleString('en-IN')} credits during the 3-day trial.</p>}
          {restartPlan && <p>Your first ₹{(restartPlan.amount_paise / 100).toLocaleString('en-IN')} monthly charge is scheduled 78 hours after setup (around {new Date(Date.now() + 78 * 3600000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST if started now).</p>}
          <label className="flex gap-2"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />I agree to a fresh mandate. I will review the exact schedule and upfront amount in Razorpay and authorize within six hours for at least 72 hours of trial access.</label>
          <button type="button" disabled={busy || !restartPlan || !consent || !consentVersion} onClick={() => act('restart', chosenPlan)} className="rounded-xl bg-indigo-600 px-4 py-2 text-white disabled:opacity-50">Continue to Razorpay</button>
        </div> : <button type="button" disabled={busy} onClick={() => { choosePlan(subscription.planId); setConsent(false); setReviewRestart(true); }} className="rounded-xl bg-indigo-600 px-4 py-2 text-white">Set up autopay again</button>}
      </div>}
      <div className="mt-5 flex flex-wrap gap-3"><button type="button" disabled={busy} onClick={() => act('refresh')} className="rounded-xl border border-line px-4 py-2">Refresh status</button>{awaitingAuthorization && !trialBlocked ? <button type="button" disabled={busy || !consentVersion || subscription.reviewRequired} onClick={() => act('start', subscription.planId)} className="rounded-xl border border-line px-4 py-2">Continue authorization</button> : null}{!closed && !subscription.cancelRequested && <button type="button" disabled={busy} onClick={() => subscription.accessStartedAt && !isPaidPeriod && Date.parse(trialEndAt) > Date.now() ? setConfirmTrialCancel(true) : act('cancel')} className="rounded-xl border border-line px-4 py-2">{subscription.accessStartedAt && !isPaidPeriod && Date.parse(trialEndAt) > Date.now() ? 'Cancel trial' : 'Cancel autopay'}</button>}</div>
    </div> : <>{!trialBlocked && !creditOfferUnavailable && statusReady && catalogReady && (singleCreditOffer ? <section className="rounded-2xl border border-line bg-panel p-5" aria-labelledby="credit-trial-plan">
      <h2 id="credit-trial-plan" className="font-semibold">{plan.name}</h2>
      <p className="my-2"><strong className="text-2xl">₹{(plan.amount_paise / 100).toLocaleString('en-IN')}</strong> <span className="text-muted">/ month after trial</span></p>
      <p className="text-sm leading-6 text-muted">Website, WhatsApp and Instagram included.</p>
      <p className="text-sm leading-6 text-muted">{plan.trialCredits.toLocaleString('en-IN')} trial credits · {plan.monthlyCredits.toLocaleString('en-IN')} credits per paid cycle</p>
    </section> : <fieldset className="grid gap-3 md:grid-cols-3" disabled={busy}>
      <legend className="mb-3 font-semibold">1. Select a monthly plan</legend>
      {plans.map(option => <label key={option.id} className={`cursor-pointer rounded-2xl border bg-panel p-5 ${chosenPlan === option.id ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-line'}`}>
        <span className="flex items-center justify-between font-semibold">{option.name}<input type="radio" name="trial-plan" checked={chosenPlan === option.id} onChange={() => { choosePlan(option.id); setConsent(false); }} /></span>
        <strong className="my-3 block text-2xl">₹{(option.amount_paise / 100).toLocaleString('en-IN')}</strong>
        <span className="text-sm text-muted">{option.features.map(feature => ({widget:'Website widget', whatsapp:'WhatsApp', instagram:'Instagram'}[feature] || feature)).join(' · ')}</span>
      </label>)}
    </fieldset>)}
    {plan && !trialBlocked && !creditOfferUnavailable && statusReady && catalogReady && <>
    <h2 className="font-semibold">{singleCreditOffer ? 'Review and authorize AutoPay' : `2. Review ${plan.name} and authorize`}</h2>
    {singleCreditOffer ? <div className="space-y-4 rounded-2xl border border-line bg-panel p-5 text-sm leading-6">
      <ul className="list-disc space-y-2 pl-5 text-muted">
        <li>Authorize in Razorpay within 6 hours to start your 72-hour trial. If that window closes, set up AutoPay again.</li>
        <li>Your first monthly charge is scheduled 78 hours after setup. Check any upfront authorization amount in Razorpay.</li>
        <li>You can request cancellation before the first monthly charge. Razorpay must confirm it.</li>
      </ul>
      <label className="flex cursor-pointer items-start gap-3 border-t border-line pt-4 font-medium">
        <input className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
        I agree to the trial and ₹{(plan.amount_paise / 100).toLocaleString('en-IN')}/month AutoPay terms above.
      </label>
    </div> : <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-panel p-5 text-sm leading-7 text-ink"><input className="mt-1.5 h-5 w-5 shrink-0 accent-indigo-600" type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />I understand the first monthly charge is scheduled 78 hours after setup, at the selected plan price. I must authorize within six hours to receive at least 72 hours of AI access. If I authorize too late, the old mandate must be closed and I must approve a new one. An earlier test checkout showed a ₹5 upfront payment; I will check the actual amount shown in my checkout. I can request cancellation before the first charge, but it must be confirmed by Razorpay.</label>}
    <button type="button" disabled={busy || !statusReady || !consent || !consentVersion || brandId === 'teviq'} onClick={() => act('start', chosenPlan)} className="rounded-xl bg-indigo-600 px-6 py-3 font-semibold text-white disabled:opacity-50">{openingPlan ? 'Preparing checkout…' : 'Continue to Razorpay'}</button></>}</>}
    {subscription && (expiredCheckoutAvailable || renewal?.immediateCharge || renewal?.scheduledDowngrade || activeDowngrade || (isPaidPeriod && (subscription.status === 'completed' || resumingAutoPay || renewal))) ? <div className="rounded-3xl border border-line bg-panel p-6 text-sm text-ink">
      <h2 className="text-lg font-semibold">{immediateRenewal ? subscription.paidUntil ? 'Restart your subscription' : creditPlan ? 'Start paid access' : 'Choose a paid plan' : scheduledDowngrade || activeDowngrade ? 'Schedule a lower plan' : resumingAutoPay ? 'Resume AutoPay' : 'Set up your next renewal'}</h2>
      {immediateRenewal ? <>
        <p className="mt-2">{subscription.paidUntil ? 'Your paid access has ended.' : 'Your trial has ended.'} Your monthly cycle starts after Teviq verifies payment.</p>
        {!creditPlan && <label className="mt-4 flex flex-wrap items-center gap-3">Monthly plan
          <select value={reactivationPlanId || ''} disabled={busy || Boolean(renewal)} onChange={event => {
            setTargetPlanId(event.target.value);
            setRenewalConsent(false);
          }} className="rounded-xl border border-line bg-panel px-3 py-2">
            {plans.map(option => <option key={option.id} value={option.id}>{option.name} · ₹{(option.amount_paise / 100).toLocaleString('en-IN')}</option>)}
          </select>
        </label>}
        {reactivationAmount != null && <p className="mt-2 font-medium">₹{(reactivationAmount / 100).toLocaleString('en-IN')} / month</p>}
      </> : <>
        {downgradeOptions.length > 0 && <label className="mt-4 flex flex-wrap items-center gap-3">Plan for the next cycle
          <select value={nextRenewalPlanId} disabled={busy} onChange={event => {
            setNextRenewalPlanId(event.target.value);
            setRenewalConsent(false);
          }} className="rounded-xl border border-line bg-panel px-3 py-2">
            <option value="">{activeDowngrade ? 'Choose a lower plan' : `Keep current plan · ₹${(subscription.amount / 100).toLocaleString('en-IN')} / month`}</option>
            {downgradeOptions.map(option => <option key={option.id} value={option.id}>{option.name} · ₹{(option.amount_paise / 100).toLocaleString('en-IN')} / month</option>)}
          </select>
        </label>}
        {activeDowngrade && <p className="mt-2 text-muted">Starting this change closes your current AutoPay. You keep the access you already paid for. If you leave before authorizing the replacement, your plan will not renew automatically.</p>}
        {handoffPending && <p role="status" className="mt-2">{renewal.predecessorClosed
          ? 'The old AutoPay is closed. The replacement mandate is being verified.'
          : 'Waiting for Razorpay to confirm closure of the old AutoPay.'}</p>}
        {scheduledDowngrade ? <>
          {downgradePlan && <>
            <p className="mt-2 font-medium">{downgradePlan.name} · ₹{((renewal?.amount ?? downgradePlan.amount_paise) / 100).toLocaleString('en-IN')} / month</p>
            {Number.isSafeInteger(downgradePlan.includedCredits) ?
              <p>{downgradePlan.includedCredits.toLocaleString('en-IN')} included credits per paid cycle.</p> :
              Number.isSafeInteger(downgradePlan.included_tokens_per_paid_cycle) &&
              <p>{formatCreditUnits(BigInt(downgradePlan.included_tokens_per_paid_cycle))} included credits per paid cycle.</p>}
          </>}
          <p className="mt-2">{isPaidPeriod ? <>Your current plan remains available until {paidUntil} IST. </> : null}The lower plan starts after Teviq verifies the next cycle’s payment.</p>
          {awaitingScheduledPayment && <p role="status" className="mt-2">{downgradePaymentFailed
            ? 'The scheduled payment could not be collected.'
            : 'AutoPay authorized. Waiting for the next verified payment.'}</p>}
        </> : !activeDowngrade && <p className="mt-2">Your paid access lasts until {paidUntil} IST. A fresh authorization schedules the same ₹{(subscription.amount / 100).toLocaleString('en-IN')} monthly plan from that time. Check the authorization amount in Razorpay before confirming.</p>}
      </>}
      {subscription.renewalChargeReviewRequired && !subscription.reviewRequired && !refundNeedsReview &&
        <p className="mt-2">Contact Teviq support to review the payment before setting up renewal.</p>}
      {renewal ? <p className="mt-2">New mandate: {renewal.status}{renewal.cancelRequested ? ' · cancellation pending' : ''}. {renewal.scheduledStartAt && <>Scheduled first charge: {new Date(renewal.scheduledStartAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST. </>}{!awaitingScheduledPayment && <>Authorize by {new Date(renewal.authorizationDeadlineAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST.</>}</p> : null}
      {renewalAuthorizationClosed && !awaitingScheduledPayment ? <p className="mt-2 text-amber-700 dark:text-amber-300">The authorization window for this billing date has closed. Contact Teviq support to review your renewal options.</p> : null}
      {!awaitingScheduledPayment && !handoffPending && !renewal?.cancelRequested && (!activeDowngrade || scheduledDowngrade) && <label className="mt-4 flex gap-2"><input type="checkbox" checked={renewalConsentCurrent} onChange={event => setRenewalConsent(event.target.checked ? { brandId, version: activeRenewalConsentVersion, paidUntil: subscription?.paidUntil, planId: downgradePlanId } : false)} />{immediateRenewal ? 'I agree to pay for a new monthly cycle and authorize recurring payments for this plan.' : scheduledDowngrade ? activeDowngrade
        ? 'I agree to close the current AutoPay and authorize the selected lower plan for the next cycle. I will check any upfront amount in Razorpay.'
        : 'I agree to authorize recurring payments for the selected lower plan from the next cycle. I will check any upfront authorization amount in Razorpay.' : 'I agree to authorize a new 12-cycle mandate for the same monthly plan and will check its first charge date and any upfront amount.'}</label>}
      <div className="mt-4 flex flex-wrap gap-3">{!awaitingScheduledPayment && !handoffPending && !renewal?.cancelRequested && (!activeDowngrade || scheduledDowngrade) && <button type="button" disabled={busy || !renewalConsentCurrent || !activeRenewalConsentVersion || (immediateRenewal && !creditPlan && !reactivationPlan) || (scheduledDowngrade && !downgradePlan) || renewalAuthorizationClosed || renewal?.cancelRequested || renewalNeedsReview || (subscription.cancelRequested && !resumingAutoPay && !renewal?.activeDowngrade)} onClick={startRenewal} className="rounded-xl bg-slate-950 px-4 py-2 text-white disabled:opacity-50">{renewal?.providerSubscriptionId ? 'Continue authorization' : immediateRenewal ? 'Continue to payment' : activeDowngrade ? 'Replace AutoPay' : scheduledDowngrade ? 'Authorize lower plan' : resumingAutoPay ? 'Resume AutoPay' : 'Set up renewal mandate'}</button>}<button type="button" disabled={busy} onClick={refreshRenewal} className="rounded-xl border border-line px-4 py-2">Refresh renewal status</button>
        {renewal && (closed || renewal.activeDowngrade) && !renewal.cancelRequested && <button type="button" disabled={busy} onClick={() => act('cancel')} className="rounded-xl border border-line px-4 py-2">{renewal.activeDowngrade ? 'Cancel plan change' : 'Cancel new mandate'}</button>}
      </div>
    </div> : null}
    {subscription && isPaidPeriod && ['active', 'authenticated'].includes(subscription.status) && !renewal?.activeDowngrade && quotePlans.length > 0 ? <div className="rounded-3xl border border-line bg-panel p-6 text-sm text-ink">
      <h2 className="text-lg font-semibold">Explore another plan</h2>
      <p className="mt-2 text-muted">Preview how a change would affect your bill and included credits. Final payment and AutoPay terms will be shown before you confirm a change.</p>
      <div className="mt-4 flex flex-wrap gap-3"><select aria-label="Target plan" disabled={busy || refundNeedsReview} value={targetPlanId} onChange={event => { setTargetPlanId(event.target.value); setPlanChangeEstimate(null); }} className="rounded-xl border border-line bg-panel px-4 py-2"><option value="">Choose a plan</option>{quotePlans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select><button type="button" disabled={busy || !targetPlanId || subscription.reviewRequired || refundNeedsReview || subscription.cancelRequested} onClick={previewPlanChange} className="rounded-xl border border-line px-4 py-2 disabled:opacity-50">Preview estimate</button></div>
      {currentQuote ? <div className="mt-3" role="status">
        {currentQuote.direction === 'upgrade' && currentQuote.proration ? <>
          <p>Estimated upgrade subtotal for the rest of this cycle: ₹{(currentQuote.proration.estimatedAdditionalBasePaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.</p>
          <p>Included credits added this cycle: {formatCreditUnits(BigInt(currentQuote.proration.includedTokenIncrement))}.</p>
          {planChangeEstimate.usage ? <dl className="my-3 grid gap-2 sm:grid-cols-2">
            {[
              ['Used this cycle', planChangeEstimate.usage.used],
              ['Reserved for requests in progress', planChangeEstimate.usage.reserved],
              ['Available now', planChangeEstimate.usage.available],
              ['Estimated available after upgrade', planChangeEstimate.usage.projectedAvailable]
            ].map(([label, count]) => <div key={label}>
              <dt className="text-muted">{label}</dt>
              <dd className="font-semibold">{formatCreditUnits(BigInt(count))} credits</dd>
            </div>)}
          </dl> : <p>Current cycle usage is unavailable.</p>}
          <p>Current billing period ends {paidUntil} IST.</p>
        </> : currentQuote.direction === 'upgrade' ?
          <p>Monthly base price difference: ₹{(currentQuote.additionalBaseAmountPaise / 100).toLocaleString('en-IN')}.</p> :
          <p>No additional base amount due now.</p>}
        {currentQuote.direction === 'downgrade' && <>
          <p>Your current paid period ends {paidUntil} IST. The lower plan starts after Teviq verifies the next payment.</p>
          {Number.isSafeInteger(currentQuote.targetIncludedTokensPerPaidCycle) &&
            <p>{formatCreditUnits(BigInt(currentQuote.targetIncludedTokensPerPaidCycle))} included credits in the next paid cycle.</p>}
        </>}
        {Number.isSafeInteger(currentQuote.targetMonthlyBasePaise) ? <p>New monthly base price: ₹{(currentQuote.targetMonthlyBasePaise / 100).toLocaleString('en-IN')}.</p> : null}
        <p>{planChangeEstimate.message}</p>
      </div> : null}
    </div> : null}
    {subscription?.paidUntil && !creditPlan && <PaidUpgradePanel key={brandId} brandId={brandId} targetPlan={upgradeTarget} onApplied={() => {
      void api.subscriptionStatus(brandId).then(status => setSubscription(status.subscription))
        .catch(() => setMessage('The upgrade is verified. Refresh billing status to reload the plan summary.'));
    }} />}
    {onOwnerAccessDenied && brandId !== 'teviq' && import.meta.env.VITE_REGIONAL_PREPAID_BALANCE_TEST_ENABLED === 'true' &&
      <RegionalPrepaidBalance brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {onOwnerAccessDenied && brandId !== 'teviq' && import.meta.env.VITE_REGIONAL_PAID_CAP_SETTINGS_TEST_ENABLED === 'true' &&
      <RegionalSpendingCaps brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {onOwnerAccessDenied && import.meta.env.VITE_REGIONAL_PAID_HISTORY_TEST_ENABLED === 'true' &&
      <RegionalPaymentEvidence brandId={brandId} onOwnerAccessDenied={onOwnerAccessDenied} />}
    {subscription && !creditPlan ? <div className="rounded-3xl border border-line bg-panel p-6 text-sm text-ink">
      <h2 className="text-lg font-semibold">Verified payments</h2>
      <p className="mt-1 text-muted">Monthly payments appear here after verification.</p>
      {paymentHistoryError ? <p role="status" className="mt-2 text-sm text-amber-700 dark:text-amber-300">Payment history could not be refreshed. Use Refresh status to try again.</p> : null}
      {payments.length ? <ul className="mt-4 divide-y divide-line">{payments.map(payment => <li key={payment.invoiceId} className="flex flex-wrap justify-between gap-2 py-3"><span>{new Date(payment.periodStart).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} to {new Date(payment.periodEnd).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</span><span>₹{(payment.amount / 100).toLocaleString('en-IN')} · {payment.invoiceId}{payment.invoiceUrl ? <> · <a href={payment.invoiceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 dark:text-indigo-300 underline">View Razorpay invoice</a></> : null}</span></li>)}</ul> : !paymentHistoryError ? <p className="mt-4 text-muted">No verified recurring payments yet.</p> : null}
    </div> : null}
  </section>;
}
