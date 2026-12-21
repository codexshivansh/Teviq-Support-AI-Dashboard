import { useEffect, useState } from "react";
import { formatSubminorCurrency } from "../lib/minorCurrency";
import { readRegionalFundedUsageReview } from "../lib/regionalFundedUsageReview";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";
import { Button } from "./Button";

function HeldAmounts({ entry }) {
  return <dl className="grid gap-2 sm:grid-cols-3">
    <div className="min-w-0"><dt>Included tokens held</dt>
      <dd className="break-all text-muted">{entry.includedTokensHeld.toLocaleString()}</dd></div>
    <div className="min-w-0"><dt>Prepaid tokens held</dt>
      <dd className="break-all text-muted">{entry.prepaidTokensHeld.toLocaleString()}</dd></div>
    <div className="min-w-0"><dt>Prepaid value held</dt>
      <dd className="break-all text-muted">{formatSubminorCurrency(entry.prepaidSubminorHeld, entry.currency)}</dd></div>
  </dl>;
}

function HoldDetails({ item }) {
  return <li className="min-w-0 space-y-2 rounded-xl border border-line p-3">
    <div className="flex flex-wrap justify-between gap-1">
      <p className="font-semibold text-ink">{item.channel} · {item.currency}</p>
      <time className="text-muted" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
    </div>
    <ul className="space-y-1 text-ink">
      {item.outcomeUnknown && <li>Provider outcome unknown. Funding remains held while the receipt is missing.</li>}
      {item.overCeiling && <li>Receipt exceeds the request limit ({item.recordedTokens.toLocaleString()} of {item.maximumTokens.toLocaleString()} tokens).</li>}
      {item.adjustedPrepaidTokensHeld > 0n && <li>A payment adjustment affects {item.adjustedPrepaidTokensHeld.toLocaleString()} prepaid tokens in this hold.</li>}
      {item.adjustmentBlocksReturn && <li>A payment adjustment blocks a return to an earlier prepaid charge.</li>}
    </ul>
    <HeldAmounts entry={item} />
    <p className="break-all text-muted">Reservation {item.id}</p>
  </li>;
}

export function WorkspaceRegionalFundedUsageReview({ brandId, scopeExpiresAt, platformErrorText }) {
  const [request, setRequest] = useState(null);
  const [view, setView] = useState(null);

  useEffect(() => {
    if (!request) return;
    let access;
    let expiry;
    let refresh;
    const expiresAt = Date.parse(scopeExpiresAt);

    function expire() {
      access?.abort();
      window.clearTimeout(refresh);
      setView({ error: "Workspace access expired." });
    }

    function checkExpiry() {
      const remaining = expiresAt - Date.now();
      if (remaining > 0) expiry = window.setTimeout(checkExpiry, Math.min(remaining, 86400000));
      else expire();
    }

    function load() {
      if (!(expiresAt > Date.now())) return expire();
      access = startWorkspaceAccessCheck(() => setView({ error: "Regional usage access could not be checked." }));
      const { signal, finish } = access;
      api.platformRegionalFundedUsageReview(brandId, request.after, signal).then(response => {
        if (signal.aborted) return;
        if (!(expiresAt > Date.now())) return expire();
        const page = readRegionalFundedUsageReview(response);
        if (!page) {
          setView({ error: "Regional usage review could not be verified." });
          return;
        }
        setView({ page });
        refresh = window.setTimeout(load, 30000);
      }).catch(failure => {
        if (signal.aborted) return;
        setView({ error: failure.status === 404 ? "Regional usage review is unavailable." : platformErrorText(failure) });
      }).finally(finish);
    }

    checkExpiry();
    load();
    return () => {
      access?.abort();
      window.clearTimeout(expiry);
      window.clearTimeout(refresh);
    };
  }, [brandId, request, scopeExpiresAt, platformErrorText]);

  function openPage(after) {
    setView(null);
    setRequest({ after });
  }

  if (!request) {
    return <Button variant="secondary" onClick={() => openPage(null)}>View regional funded usage review</Button>;
  }

  const page = view?.page;
  return <section aria-label="Regional funded usage review" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-ink">Regional funded usage review</h3>
      <Button variant="secondary" onClick={() => {
        setView(null);
        setRequest(null);
      }}>Hide regional usage review</Button>
    </div>
    {!view && <p role="status" className="text-sm text-muted">Checking regional usage holds…</p>}
    {view?.error && <p role="alert" className="text-sm text-ink">{view.error}</p>}
    {page && <>
      {page.totals.map(total => <section key={total.currency} aria-label={`${total.currency} hold totals`}
        className="min-w-0 space-y-2 rounded-xl border border-line p-3 text-sm">
        <h4 className="font-semibold text-ink">{total.currency} · {total.holdCount.toLocaleString()} unresolved {total.holdCount === 1n ? "hold" : "holds"}</h4>
        <HeldAmounts entry={total} />
        {total.adjustedPrepaidTokensHeld > 0n && <p className="break-words text-muted">
          Prepaid tokens affected by payment adjustments {total.adjustedPrepaidTokensHeld.toLocaleString()}
        </p>}
      </section>)}
      {page.items.length ? <ul aria-label="Regional reservations" className="space-y-2 text-sm">
        {page.items.map(item => <HoldDetails key={item.id} item={item} />)}
      </ul> : <p className="text-sm text-muted">No unresolved regional holds on this page.</p>}
    </>}
    {view && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => openPage(request.after)}>Refresh regional usage review</Button>
      {request.after && <Button variant="secondary" onClick={() => openPage(null)}>First page</Button>}
      {page?.next && <Button variant="secondary" onClick={() => openPage(page.next)}>Next page</Button>}
    </div>}
  </section>;
}
