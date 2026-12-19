import { useEffect, useId, useRef, useState } from "react";
import { api } from "../services/api";
import { Button } from "./Button";

const statusLabels = {
  pending: "Pending",
  accepted: "Accepted",
  revoked: "Revoked",
  replaced: "Replaced",
  expired: "Expired"
};

const empty = { entries: [], next: null, loading: false, error: "" };

function InvitationTime({ at }) {
  return <time dateTime={at}>{new Date(at).toLocaleString()}</time>;
}

export function WorkspaceInvitationHistory({ brandId, revision, roles }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(empty);
  const request = useRef(null);
  const summary = useRef(null);
  const panelId = useId();
  const focusEntry = useRef(null);
  const rows = useRef(new Map());

  useEffect(() => {
    const entry = focusEntry.current;
    if (!entry) return;
    rows.current.get(entry)?.focus();
    focusEntry.current = null;
  }, [state.entries]);

  async function load(before = null) {
    if (document.visibilityState !== "visible") return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState(current => ({ ...(before ? current : empty), loading: true, error: "" }));
    const deadline = setTimeout(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      setState({ ...empty, error: "Invitation history could not be checked." });
    }, 10000);
    try {
      const result = await api.workspaceInvitationHistory(brandId, before, controller.signal);
      if (controller.signal.aborted) return;
      if (before) focusEntry.current = result.entries[0]?.id;
      setState(current => ({
        ...empty, entries: before ? [...current.entries, ...result.entries] : result.entries, next: result.next
      }));
    } catch (failure) {
      if (controller.signal.aborted) return;
      setState({ ...empty, error: [401, 403, 404].includes(failure.status)
        ? "Invitation history is unavailable for this session."
        : "Invitation history could not be loaded." });
    } finally {
      clearTimeout(deadline);
      if (request.current === controller) request.current = null;
    }
  }

  useEffect(() => {
    if (!open) return;
    function checkVisibility() {
      request.current?.abort();
      setState(empty);
      if (document.visibilityState === "visible") void load();
    }
    checkVisibility();
    document.addEventListener("visibilitychange", checkVisibility);
    return () => {
      document.removeEventListener("visibilitychange", checkVisibility);
      request.current?.abort();
    };
  }, [brandId, open, revision]);

  function toggle() {
    if (open) {
      request.current?.abort();
      setState(empty);
    }
    setOpen(!open);
  }

  return <section aria-label="Invitation history" className="rounded-xl border border-line px-3 py-2">
    <button type="button" ref={summary} className="text-sm font-semibold text-ink"
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle}>
      {open ? "Hide invitation history" : "Invitation history"}
    </button>
    {open && <div id={panelId} className="mt-3 space-y-3">
      {state.loading && <p role="status" className="text-sm text-muted">Loading invitation history…</p>}
      {state.error && <div className="space-y-2">
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{state.error}</p>
        <Button variant="secondary" onClick={() => { summary.current?.focus(); void load(); }}>Retry invitation history</Button>
      </div>}
      {!state.loading && !state.error && !state.entries.length && <p className="text-sm text-muted">No invitations recorded.</p>}
      {state.entries.length > 0 && <ul className="space-y-3">
        {state.entries.map(entry => <li key={entry.id} tabIndex={-1}
          ref={node => { if (node) rows.current.set(entry.id, node); else rows.current.delete(entry.id); }}
          className="space-y-1 break-all border-t border-line pt-2 text-sm text-muted">
          <p className="font-semibold text-ink">{roles[entry.role]} invitation · {statusLabels[entry.state]}</p>
          <p>Invitation ID {entry.id}</p>
          <p>Issued by {entry.inviterId} · <InvitationTime at={entry.createdAt} /></p>
          <p>Expiry deadline <InvitationTime at={entry.expiresAt} /></p>
          {entry.acceptedAt && <p>Accepted by {entry.acceptedBy} · <InvitationTime at={entry.acceptedAt} /></p>}
          {entry.revokedAt && <p>{entry.replacedById ? "Replaced" : "Revoked"} by {entry.revokedBy} · <InvitationTime at={entry.revokedAt} /></p>}
          {entry.replacedById && <p>Replacement invitation ID {entry.replacedById}</p>}
        </li>)}
      </ul>}
      {state.next && <Button variant="secondary" disabled={state.loading} onClick={() => void load(state.next)}>
        Load older invitations
      </Button>}
    </div>}
  </section>;
}
