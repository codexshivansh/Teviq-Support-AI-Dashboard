export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://teviq-support-ai-backend.onrender.com";

let authTokenGetter = null;
let demoSessionGetter = () => false;

export function setAuthTokenGetter(getter, options = {}) {
  authTokenGetter = getter;
  demoSessionGetter = options.isDemoSession || (() => false);
}

function wait(ms) {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
}

async function getAuthToken({ required = false } = {}) {
  if (!authTokenGetter) return null;

  const attempts = required ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const token = await authTokenGetter();
    if (token) return token;
    if (attempt < attempts - 1) await wait(180);
  }

  return null;
}

async function request(path, options = {}) {
  const { requiresAuth = false, ...fetchOptions } = options;
  const authHeaders = {};

  if (requiresAuth) {
    const token = await getAuthToken({ required: true });

    if (token) {
      authHeaders.Authorization = `Bearer ${token}`;
    } else if (demoSessionGetter()) {
      authHeaders["x-teviq-demo-auth"] = "true";
    } else {
      throw new Error("Secure session is not ready. Please sign out and sign in again.");
    }
  }

  const headers = fetchOptions.body instanceof FormData
    ? {
        ...authHeaders,
        ...(fetchOptions.headers || {})
      }
    : {
        "Content-Type": "application/json",
        ...authHeaders,
        ...(fetchOptions.headers || {})
      };

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...fetchOptions,
    headers
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(data?.message || data?.reply || `Request failed with ${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

function workspaceTeamRequest(brandId, action, { method = "GET", payload, signal } = {}) {
  return request(`/api/workspace-team/${encodeURIComponent(brandId)}/${action}`, {
    method, signal, requiresAuth: true,
    ...(payload ? { body: JSON.stringify(payload) } : {})
  });
}

function platformTeamPage(path, after, signal) {
  const query = after ? `?after=${encodeURIComponent(after)}` : "";
  return request(`/api/platform-team/${path}${query}`, { requiresAuth: true, signal });
}

export const api = {
  issueQaTrialDelegation(delegateId, reviewReference) {
    return request("/api/staging-trial-qa/grants", {
      method: "POST", requiresAuth: true, body: JSON.stringify({ delegateId, reviewReference })
    });
  },
  revokeQaTrialDelegation(delegationId) {
    return request(`/api/staging-trial-qa/grants/${encodeURIComponent(delegationId)}`, {
      method: "DELETE", requiresAuth: true
    });
  },
  qaTrialDelegationAction(delegationId, payload) {
    return request(`/api/staging-trial-qa/${encodeURIComponent(delegationId)}/actions`, {
      method: "POST", requiresAuth: true, body: JSON.stringify(payload)
    });
  },
  workspaceNotifications(brandId, { before, signal } = {}) {
    const query = before ? `?before=${encodeURIComponent(before)}` : "";
    return request(`/api/workspace-notifications/${encodeURIComponent(brandId)}${query}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  setWorkspaceNotificationRead(brandId, id, read, signal) {
    const action = id ? encodeURIComponent(id) : "read-all";
    return request(`/api/workspace-notifications/${encodeURIComponent(brandId)}/${action}`, {
      method: "PUT", requiresAuth: true, signal, ...(id ? { body: JSON.stringify({ read }) } : {})
    });
  },

  platformWalletRefundDelegation(scopeId, signal) {
    return request(`/api/platform-team/workspace-scopes/${encodeURIComponent(scopeId)}/wallet-refund-delegation`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  setPlatformWalletRefundDelegation(scopeId, allowed, signal) {
    return request(`/api/platform-team/workspace-scopes/${encodeURIComponent(scopeId)}/wallet-refund-delegation`, {
      method: "PUT", requiresAuth: true, body: JSON.stringify({ allowed }), signal
    });
  },
  platformWalletRefundAccess(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/wallet-refund-access`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  lookupScopedWalletRefund(brandId, reference, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/wallet-refunds/lookup?reference=${encodeURIComponent(reference)}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  reconcileScopedWalletRefund(brandId, rechargeId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/wallet-refunds/${encodeURIComponent(rechargeId)}/reconcile`, {
      method: "POST", requiresAuth: true, body: "{}", signal
    });
  },
  platformTeamProfile(signal) {
    return request("/api/platform-team/me", { requiresAuth: true, signal });
  },
  readGroqBillingEvidence(period, signal) {
    return request(`/api/platform-team/groq-billing-evidence?${new URLSearchParams(period)}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  recordGroqBillingEvidence(invoice, signal) {
    return request("/api/platform-team/groq-billing-evidence", {
      method: "POST", requiresAuth: true, body: JSON.stringify(invoice), signal
    });
  },
  readGroqWorkspaceAllocations(invoiceId, signal) {
    return request(`/api/platform-team/groq-billing-evidence/${encodeURIComponent(invoiceId)}/workspace-allocations`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  recordGroqWorkspaceAllocations(invoiceId, allocation, signal) {
    return request(`/api/platform-team/groq-billing-evidence/${encodeURIComponent(invoiceId)}/workspace-allocations`, {
      method: "POST", requiresAuth: true, body: JSON.stringify(allocation), signal
    });
  },
  workspaceGroqBilledCost(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/groq-billed-cost`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  platformTeamWorkspaces(after, signal) {
    return platformTeamPage("workspaces", after, signal);
  },
  revalidatePlatformWorkspaceDirectory(brandIds, signal) {
    return request("/api/platform-team/workspaces/revalidate", {
      method: "POST", body: JSON.stringify({ brandIds }), requiresAuth: true, signal
    });
  },
  platformTrials(after, signal) {
    const search = after ? `?${new URLSearchParams({ after })}` : "";
    return request(`/api/platform-team/trials${search}`, { requiresAuth: true, cache: "no-store", signal });
  },
  updatePlatformTrial(brandId, values, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/trial`, {
      method: "PATCH", requiresAuth: true, signal, body: JSON.stringify(values)
    });
  },
  grantPlatformTrialPilot(brandId, values, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/trial/pilot`, {
      method: "POST", requiresAuth: true, signal, body: JSON.stringify(values)
    });
  },
  platformWorkspaceSetup(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/setup`, { requiresAuth: true, signal });
  },
  platformAssistantSettings(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/assistant-settings`, {
      requiresAuth: true, signal
    });
  },
  updatePlatformAssistantSettings(brandId, values, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/assistant-settings`, {
      method: "PATCH", requiresAuth: true, signal, body: JSON.stringify(values)
    });
  },
  platformSubscriptionPortfolio(signal) {
    return request("/api/platform-team/subscription-portfolio", { requiresAuth: true, cache: "no-store", signal });
  },
  platformSubscriptionFinance(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/subscription-finance`, {
      requiresAuth: true, signal
    });
  },
  platformWalletLedger(brandId, signal) {
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/wallet-ledger`, {
      requiresAuth: true, signal
    });
  },
  platformFundedUsageReview(brandId, after, signal) {
    const query = after ? `?${new URLSearchParams({ after })}` : "";
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/funded-usage-review${query}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  platformRegionalFundedUsageReview(brandId, after, signal) {
    const query = after ? `?${new URLSearchParams({ after })}` : "";
    return request(`/api/platform-team/workspaces/${encodeURIComponent(brandId)}/regional-funded-usage-review${query}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  retryPlatformDelivery(brandId, eventId, reason) {
    const workspace = encodeURIComponent(brandId);
    const event = encodeURIComponent(eventId);
    return request(`/api/platform-team/workspaces/${workspace}/delivery-review/${event}/retry`, {
      method: "POST", requiresAuth: true, body: JSON.stringify({ reason, confirmedNotDelivered: true })
    });
  },
  platformOwnerTransfers(signal) {
    return request("/api/platform-team/owner-transfers", { requiresAuth: true, signal });
  },
  requestPlatformOwnerTransfer(recipientId) {
    return request("/api/platform-team/owner-transfers", {
      method: "POST", requiresAuth: true, body: JSON.stringify({ recipientId })
    });
  },
  resolvePlatformOwnerTransfer(transferId, accept) {
    const id = encodeURIComponent(transferId);
    return request(`/api/platform-team/owner-transfers/${id}${accept ? "/accept" : ""}`, {
      method: accept ? "POST" : "DELETE", requiresAuth: true
    });
  },
  platformTeamAudit(cursor, signal) {
    const query = cursor ? `?${new URLSearchParams({ beforeAt: cursor.beforeAt, beforeId: cursor.beforeId })}` : "";
    return request(`/api/platform-team/audit${query}`, { requiresAuth: true, signal });
  },
  platformWorkspaceGrants(after, signal) {
    return platformTeamPage("workspace-scopes", after, signal);
  },
  platformWorkspacePermissions(scopeId, signal) {
    return request(`/api/platform-team/workspace-scopes/${encodeURIComponent(scopeId)}/permissions`, {
      requiresAuth: true, signal
    });
  },
  setPlatformWorkspaceRestriction(scopeId, permission, restricted) {
    const scope = encodeURIComponent(scopeId);
    const key = encodeURIComponent(permission);
    return request(`/api/platform-team/workspace-scopes/${scope}/permissions/${key}`, {
      method: "PUT", requiresAuth: true, body: JSON.stringify({ restricted })
    });
  },
  grantPlatformWorkspaceScope(payload) {
    return request("/api/platform-team/workspace-scopes", {
      method: "POST", body: JSON.stringify(payload), requiresAuth: true
    });
  },
  revokePlatformWorkspaceScope(scopeId) {
    return request(`/api/platform-team/workspace-scopes/${encodeURIComponent(scopeId)}`, {
      method: "DELETE", requiresAuth: true
    });
  },
  platformInvitationPermissions(signal) {
    return request("/api/platform-team/invitation-permissions", { requiresAuth: true, cache: "no-store", signal });
  },
  platformInvitationDelegations(memberId, after, signal) {
    return platformTeamPage(`members/${encodeURIComponent(memberId)}/invitation-delegations`, after, signal);
  },
  grantPlatformInvitationDelegation(memberId, details, signal) {
    return request(`/api/platform-team/members/${encodeURIComponent(memberId)}/invitation-delegations`, {
      method: "POST", requiresAuth: true, body: JSON.stringify(details), signal
    });
  },
  revokePlatformInvitationDelegation(memberId, delegationId, signal) {
    return request(`/api/platform-team/members/${encodeURIComponent(memberId)}/invitation-delegations/${encodeURIComponent(delegationId)}`, {
      method: "DELETE", requiresAuth: true, signal
    });
  },
  platformTeamInvitations(after, signal) {
    return platformTeamPage("invitations", after, signal);
  },
  createPlatformInvitation(email, role, delivery = "manual") {
    return request("/api/platform-team/invitations", {
      method: "POST", requiresAuth: true, body: JSON.stringify({ email, role, delivery })
    });
  },
  resendPlatformInvitation(invitationId, delivery = "manual") {
    return request(`/api/platform-team/invitations/${encodeURIComponent(invitationId)}/resend`, {
      method: "POST", requiresAuth: true, body: JSON.stringify({ delivery })
    });
  },
  revokePlatformInvitation(invitationId) {
    return request(`/api/platform-team/invitations/${encodeURIComponent(invitationId)}`, {
      method: "DELETE", requiresAuth: true
    });
  },
  acceptPlatformInvitation(token) {
    return request("/api/platform-team/invitations/accept", {
      method: "POST", requiresAuth: true, body: JSON.stringify({ token })
    });
  },
  platformTeamMemberCounts(signal) {
    return request("/api/platform-team/member-counts", { requiresAuth: true, signal });
  },
  platformTeamMemberMfa(memberId, signal) {
    return request(`/api/platform-team/members/${encodeURIComponent(memberId)}/mfa`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  platformTeamMembers(after, signal, filters) {
    if (!filters) return platformTeamPage("members", after, signal);
    const query = new URLSearchParams(filters);
    if (after) query.set("after", after);
    return request(`/api/platform-team/members?${query}`, { requiresAuth: true, signal });
  },
  updatePlatformTeamMember(userId, changes) {
    return request(`/api/platform-team/members/${encodeURIComponent(userId)}`, {
      method: "PATCH", requiresAuth: true, body: JSON.stringify(changes)
    });
  },
  workspaceTeamAnalytics(brandId, after, signal) {
    const query = after ? `?after=${encodeURIComponent(after)}` : "";
    return workspaceTeamRequest(brandId, `activity-analytics${query}`, { signal });
  },
  checkWorkspaceTeamAnalyticsAccess(brandId, signal) {
    return workspaceTeamRequest(brandId, "activity-analytics?view=access", { signal });
  },
  workspaceTeamActivity(signal, after) {
    const query = after ? `?after=${encodeURIComponent(after)}` : "";
    return request(`/api/workspace-team/activity${query}`, { requiresAuth: true, signal });
  },
  markWorkspaceActivityRead(eventId) {
    return request(`/api/workspace-team/activity/${encodeURIComponent(eventId)}/read`, {
      method: "PUT", requiresAuth: true
    });
  },
  workspaceSetupProgress(brandId, signal) {
    return request(`/api/setup-progress/${encodeURIComponent(brandId)}`, { requiresAuth: true, signal });
  },
  confirmWorkspaceSetup(brandId, flag) {
    return request(`/api/setup-progress/${encodeURIComponent(brandId)}/${encodeURIComponent(flag)}`, {
      method: "PUT", requiresAuth: true
    });
  },
  listWorkspaceTeam(signal) {
    return request("/api/workspace-team", { requiresAuth: true, signal });
  },
  acceptWorkspaceInvitation(token) {
    return request("/api/workspace-team/invitations/accept", {
      method: "POST", requiresAuth: true, body: JSON.stringify({ token })
    });
  },
  listWorkspaceOwnershipTransfers(signal) {
    return request("/api/workspace-team/ownership-transfers", { requiresAuth: true, signal, cache: "no-store" });
  },
  workspaceTransferBillingAdvisory(brandId, signal) {
    return request(`/api/workspace-team/${encodeURIComponent(brandId)}/ownership-transfers/billing-blockers`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  requestWorkspaceOwnershipTransfer(brandId, recipientId) {
    return workspaceTeamRequest(brandId, "ownership-transfers", { method: "POST", payload: { recipientId } });
  },
  resolveWorkspaceOwnershipTransfer(brandId, id, accept) {
    return workspaceTeamRequest(brandId, `ownership-transfers/${encodeURIComponent(id)}${accept ? "/accept" : ""}`, {
      method: accept ? "POST" : "DELETE"
    });
  },
  customerAssistantSettings(brandId, signal) {
    return request(`/api/workspace-team/${encodeURIComponent(brandId)}/assistant-settings`, { requiresAuth: true, signal });
  },
  updateCustomerAssistantSettings(brandId, values, signal) {
    return request(`/api/workspace-team/${encodeURIComponent(brandId)}/assistant-settings`, {
      requiresAuth: true, method: "PATCH", body: JSON.stringify(values), signal
    });
  },
  customerAssistantSettingsHistory(brandId, signal) {
    return request(`/api/workspace-team/${encodeURIComponent(brandId)}/assistant-settings/audit`, { requiresAuth: true, signal });
  },
  workspaceTeamMembers(brandId, signal) {
    return workspaceTeamRequest(brandId, "members", { signal });
  },
  workspaceTeamInvitations(brandId, signal) {
    return workspaceTeamRequest(brandId, "invitations", { signal });
  },
  updateWorkspaceMember(brandId, userId, field, value) {
    return workspaceTeamRequest(brandId, `members/${encodeURIComponent(userId)}/${field}`, {
      method: "PATCH", payload: { [field]: value }
    });
  },
  setWorkspaceMemberPermission(brandId, userId, permission, allowed) {
    return workspaceTeamRequest(brandId,
      `members/${encodeURIComponent(userId)}/permissions/${encodeURIComponent(permission)}`,
      { method: "PUT", payload: { allowed } });
  },
  setWorkspaceDowngradeRetention(brandId, replacementId, memberIds) {
    return workspaceTeamRequest(brandId, `downgrades/${encodeURIComponent(replacementId)}/retention`, {
      method: "PUT", payload: { memberIds }
    });
  },
  workspaceMemberAudit(brandId, signal) {
    return workspaceTeamRequest(brandId, "member-audit", { signal });
  },
  workspaceInvitationHistory(brandId, before, signal) {
    const query = before ? "?" + new URLSearchParams({ before }) : "";
    return workspaceTeamRequest(brandId, "invitation-history" + query, { signal });
  },
  createWorkspaceInvitation(brandId, email, role, delivery = "manual", readOverrides) {
    return workspaceTeamRequest(brandId, "invitations", { method: "POST", payload: { email, role, delivery, readOverrides } });
  },
  resendWorkspaceInvitation(brandId, invitationId, delivery = "manual") {
    return workspaceTeamRequest(brandId, `invitations/${encodeURIComponent(invitationId)}/resend`, { method: "POST", payload: { delivery } });
  },
  revokeWorkspaceInvitation(brandId, invitationId) {
    return workspaceTeamRequest(brandId, `invitations/${encodeURIComponent(invitationId)}`, { method: "DELETE" });
  },
  subscriptionPlans(brandId, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/plans`, { requiresAuth: true, signal, cache: "no-store" });
  },
  subscriptionStatus(brandId, { signal } = {}) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}`, { requiresAuth: true, signal, cache: "no-store" }); },
  workspaceRetention(brandId, { signal } = {}) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/retention`, { requiresAuth: true, signal, cache: 'no-store' }); },
  checkBillingOwnerAccess(brandId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/owner-access`, {
      requiresAuth: true, signal, cache: "no-store"
    });
  },
  subscriptionPayments(brandId, { signal } = {}) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/payments`, { requiresAuth: true, signal, cache: "no-store" }); },
  walletSummary(brandId) { return request(`/api/wallet/${encodeURIComponent(brandId)}/summary`, { requiresAuth: true }); },
  creditBalance(brandId, signal) { return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-balance`, { requiresAuth: true, cache: "no-store", signal }); },
  creditDebitSchedule(brandId, signal) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-debit-schedule`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  creditUsage(brandId, from, to, signal) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-usage?${new URLSearchParams({ from, to })}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  sharedCreditUsage(brandId, from, to, signal) {
    return request(`/api/analytics/${encodeURIComponent(brandId)}/credit-usage?${new URLSearchParams({ from, to })}`, {
      requiresAuth: true, cache: "no-store", signal
    });
  },
  creditSpending(brandId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-spending`, { requiresAuth: true, signal, cache: 'no-store' });
  },
  creditBillingHistory(brandId, { cursor, signal } = {}) {
    const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-history${query}`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  creditInvoice(brandId, invoiceId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-history/invoices/${encodeURIComponent(invoiceId)}`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  creditNotifications(brandId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-notifications`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  updateCreditNotifications(brandId, preferences, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-notifications`, {
      requiresAuth: true, signal, cache: 'no-store', method: 'PUT', body: JSON.stringify(preferences)
    });
  },
  creditPaymentMethod(brandId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-payment-method`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  prepareCreditCardChange(brandId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-payment-method/card-checkout`, {
      requiresAuth: true, signal, cache: 'no-store', method: 'POST'
    });
  },
  creditOffer() { return request('/api/billing/credit-offer', { requiresAuth: true }); },
  regionalMandateConsent(brandId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-checkout/mandate-consent`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  acceptRegionalMandateConsent(brandId, terms, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-checkout/mandate-consent`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', body: JSON.stringify({ terms }), signal
    });
  },
  setupInrMandate(brandId, reviewId, requestId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-checkout/mandate-setup`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', body: JSON.stringify({ reviewId, requestId }), signal
    });
  },
  quoteInrPrepaidRecharge(brandId, requestId, packageVersion, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-recharge/quote`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', body: JSON.stringify({ requestId, packageVersion }), signal
    });
  },
  acceptInrPrepaidQuote(brandId, quote, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-recharge/quote/accept`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', body: JSON.stringify({ consentVersion: 'regional-prepaid-v1', quote }), signal
    });
  },
  prepareInrPrepaidOrder(brandId, requestId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-recharge/order`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', body: JSON.stringify({ requestId }), signal
    });
  },
  authorizeInrPrepaidWindow(brandId, quoteId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-recharge/${encodeURIComponent(quoteId)}/checkout-window`, {
      requiresAuth: true, cache: 'no-store', method: 'POST', signal
    });
  },
  regionalPrepaidBalance(brandId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-prepaid-balance`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  regionalWebsiteUsage(brandId, { from, to }, signal) {
    const search = new URLSearchParams({ from, to });
    return request(`/api/staging-website-qa/usage/${encodeURIComponent(brandId)}?${search}`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  regionalSpendingCaps(brandId, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-spending-caps`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  updateRegionalSpendingCaps(brandId, payload, signal) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-spending-caps`, {
      method: 'PUT', body: JSON.stringify(payload), requiresAuth: true, cache: 'no-store', signal
    });
  },
  regionalPaymentEvidence(brandId, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/regional-payment-evidence`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  regionalCreditPricingPreview(signal) {
    return request('/api/checkout-plans?offer=regional-credit-preview-v1', { cache: 'no-store', signal });
  },
  creditRechargeQuote(credits) {
    return request(`/api/billing/credit-offer/recharge-quote?credits=${encodeURIComponent(credits)}`, { requiresAuth: true });
  },
  createCreditRecharge(brandId, quote) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-recharges`, {
      requiresAuth: true,
      method: 'POST',
      body: JSON.stringify({ credits: quote.credits, expectedPriceVersion: quote.priceVersion,
        expectedTotalPaise: quote.totalMinor, expectedTaxBps: quote.taxBps })
    });
  },
  creditRechargeCheckout(brandId, rechargeId) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/credit-recharges/${encodeURIComponent(rechargeId)}/checkout`, {
      requiresAuth: true, cache: 'no-store'
    });
  },
  walletAnalytics(brandId, from, to) { return request(`/api/wallet/${encodeURIComponent(brandId)}/analytics?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { requiresAuth: true }); },
  walletRechargeQuote(brandId, netPaise) { return request(`/api/wallet/${encodeURIComponent(brandId)}/quote?netPaise=${encodeURIComponent(netPaise)}`, { requiresAuth: true }); },
  createWalletRecharge(brandId, quote) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/recharges`, {
      requiresAuth: true,
      method: 'POST',
      body: JSON.stringify({ netPaise: quote.netPaise, expectedTotalPaise: quote.totalPaise, expectedTaxBps: quote.taxBps })
    });
  },
  walletRechargeStatus(brandId, rechargeId, { signal } = {}) {
    return request(`/api/wallet/${encodeURIComponent(brandId)}/recharges/${encodeURIComponent(rechargeId)}`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  walletAutoTopupCurrent(brandId, { signal } = {}) {
    return request(`/api/wallet-auto-top-up/${encodeURIComponent(brandId)}/current`, { requiresAuth: true, signal, cache: 'no-store' });
  },
  walletAutoTopupQuote(brandId, netPaise, { signal } = {}) {
    return request(`/api/wallet-auto-top-up/${encodeURIComponent(brandId)}/quote?netPaise=${encodeURIComponent(netPaise)}`,
      { requiresAuth: true, signal, cache: 'no-store' });
  },
  createWalletAutoTopup(brandId, terms, { signal } = {}) {
    return request(`/api/wallet-auto-top-up/${encodeURIComponent(brandId)}/registrations`, {
      requiresAuth: true, method: 'POST', signal, body: JSON.stringify(terms)
    });
  },
  walletAutoTopupAction(brandId, consentId, action, { signal } = {}) {
    return request(`/api/wallet-auto-top-up/${encodeURIComponent(brandId)}/registrations/${encodeURIComponent(consentId)}/${encodeURIComponent(action)}`,
      { requiresAuth: true, method: 'POST', signal });
  },
  spendingCaps(brandId, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/spending-caps`, { requiresAuth: true, signal, cache: 'no-store' });
  },
  updateSpendingCaps(brandId, payload, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/spending-caps`, {
      requiresAuth: true, method: 'PUT', signal, body: JSON.stringify(payload)
    });
  },
  planChangeQuote(brandId, targetPlanId) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/plan-change-quote?targetPlanId=${encodeURIComponent(targetPlanId)}`, { requiresAuth: true }); },
  paidUpgradeStatus(brandId, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/paid-upgrade`, {
      requiresAuth: true, signal, cache: 'no-store'
    });
  },
  paidUpgradeQuote(brandId, targetPlanId, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/paid-upgrade/quote`, {
      requiresAuth: true, signal, method: 'POST', body: JSON.stringify({ targetPlanId })
    });
  },
  paidUpgradeAction(brandId, quoteId, operation, consent, { signal } = {}) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}/paid-upgrade/${encodeURIComponent(quoteId)}/${operation}`, {
      requiresAuth: true, signal, method: 'POST', ...(consent ? { body: JSON.stringify(consent) } : {})
    });
  },
  subscriptionRenewalStatus(brandId, { signal } = {}) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/renewal`, { requiresAuth: true, signal, cache: "no-store" }); },
  subscriptionRenewalRecovery(brandId) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/renewal/recovery`, { requiresAuth: true }); },
  startSubscriptionRenewal(brandId, consentVersion, targetPlanId, expectedPaidUntil) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/renewal`, { requiresAuth: true, method: 'POST', body: JSON.stringify({ consentVersion, targetPlanId, expectedPaidUntil }) }); },
  refreshSubscriptionRenewal(brandId) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/renewal/refresh`, { requiresAuth: true, method: 'POST' }); },
  planAccess(brandId) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/access`, { requiresAuth: true }); },
  startSubscription(brandId, planId, consentVersion, expectedTrialCredits) {
    return request(`/api/subscriptions/${encodeURIComponent(brandId)}`, {
      requiresAuth: true, method: 'POST', body: JSON.stringify({ planId, consentVersion, expectedTrialCredits })
    });
  },
  subscriptionAction(brandId, action, body) { return request(`/api/subscriptions/${encodeURIComponent(brandId)}/${action}`, { requiresAuth: true, method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }); },
  adminBillingIssues(signal) { return request('/api/admin/billing/issues', { requiresAuth: true, cache: 'no-store', signal }); },
  adminUpgradeReviews(signal) { return request('/api/admin/billing/upgrade-reviews', { requiresAuth: true, cache: 'no-store', signal }); },
  adminUpgradeEvidence(quoteId) {
    return request(`/api/admin/billing/upgrade-reviews/${encodeURIComponent(quoteId)}`, { requiresAuth: true, cache: 'no-store' });
  },
  adminWalletAutoTopupEvidence(reservationId) {
    return request(`/api/admin/billing/wallet-auto-topup-reviews/${encodeURIComponent(reservationId)}`, {
      requiresAuth: true, cache: 'no-store'
    });
  },
  reconcileWalletAutoTopupRefund(reservationId) {
    return request(`/api/admin/billing/wallet-auto-topup-reviews/${encodeURIComponent(reservationId)}/reverse-full-refund`, {
      requiresAuth: true, method: 'POST', cache: 'no-store'
    });
  },
  adminWalletRechargeIssues(signal) { return request('/api/admin/billing/wallet-recharge-issues', { requiresAuth: true, cache: 'no-store', signal }); },
  adminFindWalletRecharge(reference, signal) {
    return request(`/api/admin/billing/wallet-recharge-issues/lookup?reference=${encodeURIComponent(reference)}`, {
      requiresAuth: true, cache: 'no-store', signal
    });
  },
  adminWalletRefundEvidence(rechargeId) {
    return request(`/api/admin/billing/wallet-recharge-issues/${encodeURIComponent(rechargeId)}/refunds`, { requiresAuth: true });
  },
  reconcileWalletRechargeRefund(rechargeId, refundId) {
    return request(`/api/admin/billing/wallet-recharge-issues/${encodeURIComponent(rechargeId)}/reverse-full-refund`, {
      requiresAuth: true, method: 'POST', body: JSON.stringify({ refundId: refundId || undefined })
    });
  },
  recoverWalletRechargeOrder(rechargeId, orderId) { return request(`/api/admin/billing/wallet-recharge-issues/${encodeURIComponent(rechargeId)}/recover-order`, { requiresAuth: true, method: 'POST', body: JSON.stringify({ orderId }) }); },
  findWalletRechargeOrder(rechargeId) { return request(`/api/admin/billing/wallet-recharge-issues/${encodeURIComponent(rechargeId)}/find-order`, { requiresAuth: true, method: 'POST' }); },
  adminBillingIssueActions(subscriptionId) { return request(`/api/admin/billing/issues/${encodeURIComponent(subscriptionId)}/actions`, { requiresAuth: true }); },
  recordAdminBillingIssueAction(subscriptionId, reason, action) { return request(`/api/admin/billing/issues/${encodeURIComponent(subscriptionId)}/actions`, { requiresAuth: true, method: 'POST', body: JSON.stringify({ reason, action }) }); },
  getBillingPlans() { return request('/api/billing/plans', { requiresAuth: true }); },
  createBillingOrder(brandId, planId) { return request(`/api/billing/${encodeURIComponent(brandId)}/orders`, { requiresAuth: true, method: 'POST', body: JSON.stringify({ planId }) }); },
  reconcileBillingOrder(brandId, orderId) { return request(`/api/billing/${encodeURIComponent(brandId)}/orders/${encodeURIComponent(orderId)}/reconcile`, { requiresAuth: true, method: 'POST' }); },
  getAiTrialUsage(brandId, signal) {
    return request(`/api/ai-trial/${encodeURIComponent(brandId)}`, { requiresAuth: true, signal });
  },
  saveAiTrialLimit(brandId, payload) {
    return request(`/api/ai-trial/${encodeURIComponent(brandId)}`, {
      requiresAuth: true,
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },
  checkWorkspaceKnowledgeAccess(brandId, signal) {
    return request(`/api/knowledge/${encodeURIComponent(brandId)}/access?view=capabilities`, { requiresAuth: true, signal });
  },
  getKnowledgeDocuments(brandId, signal) {
    return request(`/api/knowledge/${encodeURIComponent(brandId)}/documents`, { requiresAuth: true, signal });
  },
  getKnowledgeDocumentText(brandId, documentId) {
    return request(`/api/knowledge/${brandId}/documents/${documentId}`, { requiresAuth: true });
  },
  saveKnowledgeDocumentText(brandId, payload, documentId) {
    return request(`/api/knowledge/${brandId}/documents${documentId ? `/${documentId}` : ""}`, {
      requiresAuth: true, method: documentId ? "PUT" : "POST", body: JSON.stringify(payload)
    });
  },
  uploadKnowledgeDocument(brandId, formData) {
    return request(`/api/knowledge/${brandId}/upload`, {
      requiresAuth: true,
      method: "POST",
      body: formData
    });
  },
  deleteKnowledgeDocument(brandId, documentId) {
    return request(`/api/knowledge/${brandId}/documents/${documentId}`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  getKnowledgePolicies(brandId, search = "") {
    const query = search ? `?search=${encodeURIComponent(search)}` : "";
    return request(`/api/knowledge/${brandId}/policies${query}`, { requiresAuth: true });
  },
  createKnowledgePolicy(brandId, payload) {
    return request(`/api/knowledge/${brandId}/policies`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  updateKnowledgePolicy(brandId, policyId, payload) {
    return request(`/api/knowledge/${brandId}/policies/${policyId}`, {
      requiresAuth: true,
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },
  deleteKnowledgePolicy(brandId, policyId, expectedUpdatedAt) {
    const query = expectedUpdatedAt ? "?" + new URLSearchParams({ expectedUpdatedAt }) : "";
    return request(`/api/knowledge/${brandId}/policies/${policyId}${query}`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  getKnowledgeFaqs(brandId, search = "") {
    const query = search ? `?search=${encodeURIComponent(search)}` : "";
    return request(`/api/knowledge/${brandId}/faqs${query}`, { requiresAuth: true });
  },
  createKnowledgeFaq(brandId, payload) {
    return request(`/api/knowledge/${brandId}/faqs`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  updateKnowledgeFaq(brandId, faqId, payload) {
    return request(`/api/knowledge/${brandId}/faqs/${faqId}`, {
      requiresAuth: true,
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },
  deleteKnowledgeFaq(brandId, faqId, expectedUpdatedAt) {
    const query = expectedUpdatedAt ? "?" + new URLSearchParams({ expectedUpdatedAt }) : "";
    return request(`/api/knowledge/${brandId}/faqs/${faqId}${query}`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  saveOnboardingBrandSetup(payload) {
    return request("/api/onboarding/brand-setup", {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  getOnboardingShopifyStatus(brandId) {
    return request(`/api/onboarding/shopify/status?brandId=${encodeURIComponent(brandId)}`, {
      requiresAuth: true
    });
  },
  testOnboardingShopifyConnection(payload) {
    return request("/api/onboarding/shopify/test-connection", {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  completeOnboarding() {
    return request("/api/onboarding/complete", {
      requiresAuth: true,
      method: "POST"
    });
  },
  checkPlaygroundAccess(brandId, signal) {
    return request(`/api/chat/playground/${encodeURIComponent(brandId)}/access`, { requiresAuth: true, cache: "no-store", signal });
  },
  chat({ brandId, message, sessionToken, teamMode = false, signal }) {
    return request(teamMode ? "/api/chat/playground" : "/api/chat", {
      requiresAuth: teamMode,
      method: "POST",
      signal,
      body: JSON.stringify({
        brandId,
        message,
        sessionToken
      })
    });
  },
  getChannelReviewQueue(brandId, before, signal) {
    return request(`/api/channel-inbox/${encodeURIComponent(brandId)}${before ? `?before=${encodeURIComponent(before)}` : ''}`, { requiresAuth: true, signal });
  },
  getConversationHandoff(brandId, channel, customerId, signal) {
    return request(`/api/conversations/${encodeURIComponent(brandId)}/${encodeURIComponent(channel)}/${encodeURIComponent(customerId)}/handoff`, { requiresAuth: true, signal });
  },
  setConversationHandoff(brandId, channel, customerId, paused) {
    return request(`/api/conversations/${encodeURIComponent(brandId)}/${encodeURIComponent(channel)}/${encodeURIComponent(customerId)}/handoff`, {
      requiresAuth: true, method: 'PUT', body: JSON.stringify({ paused })
    });
  },
  reviewChannelMessage(brandId, id, values) {
    return request(`/api/channel-inbox/${encodeURIComponent(brandId)}/${encodeURIComponent(id)}/review`, {
      requiresAuth: true, method: 'POST', body: JSON.stringify(values)
    });
  },
  getShopifyStatus(brandId) {
    return request(`/api/integrations/shopify/${brandId}/status`, { requiresAuth: true });
  },
  startShopifyConnection(brandId, payload) {
    return request(`/api/integrations/shopify/${brandId}/connect`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  disconnectShopify(brandId) {
    return request(`/api/integrations/shopify/${brandId}/connection`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  syncShopify(brandId) {
    return request(`/api/integrations/shopify/${brandId}/sync`, {
      requiresAuth: true,
      method: "POST"
    });
  },
  getShopifyProducts(brandId) {
    return request(`/api/integrations/shopify/${brandId}/products`, { requiresAuth: true });
  },
  getInstagramStatus(brandId) {
    return request(`/api/instagram/${brandId}/status`, { requiresAuth: true });
  },
  startInstagramConnection(brandId, expectedUsername) {
    return request(`/api/instagram/${brandId}/connect`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify({ returnPath: "/settings", expectedUsername })
    });
  },
  disconnectInstagram(brandId) {
    return request(`/api/instagram/${brandId}/connection`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  sendInstagramMessage(brandId, customerId, text, requestId, reviewEventId) {
    return request(`/api/instagram/${brandId}/send`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify({ customerId, text, requestId, reviewEventId })
    });
  },
  getWhatsAppStatus(brandId) {
    return request(`/api/whatsapp/${brandId}/status`, { requiresAuth: true });
  },
  completeWhatsAppConnection(brandId, payload) {
    return request(`/api/whatsapp/${brandId}/complete`, {
      requiresAuth: true,
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  disconnectWhatsApp(brandId) {
    return request(`/api/whatsapp/${brandId}/connection`, {
      requiresAuth: true,
      method: "DELETE"
    });
  },
  getAnalytics(brandId, days = 30, signal) {
    return request(`/api/analytics/${encodeURIComponent(brandId)}?days=${days}`, { requiresAuth: true, signal });
  },
  getConversationAssignees(brandId, signal) {
    return request(`/api/conversations/${encodeURIComponent(brandId)}/assignees`, { requiresAuth: true, signal });
  },
  assignConversation(brandId, channel, customerId, assigneeId) {
    const path = [brandId, channel, customerId].map(encodeURIComponent).join("/");
    return request(`/api/conversations/${path}/assignment`, {
      requiresAuth: true, method: "PUT", body: JSON.stringify({ assigneeId })
    });
  },
  getWorkspaceTeamConversations(brandId, channel, scope, signal) {
    const params = new URLSearchParams({ scope });
    if (channel !== "all") params.set("channel", channel);
    return request(`/api/conversations/${encodeURIComponent(brandId)}?${params}`, { requiresAuth: true, signal });
  },
  getConversations(brandId, days = null) {
    const timeFilter = days ? `?days=${days}` : "";
    return request(`/api/conversations/${brandId}${timeFilter}`, { requiresAuth: true });
  },
  // Get conversations filtered by channel ('widget' | 'whatsapp' | 'instagram')
  getConversationsByChannel(brandId, channel, days = null) {
    const params = new URLSearchParams({ channel });
    if (days) params.set("days", String(days));
    return request(`/api/conversations/${brandId}?${params.toString()}`, { requiresAuth: true });
  },
  // Send a manual WhatsApp message from the dashboard
  sendWhatsAppMessage(brandId, to, text, requestId, reviewEventId) {
    return request('/api/whatsapp/send', {
      method: 'POST',
      requiresAuth: true,
      body: JSON.stringify({ brandId, to, text, requestId, reviewEventId })
    });
  },
  getBrands() {
    return request("/api/brands", { requiresAuth: true });
  },
  getBrandSettings(brandId) {
    return request(`/api/brands/${brandId}/settings`, { requiresAuth: true });
  },
  updateBrandSettings(brandId, payload) {
    return request(`/api/brands/${brandId}/settings`, {
      requiresAuth: true,
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }
};
