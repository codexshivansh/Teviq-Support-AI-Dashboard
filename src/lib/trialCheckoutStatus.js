const finalStatuses = new Set(['cancelled', 'expired', 'completed']);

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
