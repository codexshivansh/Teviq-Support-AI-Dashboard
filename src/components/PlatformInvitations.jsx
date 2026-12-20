import { useEffect, useState } from "react";
import { platformInvitationPath } from "../lib/platformTeam";
import { api } from "../services/api";
import { Button } from "./Button";
import { Card } from "./Card";

const emailStatuses = {
  queued: "Email queued",
  accepted: "Email accepted by provider",
  needs_review: "Email delivery needs review"
};

export function PlatformInvitations({ staffRoles, allowedRoles = staffRoles, errorText }) {
  const [page, setPage] = useState({ invitations: [], next: null });
  const [request, setRequest] = useState({ after: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [code, setCode] = useState("");
  const [confirmId, setConfirmId] = useState(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support_staff");

  function handleError(failure) {
    if (failure.status === 401 || failure.status === 403 || failure.status === 404) {
      setPage({ invitations: [], next: null });
      setCode("");
      setConfirmId(null);
    }
    setError(failure.data?.error === "invitation_unavailable"
      ? "This invitation is unavailable. Refresh to check its status."
      : errorText(failure));
  }

  useEffect(() => {
    const controller = new AbortController();
    api.platformTeamInvitations(request.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPage(current => ({
        invitations: request.after ? [...current.invitations, ...result.invitations] : result.invitations,
        next: result.next,
        emailTestRecipient: result.emailTestRecipient
      }));
    }).catch(failure => {
      if (!controller.signal.aborted) handleError(failure);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [request, errorText]);

  function load(after = null) {
    setError("");
    setLoading(true);
    setRequest({ after });
  }

  async function mutate(action, message) {
    setBusy(true);
    setError("");
    setNotice("");
    setCode("");
    setConfirmId(null);
    try {
      const result = await action();
      if (result?.token) setCode(result.token);
      setNotice(message);
      load();
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  }

  const controlsDisabled = busy || loading;
  const selectedRole = allowedRoles[role] ? role : Object.keys(allowedRoles)[0];

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">Staff invitations</h2>
        <Button variant="secondary" disabled={controlsDisabled} onClick={() => load()}>Refresh invitations</Button>
      </div>
      <form onSubmit={event => {
        event.preventDefault();
        const delivery = event.nativeEvent.submitter?.value === "email" ? "email" : "manual";
        void mutate(async () => {
          const result = await api.createPlatformInvitation(email.trim(), selectedRole, delivery);
          setEmail("");
          return result;
        }, delivery === "email" ? "Test invitation email queued." : "Invitation code created.");
      }} className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm text-ink">Staff email
          <input type="email" required maxLength={254} value={email} disabled={controlsDisabled}
            onChange={event => setEmail(event.target.value)} className="rounded-xl border border-line bg-transparent px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm text-ink">Role
          <select value={selectedRole} onChange={event => setRole(event.target.value)} disabled={controlsDisabled}
            className="rounded-xl border border-line bg-transparent px-3 py-2">
            {Object.entries(allowedRoles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" disabled={controlsDisabled}>Create invitation</Button>
          {page.emailTestRecipient && <Button type="submit" value="email" variant="secondary"
            disabled={controlsDisabled || email.trim().toLowerCase() !== page.emailTestRecipient}>Queue test email</Button>}
        </div>
        {page.emailTestRecipient && <p className="break-all text-xs text-muted sm:col-span-2">
          Test email recipient {page.emailTestRecipient}
        </p>}
      </form>
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
      {code && <div className="space-y-2 rounded-xl border border-line p-3">
        <p className="text-sm text-muted">Share the code privately. The recipient enters it on the platform invitation page.</p>
        <label className="grid gap-1 text-sm text-ink">Invitation code
          <input readOnly type="password" value={code} autoComplete="off" className="rounded-lg border border-line bg-transparent px-3 py-2" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setNotice("Invitation code copied.");
            } catch {
              setError("The code could not be copied.");
            }
          }}>Copy code</Button>
          <a href={platformInvitationPath} className="self-center text-sm text-ink underline">Open invitation page</a>
          <Button variant="secondary" onClick={() => setCode("")}>Dismiss code</Button>
        </div>
      </div>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {loading && <p role="status" className="text-sm text-muted">Loading invitations…</p>}
      {!loading && !error && page.invitations.length === 0 && <p className="text-sm text-muted">No staff invitations yet.</p>}
      {page.invitations.length > 0 && <ul className="divide-y divide-line">
        {page.invitations.map(invitation => <li key={invitation.invitationId}
          className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="break-all text-sm font-semibold text-ink">{invitation.email}</p>
            <p className="text-sm text-muted">{staffRoles[invitation.role]} · <span className="capitalize">{invitation.status}</span></p>
            {emailStatuses[invitation.emailState] && <p className="text-xs text-muted">{emailStatuses[invitation.emailState]}</p>}
            {invitation.status === "pending" && <p className="text-xs text-muted">
              Expires {new Date(invitation.expiresAt).toLocaleString()}
            </p>}
          </div>
          {["pending", "expired"].includes(invitation.status) && <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={controlsDisabled} onClick={() => void mutate(
              () => api.resendPlatformInvitation(invitation.invitationId), "New invitation code created."
            )}>Replace code</Button>
            {invitation.email === page.emailTestRecipient && <Button variant="secondary" disabled={controlsDisabled}
              onClick={() => void mutate(
                () => api.resendPlatformInvitation(invitation.invitationId, "email"), "Test invitation email queued."
              )}>Resend test email</Button>}
            {confirmId === invitation.invitationId ? <>
              <Button variant="danger" disabled={controlsDisabled} onClick={() => void mutate(
                () => api.revokePlatformInvitation(invitation.invitationId), "Invitation revoked."
              )}>Confirm revoke</Button>
              <Button variant="secondary" onClick={() => setConfirmId(null)}>Cancel</Button>
            </> : <Button variant="danger" disabled={controlsDisabled} onClick={() => setConfirmId(invitation.invitationId)}>Revoke</Button>}
          </div>}
        </li>)}
      </ul>}
      {page.next && <Button variant="secondary" disabled={controlsDisabled} onClick={() => load(page.next)}>Load more invitations</Button>}
    </Card>
  );
}
