import { useEffect, useState } from "react";
import { formatWalletCredit } from "../lib/formatWalletCredit";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";
import { Button } from "./Button";

const channelNames = { widget: "Website", whatsapp: "WhatsApp", instagram: "Instagram" };

function ReservationDetails({ reservation }) {
  const { id, channel, status, createdAt, maximumTokens, includedTokensHeld, prepaidSubpaiseHeld, receipt } = reservation;
  return <li className="min-w-0 rounded-xl border border-line p-3">
    <p className="font-medium text-ink">{channelNames[channel]} · {status === "unknown" ? "Provider outcome unknown" : "Reservation still open"}</p>
    <time dateTime={createdAt} className="text-muted">{new Date(createdAt).toLocaleString()}</time>
    <dl className="my-2 grid gap-2 sm:grid-cols-3">
      <div><dt>Request limit</dt><dd className="text-muted">{maximumTokens.toLocaleString()} tokens</dd></div>
      <div><dt>Included tokens held</dt><dd className="text-muted">{includedTokensHeld.toLocaleString()}</dd></div>
      <div><dt>Prepaid credit held</dt><dd className="break-words text-muted">{formatWalletCredit(prepaidSubpaiseHeld)}</dd></div>
    </dl>
    <p className="break-all text-muted">Reservation {id}</p>
    {receipt ? <div className="mt-2 text-muted">
      <p>Groq receipt · HTTP {receipt.httpStatus}{receipt.recordedTokens !== null && ` · ${receipt.recordedTokens.toLocaleString()} tokens reported`}</p>
      {receipt.requestId && <p className="break-all">Request {receipt.requestId}</p>}
      {receipt.completionId && <p className="break-all">Completion {receipt.completionId}</p>}
    </div> : <p className="mt-2 text-muted">No Groq receipt recorded.</p>}
  </li>;
}

export function WorkspaceFundedUsageReview({ brandId }) {
  const [request, setRequest] = useState(null);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!request) return;
    let recheck;
    let access;
    const load = () => {
      access = startWorkspaceAccessCheck(() => {
        setPage(null);
        setError("Funded usage access could not be checked.");
      });
      const { signal, finish } = access;
      api.platformFundedUsageReview(brandId, request.after, signal).then(result => {
        if (signal.aborted) return;
        setPage(result);
        recheck = window.setTimeout(load, 30000);
      }).catch(failure => {
        if (signal.aborted) return;
        setPage(null);
        setError(failure.status === 403
          ? "Funded usage access is unavailable for this workspace."
          : "Funded usage review is unavailable. Try refreshing.");
      }).finally(finish);
    };
    load();
    return () => {
      access.abort();
      window.clearTimeout(recheck);
    };
  }, [brandId, request]);

  function openPage(after) {
    setPage(null);
    setError("");
    setRequest({ after });
  }

  if (!request) {
    return <Button variant="secondary" onClick={() => openPage(null)}>View funded usage review</Button>;
  }
  return <section aria-label="Funded usage review" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-ink">Funded usage review</h3>
      <Button variant="secondary" onClick={() => {
        setPage(null);
        setError("");
        setRequest(null);
      }}>Hide funded usage review</Button>
    </div>
    {!page && !error && <p role="status" className="text-sm text-muted">Checking open usage reservations…</p>}
    {error && <p role="alert" className="text-sm text-ink">{error}</p>}
    {page && (page.reservations.length ? <ul className="space-y-2 text-sm">
      {page.reservations.map(reservation => <ReservationDetails key={reservation.id} reservation={reservation} />)}
    </ul> : <p className="text-sm text-muted">No open reservations on this page.</p>)}
    {(page || error) && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => openPage(request.after)}>Refresh usage review</Button>
      {request.after && <Button variant="secondary" onClick={() => openPage(null)}>First page</Button>}
      {page?.next && <Button variant="secondary" onClick={() => openPage(page.next)}>Next page</Button>}
    </div>}
  </section>;
}
