export function scheduledDowngradeOptions(subscription, renewal, plans, consentVersion, now = Date.now(), activeConsentVersion = '') {
  if (!subscription || renewal || !subscription.accessStartedAt ||
      subscription.reviewRequired || subscription.renewalChargeReviewRequired ||
      subscription.subscriptionRefundReviewRequired) return [];

  const predecessorClosed = (subscription.status === 'completed' && !subscription.cancelRequested && !subscription.cancelled) ||
    (subscription.status === 'cancelled' && subscription.cancelled);
  const authorizationOpen = Date.parse(subscription.paidUntil) - 72 * 3600000 > now;
  const activePredecessor = subscription.status === 'active' && !subscription.cancelRequested && !subscription.cancelled;
  if (!authorizationOpen || !((predecessorClosed && consentVersion) || (activePredecessor && activeConsentVersion))) return [];

  return plans.filter(plan => plan.id !== subscription.planId && plan.currency === subscription.currency &&
    Number.isSafeInteger(plan.amount_paise) && plan.amount_paise > 0 && plan.amount_paise < subscription.amount);
}

export function awaitingDowngradePayment(renewal) {
  return Boolean(renewal?.scheduledDowngrade && !renewal.authorized && !renewal.closed && !renewal.cancelRequested &&
    (renewal.mandateAuthorized || ['active', 'pending', 'halted'].includes(renewal.status)));
}

// The cancelled/completed predecessor is not the active payment attempt.
export function downgradeRenewalFailed(renewal) {
  return Boolean(renewal?.paymentFailed && awaitingDowngradePayment(renewal) &&
    ['pending', 'halted'].includes(renewal.status));
}
