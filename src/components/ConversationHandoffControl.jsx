import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { Button } from './Button';

export function ConversationHandoffControl({ brandId, channel, customerId, refreshKey }) {
  const [handoff, setHandoff] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const pendingRead = useRef(null);
  const writing = useRef(false);

  useEffect(() => {
    if (writing.current) return;
    const controller = new AbortController();
    pendingRead.current = controller;
    api.getConversationHandoff(brandId, channel, customerId, controller.signal)
      .then(value => {
        if (controller.signal.aborted) return;
        setHandoff(value);
        setError('');
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [brandId, channel, customerId, refreshKey, retry]);

  async function toggle() {
    if (!handoff || writing.current) return;
    writing.current = true;
    pendingRead.current?.abort();
    setBusy(true);
    setError('');
    try {
      const updated = await api.setConversationHandoff(brandId, channel, customerId, !handoff.paused);
      setHandoff(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
    <Button disabled={!handoff || busy} onClick={toggle}>{busy ? 'Saving…' : handoff?.paused ? 'Resume AI' : 'Take over · Pause AI'}</Button>
    <span className="text-muted">{handoff?.paused ? 'AI paused for this conversation.' : 'Taking over pauses new AI replies.'} A reply already being sent may still arrive.</span>
    {handoff?.paused ? <span className="text-muted">Check Delivery review for messages waiting on your team. Resuming AI does not resend held replies.</span> : null}
    {error ? <Button disabled={busy} onClick={() => setRetry(value => value + 1)}>Refresh status</Button> : null}
    {error ? <span role="alert" className="text-rose-600 dark:text-rose-300">{error}</span> : null}
  </div>;
}
