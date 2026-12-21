import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { creditUnits, formatCredits, formatCreditUnits, groupCreditUsage } from '../lib/creditPresentation';

const channels = [['website', 'Website'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram']];
const month = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function DailyCreditHistory({ history, daily }) {
  const id = useId();
  const [openDay, setOpenDay] = useState(null);
  const totals = new Map(daily.map(row => [row.day, row.credits]));
  const byDay = new Map();
  for (const row of history) {
    if (!byDay.has(row.day)) byDay.set(row.day, []);
    byDay.get(row.day).push(row);
  }

  return <>
    <p className="mt-2 text-sm text-muted">Dates use IST. A conversation that continues past midnight can appear on both days.</p>
    <ul className="mt-2 divide-y divide-line text-sm">
      {Array.from(byDay, ([day, rows]) => {
        const expanded = day === openDay;
        return <li key={day}>
          <button type="button" aria-label={`${day}, ${formatCredits(totals.get(day) ?? '0')} credits`}
            aria-expanded={expanded} aria-controls={`${id}-${day}`}
            className="flex w-full flex-wrap justify-between gap-x-3 py-3 text-left font-medium"
            onClick={() => setOpenDay(expanded ? null : day)}>
            <span className="flex items-center gap-2">
              <ChevronDown size={15} aria-hidden="true" className={expanded ? 'rotate-180' : ''} />
              <time dateTime={day}>{day}</time>
            </span><span>{formatCredits(totals.get(day) ?? '0')} credits</span>
          </button>
          <ul id={`${id}-${day}`} hidden={!expanded} className="space-y-2 pb-3">
            {expanded && rows.map(row => <li key={row.channel} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
                <span>{channels.find(([key]) => key === row.channel)?.[1]}</span><span>{formatCredits(row.credits)} credits</span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-muted sm:grid-cols-4">
                <div><dt>AI conversations</dt><dd className="font-medium text-ink">{row.aiConversations.toLocaleString('en-IN')}</dd></div>
                <div><dt>Conversations with team replies</dt><dd className="font-medium text-ink">{row.humanConversations.toLocaleString('en-IN')}</dd></div>
                <div><dt>AI replies</dt><dd className="font-medium text-ink">{row.aiReplies.toLocaleString('en-IN')}</dd></div>
                <div><dt>Team replies</dt><dd className="font-medium text-ink">{row.humanReplies.toLocaleString('en-IN')}</dd></div>
              </dl>
            </li>)}
          </ul>
        </li>;
      })}
    </ul>
  </>;
}

export function CreditUsageReport({ report, range, onRange, onRetry }) {
  const headingId = useId();
  const rangeId = useId();
  const intervalId = useId();
  const [interval, setInterval] = useState('day');
  const usage = report.data;
  const conversations = usage?.conversations;

  return <section aria-labelledby={headingId} className="rounded-2xl border border-line p-4 sm:p-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h3 id={headingId} className="font-semibold">Credit usage</h3>
        <p className="mt-1 text-sm text-muted">Usage includes AI replies and Playground requests. Longer or more complex requests may use more credits.</p>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <label htmlFor={rangeId}>Usage range</label>
        <select id={rangeId} value={range} onChange={event => onRange(Number(event.target.value))}
          className="ml-2 rounded-lg border border-line bg-panel p-2">
          <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
        </select>
      </div>
    </div>
    {report.status === 'loading' && <p role="status" className="mt-4 text-sm text-muted">Loading usage…</p>}
    {report.status === 'failed' && <div className="mt-4 space-y-2">
      <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Could not load credit usage.</p>
      {onRetry && <button type="button" className="rounded-lg border border-line px-3 py-2 text-sm font-semibold" onClick={onRetry}>Retry credit usage</button>}
    </div>}
    {usage && <>
      <p className="mt-4 text-lg font-semibold">{formatCredits(usage.consumedCredits)} credits used</p>
      <p className="text-sm text-muted">{usage.completedRequests} settled AI requests{usage.pendingRequests > 0 && ` · ${usage.pendingRequests} pending`}</p>
      {conversations && <div className="mt-4 space-y-2 border-t border-line pt-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">AI-handled conversations</dt>
            <dd className="font-semibold">{conversations.ai.toLocaleString('en-IN')}</dd></div>
          <div><dt className="text-muted">Conversations with team replies</dt>
            <dd className="font-semibold">{conversations.human.toLocaleString('en-IN')}</dd></div>
        </dl>
        <p className="text-sm text-muted">{conversations.aiReplies.toLocaleString('en-IN')} AI replies · {conversations.humanReplies.toLocaleString('en-IN')} team replies</p>
        {conversations.averageCredits && <p className="text-sm text-muted">Average {formatCredits(conversations.averageCredits)} credits per AI conversation</p>}
        {creditUnits(conversations.playgroundCredits) > 0n && <p className="text-sm text-muted">AI Playground usage {formatCredits(conversations.playgroundCredits)} credits</p>}
        {creditUnits(conversations.otherCredits) > 0n && <p className="text-sm text-muted">{formatCredits(conversations.otherCredits)} credits without a matched AI reply</p>}
      </div>}
      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        {channels.map(([id, label]) => <div key={id} className="rounded-lg border border-line p-3">
          <dt className="text-sm text-muted">{label}</dt><dd className="font-semibold">{formatCredits(usage.channels[id])} credits</dd>
        </div>)}
      </dl>
      {usage.daily.length > 0 || usage.dailyChannels?.length > 0 ? <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold">Usage history</summary>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={intervalId}>Group by</label>
          <select id={intervalId} value={interval} onChange={event => setInterval(event.target.value)}
            className="rounded-lg border border-line bg-panel p-2">
            <option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
          </select>
        </div>
        {interval === 'day' && usage.dailyChannels?.length > 0
          ? <DailyCreditHistory history={usage.dailyChannels} daily={usage.daily} />
          : usage.daily.length > 0
            ? <ul className="mt-2 divide-y divide-line text-sm">{groupCreditUsage(usage.daily, interval).map(row => <li key={row.start} className="flex justify-between gap-3 py-2">
              <time dateTime={interval === 'month' ? row.start.slice(0, 7) : row.start}>
                {interval === 'month' ? month.format(new Date(`${row.start}T00:00:00Z`)) : interval === 'week' ? `Week of ${row.start}` : row.start}
              </time><span>{formatCreditUnits(row.units)} credits</span>
            </li>)}</ul>
            : <p className="mt-2 text-sm text-muted">No settled credit usage in this period.</p>}
      </details> : <p className="mt-3 text-sm text-muted">No settled usage in this period.</p>}
    </>}
  </section>;
}
