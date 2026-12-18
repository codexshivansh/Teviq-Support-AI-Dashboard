import { useEffect, useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { api } from "../services/api";

const staffRoles = {
  cofounder_admin: "Co-founder admin",
  technical_admin: "Technical admin",
  operations_manager: "Operations manager",
  support_staff: "Support staff"
};
const roleNames = { platform_owner: "Platform owner", ...staffRoles };
const emptyPage = { items: [], next: null };

function errorText(error) {
  if (["platform_mfa_required", "platform_reverification_required"].includes(error.data?.error)) {
    return "Sign in again and complete multi-factor verification to continue.";
  }
  if (error.data?.error === "ownership_transfer_unavailable") {
    return "This ownership transfer is no longer available.";
  }
  if (error.status === 403 || error.status === 404) return "Platform team access is unavailable for this session.";
  return "The platform team request could not be completed.";
}

export function PlatformTeam({ onSignOut }) {
  const [profile, setProfile] = useState(null);
  const [directory, setDirectory] = useState(emptyPage);
  const [members, setMembers] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [confirmId, setConfirmId] = useState(null);
  const [transfers, setTransfers] = useState([]);
  const [recipientId, setRecipientId] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setProfile(null);
      setError("");
      try {
        const current = await api.platformTeamProfile(controller.signal);
        const [workspaces, staff, existingTransfers] = await Promise.all([
          api.platformTeamWorkspaces(null, controller.signal),
          current.role === "platform_owner" ? api.platformTeamMembers(null, controller.signal) : null,
          api.platformOwnerTransfers(controller.signal)
        ]);
        if (controller.signal.aborted) return;
        setDirectory({ items: workspaces.workspaces, next: workspaces.next });
        setMembers(staff ? { items: staff.members, next: staff.next } : emptyPage);
        setTransfers(existingTransfers.transfers);
        setProfile(current);
      } catch (failure) {
        if (!controller.signal.aborted) setError(errorText(failure));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  async function more(kind) {
    setBusy(true);
    setError("");
    try {
      if (kind === "workspaces") {
        const page = await api.platformTeamWorkspaces(directory.next);
        setDirectory(current => ({ items: [...current.items, ...page.workspaces], next: page.next }));
      } else {
        const page = await api.platformTeamMembers(members.next);
        setMembers(current => ({ items: [...current.items, ...page.members], next: page.next }));
      }
    } catch (failure) {
      if (failure.status === 401 || failure.status === 403) setProfile(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function update(member, changes) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await api.updatePlatformTeamMember(member.userId, changes);
      setMembers(current => ({
        ...current, items: current.items.map(item => item.userId === member.userId ? { ...item, ...changes } : item)
      }));
      setNotice("Staff access updated.");
      setConfirmId(null);
    } catch (failure) {
      if (failure.status === 401 || (failure.status === 403 && failure.data?.error === "platform_access_denied")) {
        setProfile(null);
      }
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function transfer(action, message) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setRecipientId("");
      setNotice(message);
      setRevision(value => value + 1);
    } catch (failure) {
      if (failure.status === 401 || failure.data?.error === "platform_access_denied") setProfile(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Platform team</h1>
          {profile && <p className="text-sm text-muted">{roleNames[profile.role]}</p>}
        </div>
        <Button variant="secondary" onClick={onSignOut}>Sign out</Button>
      </header>
      {loading && <p role="status" className="text-sm text-muted">Checking platform access…</p>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!loading && !profile && <Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Check access again</Button>}
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}

      {profile && <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-ink">Assigned workspaces</h2>
        {directory.items.length ? <ul className="divide-y divide-line">
          {directory.items.map(workspace => <li key={workspace.brandId} className="flex flex-wrap justify-between gap-2 py-2">
            <span className="font-medium text-ink">{workspace.name}</span>
            <span className="text-sm text-muted">Access expires {new Date(workspace.expiresAt).toLocaleString()}</span>
          </li>)}
        </ul> : <p className="text-sm text-muted">No workspace grants are active.</p>}
        {directory.next && <Button variant="secondary" disabled={busy} onClick={() => void more("workspaces")}>Load more workspaces</Button>}
      </Card>}

      {profile && (profile.role === "platform_owner" || transfers.length > 0) &&
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold text-ink">Platform ownership transfer</h2>
          {transfers.map(item => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <div className="min-w-0">
                <p className="break-all text-sm text-ink">
                  {item.direction === "incoming" ? "Requested by" : "Requested for"} {item.counterpartyUserId}
                </p>
                <p className="text-xs text-muted">Expires {new Date(item.expiresAt).toLocaleString()}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {item.direction === "incoming" && <Button disabled={busy} onClick={() => void transfer(
                  () => api.resolvePlatformOwnerTransfer(item.id, true), "Platform ownership accepted."
                )}>Accept ownership</Button>}
                <Button variant="secondary" disabled={busy} onClick={() => void transfer(
                  () => api.resolvePlatformOwnerTransfer(item.id, false), "Ownership transfer cancelled."
                )}>{item.direction === "incoming" ? "Decline" : "Cancel request"}</Button>
              </div>
            </div>
          ))}
          {profile.role === "platform_owner" && !transfers.some(item => item.direction === "outgoing") &&
            <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              void transfer(() => api.requestPlatformOwnerTransfer(recipientId), "Ownership transfer requested.");
            }}>
              <p className="text-sm text-muted">Once accepted, the recipient becomes platform owner and your role changes to Support staff.</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid grow gap-1 text-sm font-medium text-ink">
                  Recipient
                  <select required value={recipientId} disabled={busy} onChange={event => setRecipientId(event.target.value)}
                    className="rounded-xl border border-line bg-transparent px-3 py-2 text-sm text-ink">
                    <option value="">Select active staff</option>
                    {members.items.filter(member => member.role !== "platform_owner" && member.status === "active")
                      .map(member => <option key={member.userId} value={member.userId}>{member.userId}</option>)}
                  </select>
                </label>
                <Button type="submit" disabled={busy || !recipientId}>Request transfer</Button>
              </div>
            </form>}
        </Card>}

      {profile?.role === "platform_owner" && <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-ink">Staff access</h2>
        <ul className="divide-y divide-line">
          {members.items.map(member => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="break-all text-sm font-semibold text-ink">{member.userId}</p>
              <p className="text-sm capitalize text-muted">{roleNames[member.role]} · {member.status}</p>
            </div>
            {member.role !== "platform_owner" && member.status !== "removed" && <div className="flex flex-wrap items-center gap-2">
              <select aria-label={`Role for ${member.userId}`} value={member.role} disabled={busy}
                className="rounded-xl border border-line bg-transparent px-3 py-2 text-sm text-ink"
                onChange={(event) => void update(member, { role: event.target.value })}>
                {Object.entries(staffRoles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <Button variant="secondary" disabled={busy} onClick={() => void update(member, {
                status: member.status === "active" ? "suspended" : "active"
              })}>{member.status === "active" ? "Suspend" : "Reactivate"}</Button>
              {confirmId === member.userId ? <>
                <Button variant="danger" disabled={busy} onClick={() => void update(member, { status: "removed" })}>Confirm removal</Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirmId(null)}>Cancel</Button>
              </> : <Button variant="danger" disabled={busy} onClick={() => setConfirmId(member.userId)}>Remove</Button>}
            </div>}
          </li>)}
        </ul>
        {members.next && <Button variant="secondary" disabled={busy} onClick={() => void more("members")}>Load more members</Button>}
      </Card>}
    </main>
  );
}
