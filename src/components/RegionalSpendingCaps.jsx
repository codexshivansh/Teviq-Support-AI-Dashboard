import { useEffect, useRef, useState } from 'react';
import { formatRegionalSpendingCap, parseRegionalSpendingCap, readRegionalSpendingCaps } from '../lib/regionalSpendingCaps';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { api } from '../services/api';

const inputClass = 'w-full min-w-0 rounded-xl border border-line bg-panel px-3 py-2 text-sm';
const buttonClass = 'rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50';

export function RegionalSpendingCaps({ brandId, onOwnerAccessDenied }) {
  const [policy, setPolicy] = useState(null);
  const [fields, setFields] = useState({ daily: '', cycle: '', timezone: '' });
  const [notice, setNotice] = useState('');
  const [readState, setReadState] = useState('loading');
  const [revision, setRevision] = useState(0);
  const [unsureAttempt, setUnsureAttempt] = useState(null);
  const [saving, setSaving] = useState(false);
  const writeRequest = useRef(null);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setReadState('failed'));
    api.regionalSpendingCaps(brandId, request.signal).then(response => {
      if (request.signal.aborted) return;
      const current = readRegionalSpendingCaps(response);
      if (!current) {
        setReadState('failed');
        return;
      }
      setPolicy(current);
      setFields({
        daily: formatRegionalSpendingCap(current.dailyCapSubminor),
        cycle: formatRegionalSpendingCap(current.cycleCapSubminor),
        timezone: current.businessTimezone || ''
      });
      setReadState('ready');
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onOwnerAccessDenied();
      else setReadState(error.status === 404 ? 'unavailable' : 'failed');
    }).finally(request.finish);
    return () => {
      request.abort();
      writeRequest.current?.abort();
    };
  }, [brandId, onOwnerAccessDenied, revision]);

  function loadCurrentPolicy() {
    setNotice('');
    setPolicy(null);
    setReadState('loading');
    setRevision(value => value + 1);
  }

  function markUnconfirmed(attempt) {
    setUnsureAttempt(attempt);
    setNotice('Save could not be confirmed. Retry the same request to check the result.');
  }

  async function save(attempt) {
    if (writeRequest.current) return;
    const request = startWorkspaceAccessCheck(() => {
      writeRequest.current = null;
      setSaving(false);
      markUnconfirmed(attempt);
    });
    writeRequest.current = request;
    setSaving(true);
    setNotice('');
    try {
      const result = await api.updateRegionalSpendingCaps(brandId, attempt, request.signal);
      if (request.signal.aborted) return;
      if (!['recorded', 'already_recorded'].includes(result?.status)) {
        markUnconfirmed(attempt);
        return;
      }
      setUnsureAttempt(null);
      loadCurrentPolicy();
      setNotice('Settings saved.');
    } catch (error) {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) {
        setPolicy(null);
        onOwnerAccessDenied();
      } else if ([404, 409].includes(error.status)) {
        setPolicy(null);
        setUnsureAttempt(null);
        setReadState('review');
        setNotice('The current policy or billing contract changed. Load the latest settings and review them before saving.');
      } else if (error.status === 400) {
        setUnsureAttempt(null);
        setNotice('The settings were rejected. Check the amounts and business time zone.');
      } else {
        markUnconfirmed(attempt);
      }
    } finally {
      request.finish();
      if (writeRequest.current === request) {
        writeRequest.current = null;
        setSaving(false);
      }
    }
  }

  function submit(event) {
    event.preventDefault();
    if (!policy || writeRequest.current || unsureAttempt) return;
    const businessTimezone = fields.timezone.trim();
    if (!businessTimezone) {
      setNotice('Enter the business time zone for the daily cap.');
      return;
    }
    try {
      void save({
        requestId: crypto.randomUUID(),
        contractRequestId: policy.contractRequestId,
        expectedPolicyRequestId: policy.policyRequestId,
        dailyCapSubminor: parseRegionalSpendingCap(fields.daily),
        cycleCapSubminor: parseRegionalSpendingCap(fields.cycle),
        businessTimezone
      });
    } catch (error) {
      setNotice(error.message);
    }
  }

  if (readState === 'unavailable') return null;
  const editingLocked = saving || unsureAttempt !== null;
  const updateField = event => setFields({ ...fields, [event.target.name]: event.target.value });

  return <section aria-labelledby="regional-spending-caps-title" className="space-y-4 rounded-2xl border border-line bg-panel p-5">
    <h2 id="regional-spending-caps-title" className="text-lg font-semibold">Regional spending caps · Staging</h2>
    <p className="text-sm text-muted">Staging settings for paid AI usage. Hosted enforcement is still gated.</p>
    {readState === 'loading' && <p role="status" className="text-sm">Loading current caps…</p>}
    {readState === 'failed' && <p role="alert" className="text-sm">Could not load the current caps.</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {policy && readState === 'ready' && <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted">Amounts use {policy.currency}. Leave an amount blank for unlimited or enter zero to block paid usage under that cap.</p>
      <fieldset disabled={editingLocked} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-sm">Daily cap ({policy.currency})
          <input name="daily" inputMode="decimal" maxLength={20} placeholder="Unlimited" className={inputClass}
            value={fields.daily} onChange={updateField} />
        </label>
        <label className="block space-y-1 text-sm">Billing-cycle cap ({policy.currency})
          <input name="cycle" inputMode="decimal" maxLength={20} placeholder="Unlimited" className={inputClass}
            value={fields.cycle} onChange={updateField} />
        </label>
        <label className="block space-y-1 text-sm">Business time zone
          <input name="timezone" type="text" maxLength={64} required placeholder="e.g. Europe/London" className={inputClass}
            value={fields.timezone} onChange={updateField} />
        </label>
      </fieldset>
      {unsureAttempt
        ? <button type="button" disabled={saving} className={buttonClass} onClick={() => void save(unsureAttempt)}>Retry same save</button>
        : <button type="submit" disabled={saving} className={buttonClass}>Save regional caps</button>}
    </form>}
    {['failed', 'review'].includes(readState) && <button type="button" className={buttonClass} onClick={loadCurrentPolicy}>
      Load current caps
    </button>}
  </section>;
}
