import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { WalletAutoTopupRefundReview } from '../components/WalletAutoTopupRefundReview';
import { useVisibleTab } from '../hooks/useVisibleTab';
import { billingTestAvailable } from '../lib/billingTest';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const REASONS = {
  manual_payment_review: 'Payment needs manual review',
  cancellation_unconfirmed: 'Cancellation not confirmed',
  trial_ended_without_verified_paid_period: 'Trial ended without verified payment',
  paid_period_ended_without_verified_renewal: 'Paid period ended without verified renewal',
  authorization_deadline_approaching: 'Authorization deadline approaching',
  authorization_window_missed: 'Authorization window missed; close mandate before retry',
  mandate_completed_before_paid_access_end: 'Mandate completed; arrange renewal before paid access ends',
  renewal_mandate_halted: 'Recurring payment mandate halted',
  renewal_payment_pending: 'Renewal payment pending near paid access end'
};

const REVIEW_HOLD_LABELS = {
  payment: 'Subscription payment',
  renewal_charge: 'Renewal charge',
  subscription_refund: 'Subscription refund'
};

function dateLabel(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}

const upgradeCurrency = (paise, currency) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency
}).format(paise / 100);

function UpgradeRecoveryReview({ issue }) {
  const [state, setState] = useState({ loading: false, evidence: null, failed: false });
  const { loading, evidence, failed } = state;
  async function loadEvidence() {
    setState(current => ({ ...current, loading: true, failed: false }));
    try {
      setState({ loading: false, evidence: await api.adminUpgradeEvidence(issue.quote_id), failed: false });
    } catch {
      setState(current => ({ ...current, loading: false, failed: true }));
    }
  }
  const findings = [
    issue.proration_financial_review_reason === 'refund' && 'Refund verified',
    issue.proration_financial_review_reason === 'dispute' && 'Dispute verified',
    issue.proration_partial_review_at && 'Partial payment',
    issue.paid_handoff_hold_reason && 'Mandate handoff on hold',
    issue.recovery_review_at && 'Recovery needs review'
  ].filter(Boolean);
  return <article className="space-y-2 rounded-2xl border border-line bg-panel p-5 text-sm text-ink">
    <h3 className="font-semibold">{findings.join(' · ') || 'Plan upgrade needs review'}</h3>
    <p className="break-all text-xs text-muted">Quote {issue.quote_id} · Subscription {issue.subscription_id}</p>
    {issue.paid_handoff_hold_reason && <p>Handoff hold reason: {issue.paid_handoff_hold_reason.replaceAll('_', ' ')}</p>}
    {issue.paid_handoff_candidate_closed_at && <p>Replacement mandate closure verified {dateLabel(issue.paid_handoff_candidate_closed_at)} IST.</p>}
    <button type="button" className="rounded-xl border border-line px-3 py-2 font-semibold disabled:opacity-50"
      onClick={loadEvidence} disabled={loading}>{loading ? 'Loading payment evidence…' : evidence ? 'Refresh payment evidence' : 'View payment evidence'}</button>
    {failed && <p role="alert">Could not load upgrade evidence. Try again.</p>}
    {evidence && <div className="space-y-2 rounded-xl border border-line p-3">
      <p>Quoted total {upgradeCurrency(evidence.quote.total_paise, evidence.quote.currency)} · Provider refund total {upgradeCurrency(evidence.intent.proration_provider_refunded_paise, evidence.quote.currency)}</p>
      <p className="break-all">Payment link {evidence.intent.proration_link_id || 'pending'} · Payment {evidence.intent.proration_payment_id || 'pending'}</p>
      <p>Original renewal date {dateLabel(evidence.quote.period_end)} IST.</p>
      {evidence.intent.applied_at && <p>Upgrade applied {dateLabel(evidence.intent.applied_at)} IST.</p>}
      <h4 className="font-semibold">Verified refund records</h4>
      {evidence.refunds.length ? <ul className="space-y-1">
        {evidence.refunds.map(refund => <li key={refund.provider_refund_id} className="break-all">
          {refund.provider_refund_id} · {upgradeCurrency(refund.amount_paise, refund.currency)} · {dateLabel(refund.recorded_at)} IST
        </li>)}
      </ul> : <p>No processed refund records.</p>}
      <h4 className="font-semibold">Dispute observations</h4>
      {evidence.disputeObservations.length ? <ul className="space-y-1">
        {evidence.disputeObservations.map(observation => <li key={observation.id} className="break-all">
          {observation.provider_dispute_id} · {observation.status.replaceAll('_', ' ')} · {observation.phase.replaceAll('_', ' ')}
          {' · '}{upgradeCurrency(observation.amount_paise, evidence.quote.currency)}
          {' · '}{observation.amount_deducted_paise === null ? 'Deduction unreported' : `Deducted ${upgradeCurrency(observation.amount_deducted_paise, evidence.quote.currency)}`}
          {' · '}{dateLabel(observation.observed_at)} IST
        </li>)}
      </ul> : <p>No verified dispute observations.</p>}
      {evidence.truncated && <p>Showing up to 50 recent records per evidence type.</p>}
    </div>}
  </article>;
}

const ACTION_LABELS = {
  acknowledged: 'Acknowledged',
  provider_checked: 'Provider checked',
  customer_contacted: 'Customer contacted',
  escalated: 'Escalated'
};

function FinancialEvidence({ evidence, mandate }) {
  if (!evidence) return null;
  if (evidence.scope === 'recorded_subscription_mandates') return <details className="mt-2 rounded-lg border border-line p-2">
    <summary className="cursor-pointer font-semibold">Payment evidence · {evidence.mandates.length} recorded mandates</summary>
    <p className="mt-1">{evidence.invoiceCount} invoices inspected across current, earlier and replacement mandates. This snapshot does not confirm financial resolution.</p>
    {evidence.mandates.map(item => <FinancialEvidence key={item.subscriptionId} evidence={item} mandate={item} />)}
  </details>;
  const money = (amount, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount / 100);
  return <details className="mt-2 rounded-lg border border-line p-2">
    <summary className="cursor-pointer font-semibold">Payment evidence · {mandate ? `${mandate.subscriptionId} · ${mandate.status}` : 'current mandate only'}</summary>
    <p className="mt-1">{evidence.invoiceCount} invoices inspected. {mandate ? 'This section covers the identified mandate.' : 'Earlier mandates are outside this snapshot.'} This check does not confirm resolution.</p>
    {evidence.paidInvoices?.length ? <div className="mt-2 overflow-x-auto"><table className="w-full text-left">
      <thead><tr><th className="p-1">Invoice / Payment</th><th className="p-1">Amount</th><th className="p-1">Provider refunded</th><th className="p-1">Local ledger</th></tr></thead>
      <tbody>{evidence.paidInvoices.map(invoice => <tr key={invoice.invoiceId}>
        <td className="p-1">{invoice.invoiceId}<br />{invoice.paymentId}</td>
        <td className="p-1">{money(invoice.amountPaise, invoice.currency)}</td>
        <td className="p-1">{money(invoice.refundedPaise, invoice.currency)} · {invoice.paymentStatus}</td>
        <td className="p-1">{{ matches: 'Matches', not_recorded: 'Not recorded', outside_recurring_ledger: 'Outside recurring ledger', mismatch: 'Mismatch' }[invoice.ledgerStatus]}
          {invoice.ledgerDifferences?.length ? <div>{invoice.ledgerDifferences.map(key => ({
            payment: 'Payment ID', amount: 'Amount', mandate: 'Mandate', period: 'Billing period', invoice: 'Invoice linkage'
          })[key]).filter(Boolean).join(', ')}</div> : null}
          {invoice.refundAudit && <details className="mt-1">
            <summary className="cursor-pointer">Refund ledger · {money(invoice.refundAudit.recordedPaise, invoice.currency)}</summary>
            <p>{{ matches: 'Matches provider total', provider_ahead: 'Provider total exceeds recorded refunds', ledger_ahead: 'Recorded refunds exceed the provider total' }[invoice.refundAudit.status]}</p>
            {invoice.refundAudit.events.length > 0 && <ul className="mt-1 space-y-1">
              {invoice.refundAudit.events.map(event => <li key={event.refundId}>{event.refundId} · {money(event.amountPaise, invoice.currency)} · {dateLabel(event.recordedAt)} IST</li>)}
            </ul>}
          </details>}
        </td>
      </tr>)}</tbody>
    </table></div> : <p className="mt-1">No paid invoices found on this mandate.</p>}
    {evidence.nonPaidInvoices?.length > 0 && <ul className="mt-2 space-y-1" aria-label="Provider invoices without paid status">
      {evidence.nonPaidInvoices.map(invoice => <li key={invoice.invoiceId} className="break-words">
        {invoice.invoiceId} · {invoice.status.replaceAll('_', ' ')} · {invoice.reportedPaidPaise === null
          ? 'Paid amount unreported'
          : `Provider reports ${money(invoice.reportedPaidPaise, invoice.currency)} paid`}
      </li>)}
    </ul>}
    {evidence.nonPaidLedgerInvoiceIds?.length ? <p className="mt-1 text-rose-700">Local paid invoices not marked paid by provider: {evidence.nonPaidLedgerInvoiceIds.join(', ')}</p> : null}
    {evidence.missingProviderInvoiceIds?.length ? <p className="mt-1 text-rose-700">Local invoices absent from provider history: {evidence.missingProviderInvoiceIds.join(', ')}</p> : null}
  </details>;
}

const RENEWAL_REVIEW_SOURCES = {
  renewal_after_cancellation: 'Renewal charge at the cancellation boundary',
  same_plan_renewal: 'Charge review for a replacement AutoPay mandate',
  subscription_reactivation: 'Paid reactivation',
  scheduled_downgrade: 'Scheduled downgrade'
};
const RENEWAL_REVIEW_REASONS = {
  charge_after_cancellation: 'Payment timing requires review',
  payment_requires_review: 'Payment state requires review',
  invoice_requires_review: 'Invoice evidence requires review',
  atomic_application_rejected: 'Payment could not be applied'
};

function IssueActions({ issue }) {
  const [actions, setActions] = useState(null);
  const [renewalReview, setRenewalReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function loadActions() {
    setBusy(true);
    setError('');
    try {
      const result = await api.adminBillingIssueActions(issue.subscriptionId);
      setActions(result.actions || []);
      if (Array.isArray(result.renewalChargeReviews)) {
        setRenewalReview({ events: result.renewalChargeReviews, truncated: result.renewalChargeReviewsTruncated });
      }
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setBusy(false);
    }
  }
  async function record(action) {
    setBusy(true);
    setError('');
    try {
      const result = await api.recordAdminBillingIssueAction(issue.subscriptionId, issue.reason, action);
      setActions(current => [result.action, ...(current || []).filter(item => item.id !== result.action.id)]);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="mt-4 border-t border-line pt-3">
    <p className="text-xs text-muted">Record the action you actually completed. This log does not resolve the issue or change customer access.</p>
    <div className="mt-2 flex flex-wrap gap-2">
      {Object.entries(ACTION_LABELS).map(([action, label]) => <button key={action} type="button" disabled={busy} onClick={() => record(action)} className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">{action === 'provider_checked' ? 'Check payments and provider' : label}</button>)}
      <button type="button" disabled={busy} onClick={loadActions} className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">View activity</button>
    </div>
    {error ? <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p> : null}
    {renewalReview && (renewalReview.events.length > 0 || issue.reviewHolds?.includes('renewal_charge')) &&
      <section aria-label="Renewal charge review evidence" className="mt-3 space-y-2 text-xs">
        <h3 className="font-semibold">Renewal charge review evidence</h3>
        {renewalReview.truncated && <p className="text-muted">Showing the 50 most recent observations.</p>}
        {renewalReview.events.length === 0
          ? <p className="text-muted">No trigger evidence was recorded for this renewal hold.</p>
          : <ul className="space-y-2 text-muted">{renewalReview.events.map(event =>
            <li key={event.id} className="break-all">
              <p>{RENEWAL_REVIEW_SOURCES[event.source]} · {RENEWAL_REVIEW_REASONS[event.reason]}</p>
              <p>{dateLabel(event.recorded_at)} IST · Mandate {event.observed_provider_subscription_id}</p>
              {event.reported_invoice_id && <p>Reported invoice {event.reported_invoice_id}</p>}
              {event.reported_payment_id && <p>Reported payment {event.reported_payment_id}</p>}
            </li>
          )}</ul>}
      </section>}
    {actions ? <ul className="mt-2 space-y-1 text-xs text-muted">{actions.length ? actions.map(item => <li key={item.id}>{ACTION_LABELS[item.action] || item.action} · {dateLabel(item.created_at)} IST · {item.operator_user_id}{item.provider_evidence ? ` · Provider status: ${item.provider_evidence.status} at ${dateLabel(item.provider_evidence.checkedAt)} IST` : null}<FinancialEvidence evidence={item.provider_evidence?.financial} /></li>) : <li>No actions recorded.</li>}</ul> : null}
  </div>;
}

function WalletOrderRecovery({ issue, onRecovered }) {
  const [orderId, setOrderId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (issue.status !== 'intent' || issue.reviewRequired) return null;
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const result = await api.recoverWalletRechargeOrder(issue.rechargeId, orderId.trim());
      setMessage(`Verified order attached. Recharge status: ${result.recharge.status}.`);
      onRecovered();
    } catch (error) {
      setMessage(`Recovery failed: ${error.message}. Recheck the Razorpay order before retrying.`);
    } finally {
      setBusy(false);
    }
  }
  async function findOrder() {
    setBusy(true);
    setMessage('Searching Razorpay test orders by this recharge receipt…');
    try {
      const result = await api.findWalletRechargeOrder(issue.rechargeId);
      setMessage(`Verified order attached. Recharge status: ${result.recharge.status}.`);
      onRecovered();
    } catch (error) {
      setMessage(`Order lookup could not recover this intent: ${error.message}. Keep it in review; do not create a replacement order.`);
    } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="mt-3 space-y-2 border-t border-line pt-3">
    <button type="button" onClick={findOrder} disabled={busy} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{busy ? 'Checking provider…' : 'Find and verify order by receipt'}</button>
    <label htmlFor={`recover-${issue.rechargeId}`} className="block text-xs font-semibold">Razorpay order ID from provider dashboard</label>
    <div className="flex flex-wrap gap-2">
      <input id={`recover-${issue.rechargeId}`} value={orderId} onChange={event => setOrderId(event.target.value)} placeholder="order_…" autoComplete="off" className="min-w-60 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
      <button type="submit" disabled={busy || !/^order_[A-Za-z0-9]+$/.test(orderId.trim())} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{busy ? 'Verifying…' : 'Verify and attach order'}</button>
    </div>
    <p className="text-xs text-muted">Provider receipt, amount, currency and status must match this recharge. A captured payment may credit the wallet after verification.</p>
    {message ? <p role="status" className="text-xs">{message}</p> : null}
  </form>;
}

function WalletRefundEvidence({ rechargeId, canReconcile }) {
  const [evidence, setEvidence] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refundId, setRefundId] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [reconciled, setReconciled] = useState(false);

  async function reconcileRefund(event) {
    event.preventDefault();
    setError('');
    setReconciling(true);
    try {
      await api.reconcileWalletRechargeRefund(rechargeId, refundId.trim());
      setReconciled(true);
    } catch (error) {
      const messages = {
        provider_refund_not_full: 'Razorpay has not confirmed a full refund.',
        incomplete_processed_refunds: 'Razorpay’s processed refund records do not yet cover the full payment. Prepaid spending is on hold.',
        insufficient_available_credit: 'Available wallet credit is below the original recharge credit. The review remains open.',
        dispute_requires_review: 'A dispute is linked to this recharge. Review it before resolving the refund.',
        wallet_recharge_unavailable: 'Refund reconciliation is currently disabled.'
      };
      setError(messages[error.data?.error] || 'Could not reconcile this refund. Check the payment in Razorpay and try again.');
    } finally { setReconciling(false); }
  }

  async function loadEvidence() {
    setBusy(true);
    setError('');
    try { setEvidence(await api.adminWalletRefundEvidence(rechargeId)); }
    catch { setError('Could not load verified refunds. Try again.'); }
    finally { setBusy(false); }
  }
  return <div className="mt-3 space-y-2">
    <button type="button" onClick={loadEvidence} disabled={busy} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">
      {busy ? 'Loading verified refunds…' : evidence ? 'Refresh verified refunds' : 'View verified refunds'}
    </button>
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    {evidence && <div className="text-xs" role="status">
      {evidence.refunds.length ? <ul className="space-y-1">
        {evidence.refunds.map(refund => <li key={refund.refundId} className="break-all">
          <strong>{new Intl.NumberFormat('en-IN', { style: 'currency', currency: refund.currency }).format(Number(refund.amountPaise) / 100)}</strong>
          {' · '}{refund.refundId}{' · '}{refund.paymentId}{' · '}{dateLabel(refund.recordedAt)} IST
        </li>)}
      </ul> : <p>No verified refund events are recorded for this recharge.</p>}
      {evidence.truncated && <p>Showing the 50 most recently recorded refunds.</p>}
    </div>}
    {evidence && canReconcile && !reconciled && <form onSubmit={reconcileRefund} className="space-y-2 text-xs">
      <p>Teviq verifies all processed refunds with Razorpay before reversing the original wallet credit.</p>
      <label htmlFor={`refund-${rechargeId}`} className="block font-semibold">Razorpay refund ID (optional)</label>
      <div className="flex flex-wrap gap-2">
        <input id={`refund-${rechargeId}`} value={refundId} onChange={event => setRefundId(event.target.value)}
          placeholder="rfnd_…" autoComplete="off" pattern="rfnd_[A-Za-z0-9]+"
          className="min-w-56 rounded-lg border border-line px-3 py-2" />
        <button type="submit" disabled={busy || reconciling} className="rounded-lg border border-line px-3 py-2 font-semibold disabled:opacity-50">
          {reconciling ? 'Verifying refund…' : 'Reconcile full refund'}
        </button>
      </div>
    </form>}
    {reconciled && <p role="status" className="text-xs font-semibold">Full refund reconciled. Wallet credit was reversed.</p>}

  </div>;
}

const RECHARGE_REASONS = {
  processed_refund_webhook: 'Refund review',
  verified_recharge_full_refund: 'Full refund needs reconciliation',
  uncredited_refund_pending: 'Waiting for processed refund records',
  wallet_refund_payment_conflict: 'Refund records reference different payments',
  verified_recharge_dispute: 'Wallet payment dispute',
  provider_order_creation_unresolved: 'Order creation unresolved',
  payment_pending_over_24h: 'Payment pending over 24 hours'
};

function WalletRechargeReview({ issue, onRecovered }) {
  const canReconcile = issue.status === 'paid' && !issue.refundReversedAt &&
    !['verified_recharge_dispute', 'wallet_refund_payment_conflict'].includes(issue.reason);
  const status = issue.refundReversedAt ? 'Credit reversed'
    : issue.status === 'refunded' ? 'Refunded before wallet credit' : issue.status;
  return <article className="rounded-2xl border border-line bg-white p-5 text-sm text-ink">
    <p className="font-semibold">{issue.brandId} · {RECHARGE_REASONS[issue.reason] || issue.reason || 'Wallet recharge'}</p>
    <p className="mt-2 text-xs text-muted">Status: {status} · Amount: {new Intl.NumberFormat('en-IN', { style: 'currency', currency: issue.currency || 'INR' }).format(Number(issue.totalPaise) / 100)} · Created: {dateLabel(issue.createdAt)} IST</p>
    <p className="mt-1 break-all text-xs text-muted">Recharge: {issue.rechargeId} · Provider order: {issue.providerOrderId || 'not recorded'} · Provider payment: {issue.providerPaymentId || 'not recorded'}</p>
    {issue.reviewRequired && <p className="mt-2 text-xs font-semibold text-rose-700">Review the gateway evidence before resolving this recharge.</p>}
    {(issue.reviewRequired || ['paid', 'refunded'].includes(issue.status)) && <WalletRefundEvidence rechargeId={issue.rechargeId} canReconcile={canReconcile} />}
    <WalletOrderRecovery issue={issue} onRecovered={onRecovered} />
  </article>;
}

const emptyBillingScan = { loading: true, issues: [], walletMandateClosures: null, scanned: 0, truncated: false, error: '' };
const emptyWalletScan = { loading: true, issues: [], truncated: false, error: '' };
const emptyUpgradeScan = { loading: true, issues: [], truncated: false, error: false };
const emptyRechargeLookup = { loading: false, recharge: null, error: '' };
const reviewReadTimeoutMs = 15000;

export function AdminBillingReview({ isTeviqAdmin }) {
  const visibleRevision = useVisibleTab();

  if (!isTeviqAdmin) return <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-800">Admin access required.</p>;
  if (!billingTestAvailable()) return <p role="status" className="rounded-2xl border border-line bg-white p-5 text-ink">The billing review queue is available only in the isolated test billing environment.</p>;
  return visibleRevision === null ? null : <BillingReviewQueue key={visibleRevision} />;
}

function BillingReviewQueue() {
  const [state, setState] = useState(emptyBillingScan);
  const [walletState, setWalletState] = useState(emptyWalletScan);
  const [upgradeState, setUpgradeState] = useState(emptyUpgradeScan);
  const [reference, setReference] = useState('');
  const [lookup, setLookup] = useState(emptyRechargeLookup);
  const [accessDenied, setAccessDenied] = useState(false);
  const scanRequest = useRef(null);
  const lookupRequest = useRef(null);
  const canRefreshAfterAction = useRef(false);

  const denyAccess = useCallback(() => {
    canRefreshAfterAction.current = false;
    scanRequest.current?.abort();
    lookupRequest.current?.abort();
    setState(emptyBillingScan);
    setWalletState(emptyWalletScan);
    setUpgradeState(emptyUpgradeScan);
    setLookup(emptyRechargeLookup);
    setReference('');
    setAccessDenied(true);
  }, []);

  const load = useCallback(async () => {
    canRefreshAfterAction.current = true;
    scanRequest.current?.abort();
    lookupRequest.current?.abort();
    setAccessDenied(false);
    setState(emptyBillingScan);
    setWalletState(emptyWalletScan);
    setUpgradeState(emptyUpgradeScan);
    setLookup(emptyRechargeLookup);

    const timeout = 'The request timed out. Refresh to try again.';
    const request = startWorkspaceAccessCheck(() => {
      setState(current => current.loading ? { ...current, loading: false, error: timeout } : current);
      setWalletState(current => current.loading ? { ...current, loading: false, error: timeout } : current);
      setUpgradeState(current => current.loading ? { ...current, loading: false, error: true } : current);
    }, reviewReadTimeoutMs);
    scanRequest.current = request;

    function read(promise, onResult, onError) {
      return promise.then(result => {
        if (!request.signal.aborted) onResult(result);
      }).catch(error => {
        if (request.signal.aborted) return;
        if (error.status === 401 || error.status === 403) denyAccess();
        else onError(error);
      });
    }

    await Promise.all([
      read(api.adminBillingIssues(request.signal), billing => setState({
        loading: false, issues: billing.issues || [], walletMandateClosures: billing.walletMandateClosures || null,
        scanned: billing.scanned || 0, truncated: Boolean(billing.truncated), error: ''
      }), error => setState({ ...emptyBillingScan, loading: false, error: error.message || 'Request failed' })),
      read(api.adminWalletRechargeIssues(request.signal), wallet => setWalletState({
        loading: false, issues: wallet.issues || [], truncated: Boolean(wallet.truncated), error: ''
      }), error => setWalletState({ ...emptyWalletScan, loading: false, error: error.message || 'Request failed' })),
      read(api.adminUpgradeReviews(request.signal), upgrades => setUpgradeState({
        loading: false, issues: upgrades.reviews || [], truncated: upgrades.truncated, error: false
      }), () => setUpgradeState({ ...emptyUpgradeScan, loading: false, error: true }))
    ]);
    request.finish();
  }, [denyAccess]);

  async function findRecharge(event) {
    event.preventDefault();
    const value = reference.trim();
    if (!value || lookup.loading) return;
    setLookup({ ...emptyRechargeLookup, loading: true });
    const request = startWorkspaceAccessCheck(() => {
      setLookup({ ...emptyRechargeLookup, error: 'The recharge lookup timed out. Try again.' });
    }, reviewReadTimeoutMs);
    lookupRequest.current = request;
    try {
      const { recharge } = await api.adminFindWalletRecharge(value, request.signal);
      if (!request.signal.aborted) setLookup({ ...emptyRechargeLookup, recharge });
    } catch (error) {
      if (request.signal.aborted) return;
      if (error.status === 401 || error.status === 403) {
        denyAccess();
        return;
      }
      const message = error.status === 404 ? 'No matching recharge is available in the test workspace.'
        : error.status === 400 ? 'Enter the full recharge ID or Razorpay payment ID.'
          : 'Could not look up the recharge. Try again.';
      setLookup({ ...emptyRechargeLookup, error: message });
    } finally {
      request.finish();
    }
  }

  useEffect(() => {
    void load();
    return () => {
      canRefreshAfterAction.current = false;
      scanRequest.current?.abort();
      lookupRequest.current?.abort();
    };
  }, [load]);

  if (accessDenied) return <section className="space-y-3">
    <p role="alert">Billing review access is unavailable for this session.</p>
    <button type="button" onClick={load} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">
      Check billing review access again
    </button>
  </section>;

  function refreshAfterRecovery() {
    if (canRefreshAfterAction.current && document.visibilityState === 'visible') void load();
  }

  return <section className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-indigo-600">Test billing operations</p>
        <h1 className="mt-2 text-3xl font-semibold text-ink">Billing review queue</h1>
        <p className="mt-2 text-sm text-muted">Read-only exceptions from the isolated subscription test. Refresh after checking the provider and customer history.</p>
      </div>
      <button type="button" onClick={load} disabled={state.loading} className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">{state.loading ? 'Checking…' : 'Refresh'}</button>
    </div>
    {state.error ? <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Could not load billing issues: {state.error}</p> : null}
    {state.truncated ? <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Scan reached its 200-subscription limit. This queue is incomplete; use the operator runbook before making a launch decision.</p> : null}
    {!state.loading && !state.error ? <p role="status" className="text-sm text-muted">{state.issues.length} subscription issues across {state.scanned} scanned subscriptions.</p> : null}
    {!state.loading && !state.error && !state.truncated && state.issues.length === 0 && !state.walletMandateClosures?.reviews.length ? <p className="rounded-2xl border border-line bg-white p-5 text-sm text-ink">No current billing exceptions in this scan.</p> : null}
    <div className="space-y-3">
      {state.issues.map(issue => <article key={`${issue.subscriptionId}:${issue.reason}`} className="rounded-2xl border border-line bg-white p-5 text-sm text-ink">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">{issue.brandId} · {REASONS[issue.reason] || issue.reason}</p>
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${issue.severity === 'critical' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{issue.severity}</span>
        </div>
        {issue.reviewHolds?.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Financial review holds">
            {issue.reviewHolds.map(hold => <li key={hold} className="rounded-lg border border-line px-2 py-1 text-xs">
              {REVIEW_HOLD_LABELS[hold] || 'Payment review'}
            </li>)}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Provider: {issue.providerStatus} · First scheduled debit: {dateLabel(issue.trialEndsAt)} IST</p>
        {issue.authorizationDeadlineAt ? <p className="mt-1 text-xs text-muted">Mandate authorization deadline: {dateLabel(issue.authorizationDeadlineAt)} IST</p> : null}
        {issue.paidUntil ? <p className="mt-1 text-xs text-muted">Verified paid access through: {dateLabel(issue.paidUntil)} IST</p> : null}
        {issue.cancelRequestedAt ? <p className="mt-1 text-xs text-muted">Cancellation requested: {dateLabel(issue.cancelRequestedAt)} IST</p> : null}
        <p className="mt-1 break-all text-xs text-muted">Subscription: {issue.subscriptionId}</p>
        <IssueActions issue={issue} />
      </article>)}
    </div>
    {!state.loading && !state.error && state.walletMandateClosures?.reviews.length > 0 &&
      <section className="space-y-3 border-t border-line pt-6" aria-labelledby="mandate-checkout-heading">
        <h2 id="mandate-checkout-heading" className="text-xl font-semibold text-ink">Auto Top-up checkout closure</h2>
        <p className="text-sm text-muted">These expired checkouts still need provider confirmation before the workspace can set up a replacement.</p>
        {state.walletMandateClosures.truncated && <p role="alert" className="text-sm text-muted">Showing the first 50 unresolved checkouts.</p>}
        {state.walletMandateClosures.reviews.map(review =>
          <article key={review.providerOrderId} className="rounded-2xl border border-line bg-white p-5 text-sm text-ink">
            <p className="font-semibold">{review.brandId} · Closure unconfirmed</p>
            <p className="mt-2 break-all text-xs text-muted">Razorpay order {review.providerOrderId}</p>
            <p className="mt-1 text-xs text-muted">Checkout expired {dateLabel(review.checkoutExpiredAt)} IST</p>
            <p className="mt-1 text-xs text-muted">Mandate window ends {dateLabel(review.mandateExpiresAt)} IST</p>
          </article>
        )}
      </section>}
    <section className="space-y-3 border-t border-line pt-6" aria-labelledby="upgrade-review-heading">
      <h2 id="upgrade-review-heading" className="text-xl font-semibold text-ink">Plan upgrade review</h2>
      {upgradeState.loading && <p role="status" className="text-sm text-muted">Checking plan upgrades…</p>}
      {upgradeState.error && <p role="alert" className="text-sm text-rose-600">Could not load upgrade reviews. Refresh to try again.</p>}
      {upgradeState.truncated && <p role="alert" className="text-sm text-muted">Showing the first 50 upgrade reviews.</p>}
      {!upgradeState.loading && !upgradeState.error && !upgradeState.issues.length && <p className="text-sm text-muted">No plan upgrades need review.</p>}
      {upgradeState.issues.map(issue => <UpgradeRecoveryReview key={issue.quote_id} issue={issue} />)}
    </section>
    <section className="space-y-3 border-t border-line pt-6" aria-labelledby="wallet-review-heading">
      <h2 id="wallet-review-heading" className="text-xl font-semibold text-ink">Wallet recharge review</h2>
      <p className="text-sm text-muted">Read-only recharge exceptions. Confirm payment and wallet ledger evidence with Razorpay before taking any action.</p>
      <form onSubmit={findRecharge} className="space-y-2 text-sm">
        <label htmlFor="recharge-reference" className="block font-semibold text-ink">Recharge ID or Razorpay payment ID</label>
        <div className="flex flex-wrap gap-2">
          <input id="recharge-reference" required maxLength={104} autoComplete="off" value={reference}
            disabled={lookup.loading} onChange={event => setReference(event.target.value)}
            className="min-w-56 rounded-xl border border-line bg-white px-3 py-2 text-ink" />
          <button type="submit" disabled={lookup.loading} className="rounded-xl border border-line bg-white px-3 py-2 font-semibold disabled:opacity-50">
            {lookup.loading ? 'Finding…' : 'Find manual recharge'}
          </button>
          {(lookup.recharge || lookup.error) && <button type="button" className="rounded-xl px-3 py-2 font-semibold text-muted"
            onClick={() => { setReference(''); setLookup({ loading: false, recharge: null, error: '' }); }}>Clear</button>}
        </div>
      </form>
      {lookup.error && <p role="alert" className="text-sm text-rose-700">{lookup.error}</p>}
      {lookup.recharge && <WalletRechargeReview key={lookup.recharge.rechargeId} issue={lookup.recharge} onRecovered={refreshAfterRecovery} />}
      {walletState.loading ? <p role="status" className="text-sm text-muted">Checking wallet recharges…</p> : null}
      {walletState.error ? <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Could not load wallet recharge issues: {walletState.error}</p> : null}
      {walletState.truncated ? <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Wallet queue reached its scan limit. This list may be incomplete.</p> : null}
      {!walletState.loading && !walletState.error && walletState.issues.length === 0 ? <p className="rounded-2xl border border-line bg-white p-5 text-sm text-ink">No wallet recharge exceptions found.</p> : null}
      {walletState.issues.filter(issue => issue.rechargeId !== lookup.recharge?.rechargeId).map(issue =>
        <WalletRechargeReview key={issue.rechargeId} issue={issue} onRecovered={refreshAfterRecovery} />)}
    </section>
    <WalletAutoTopupRefundReview />
  </section>;
}
