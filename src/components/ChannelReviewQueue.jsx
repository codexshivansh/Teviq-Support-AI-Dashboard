import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { Button } from './Button';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

export function ChannelReviewQueue({ brandId, isTeviqAdmin, teamMode }) {
  const [queue, setQueue] = useState({ items: [], nextCursor: null });
  const [error, setError] = useState('');
  const [selectionId, setSelectionId] = useState(null);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [revision, setRevision] = useState(0);
  const [manualReply, setManualReply] = useState('');
  const [sent, setSent] = useState(false);

  const reviewGeneration = useRef(0);
  const accessGeneration = useRef(0);
  const replyAttempt = useRef(null);
  const inFlightAction = useRef(false);
  const selected = queue.items.find(item => item.id === selectionId);

  function chooseReview(id) {
    reviewGeneration.current += 1;
    setSelectionId(id);
    setReason('');
    setManualReply('');
    setConfirmed(false);
    setSent(false);
  }

  function clearReview() {
    accessGeneration.current += 1;
    setQueue({ items: [], nextCursor: null });
    chooseReview(null);
  }

  useEffect(() => {
    if (selectionId !== null && !selected) chooseReview(null);
  }, [selectionId, selected]);

  useEffect(() => {
    let request;
    async function refresh() {
      if (request || document.hidden) return;
      const controller = teamMode ? startWorkspaceAccessCheck(() => {
        request = null;
        clearReview();
        setError('Delivery review access could not be checked.');
      }) : new AbortController();
      request = controller;
      const generation = accessGeneration.current;
      try {
        const data = await api.getChannelReviewQueue(brandId, cursor, controller.signal);
        if (!controller.signal.aborted && generation === accessGeneration.current) {
          setQueue(data);
          setError('');
        }
      } catch (err) {
        if (controller.signal.aborted || generation !== accessGeneration.current) return;
        if (teamMode || err.status === 401 || err.status === 403) clearReview();
        setError(err.message || 'Could not load delivery review.');
      } finally {
        controller.finish?.();
        if (!controller.signal.aborted) request = null;
      }
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      request?.abort();
      document.removeEventListener('visibilitychange', refresh);
      clearInterval(timer);
    };
  }, [brandId, cursor, revision, teamMode]);

  async function act(action) {
    if (!selected || inFlightAction.current) return;
    const confirmation = action === 'retry_reply'
      ? 'Send the saved reply again? Only continue if you checked the provider records and confirmed it was not delivered.'
      : 'Mark this event handled? This sends no message and allows later queued messages in this conversation to continue.';
    if (!window.confirm(confirmation)) return;
    const generation = reviewGeneration.current;
    inFlightAction.current = true;
    setBusy(true);
    try {
      await api.reviewChannelMessage(brandId, selected.id, { action, reason, confirmedNotDelivered: confirmed });
      if (generation !== reviewGeneration.current) return;
      chooseReview(null);
      setRevision(value => value + 1);
    } catch (err) {
      if (generation !== reviewGeneration.current) return;
      if ([401, 403].includes(err.status)) clearReview();
      if (err.data?.error === 'review_state_changed') {
        chooseReview(null);
        setRevision(value => value + 1);
      }
      setError(err.message);
    } finally {
      inFlightAction.current = false;
      setBusy(false);
    }
  }

  async function sendManualReply() {
    const text = manualReply.trim();
    if (!selected || !text || inFlightAction.current) return;
    const generation = reviewGeneration.current;
    const key = JSON.stringify([selected.id, text]);
    if (replyAttempt.current?.key !== key) replyAttempt.current = { key, requestId: crypto.randomUUID() };
    const reviewId = teamMode ? String(selected.id) : undefined;
    const { requestId } = replyAttempt.current;
    const send = selected.channel === 'whatsapp' ? api.sendWhatsAppMessage : api.sendInstagramMessage;
    inFlightAction.current = true;
    setBusy(true);
    setError('');
    try {
      await send(brandId, selected.customer_id, text, requestId, reviewId);
      if (generation !== reviewGeneration.current) return;
      setSent(true);
      setManualReply('');
    } catch (err) {
      if (generation !== reviewGeneration.current) return;
      if ([401, 403].includes(err.status)) clearReview();
      if (err.data?.error === 'review_state_changed') {
        chooseReview(null);
        setRevision(value => value + 1);
      }
      setError(err.message || 'Could not confirm the reply. Check the provider conversation before retrying.');
    } finally {
      inFlightAction.current = false;
      setBusy(false);
    }
  }

  return <details className="mb-5 shrink-0 rounded-2xl border border-line bg-white/70 p-4 text-ink dark:bg-white/5">
    <summary className="cursor-pointer text-sm font-semibold">Delivery review {queue.items.length ? `(${queue.items.length}${queue.nextCursor ? '+' : ''})` : ''}{error ? ' — unavailable' : ''}</summary>
    <div className="mt-3 max-h-80 space-y-3 overflow-y-auto">
      <p className="text-xs text-muted">These messages need a person to check the outcome. Later messages in the same conversation wait here. Reviewing this panel does not use AI tokens.</p>
      {error ? <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p> : null}
      {!queue.items.length && !error ? <p className="text-sm text-muted">No messages awaiting delivery review on this page.</p> : null}
      {queue.items.map(item => <div key={item.id} className="rounded-xl border border-line p-3">
        <p className="text-xs text-muted">{item.channel} · {item.customer_id}</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm">{item.message}</p>
        <Button className="mt-2" disabled={busy} onClick={() => chooseReview(item.id)}>Review</Button>
      </div>)}
      {selected ? <div className="space-y-3 rounded-xl border border-line p-3">
        <p className="text-sm font-semibold">Review message {selected.id}</p>
        {selected.reply ? <p className="whitespace-pre-wrap break-words text-sm">Saved reply: {selected.reply}</p> : <p className="text-sm text-muted">No saved reply. Check the conversation and any business actions before handling it manually.</p>}
        <label className="block text-sm">Manual reply<textarea className="mt-1 w-full rounded-xl border border-line bg-white p-3 text-ink dark:bg-slate-900" value={manualReply} onChange={e => setManualReply(e.target.value)} maxLength={1000} disabled={busy} /></label>
        <Button disabled={busy || !manualReply.trim() || sent} onClick={sendManualReply}>Send manual reply · Pause AI</Button>
        {sent ? <p role="status" className="text-sm text-muted">The provider accepted the manual reply. Add your review note and mark this event handled.</p> : null}
        <label className="block text-sm">Review note<textarea className="mt-1 w-full rounded-xl border border-line bg-white p-3 text-ink dark:bg-slate-900" value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} disabled={busy} placeholder="What did you check, and how was this handled?" /></label>
        {isTeviqAdmin && selected.reply ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />I checked provider records and confirmed the saved reply was not delivered.</label> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || reason.trim().length < 10} onClick={() => act('resolve')}>Mark handled</Button>
          {isTeviqAdmin && selected.reply ? <Button disabled={busy || !confirmed || reason.trim().length < 10} onClick={() => act('retry_reply')}>Resend saved reply</Button> : null}
          <Button disabled={busy} onClick={() => chooseReview(null)}>Cancel</Button>
        </div>
      </div> : null}
      <div className="flex gap-2">
        {cursor ? <Button disabled={busy} onClick={() => { setCursor(null); chooseReview(null); }}>Newest</Button> : null}
        {queue.nextCursor ? <Button disabled={busy} onClick={() => { setCursor(queue.nextCursor); chooseReview(null); }}>Older messages</Button> : null}
      </div>
    </div>
  </details>;
}
