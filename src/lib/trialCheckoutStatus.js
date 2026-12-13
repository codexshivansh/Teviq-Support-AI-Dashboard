const finalStatuses = new Set(['cancelled', 'expired', 'completed']);

// Authorization and paid access are independent. A provider-confirmed mandate
// can remain authenticated even after the trial and first-charge date have passed.
export function refreshedSubscriptionMessage(subscription, now = Date.now()) {
  if (subscription?.reviewRequired) return 'Contact Teviq support to review this payment.';
  if (subscription?.cancelled) return 'Autopay cancellation confirmed.';
  if (subscription?.cancelRequested) return 'Cancellation pending. Refresh status for confirmation.';
  if (subscription?.retryRequired) return 'Authorization expired. Review the new mandate terms below.';
  if (subscription?.paidUntil) {
    return Date.parse(subscription.paidUntil) > now
      ? 'Billing status refreshed. Your paid access dates are shown below.'
      : 'Billing status refreshed. Teviq has not verified a new paid period.';
  }
  if (subscription?.accessStartedAt) {
    return Date.parse(subscription.trialAccessEndsAt || subscription.trialEndsAt) > now
      ? 'Authorization recorded. Your access dates are shown below.'
      : 'Your trial has ended. Teviq has not verified the first monthly payment. AI access remains paused until payment is verified.';
  }
  return 'Authorization is pending. If you completed checkout, select Refresh status to check again.';
}

export function confirmedCheckoutState(subscription, providerSubscriptionId) {
  if (!providerSubscriptionId || subscription?.providerSubscriptionId !== providerSubscriptionId) return null;
  if (subscription.reviewRequired) return 'review';
  if (subscription.retryRequired || subscription.cancelled || finalStatuses.has(subscription.status)) return 'closed';
  if (subscription.accessStartedAt || subscription.paidUntil) return 'authorized';
  return null;
}

export function watchTrialCheckout({
  providerSubscriptionId, readStatus, onConfirmed,
  intervalMs = 5000, durationMs = 120000
}) {
  const controller = new AbortController();
  let timer;
  function stop() {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(deadline);
  }
  const deadline = setTimeout(stop, durationMs);
  async function check() {
    let subscription;
    try {
      ({ subscription } = await readStatus(controller.signal));
    } catch {
      // Checkout can continue while a transient status request fails.
    }
    if (controller.signal.aborted) return;
    const state = confirmedCheckoutState(subscription, providerSubscriptionId);
    if (state) {
      stop();
      onConfirmed(subscription, state);
    } else {
      timer = setTimeout(check, intervalMs);
    }
  }
  timer = setTimeout(check, intervalMs);
  return stop;
}
