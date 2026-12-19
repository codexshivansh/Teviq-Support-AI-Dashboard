import { useEffect, useRef, useState } from "react";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { workspaceInvitationPath } from "../lib/workspaceTeam";
import { api } from "../services/api";
import { Button } from "./Button";
import { Card } from "./Card";
import { WorkspaceInvitationHistory } from "./WorkspaceInvitationHistory";
import { WorkspaceOwnershipTransfers } from "./WorkspaceOwnershipTransfers";

const roles = { admin: "Admin", manager: "Manager", agent: "Support agent", viewer: "Viewer" };
const roleDescriptions = {
  admin: "Manages conversations, knowledge, AI settings and permitted analytics.",
  manager: "Manages conversations, assignments, AI handoff and permitted analytics.",
  agent: "Reads and replies to assigned conversations.",
  viewer: "Reads Knowledge or Analytics when the owner explicitly allows access."
};
const permissions = { "knowledge.read": "Read knowledge", "analytics.read": "Read analytics" };
const permissionLabel = (value) => value === true ? "Allow" : value === false ? "Deny" : "Role default";
const field = "rounded-xl border border-line bg-transparent px-3 py-2 text-sm text-ink";
const messages = {
  retention_selection_unavailable: "This downgrade or member selection is no longer available.",
  team_custom_permissions_unavailable: "Custom permissions require a verified Standard or Growth paid cycle.",
  team_paid_cycle_required: "A verified paid cycle is required to add or reactivate a member.",
  team_invitation_exists: "This email already has a pending invitation.",
  team_invitation_rate_limited: "This workspace has reached its hourly invitation limit. Try again later.",
  team_seat_limit_reached: "All seats are in use or reserved by pending invitations."
};

const invitationReadPermissions = {
  "knowledge.read": "Knowledge",
  "analytics.read": "Analytics"
};

function DowngradeRetention({ downgrade, members, disabled, onSave }) {
  const activeMembers = members.filter(member => member.status === "active");
  const [selection, setSelection] = useState(downgrade.retainedUserIds);
  const selected = selection.filter(id => activeMembers.some(member => member.userId === id));
  const limit = downgrade.seatLimit - 1;

  return (
    <form className="space-y-3 rounded-xl border border-line px-3 py-3" onSubmit={event => {
      event.preventDefault();
      onSave(selected);
    }}>
      <div>
        <h3 className="text-sm font-bold text-ink">Scheduled downgrade</h3>
        <p className="text-sm text-muted">
          {downgrade.seatLimit} total seats · {new Date(downgrade.effectiveAt).toLocaleString()}
        </p>
      </div>
      <fieldset disabled={disabled} className="space-y-2">
        <legend className="mb-2 text-sm text-ink">
          Prioritize up to {limit} team members. The owner keeps a seat automatically.
        </legend>
        {activeMembers.map(member => {
          const checked = selected.includes(member.userId);
          return <label key={member.userId} className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={checked} disabled={!checked && selected.length >= limit}
              onChange={() => setSelection(checked
                ? selected.filter(id => id !== member.userId)
                : [...selected, member.userId])} />
            <span className="break-all">{member.userId} · {roles[member.role]}</span>
          </label>;
        })}
      </fieldset>
      <p className="text-xs text-muted">{selected.length} selected. Any remaining seats go to the earliest active members.</p>
      <Button type="submit" variant="secondary" disabled={disabled}>Save retention choices</Button>
    </form>
  );
}

export function WorkspaceTeamPanel({ brandId }) {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    function updateVisibility() {
      setVisible(document.visibilityState === "visible");
    }
    document.addEventListener("visibilitychange", updateVisibility);
    updateVisibility();
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);
  return visible ? <WorkspaceTeamDetails key={brandId} brandId={brandId} /> : null;
}

function WorkspaceTeamDetails({ brandId }) {
  const [roster, setRoster] = useState(null);
  const [invites, setInvites] = useState([]);
  const [audit, setAudit] = useState([]);
  const [email, setEmail] = useState("");
  const [emailTestRecipient, setEmailTestRecipient] = useState("");
  const [emailDelivery, setEmailDelivery] = useState(false);
  const canEmail = Boolean(emailTestRecipient) && email.trim().toLowerCase() === emailTestRecipient;
  const sendByEmail = canEmail && emailDelivery;
  const [role, setRole] = useState("agent");
  const [readOverrides, setReadOverrides] = useState({});
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [token, setToken] = useState("");
  const [revision, setRevision] = useState(0);
  const [removingMemberId, setRemovingMemberId] = useState(null);
  const membersHeading = useRef(null);
  const removeTrigger = useRef(null);
  const channel = useRef(null);
  const accessCheck = useRef(null);
  const authority = useRef(0);

  function clearOwnerData() {
    authority.current += 1;
    accessCheck.current?.abort();
    setRoster(null);
    setInvites([]);
    setAudit([]);
    setEmail("");
    setEmailTestRecipient("");
    setEmailDelivery(false);
    setReadOverrides({});
    setRemovingMemberId(null);
    setToken("");
    setNotice("");
    setBusy(false);
  }

  useEffect(() => {
    if (typeof BroadcastChannel !== "function") return;
    const connection = new BroadcastChannel("teviq:workspace-team-owner-access");
    channel.current = connection;
    function recheck(event) {
      if (event.data?.brandId !== brandId) return;
      clearOwnerData();
      setLoading(true);
      setError("");
      setRevision(value => value + 1);
    }
    connection.addEventListener("message", recheck);
    return () => {
      connection.removeEventListener("message", recheck);
      connection.close();
      channel.current = null;
    };
  }, [brandId]);

  useEffect(() => {
    const check = startWorkspaceAccessCheck(() => {
      clearOwnerData();
      setLoading(false);
      setError("Workspace team access could not be verified.");
    });
    accessCheck.current = check;
    setLoading(true);
    Promise.all([
      api.workspaceTeamMembers(brandId, check.signal),
      api.workspaceTeamInvitations(brandId, check.signal),
      api.workspaceMemberAudit(brandId, check.signal)
    ]).then(([members, invitations, activity]) => {
      if (check.signal.aborted) return;
      setRoster(members);
      setInvites(invitations.invitations);
      setEmailTestRecipient(invitations.emailTestRecipient || "");
      setAudit(activity.events);
      setHidden(false);
    }).catch((failure) => {
      if (check.signal.aborted) return;
      clearOwnerData();
      setLoading(false);
      if ([401, 403, 404].includes(failure.status)) setHidden(true);
      else setError("Team details could not be loaded.");
    }).finally(() => {
      check.finish();
      if (!check.signal.aborted) setLoading(false);
    });
    return () => check.abort();
  }, [brandId, revision]);

  async function mutate(action, success, afterSuccess) {
    const allowedAt = authority.current;
    setBusy(true);
    setError("");
    setNotice("");
    setToken("");
    try {
      const result = await action();
      if (allowedAt !== authority.current) return;
      if (result?.token) setToken(result.token);
      afterSuccess?.();
      setNotice(result?.delivery === "queued" ? "Test invitation email queued." : success);
      setRevision(value => value + 1);
    } catch (failure) {
      if (allowedAt !== authority.current) return;
      if (failure.status === 401 || failure.data?.error === "workspace_access_denied") {
        clearOwnerData();
        setHidden(true);
        channel.current?.postMessage({ brandId });
      } else {
        setError(messages[failure.data?.error] || "This change could not be completed.");
        if (failure.status === 403) setRevision(value => value + 1);
      }
    } finally {
      if (allowedAt === authority.current) setBusy(false);
    }
  }

  if (hidden) return null;

  const canSetOverrides = roster?.paidEntitlements?.customPermissions === true;
  const seatLimit = roster?.paidEntitlements?.seatLimit;
  const activeSeats = roster ? 1 + roster.members.filter(member => member.status === "active").length : 0;
  const availableSeats = seatLimit ? Math.max(0, seatLimit - activeSeats - invites.length) : null;
  const planName = roster?.paidEntitlements?.planName;

  function cancelRemoval() {
    setRemovingMemberId(null);
    removeTrigger.current?.focus();
  }

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">Workspace team</h2>
          {roster && <>
            {planName && <p className="mt-1 text-sm font-semibold text-ink">{planName} plan</p>}
            <p className="mt-1 text-sm text-muted">
              {activeSeats} active · {invites.length} reserved
              {seatLimit ? ` · ${availableSeats} available of ${seatLimit}` : " · Paid seat allocation unavailable"}
            </p>
            {availableSeats === 0 && !loading && <p className="mt-2 max-w-md text-sm text-muted">
              All seats are in use or reserved. Free a seat by suspending a member or revoking an unused invitation.
              {" "}<a href="/billing" className="font-semibold text-ink underline underline-offset-2">Review plans and payment</a>
            </p>}
          </>}
        </div>
        {roster && <span className="text-sm font-semibold text-muted">Owner access</span>}
      </div>

      {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
        {error}
        {!roster && <Button variant="secondary" onClick={() => { setError(""); setRevision(value => value + 1); }}>Retry</Button>}
      </div>}
      {loading && <p role="status" className="text-sm text-muted">Loading team details…</p>}
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}

      {roster && <>
        <WorkspaceOwnershipTransfers
          brandId={brandId}
          members={loading ? [] : roster.members.filter(member => member.userId !== roster.ownerUserId)}
          onUpdated={() => {
            setLoading(true);
            setRevision(value => value + 1);
          }}
        />
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
          event.preventDefault();
          void mutate(async () => {
            const result = await api.createWorkspaceInvitation(brandId, email, role, sendByEmail ? "email" : "manual",
              canSetOverrides && role !== "agent" ? readOverrides : undefined);
            setReadOverrides({});
            setEmailDelivery(false);
            setEmail("");
            return result;
          }, "Invitation created.");
        }}>
          <label className="grid grow gap-1 text-sm font-medium text-ink">
            Email address
            <input className={field} type="email" maxLength={254} required value={email}
              onChange={event => setEmail(event.target.value)} disabled={loading || busy} />
          </label>
          <label className="grid gap-1 text-sm font-medium text-ink">
            Role
            <select aria-describedby="workspace-invitation-role-description" className={field} value={role}
              onChange={event => { setRole(event.target.value); setReadOverrides({}); }} disabled={loading || busy}>
              {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <p id="workspace-invitation-role-description" className="basis-full text-xs text-muted">{roleDescriptions[role]}</p>
          {canSetOverrides && role !== "agent" && <fieldset disabled={busy || loading} className="flex basis-full flex-wrap gap-3">
            <legend className="text-sm font-medium text-ink">Read access overrides</legend>
            {Object.entries(invitationReadPermissions).map(([permission, label]) => <label key={permission} className="grid gap-1 text-sm text-ink">
              {label}
              <select className={field} value={String(readOverrides[permission] ?? "")} onChange={event => {
                const value = event.target.value;
                setReadOverrides(current => {
                  const next = { ...current };
                  if (value === "") delete next[permission];
                  else next[permission] = value === "true";
                  return next;
                });
              }}>
                <option value="">Role default</option>
                <option value="true">Allow read access</option>
                <option value="false">Deny read access</option>
              </select>
            </label>)}
          </fieldset>}
          {canEmail && <label className="flex items-center gap-2 py-2 text-sm text-ink">
            <input type="checkbox" checked={sendByEmail} onChange={event => setEmailDelivery(event.target.checked)} disabled={busy || loading} />
            Send test email
          </label>}
          <Button type="submit" disabled={busy || loading || !seatLimit}>Create invitation</Button>
        </form>

        {token && <label className="grid gap-1 text-sm font-medium text-ink">
          Invitation code for the recipient
          <span className="font-normal text-muted">Share this code and the <a className="underline" href={workspaceInvitationPath} target="_blank" rel="noreferrer">invitation page</a>.</span>
          <input className={field} readOnly value={token} onFocus={event => event.target.select()} />
        </label>}

        <section className="space-y-3">
          <h3 ref={membersHeading} tabIndex={-1} className="text-sm font-bold text-ink">Members</h3>
          {!roster.members.length && <p className="text-sm text-muted">You’re the only member.</p>}
          {roster.members.map(member => (
            <div key={member.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
              <div className="min-w-0">
                <p className="break-all text-sm font-semibold text-ink">{member.userId}</p>
                <p className="text-sm capitalize text-muted">{member.status}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select aria-label={`Role for ${member.userId}`} className={field} value={member.role} disabled={busy || loading}
                  onChange={event => void mutate(() => api.updateWorkspaceMember(brandId, member.userId, "role", event.target.value), "Role updated.")}>
                  {Object.entries(roles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <Button variant="secondary" disabled={busy || loading}
                  onClick={() => void mutate(() => api.updateWorkspaceMember(brandId, member.userId, "status",
                    member.status === "active" ? "suspended" : "active"), "Member access updated.")}>
                  {member.status === "active" ? "Suspend" : "Reactivate"}
                </Button>
                <Button variant="danger" disabled={busy || loading} aria-expanded={removingMemberId === member.userId}
                  onClick={event => {
                    removeTrigger.current = event.currentTarget;
                    setRemovingMemberId(member.userId);
                  }}>Remove</Button>
              </div>
              {removingMemberId === member.userId && <fieldset className="w-full min-w-0 space-y-3 border-t border-line pt-3"
                onKeyDown={event => {
                  if (event.key !== "Escape" || busy || loading) return;
                  event.stopPropagation();
                  cancelRemoval();
                }}>
                <legend className="font-semibold text-ink">Remove member access?</legend>
                <p className="text-sm text-muted">Removal ends this membership and clears its conversation assignments. Conversation history stays in the workspace. Use Suspend if you may need to reactivate the membership.</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={busy || loading} autoFocus onClick={cancelRemoval}>Keep member</Button>
                  <Button variant="danger" aria-disabled={busy || loading} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
                    onClick={() => {
                      if (busy || loading) return;
                      void mutate(() => api.updateWorkspaceMember(brandId, member.userId, "status", "removed"), "Member removed.", () => {
                        membersHeading.current?.focus();
                        setRemovingMemberId(null);
                      });
                    }}>Confirm removal</Button>
                </div>
              </fieldset>}
              {(canSetOverrides || Object.keys(member.permissionOverrides || {}).length > 0) &&
                <div className="flex w-full flex-wrap gap-3 border-t border-line pt-3">
                  {Object.entries(permissions).map(([permission, label]) => {
                    const current = member.permissionOverrides?.[permission];
                    return <label key={permission} className="grid grow gap-1 text-sm text-ink">
                      {label}
                      <select aria-label={`${label} for ${member.userId}`} className={field}
                        value={permissionLabel(current)} disabled={busy || loading}
                        onChange={event => {
                          const value = event.target.value;
                          void mutate(() => api.setWorkspaceMemberPermission(brandId, member.userId, permission,
                            value === "Role default" ? null : value === "Allow"), "Permission updated.");
                        }}>
                        <option>Role default</option>
                        <option disabled={!canSetOverrides || member.role === "agent"}>Allow</option>
                        <option disabled={!canSetOverrides}>Deny</option>
                      </select>
                      {!canSetOverrides && current != null &&
                        <span className="text-xs text-muted">Inactive on the current plan.</span>}
                    </label>;
                  })}
                </div>}
            </div>
          ))}
        </section>

        {roster.scheduledDowngrade && <DowngradeRetention
          key={`${roster.scheduledDowngrade.replacementId}:${roster.scheduledDowngrade.retainedUserIds.join(",")}`}
          downgrade={roster.scheduledDowngrade} members={roster.members} disabled={busy || loading}
          onSave={memberIds => void mutate(
            () => api.setWorkspaceDowngradeRetention(brandId, roster.scheduledDowngrade.replacementId, memberIds),
            "Retention choices saved."
          )}
        />}

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">Pending invitations</h3>
            {emailTestRecipient && <Button variant="secondary" disabled={busy || loading}
              onClick={() => setRevision(value => value + 1)}>Refresh delivery status</Button>}
          </div>
          {!invites.length && <p className="text-sm text-muted">No pending invitations.</p>}
          {invites.map(invite => {
            const overrides = Object.entries(invitationReadPermissions).filter(([permission]) =>
              typeof invite.readOverrides?.[permission] === "boolean");
            const mustReissue = overrides.length > 0 && Boolean(seatLimit) && !canSetOverrides;
            return (
              <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
                <div className="min-w-0">
                  <p className="break-all text-sm font-semibold text-ink">{invite.email}</p>
                  <p className="text-sm text-muted">{roles[invite.role]} · Expires {new Date(invite.expiresAt).toLocaleString()}</p>
                  {overrides.map(([permission, label]) =>
                      <p key={permission} className="text-sm text-muted">{label} read access {invite.readOverrides[permission] ? "allowed" : "denied"}</p>)}

                  {mustReissue && <p className="text-sm text-muted">
                    Your current plan uses role defaults. Revoke this invitation and create a new one for this email.
                  </p>}
                  {invite.emailDelivery && <p className="text-xs text-muted">{{
                    queued: "Test email queued", accepted: "Accepted by the email provider", needs_review: "Email delivery needs review"
                  }[invite.emailDelivery]}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" disabled={busy || loading || mustReissue}
                    onClick={() => void mutate(() => api.resendWorkspaceInvitation(brandId, invite.id), "New invitation code created.")}>Replace code</Button>
                  {emailTestRecipient && invite.email === emailTestRecipient && <Button variant="secondary" disabled={busy || loading || mustReissue}
                    onClick={() => void mutate(() => api.resendWorkspaceInvitation(brandId, invite.id, "email"), "Test email queued.")}>Resend test email</Button>}
                  <Button variant="danger" disabled={busy || loading}
                    onClick={() => void mutate(() => api.revokeWorkspaceInvitation(brandId, invite.id), "Invitation revoked.")}>Revoke</Button>
                </div>
              </div>
            );
          })}
        </section>
        <WorkspaceInvitationHistory brandId={brandId} revision={revision} roles={roles} />
        <details className="rounded-xl border border-line px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold text-ink">Membership activity</summary>
          {audit.length ? <ul className="mt-3 space-y-3">
            {audit.map(event => (
              <li key={event.id} className="border-t border-line pt-2 text-sm text-ink">
                <p>{event.permission
                  ? `${permissions[event.permission]}: ${permissionLabel(event.previous_permission_allowed)} → ${permissionLabel(event.new_permission_allowed)}`
                  : event.new_role
                    ? `Role: ${roles[event.previous_role]} → ${roles[event.new_role]}`
                    : `Status: ${event.previous_status} → ${event.new_status}`}</p>
                <p className="break-all text-xs text-muted">{event.member_user_id} · {new Date(event.occurred_at).toLocaleString()}</p>
              </li>
            ))}
          </ul> : <p className="mt-2 text-sm text-muted">No membership changes recorded.</p>}
        </details>
      </>}
    </Card>
  );
}
