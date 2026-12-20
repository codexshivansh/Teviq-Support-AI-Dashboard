import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { formatBillingDate } from '../lib/creditPresentation';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const labels = {
  credit_daily_cap: 'Daily spending limit reached',
  credit_cycle_cap: 'Billing-cycle spending limit reached',
  credit_shortfall: 'An AI request needed more credits',
  credit_exhausted: 'Available AI credits exhausted',
  credit_recharge_paid: 'Manual recharge verified',
  credit_subscription_paid: 'Subscription payment verified',
  credit_renewal_paid: 'Subscription renewal verified',
  credit_trial_conversion: 'First subscription payment scheduled',
  credit_subscription_payment_failed: 'Scheduled subscription payment failed',
  credit_subscription_cancelled: 'Subscription AutoPay cancelled'
};

const button = 'rounded-xl border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50';

function NotificationPreferences({ brandId, revision, paidThrough }) {
  const inFlight = useRef(null);
  const saveVersion = useRef(0);
  const [loaded, setLoaded] = useState(null);
  const [draft, setDraft] = useState(null);
  const preferences = draft ?? loaded;
  const [readError, setReadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const version = saveVersion.current;
    const request = startWorkspaceAccessCheck(() => {
      if (version === saveVersion.current) setReadError(true);
      setLoading(false);
    });
    setLoading(true);
    setReadError(false);
    api.creditNotifications(brandId, { signal: request.signal }).then(({ notifications }) => {
      if (request.signal.aborted || inFlight.current || version !== saveVersion.current) return;
      setLoaded(notifications);
    }).catch(error => {
      if (request.signal.aborted || inFlight.current || version !== saveVersion.current) return;
      setReadError(true);
      if ([401, 403, 404].includes(error.status)) {
        setLoaded(null);
        setDraft(null);
      }
    }).finally(() => {
      request.finish();
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [brandId, revision, paidThrough, attempt]);
  useEffect(() => () => inFlight.current?.abort(), []);

  async function save(event) {
    event.preventDefault();
    if (inFlight.current) return;
    saveVersion.current += 1;
    const request = startWorkspaceAccessCheck(() => {
      inFlight.current = null;
      setSaving(false);
      setFeedback({ error: true, text: 'Could not confirm the save. Try again.' });
    });
    inFlight.current = request;
    setSaving(true);
    setFeedback(null);
    try {
      const { notifications } = await api.updateCreditNotifications(brandId, { usage: preferences.usage, payments: preferences.payments }, { signal: request.signal });
      if (request.signal.aborted) return;
      setLoaded(notifications);
      setDraft(null);
      setFeedback({ text: 'Notification preferences saved.' });
    } catch (error) {
      if (request.signal.aborted) return;
      if ([401, 403, 404].includes(error.status)) {
        setLoaded(null);
        setDraft(null);
        setReadError(true);
      } else setFeedback({ error: true, text: 'Could not save notification preferences. Try again.' });
    } finally {
      request.finish();
      if (inFlight.current === request) {
        inFlight.current = null;
        if (!request.signal.aborted) setSaving(false);
      }
    }
  }

  return <div className="mt-3 space-y-3 text-sm">
    {loading && <p role="status" className="text-muted">Loading credit notifications…</p>}
    {readError && <div className="space-y-2">
      <p role="alert" className="text-amber-700 dark:text-amber-300">Could not load credit notifications.</p>
      <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry notifications</button>
    </div>}
    {loaded && preferences && <>
      <form onSubmit={save} className="space-y-2">
        <p className="text-muted">Set email preferences for the workspace owner.</p>
        <fieldset disabled={saving} className="space-y-2">
          {[['usage', 'Usage and spending alerts'], ['payments', 'Recharge and subscription updates']].map(([key, label]) =>
            <label key={key} className="flex items-center gap-2">
              <input type="checkbox" className="size-4 accent-indigo-600" checked={preferences[key]} onChange={event => {
                setFeedback(null);
                const checked = event.target.checked;
                setDraft({ usage: preferences.usage, payments: preferences.payments, [key]: checked });
              }} />
              {label}
            </label>)}
        </fieldset>
        <button type="submit" className={button} disabled={saving || loading ||
          (preferences.usage === loaded.usage && preferences.payments === loaded.payments)}>
          {saving ? 'Saving…' : 'Save notification preferences'}
        </button>
        {feedback && <p role={feedback.error ? 'alert' : 'status'}
          className={feedback.error ? 'text-amber-700 dark:text-amber-300' : 'text-muted'}>{feedback.text}</p>}
      </form>
      <div className="border-t border-line pt-3">
        <h4 className="font-medium">Recent alerts</h4>
        {loaded.events.length ? <ul className="mt-1 divide-y divide-line">
          {loaded.events.map(event => <li key={event.id} className="flex flex-wrap justify-between gap-1 py-2">
            <div>
              <span>{event.kind === 'credit_included_usage' ? `${event.threshold}% of included credits used` : labels[event.kind]}</span>
              {event.scheduledAt && <p className="text-muted">Scheduled for {formatBillingDate(event.scheduledAt)}</p>}
            </div>
            <time className="text-muted" dateTime={event.at}>{formatBillingDate(event.at)}</time>
          </li>)}
        </ul> : <p className="mt-1 text-muted">No credit alerts yet.</p>}
      </div>
    </>}
  </div>;
}

export function CreditNotifications({ brandId, revision, paidThrough }) {
  const [started, setStarted] = useState(false);
  return <details className="rounded-2xl border border-line p-4 sm:p-5" onToggle={event => {
    if (event.currentTarget.open) setStarted(true);
  }}>
    <summary className="cursor-pointer font-semibold">Credit notifications</summary>
    {started && <NotificationPreferences brandId={brandId} revision={revision} paidThrough={paidThrough} />}
  </details>;
}
