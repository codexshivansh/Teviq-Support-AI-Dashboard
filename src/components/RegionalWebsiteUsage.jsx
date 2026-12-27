import { useEffect, useState } from 'react';
import { billingRange, creditUnits, formatCredits } from '../lib/creditPresentation';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { api } from '../services/api';

const decimalCredits = /^(?:0|[1-9]\d{0,37})(?:\.\d{1,3})?$/;
const reportFields = ['from', 'to', 'consumedCredits', 'matchedCredits', 'aiConversations', 'aiReplies', 'averageCredits', 'sampleStatus'];
const exactCredits = value => typeof value === 'string' && decimalCredits.test(value);

function readReport(data, range) {
  if (!data || Object.keys(data).length !== reportFields.length || !reportFields.every(key => Object.hasOwn(data, key)) ||
      data.from !== range.from || data.to !== range.to ||
      !exactCredits(data.consumedCredits) || !exactCredits(data.matchedCredits) ||
      creditUnits(data.matchedCredits) > creditUnits(data.consumedCredits) ||
      !Number.isSafeInteger(data.aiConversations) || data.aiConversations < 0 ||
      !Number.isSafeInteger(data.aiReplies) || data.aiReplies < data.aiConversations) return null;
  if (data.sampleStatus === 'insufficient' && data.averageCredits === null) {
    return { consumed: data.consumedCredits, average: null };
  }
  if (data.sampleStatus !== 'measured' || data.aiConversations < 10 || !exactCredits(data.averageCredits) ||
      creditUnits(data.averageCredits) <= 0n || creditUnits(data.averageCredits) > creditUnits(data.matchedCredits)) return null;
  return { consumed: data.consumedCredits, average: data.averageCredits };
}

export function RegionalWebsiteUsage({ brandId, onOwnerAccessDenied }) {
  const [view, setView] = useState({ state: 'loading' });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setView({ state: 'failed' }));
    const range = billingRange(30);
    api.regionalWebsiteUsage(brandId, range, request.signal).then(response => {
      if (request.signal.aborted) return;
      const report = readReport(response, range);
      setView(report ? { state: 'ready', report } : { state: 'failed' });
    }).catch(error => {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) {
        setView({ state: 'hidden' });
        onOwnerAccessDenied();
      } else {
        setView({ state: error.status === 404 ? 'hidden' : 'failed' });
      }
    }).finally(request.finish);
    return () => request.abort();
  }, [brandId, onOwnerAccessDenied, revision]);

  if (view.state === 'hidden') return null;
  return <section aria-labelledby="regional-website-usage" className="space-y-3 rounded-2xl border border-line bg-panel p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="regional-website-usage" className="text-lg font-semibold">Website credit usage</h2>
      <button type="button" disabled={view.state === 'loading'}
        className="rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-55"
        onClick={() => { setView({ state: 'loading' }); setRevision(value => value + 1); }}>
        Refresh Website usage
      </button>
    </div>
    {view.state === 'loading' && <p role="status" className="text-sm text-muted">Loading Website usage…</p>}
    {view.state === 'failed' && <p role="alert" className="text-sm">Could not verify Website usage.</p>}
    {view.report && <>
      <p className="text-sm text-muted">Last 30 days · IST</p>
      <p className="break-words text-xl font-semibold tabular-nums">{formatCredits(view.report.consumed)} settled credits used</p>
      <p className="text-sm text-muted">{view.report.average === null
        ? 'Not enough verified Website conversations to calculate an average yet.'
        : `Average ${formatCredits(view.report.average)} credits per Website AI conversation`}</p>
    </>}
  </section>;
}
