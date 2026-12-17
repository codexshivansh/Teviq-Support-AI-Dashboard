import { useState } from 'react';
import { api } from '../services/api';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const receipt = /^wa_([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/i;
const actionClass = 'rounded-xl border border-line px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 disabled:opacity-50';
const errors = {
  provider_refund_not_full: 'Razorpay has not confirmed a full refund.',
  incomplete_processed_refunds: 'The processed refunds do not yet cover the full payment.',
  insufficient_available_credit: 'Available wallet credit is below the original recharge credit. The review remains open.',
  dispute_requires_review: 'Review the linked dispute before reconciling this refund.'
};

export function WalletAutoTopupRefundReview() {
  const [reference, setReference] = useState('');
  const [evidence, setEvidence] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function lookup(event) {
    event.preventDefault();
    const value = reference.trim();
    const id = uuid.test(value) ? value.toLowerCase() : value.replace(receipt, '$1-$2-$3-$4-$5').toLowerCase();
    setEvidence(null);
    setNotice('');
    setError('');
    if (!uuid.test(id)) {
      setError('Enter a valid Razorpay order receipt or reservation ID.');
      return;
    }
    setBusy('lookup');
    try {
      setEvidence(await api.adminWalletAutoTopupEvidence(id));
    } catch (failure) {
      setError(failure.status === 404 ? 'No Auto Top-up matches this reference.'
        : failure.status === 503 ? 'Auto Top-up review is disabled or temporarily unavailable.'
        : 'Could not load this Auto Top-up. Try again.');
    } finally {
      setBusy('');
    }
  }

  async function reconcile() {
    setBusy('refund');
    setError('');
    try {
      const result = await api.reconcileWalletAutoTopupRefund(evidence.reservation.id);
      setNotice(result.status === 'already_reversed' ? 'Wallet credit was already reversed.' : 'Full refund reconciled. Wallet credit was reversed.');
    } catch (failure) {
      setError(errors[failure.data?.error] || 'Could not reconcile the refund. Refresh the record before retrying.');
    } finally {
      setBusy('');
    }
  }

  const item = evidence?.reservation;
  const alreadyReversed = evidence?.reversal || notice;
  const disputed = Boolean(evidence?.disputes.length);
  const amount = item && new Intl.NumberFormat('en-IN', { style: 'currency', currency: item.currency }).format(Number(item.total_paise) / 100);
  return <section className="space-y-3 border-t border-line pt-6" aria-labelledby="wallet-auto-top-up-review-heading">
    <h2 id="wallet-auto-top-up-review-heading" className="text-xl font-semibold text-ink">Auto Top-up refund review</h2>
    <form onSubmit={lookup} className="space-y-2 text-sm">
      <label htmlFor="wallet-auto-top-up-reference" className="block font-semibold">Razorpay order receipt or reservation ID</label>
      <div className="flex flex-wrap gap-2">
        <input id="wallet-auto-top-up-reference" value={reference} onChange={event => {
          setReference(event.target.value);
          setEvidence(null);
          setError('');
          setNotice('');
        }}
          autoComplete="off" spellCheck={false} disabled={Boolean(busy)} required
          className="w-full max-w-md rounded-xl border border-line bg-transparent px-3 py-2 text-ink" />
        <button type="submit" disabled={Boolean(busy)} className={actionClass}>
          {busy === 'lookup' ? 'Finding recharge…' : 'Find recharge'}
        </button>
      </div>
    </form>
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {item && <article className="space-y-3 rounded-2xl border border-line p-5 text-sm text-ink">
      <h3 className="font-semibold">{item.brand_id} · {amount}</h3>
      <p className="break-all text-xs text-muted">Order {item.provider_order_id || 'pending'} · Payment {item.provider_payment_id || item.uncredited_refund_payment_id || 'pending'}</p>
      <p>{item.uncredited_refund_payment_id ? 'Refund confirmed before wallet credit.'
        : item.completed_at ? 'Recharge was credited to the wallet.' : 'Recharge is awaiting payment confirmation.'}</p>
      {evidence.adjustments.length ? <ul className="space-y-1 text-xs text-muted">
        {evidence.adjustments.map(adjustment => <li key={adjustment.provider_id} className="break-all">
          {adjustment.kind === 'refund' ? 'Verified refund' : 'Dispute'} · {adjustment.provider_id}
        </li>)}
      </ul> : <p className="text-xs text-muted">No refund evidence has been recorded.</p>}
      {evidence.truncated && <p className="text-xs text-muted">Showing the most recent evidence.</p>}
      {disputed && <p role="status">A dispute is linked to this recharge.</p>}
      {alreadyReversed && <p role="status" className="font-semibold">{notice || 'Wallet credit was already reversed.'}</p>}
      {item.completed_at && !alreadyReversed && !disputed && <button type="button" onClick={reconcile}
        className={actionClass} disabled={Boolean(busy)}>
        {busy === 'refund' ? 'Verifying refund…' : 'Verify full refund and reverse wallet credit'}
      </button>}
    </article>}
  </section>;
}
