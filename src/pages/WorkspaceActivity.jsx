import { useEffect, useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { WorkspaceOwnershipTransfers } from "../components/WorkspaceOwnershipTransfers";
import { api } from "../services/api";

const roleLabel = { owner: "Owner", admin: "Admin", manager: "Manager", agent: "Support agent", viewer: "Viewer" };
const permissionLabel = { "knowledge.read": "Knowledge", "analytics.read": "Analytics" };

function summary(event) {
  switch (event.kind) {
    case "invitation_created": return `You created an invitation for ${roleLabel[event.role] || "a team member"}.`;
    case "invitation_revoked": return "An invitation you issued was revoked.";
    case "invitation_expired": return "An invitation you issued expired.";
    case "invitee_joined": return `Your invitation was accepted by a new ${roleLabel[event.role] || "team member"}.`;
    case "invitation_accepted": return `You joined as ${roleLabel[event.role] || "a team member"}.`;
    case "ownership_transfer_requested": return "You requested a workspace ownership transfer.";
    case "ownership_transfer_received": return "You were nominated to become the workspace owner.";
    case "ownership_transfer_accepted": return "The workspace ownership transfer was accepted.";
    case "ownership_transfer_cancelled": return "The workspace ownership request was cancelled or declined.";
    case "ownership_transfer_expired": return "The workspace ownership request expired.";
    case "role_changed": return `Your role changed to ${roleLabel[event.role] || "a team member"}.`;
    case "seat_downgrade_scheduled": return "A downgrade with fewer team seats was scheduled. Review pending retention choices in Settings.";
    case "seat_limit_changed": return "Your membership was suspended after the workspace plan changed.";
    case "permission_changed": {
      const setting = event.allowed === true ? "allowed" : event.allowed === false ? "denied" : "reset to the role default";
      return `${permissionLabel[event.permission] || "Workspace"} read access was ${setting}.`;
    }
    default: return `Your membership is now ${event.status || "updated"}.`;
  }
}

export function WorkspaceActivity() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [request, setRequest] = useState({ after: null });
  const [next, setNext] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api.workspaceTeamActivity(controller.signal, request.after).then(result => {
      if (controller.signal.aborted) return;
      setEvents(current => request.after ? [...current, ...result.activity] : result.activity);
      setNext(result.next ?? null);
    }).catch(failure => {
      if (controller.signal.aborted) return;
      if (request.after && failure.status === 404) setNext(null);
      setError("Team activity could not be loaded.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [request]);

  function loadActivity(after = null) {
    setLoading(true);
    setRequest({ after });
  }

  async function markRead(id) {
    setPending(id);
    setError("");
    try {
      await api.markWorkspaceActivityRead(id);
      setEvents(current => current.map(event => event.id === id ? { ...event, read: true } : event));
    } catch {
      setError("This update could not be marked as read.");
    } finally {
      setPending(null);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">Team activity</h1>
        <a href="/" className="text-sm font-semibold text-ink underline">Back to dashboard</a>
      </header>
      <WorkspaceOwnershipTransfers onUpdated={() => loadActivity()} />
      {loading && <p className="text-sm text-muted" role="status">Loading activity…</p>}
      {error && <p className="text-sm text-rose-700 dark:text-rose-300" role="alert">{error}</p>}
      <Card>
        {!loading && !events.length && !error && <p className="text-sm text-muted">No team updates yet.</p>}
        {error && !next && !loading && <Button variant="secondary" onClick={() => loadActivity()}>Refresh activity</Button>}
        <ul className="divide-y divide-line">
          {events.map(event => (
            <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold text-ink">{event.workspaceName}</p>
                <p className="text-sm text-ink">{summary(event)}</p>
                <time className="text-xs text-muted" dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString()}</time>
              </div>
              {!event.read && <Button variant="secondary" disabled={pending !== null}
                onClick={() => void markRead(event.id)}>{pending === event.id ? "Saving…" : "Mark as read"}</Button>}
            </li>
          ))}
        </ul>
        {next && <Button variant="secondary" disabled={loading} onClick={() => loadActivity(next)}>
          Load older activity
        </Button>}
      </Card>
    </main>
  );
}
