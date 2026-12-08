export function scheduledDowngradeOptions(subscription, renewal, plans, consentVersion, now = Date.now()) {
  if (!subscription || renewal || !consentVersion || !subscription.accessStartedAt ||
      subscription.reviewRequired || subscription.renewalChargeReviewRequired ||
      subscription.subscriptionRefundReviewRequired) return [];

  const predecessorClosed = (subscription.status === 'completed' && !subscription.cancelRequested && !subscription.cancelled) ||
    (subscription.status === 'cancelled' && subscription.cancelled);
  const authorizationOpen = Date.parse(subscription.paidUntil) - 72 * 3600000 > now;
  if (!predecessorClosed || !authorizationOpen) return [];

  return plans.filter(plan => plan.id !== subscription.planId && plan.currency === subscription.currency &&
    Number.isSafeInteger(plan.amount_paise) && plan.amount_paise > 0 && plan.amount_paise < subscription.amount);
}

export function awaitingDowngradePayment(renewal) {
  return Boolean(renewal?.scheduledDowngrade && !renewal.authorized && !renewal.closed && !renewal.cancelRequested &&
    (renewal.mandateAuthorized || ['active', 'pending', 'halted'].includes(renewal.status)));
}
