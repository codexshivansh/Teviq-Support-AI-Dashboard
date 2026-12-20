import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../services/api';
import { formatSpendingCap, parseSpendingCap } from '../lib/spendingCaps';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';

const input = 'mt-1 block w-full rounded-xl border border-line bg-panel px-3 py-2';
const button = 'rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50';

function draftFrom(policy) {
  return {
    daily: formatSpendingCap(policy.daily_cap_subpaise),
    cycle: formatSpendingCap(policy.cycle_cap_subpaise),
    timezone: policy.business_timezone
  };
}

function SpendingLimitsForm({ brandId }) {
  const descriptionId = useId();
  const savingRequest = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState('loading');
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    const controller = startWorkspaceAccessCheck(() => setLoad('failed'));
    setLoad('loading');
    api.spendingCaps(brandId, { signal: controller.signal }).then(({ spendingCaps }) => {
      if (controller.signal.aborted) return;
      const values = draftFrom(spendingCaps);
      setDraft(values);
      setSaved(values);
      setLoad('ready');
    }).catch(() => {
      if (!controller.signal.aborted) setLoad('failed');
    }).finally(controller.finish);
    return () => controller.abort();
  }, [brandId, attempt]);

  useEffect(() => () => savingRequest.current?.abort(), []);

  function update(field, value) {
    setDraft(values => ({ ...values, [field]: value }));
    setFeedback(null);
  }

  async function save(event) {
    event.preventDefault();
    if (savingRequest.current) return;

    let payload;
    try {
      const timezone = draft.timezone.trim();
      if (!timezone) throw new RangeError();
      new Intl.DateTimeFormat('en-IN', { timeZone: timezone });
      payload = {
        dailyCapSubpaise: parseSpendingCap(draft.daily),
        cycleCapSubpaise: parseSpendingCap(draft.cycle),
        businessTimezone: timezone
      };
    } catch (error) {
      setFeedback({ error: true, text: error instanceof RangeError ? 'Enter a timezone such as Asia/Kolkata.' : error.message });
      return;
    }

    const controller = startWorkspaceAccessCheck(() => {
      savingRequest.current = null;
      setSaving(false);
      setFeedback({ error: true, text: 'Could not confirm the save. Try again to apply these limits.' });
    });
    savingRequest.current = controller;
    setSaving(true);
    setFeedback(null);
    try {
      const { spendingCaps } = await api.updateSpendingCaps(brandId, payload, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const values = draftFrom(spendingCaps);
      setDraft(values);
      setSaved(values);
      setFeedback({ text: 'Limits saved. They apply to new AI requests.' });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 403 || error.status === 404) {
        setDraft(null);
        setSaved(null);
        setLoad('failed');
      } else {
        setFeedback({ error: true, text: 'Could not save limits. Check your changes and try again.' });
      }
    } finally {
      controller.finish();
      if (savingRequest.current === controller) {
        savingRequest.current = null;
        if (!controller.signal.aborted) setSaving(false);
      }
    }
  }

  if (load === 'loading') return <p role="status" className="mt-2 text-sm text-muted">Loading spending limits…</p>;
  if (load === 'failed') return <div className="mt-2 space-y-2">
    <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Could not load spending limits.</p>
    <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry spending limits</button>
  </div>;

  const changed = draft.daily !== saved.daily || draft.cycle !== saved.cycle || draft.timezone !== saved.timezone;
  return <div className="mt-2">
    <p id={descriptionId} className="text-sm text-muted">
      Limits apply to AI usage funded by purchased credits. Included credits remain available. Leave a limit blank for no cap or enter 0 to stop spending purchased credits.
    </p>
    <form onSubmit={save} aria-describedby={descriptionId} className="mt-3 space-y-2 text-sm">
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3 disabled:opacity-70">
        <label>Daily limit (₹)
          <input inputMode="decimal" className={input} placeholder="No cap" value={draft.daily}
            onChange={event => update('daily', event.target.value)} />
        </label>
        <label>Billing-cycle limit (₹)
          <input inputMode="decimal" className={input} placeholder="No cap" value={draft.cycle}
            onChange={event => update('cycle', event.target.value)} />
        </label>
        <label>Daily reset timezone
          <input className={input} value={draft.timezone} autoCapitalize="none" spellCheck={false}
            onChange={event => update('timezone', event.target.value)} />
        </label>
      </fieldset>
      <button type="submit" className={button} disabled={saving || !changed}>{saving ? 'Saving…' : 'Save spending limits'}</button>
      {feedback && <p role={feedback.error ? 'alert' : 'status'}
        className={feedback.error ? 'text-amber-700 dark:text-amber-300' : 'text-muted'}>{feedback.text}</p>}
    </form>
  </div>;
}

export function CreditSpendingLimits({ brandId }) {
  const [started, setStarted] = useState(false);
  return <details className="rounded-2xl border border-line p-4 sm:p-5" onToggle={event => {
    if (event.currentTarget.open) setStarted(true);
  }}>
    <summary className="cursor-pointer font-semibold">Purchased-credit spending limits</summary>
    {started && <SpendingLimitsForm brandId={brandId} />}
  </details>;
}
