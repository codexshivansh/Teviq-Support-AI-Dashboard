import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { GroqBillingEvidence } from "../components/GroqBillingEvidence";
import { AllocatedGroqAmounts } from "../components/GroqWorkspaceAllocations";
import { PlatformTrials } from "../components/PlatformTrials";
import { PlatformInvitations } from "../components/PlatformInvitations";
import { DelegatedPlatformInvitations, PlatformInvitationDelegations } from "../components/PlatformInvitationDelegations";
import { AssistantSettingsEditor, assistantToneLabels } from "../components/AssistantSettingsEditor";
import { WorkspaceRegionalFundedUsageReview } from "../components/WorkspaceRegionalFundedUsageReview";
import { WorkspaceFundedUsageReview } from "../components/WorkspaceFundedUsageReview";
import { ScopedWalletRefund, WalletRefundPermission } from "../components/ScopedWalletRefund";
import { useVisibleTab } from "../hooks/useVisibleTab";
import { formatCreditUnits } from "../lib/creditPresentation";
import { formatWalletCredit } from "../lib/formatWalletCredit";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";

const shopifyStatusLabels = {
  active: "Connected",
  disconnected: "Disconnected",
  error: "Needs attention"
};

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

function PlatformMemberCounts({ revision }) {
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });
    api.platformTeamMemberCounts(controller.signal).then(
      counts => { if (!controller.signal.aborted) setState({ counts }); },
      () => { if (!controller.signal.aborted) setState({ error: true }); }
    );
    return () => controller.abort();
  }, [revision, refresh]);

  return <section aria-label="Platform member counts" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-ink">Directory totals</h3>
      <Button variant="secondary" disabled={state.loading} onClick={() => setRefresh(value => value + 1)}>
        Refresh counts
      </Button>
    </div>
    <div aria-live="polite" aria-busy={Boolean(state.loading)}>
      {state.loading && <p className="text-sm text-muted">Loading member counts…</p>}
      {state.error && <p className="text-sm text-muted">Member counts are unavailable.</p>}
      {state.counts && <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {Object.entries({ active: "Active", suspended: "Suspended", removed: "Removed" }).map(([key, label]) =>
          <div key={key} className="rounded-xl border border-line px-3 py-2">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums text-ink">{state.counts[key]}</dd>
          </div>
        )}
      </dl>}
    </div>
  </section>;
}

const workspacePermissionLabels = {
  inbox_review: "Inbox diagnostics",
  onboarding: "Onboarding confirmations",
  subscription_support: "Subscription support",
  support_activity: "Support activity",
  subscription_finance: "Subscription ledger",
  assistant_settings: "Assistant settings"
};

const auditActions = {
  "platform.member.updated": "Staff access updated",
  "platform.invitation.created": "Staff invitation created",
  "platform.invitation.replaced": "Staff invitation replaced",
  "platform.invitation.accepted": "Staff invitation accepted",
  "platform.invitation.revoked": "Staff invitation revoked",
  "platform.ownership_transfer.requested": "Platform ownership transfer requested",
  "platform.ownership_transfer.accepted": "Platform ownership transfer accepted",
  "platform.ownership_transfer.cancelled": "Platform ownership transfer cancelled",
  "workspace.directory.read": "Workspace accessed in directory",
  "workspace.setup.read": "Workspace setup status viewed",
  "workspace.financial_summary.read": "Workspace subscription ledger viewed",
  "workspace.wallet_ledger.read": "Workspace prepaid wallet ledger viewed",
  "workspace.wallet_refund_permission.granted": "Wallet refund permission granted",
  "workspace.wallet_refund_permission.revoked": "Wallet refund permission revoked",
  "workspace.wallet_refund_permission.retired": "Wallet refund permission ended after a role or status change",
  "workspace.wallet_refund.evidence_read": "Wallet refund evidence viewed",
  "workspace.wallet_refund.review_held": "Wallet refund held for review",
  "workspace.wallet_refund.evidence_recorded": "Verified wallet refund evidence recorded",
  "workspace.wallet_refund.credit_reversed": "Wallet credit reversed",
  "workspace.funded_usage_review.read": "Workspace funded usage review viewed",
  "workspace.assistant_settings.read": "Workspace assistant settings viewed",
  "workspace.assistant_settings.updated": "Workspace assistant settings updated",
  "workspace.scope.granted": "Workspace access granted",
  "workspace.scope.revoked": "Workspace access revoked",
  "workspace.permission.restricted": "Workspace read access restricted",
  "workspace.permission.restored": "Workspace read access restored"
};

function PlatformAudit() {
  const [request, setRequest] = useState({ cursor: null });
  const [page, setPage] = useState(emptyPage);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    api.platformTeamAudit(request.cursor, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setPage(current => ({
        items: request.cursor ? [...current.items, ...result.events] : result.events,
        next: result.next
      }));
    }).catch(failure => {
      if (controller.signal.aborted) return;
      if (failure.status === 401 || failure.status === 403 || failure.status === 404) setPage(emptyPage);
      setError(errorText(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    function refreshOnVisibility() {
      const visible = document.visibilityState === "visible";
      setPage(emptyPage);
      setError("");
      setLoading(visible);
      setRequest(visible ? { cursor: null } : null);
    }
    document.addEventListener("visibilitychange", refreshOnVisibility);
    return () => document.removeEventListener("visibilitychange", refreshOnVisibility);
  }, []);

  function load(cursor) {
    if (!cursor) setPage(emptyPage);
    setLoading(true);
    setError("");
    setRequest({ cursor });
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">Platform audit history</h2>
        <Button variant="secondary" disabled={loading} onClick={() => load(null)}>Refresh audit history</Button>
      </div>
      {loading && <p role="status" className="text-sm text-muted">Loading audit events…</p>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!loading && !error && !page.items.length && <p className="text-sm text-muted">No audit events yet.</p>}
      {page.items.length > 0 && <ul className="divide-y divide-line">
        {page.items.map(event => <li key={event.eventId} className="grid gap-1 py-3">
          <div className="flex flex-wrap justify-between gap-2">
            <span className="font-medium text-ink">{auditActions[event.action] ?? event.action}</span>
            <time dateTime={event.occurredAt} className="text-sm text-muted">
              {new Date(event.occurredAt).toLocaleString()}
            </time>
          </div>
          {event.actorId && <p className="break-all text-sm text-muted">By {event.actorId}</p>}
          {event.brandId && <p className="break-all text-sm text-muted">Workspace {event.brandId}</p>}
          {event.permission && <p className="text-sm text-muted">{workspacePermissionLabels[event.permission] || "Workspace permission"}</p>}
          {event.invitationId && <p className="break-all text-sm text-muted">Invitation {event.invitationId}</p>}
          {event.rechargeId && <p className="break-all text-sm text-muted">Wallet recharge {event.rechargeId}</p>}
          {event.transferId && <dl className="space-y-1 break-all text-sm text-muted">
            <div><dt className="inline font-medium">Outgoing owner</dt> <dd className="inline">{event.fromUserId}</dd></div>
            <div><dt className="inline font-medium">Nominee</dt> <dd className="inline">{event.toUserId}</dd></div>
            <div><dt className="inline font-medium">Transfer ID</dt> <dd className="inline">{event.transferId}</dd></div>
          </dl>}
          {event.memberId && <p className="break-all text-sm text-muted">Staff member {event.memberId}</p>}
          {event.changes?.before && event.changes?.after && <div className="text-sm text-muted">
            {event.changes.before.replyTone !== event.changes.after.replyTone && <p>
              Reply tone changed from {assistantToneLabels[event.changes.before.replyTone]} to {assistantToneLabels[event.changes.after.replyTone]}.
            </p>}
            {event.changes.before.salesLanguage !== event.changes.after.salesLanguage && <p>
              Sales reply language changed from {event.changes.before.salesLanguage ?? "existing preference"} to {event.changes.after.salesLanguage}.
            </p>}
          </div>}
          {event.action === "platform.member.updated" && <p className="text-sm text-muted">
            {roleNames[event.previousRole]} ({event.previousStatus}) → {roleNames[event.newRole]} ({event.newStatus})
          </p>}
        </li>)}
      </ul>}
      {page.next && <Button variant="secondary" disabled={loading} onClick={() => load(page.next)}>
        Load older audit events
      </Button>}
    </Card>
  );
}

function PlatformMemberMfa({ memberId, busy }) {
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    api.platformTeamMemberMfa(memberId, controller.signal).then(
      response => {
        if (!controller.signal.aborted) setResult({ enrolled: response.enrolled });
      },
      failure => {
        if (!controller.signal.aborted) setResult({ error: failure.data?.error === "platform_reverification_required"
          ? errorText(failure) : "MFA enrollment status is unavailable." });
      }
    );
    return () => controller.abort();
  }, [memberId, request]);

  const checking = request > 0 && result === null;
  return <div className="mt-1 space-y-1">
    <Button variant="secondary" disabled={busy || checking} onClick={() => {
      setResult(null);
      setRequest(value => value + 1);
    }}>{checking ? "Checking MFA…" : "Check MFA enrollment"}</Button>
    {result?.error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{result.error}</p>}
    {typeof result?.enrolled === "boolean" && <p role="status" className="text-sm text-muted">
      {result.enrolled ? "MFA enrolled" : "MFA not enrolled"}
    </p>}
  </div>;
}

function WorkspaceScopePermissions({ grant, onClose }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let request;
    let expiry;
    function refresh() {
      request?.abort();
      clearTimeout(expiry);
      setData(null);
      setError("");
      if (document.visibilityState !== "visible") return;

      const remaining = Date.parse(grant.expiresAt) - Date.now();
      if (!(remaining > 0)) {
        setError("This workspace grant has expired.");
        return;
      }
      expiry = window.setTimeout(refresh, Math.min(remaining, 86400000));
      const controller = new AbortController();
      request = controller;
      api.platformWorkspacePermissions(grant.scopeId, controller.signal).then(
        result => { if (!controller.signal.aborted) setData(result); },
        failure => { if (!controller.signal.aborted) setError(errorText(failure)); }
      );
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      clearTimeout(expiry);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [grant.scopeId, grant.expiresAt, revision]);

  async function change(permission, restricted) {
    heading.current?.focus();
    setBusy(true);
    setNotice("");
    try {
      await api.setPlatformWorkspaceRestriction(grant.scopeId, permission, restricted);
      setNotice(restricted ? "Access restricted for this workspace." : "Role default restored for this workspace.");
      setRevision(value => value + 1);
    } catch (failure) {
      setData(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  const options = data ? [...new Set([...data.eligible, ...data.restricted])] : [];
  return <section id={`workspace-permissions-${grant.scopeId}`} aria-label="Workspace permissions" className="mt-3 space-y-2 rounded-xl border border-line p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 ref={heading} tabIndex={-1} className="font-semibold text-ink">Workspace permissions</h3>
      <Button disabled={busy} variant="secondary" onClick={onClose}>Close permissions</Button>
    </div>
    {!data && !error && <p role="status" className="text-sm text-muted">Checking permissions…</p>}
    {error && <div className="flex flex-wrap gap-2">
      <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>
      <Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Refresh permissions</Button>
    </div>}
    {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
    {data && !options.length && <p className="text-sm text-muted">This role has no workspace permissions to restrict.</p>}
    {options.length > 0 && <ul className="divide-y divide-line">
      {options.map(permission => {
        const restricted = data.restricted.includes(permission);
        const label = workspacePermissionLabels[permission];
        return <li key={permission} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="text-sm text-ink">{label} · {restricted ? "Restricted" : "Role default"}</span>
          <Button variant="secondary" disabled={busy}
            onClick={() => void change(permission, !restricted)}>{restricted ? `Restore ${label}` : `Restrict ${label}`}</Button>
        </li>;
      })}
    </ul>}
    {data && <WalletRefundPermission scopeId={grant.scopeId} />}
  </section>;
}

function WorkspaceScopeControls({ members, currentUserId, busy, onAction }) {
  const [scopeId, setScopeId] = useState("");
  const [permissionScope, setPermissionScope] = useState(null);
  const permissionsOpener = useRef(null);
  const grantsHeading = useRef(null);
  const grantIdInput = useRef(null);
  const [page, setPage] = useState(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api.platformWorkspaceGrants(null, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setLoadError(errorText(failure));
    });
    return () => controller.abort();
  }, [revision]);

  function reload() {
    setPage(null);
    setPermissionScope(null);
    setLoadError("");
    setRevision(value => value + 1);
  }

  function more() {
    void onAction(async () => {
      const next = await api.platformWorkspaceGrants(page.next);
      setPage({ grants: [...page.grants, ...next.grants], next: next.next });
    });
  }

  function grant(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const days = Number(fields.get("days"));
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    void onAction(async () => {
      const result = await api.grantPlatformWorkspaceScope({
        memberId: fields.get("memberId"),
        brandId: fields.get("brandId").trim(),
        evidenceReference: fields.get("evidenceReference").trim(),
        expiresAt
      });
      setScopeId(result.scopeId);
      reload();
    }, "Workspace access granted.");
  }

  function revoke(event) {
    event.preventDefault();
    void onAction(async () => {
      await api.revokePlatformWorkspaceScope(scopeId.trim());
      setScopeId("");
      reload();
      grantsHeading.current?.focus();
    }, "Workspace access revoked.");
  }

  return (
    <Card className="space-y-4">
      <h2 ref={grantsHeading} tabIndex={-1} className="font-semibold text-ink">Workspace access grants</h2>
      <form onSubmit={grant}>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1">
            <label htmlFor="platform-scope-member">Team member</label>
            <select id="platform-scope-member" required name="memberId" defaultValue="" className="w-full min-w-0 rounded-lg border border-line bg-transparent p-2">
              <option value="">Select a team member</option>
              {members.filter(member => currentUserId && member.userId !== currentUserId && member.status === "active")
                .map(member => <option key={member.userId} value={member.userId}>{member.userId} · {roleNames[member.role]}</option>)}
            </select>
          </div>
          <label className="grid gap-1">Workspace ID
            <input required name="brandId" maxLength={200} className="rounded-lg border border-line bg-transparent p-2" />
          </label>
          <label className="grid gap-1">Authorization reference
            <input required name="evidenceReference" maxLength={200} className="rounded-lg border border-line bg-transparent p-2" />
          </label>
          <label className="grid gap-1">Expires after (days)
            <input required type="number" name="days" min={1} max={30} defaultValue={1} className="rounded-lg border border-line bg-transparent p-2" />
          </label>
          <Button type="submit" disabled={busy}>Grant workspace access</Button>
        </fieldset>
      </form>
      {loadError && <div role="alert" className="text-sm">
        {loadError} <Button variant="secondary" onClick={reload}>Retry</Button>
      </div>}
      {!page && !loadError && <p role="status">Loading current grants…</p>}
      {page && <ul className="divide-y divide-line">
        {page.grants.map(grant => <li key={grant.scopeId} className="py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-all text-sm">{grant.brandId} · {grant.memberId} · Expires {new Date(grant.expiresAt).toLocaleString()}</span>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} variant="secondary" aria-expanded={permissionScope === grant.scopeId}
                aria-controls={permissionScope === grant.scopeId ? `workspace-permissions-${grant.scopeId}` : undefined}
                onClick={event => {
                  if (permissionScope === grant.scopeId) {
                    setPermissionScope(null);
                    return;
                  }
                  permissionsOpener.current = event.currentTarget;
                  setPermissionScope(grant.scopeId);
                }}>Manage permissions</Button>
              <Button disabled={busy} variant="secondary" onClick={() => {
                setScopeId(grant.scopeId);
                grantIdInput.current?.focus();
              }}>Select for revocation</Button>
            </div>
          </div>
          {permissionScope === grant.scopeId &&
            <WorkspaceScopePermissions key={grant.scopeId} grant={grant} onClose={() => {
              setPermissionScope(null);
              permissionsOpener.current?.focus();
            }} />}
        </li>)}
      </ul>}
      {page?.grants.length === 0 && <p>No current workspace grants.</p>}
      {page?.next && <Button disabled={busy} variant="secondary" onClick={more}>Load more grants</Button>}
      <form onSubmit={revoke} className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
        <label className="grid min-w-0 flex-1 gap-1">Grant ID
          <input ref={grantIdInput} required disabled={busy} value={scopeId} maxLength={36} onChange={event => setScopeId(event.target.value)}
            className="rounded-lg border border-line bg-transparent p-2" />
        </label>
        <Button type="submit" variant="secondary" disabled={busy}>Revoke grant</Button>
      </form>
    </Card>
  );
}

const subscriptionSupportLabels = {
  review_required: "Billing review required",
  awaiting_verified_paid_period: "Awaiting a verified paid period",
  current_verified_paid_period: "Current verified paid period",
  ended_verified_paid_period: "Verified paid period ended",
  no_subscription: "No subscription on record"
};

function PlatformDeliveryRetry({ workspace }) {
  const [eventId, setEventId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const validId = /^[1-9][0-9]{0,18}$/.test(eventId) && BigInt(eventId) <= 9223372036854775807n;
  const canSubmit = validId && reason.trim().length >= 10 && confirmed && !busy;

  async function submit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setNotice("");
    setFailure("");
    try {
      const result = await api.retryPlatformDelivery(workspace.brandId, eventId, reason.trim());
      if (result.status !== "queued") throw new Error("Unexpected delivery retry state.");
      setNotice(`Reply for event ${eventId} queued. Check provider history for delivery confirmation.`);
      setEventId("");
      setReason("");
    } catch (error) {
      setFailure(error.status === 409
        ? "This event is no longer eligible for a retry. Check its latest status in Delivery review."
        : error.status === 403 || error.status === 404
          ? errorText(error)
          : "Queueing could not be confirmed. Check Delivery review and provider history before trying again.");
    } finally {
      setConfirmed(false);
      setBusy(false);
    }
  }

  return <details className="rounded-xl border border-line p-3">
    <summary className="cursor-pointer text-sm font-semibold text-ink">Retry a saved reply</summary>
    <form onSubmit={submit} className="mt-3 space-y-3" aria-label="Retry a saved reply">
      <p className="text-sm text-muted">Use the event ID shown in Delivery review for {workspace.name}.</p>
      <label className="block text-sm text-ink">Delivery review event ID
        <input className="mt-1 block w-full rounded-lg border border-line bg-transparent p-2"
          value={eventId} onChange={event => {
            setEventId(event.target.value.trim());
            setConfirmed(false);
          }} inputMode="numeric" maxLength={19} disabled={busy} required />
      </label>
      <label className="block text-sm text-ink">Reason for retry
        <textarea className="mt-1 block w-full rounded-lg border border-line bg-transparent p-2"
          value={reason} onChange={event => setReason(event.target.value)}
          minLength={10} maxLength={1000} disabled={busy} required />
      </label>
      <label className="flex items-start gap-2 text-sm text-ink">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />
        I checked provider history and confirmed this reply was not delivered.
      </label>
      <Button type="submit" disabled={!canSubmit}>{busy ? "Queueing reply…" : "Queue reply retry"}</Button>
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
      {failure && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{failure}</p>}
    </form>
  </details>;
}

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

function formatLedgerPaise(paise) {
  const negative = paise.startsWith("-");
  const digits = (negative ? paise.slice(1) : paise).padStart(3, "0");
  return rupees.format(`${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`);
}

const usdCost = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 12
});

function formatPicoUsd(value) {
  const digits = value.padStart(13, "0");
  return usdCost.format(`${digits.slice(0, -12)}.${digits.slice(-12)}`);
}

function GroqListCost({ estimate }) {
  const { totalRequests, pricedRequests, rangedRequests, unpricedRequests,
    zeroTokenRequests, lowerPicoUsd, upperPicoUsd } = estimate;
  return <section aria-labelledby="groq-list-cost-title" className="space-y-1 border-t border-line pt-3">
    <h3 id="groq-list-cost-title" className="text-sm font-semibold text-ink">Groq cost estimate · Last 30 days</h3>
    {pricedRequests > 0 && <p className="text-lg font-semibold text-ink">
      {formatPicoUsd(lowerPicoUsd)}{rangedRequests > 0 && ` – ${formatPicoUsd(upperPicoUsd)}`}
    </p>}
    {totalRequests === 0 && <p className="text-sm text-muted">No funded requests in this period.</p>}
    {unpricedRequests > 0 && <p className="text-sm text-muted">
      {unpricedRequests} {unpricedRequests === 1 ? "request lacks" : "requests lack"} usage or rate evidence and {unpricedRequests === 1 ? "is" : "are"} excluded.
    </p>}
    {zeroTokenRequests > 0 && <p className="text-sm text-muted">
      {zeroTokenRequests} {zeroTokenRequests === 1 ? "request recorded" : "requests recorded"} zero tokens.
    </p>}
    {pricedRequests > 0 && <p className="text-xs text-muted">
      {pricedRequests} {pricedRequests === 1 ? "funded request priced" : "funded requests priced"} at public Groq on-demand rates.
      {rangedRequests > 0 && " The range accounts for missing cached-token counts."}
    </p>}
  </section>;
}

const settlementPostings = {
  creditMinor: "Provider credits",
  debitMinor: "Provider debits",
  feeMinor: "Gateway fees",
  taxMinor: "Tax on fees"
};
const settlementUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function formatSettlementMinor(amount, currency) {
  if (currency === "INR") return formatLedgerPaise(amount);
  const digits = amount.padStart(3, "0");
  return settlementUsd.format(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
}

function RazorpayTestSettlements({ report }) {
  const ledgers = [["Subscriptions", report.subscriptions], ["Prepaid wallet", report.prepaidWallet]];
  return <section aria-labelledby="razorpay-settlement-title" className="space-y-3 border-t border-line pt-3">
    <div>
      <h3 id="razorpay-settlement-title" className="text-sm font-semibold text-ink">Razorpay Test settlements</h3>
      <p className="text-xs text-muted"><time dateTime={report.from}>{report.from}</time> to <time dateTime={report.through}>{report.through}</time> · India report dates</p>
    </div>
    {ledgers.every(([, rows]) => rows.length === 0) &&
      <p className="text-sm text-muted">No matched Test Mode settlement entries in this period.</p>}
    {ledgers.map(([label, rows]) => rows.length > 0 && <div key={label} className="space-y-2">
      <h4 className="text-sm font-medium text-ink">{label}</h4>
      {rows.map(row => <div key={row.currency} className="space-y-2">
        <p className="text-xs text-muted">{row.currency} · {row.matchedEntries} {row.matchedEntries === 1 ? "matched entry" : "matched entries"}</p>
        <dl className="grid grid-cols-2 gap-3 text-sm xl:grid-cols-4">
          {Object.entries(settlementPostings).map(([key, title]) => <div key={key} className="min-w-0">
            <dt>{title}</dt>
            <dd className="break-words font-semibold text-ink">{formatSettlementMinor(row[key], row.currency)}</dd>
          </div>)}
        </dl>
      </div>)}
    </div>)}
  </section>;
}

function SubscriptionPortfolio() {
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({});

  useEffect(() => {
    if (!open) return;
    let check;
    let refresh;
    function load() {
      setState({ loading: true });
      check = startWorkspaceAccessCheck(() => setState({ error: "Subscription finance access could not be verified." }));
      const current = check;
      api.platformSubscriptionPortfolio(current.signal).then(summary => {
        if (current.signal.aborted) return;
        const expiry = summary.scopeExpiresAt ? Date.parse(summary.scopeExpiresAt) - Date.now() : 30000;
        if (expiry <= 0) {
          setState({ error: "Finance access expired. Refresh to check for active grants." });
          return;
        }
        setState({ summary });
        refresh = window.setTimeout(load, Math.min(30000, expiry));
      }).catch(error => {
        if (!current.signal.aborted) setState({ error: errorText(error) });
      }).finally(current.finish);
    }
    load();
    return () => {
      check?.abort();
      window.clearTimeout(refresh);
    };
  }, [open, revision]);

  const { summary, error } = state;
  return <section aria-label="Subscription finance"><Card className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold text-ink">Subscription finance</h2>
      <Button variant="secondary" aria-expanded={open} onClick={() => {
        setState({});
        setOpen(value => !value);
      }}>{open ? "Hide finance summary" : "View finance summary"}</Button>
    </div>
    {open && <>
      {!summary && !error && <p role="status" className="text-sm text-muted">Checking finance access…</p>}
      {error && <p role="alert" className="text-sm text-muted">{error}</p>}
      {summary?.scopedWorkspaces === 0 && <p className="text-sm text-muted">No finance-enabled workspace grants are active.</p>}
      {summary?.scopedWorkspaces > 0 && <>
        <p className="text-sm text-muted">{summary.scopedWorkspaces} authorized workspaces · {summary.renewableWorkspaces} with renewable paid subscriptions · {summary.paidWorkspaces - summary.renewableWorkspaces} paid outside the run rate</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt>Monthly recurring revenue (MRR)</dt><dd className="break-words font-semibold text-ink">{formatLedgerPaise(summary.mrrPaise)}</dd></div>
          <div><dt>Annual recurring revenue (ARR)</dt><dd className="break-words font-semibold text-ink">{formatLedgerPaise(summary.arrPaise)}</dd></div>
        </dl>
        <p className="text-xs text-muted">Run rate uses recorded INR contract amounts with a verified paid period and a renewable mandate. ARR is 12× MRR.</p>
        <h3 className="text-sm font-semibold text-ink">Posted subscriptions · Last 30 days</h3>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {Object.entries(subscriptionLedger.postings).map(([key, label]) => <div key={key}>
            <dt>{label}</dt><dd className="break-words font-semibold text-ink">{formatLedgerPaise(summary[key])}</dd>
          </div>)}
        </dl>
        {summary.razorpaySettlement && <RazorpayTestSettlements report={summary.razorpaySettlement} />}
        {summary.groqListCost && <GroqListCost estimate={summary.groqListCost} />}
      </>}
      {(summary || error) && <Button variant="secondary" onClick={() => {
        setState({ loading: true });
        setRevision(value => value + 1);
      }}>Refresh finance summary</Button>}
    </>}
  </Card></section>;
}

const subscriptionLedger = {
  name: "subscription ledger",
  heading: "Subscription ledger",
  load: api.platformSubscriptionFinance,
  format: formatLedgerPaise,
  refreshLabel: "Refresh ledger totals",
  postings: {
    chargesPaise: "Posted charges",
    refundsPaise: "Recorded refunds",
    netPostedPaise: "Charges less refunds"
  }
};

const billedGroqLedger = {
  name: "billed Groq costs",
  heading: "Billed Groq costs",
  load: api.workspaceGroqBilledCost,
  refreshLabel: "Refresh billed Groq costs",
  render(summary) {
    if (summary.currencies.length === 0) return <p className="text-sm text-muted">No reviewed allocation for this period.</p>;
    return summary.currencies.map(row => <div className="space-y-2" key={row.currency}>
      <p className="text-sm text-muted">{row.currency} · {row.invoices} {row.invoices === 1 ? "reviewed invoice" : "reviewed invoices"}</p>
      <AllocatedGroqAmounts amounts={row} currency={row.currency} />
    </div>);
  }
};

const prepaidWalletLedger = {
  name: "prepaid wallet ledger",
  heading: "Prepaid wallet ledger",
  load: api.platformWalletLedger,
  format: formatWalletCredit,
  refreshLabel: "Refresh wallet ledger",
  balances: { availableSubpaise: "Available prepaid credit", reservedSubpaise: "Reserved credit" },
  postings: {
    depositsSubpaise: "Credit deposits",
    usageSubpaise: "Usage debits",
    refundsSubpaise: "Credit refunds",
    correctionsSubpaise: "Credit corrections"
  },
  renderAdditional({ purchasedCredit }) {
    if (!purchasedCredit) return null;
    return <section aria-label="Purchased credit reconciliation" className="space-y-2 border-t border-line pt-3">
      <h4 className="text-sm font-semibold text-ink">Purchased credit reconciliation</h4>
      {purchasedCredit.purchaseFundingUnderReview && <p role="status" className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-2 text-sm">
        A payment is under review. This workspace cannot use purchased credits for new AI requests until the review is resolved.
      </p>}
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {Object.entries({
          availableUnits: "Unreserved outside payment review",
          heldUnits: "Reserved for AI requests",
          reviewUnits: "Unreserved in payment review",
          purchasedUnits: "Purchased · lifetime",
          usedUnits: "Used · lifetime, net of corrections",
          refundedUnits: "Reversed after refund · lifetime"
        }).map(([key, label]) => <div key={key} className="min-w-0">
          <dt>{label}</dt>
          <dd className="break-words text-muted">{formatCreditUnits(BigInt(purchasedCredit[key]))} credits</dd>
        </div>)}
      </dl>
    </section>;
  }
};

function WorkspaceLedger({ brandId, ledger }) {
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!open) return;
    let controller;
    let timeout;
    let refresh;
    let expiry;
    function load() {
      const request = new AbortController();
      controller = request;
      setSummary(null);
      setError("");
      timeout = setTimeout(() => {
        request.abort();
        setError(`${ledger.heading} access could not be checked.`);
      }, 10000);
      ledger.load(brandId, request.signal).then(result => {
        if (request.signal.aborted) return;
        setSummary(result);
        clearTimeout(expiry);
        if (result.scopeExpiresAt) expiry = setTimeout(() => {
          controller?.abort();
          clearTimeout(refresh);
          setSummary(null);
          setError("Workspace access expired.");
        }, Math.max(0, Math.min(Date.parse(result.scopeExpiresAt) - Date.now(), 86400000)));
        refresh = setTimeout(load, 30000);
      }).catch(failure => {
        if (request.signal.aborted) return;
        setError(failure.status === 403 ? `${ledger.heading} access is unavailable for this workspace.` : errorText(failure));
      }).finally(() => clearTimeout(timeout));
    }

    load();
    return () => {
      controller?.abort();
      clearTimeout(timeout);
      clearTimeout(refresh);
      clearTimeout(expiry);
    };
  }, [brandId, ledger, open, revision]);

  if (!open) {
    return <Button variant="secondary" onClick={() => setOpen(true)}>View {ledger.name}</Button>;
  }
  return <section aria-label={ledger.heading} className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-ink">{ledger.heading}{!ledger.balances && " · Last 30 days"}</h3>
      <Button variant="secondary" onClick={() => {
        setSummary(null);
        setError("");
        setOpen(false);
      }}>Hide {ledger.name}</Button>
    </div>
    {!summary && !error && <p role="status" className="text-sm text-muted">Checking ledger access…</p>}
    {error && <p role="alert" className="text-sm text-muted">{error}</p>}
    {summary && (ledger.render ? ledger.render(summary) : <>
      {ledger.balances && <>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {Object.entries(ledger.balances).map(([key, label]) => <div key={key} className="min-w-0">
            <dt>{label}</dt><dd className="break-words text-muted">{ledger.format(summary[key])}</dd>
          </div>)}
        </dl>
        <h4 className="text-sm font-semibold text-ink">Credit postings · Last 30 days</h4>
      </>}
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {Object.entries(ledger.postings).map(([key, label]) => <div key={key} className="min-w-0">
          <dt>{label}</dt><dd className="break-words text-muted">{ledger.format(summary[key])}</dd>
        </div>)}
      </dl>
      {ledger.renderAdditional?.(summary)}
    </>)}
    {(summary || error) && <Button variant="secondary" onClick={() => {
      setSummary(null);
      setError("");
      setRevision(value => value + 1);
    }}>{ledger.refreshLabel}</Button>}
  </section>;
}

function WorkspaceSetupStatus({ brandId, onClose, role }) {
  const [setup, setSetup] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let controller;
    let expiryTimer;
    let requestTimer;
    let refreshTimer;
    function checkExpiry(expiresAt) {
      const remaining = Date.parse(expiresAt) - Date.now();
      if (remaining > 0) {
        expiryTimer = setTimeout(() => checkExpiry(expiresAt), Math.min(remaining, 86400000));
        return;
      }
      controller?.abort();
      clearTimeout(requestTimer);
      clearTimeout(refreshTimer);
      setSetup(null);
      setError("Workspace access expired.");
    }

    function stopRequests() {
      controller?.abort();
      clearTimeout(expiryTimer);
      clearTimeout(requestTimer);
      clearTimeout(refreshTimer);
    }

    function refresh() {
      const request = new AbortController();
      controller = request;
      requestTimer = setTimeout(() => {
        request.abort();
        setSetup(null);
        setError("Setup status could not be checked. Refresh to try again.");
      }, 10000);
      api.platformWorkspaceSetup(brandId, request.signal).then(result => {
        if (request.signal.aborted) return;
        clearTimeout(requestTimer);
        clearTimeout(expiryTimer);
        const expiresAt = Date.parse(result.scopeExpiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          setSetup(null);
          setError("Workspace access expired.");
          return;
        }
        setError("");
        setSetup(result);
        checkExpiry(result.scopeExpiresAt);
        refreshTimer = setTimeout(refresh, 30000);
      }).catch(failure => {
        if (request.signal.aborted) return;
        clearTimeout(requestTimer);
        clearTimeout(expiryTimer);
        setSetup(null);
        setError(errorText(failure));
      });
    }

    function refreshVisibleSetup() {
      stopRequests();
      setSetup(null);
      setError("");
      if (document.visibilityState === "visible") refresh();
    }

    document.addEventListener("visibilitychange", refreshVisibleSetup);
    refreshVisibleSetup();
    return () => {
      document.removeEventListener("visibilitychange", refreshVisibleSetup);
      stopRequests();
    };
  }, [brandId, revision]);

  return <Card className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold text-ink">Workspace setup</h2>
      <Button variant="secondary" onClick={onClose}>Close setup status</Button>
    </div>
    {!setup && !error && <p role="status" className="text-sm text-muted">Checking setup status…</p>}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {setup && <>
      <p className="break-words text-sm font-medium text-ink">{setup.name}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div><dt>Website</dt><dd className="text-muted">{setup.websiteInstallationConfirmed ? "Installation confirmed" : "Installation unconfirmed"}</dd></div>
        <div><dt>WhatsApp</dt><dd className="text-muted">{setup.whatsappConnected ? "Connected" : "Disconnected"}</dd></div>
        <div><dt>Instagram</dt><dd className="text-muted">{setup.instagramConnected ? "Connected" : "Disconnected"}</dd></div>
        {shopifyStatusLabels[setup.shopifyStatus] && <div>
          <dt>Shopify</dt><dd className="text-muted">{shopifyStatusLabels[setup.shopifyStatus]}</dd>
        </div>}
      </dl>
      {setup.onboarding && <dl className="grid gap-2 text-sm sm:grid-cols-2" aria-label="Onboarding confirmations">
        <div><dt>Playground test</dt><dd className="text-muted">{setup.onboarding.playgroundConfirmed ? "Confirmed" : "Awaiting confirmation"}</dd></div>
        <div><dt>Live test message</dt><dd className="text-muted">{setup.onboarding.liveMessageConfirmed ? "Confirmed" : "Awaiting confirmation"}</dd></div>
      </dl>}
      {subscriptionSupportLabels[setup.subscriptionSupport] && <dl className="text-sm">
        <dt>Subscription status</dt>
        <dd className="text-muted">{subscriptionSupportLabels[setup.subscriptionSupport]}</dd>
      </dl>}
      {setup.supportActivity && <section aria-label="Support activity" className="space-y-1">
        <h3 className="text-sm font-semibold text-ink">Support activity in the last 7 days</h3>
        <dl className="grid gap-2 text-sm sm:grid-cols-3">
          <div><dt>Conversations</dt><dd className="text-muted">{setup.supportActivity.conversations.toLocaleString()}</dd></div>
          <div><dt>Human replies</dt><dd className="text-muted">{setup.supportActivity.humanReplies.toLocaleString()}</dd></div>
          <div><dt>Escalated turns</dt><dd className="text-muted">{setup.supportActivity.escalatedTurns.toLocaleString()}</dd></div>
        </dl>
      </section>}
      {setup.inboxReview && <dl className="grid gap-2 text-sm sm:grid-cols-2" aria-label="Inbox diagnostics">
        <div><dt>WhatsApp inbox</dt><dd className="text-muted">{setup.inboxReview.whatsapp ? "Review required" : "No items flagged for review"}</dd></div>
        <div><dt>Instagram inbox</dt><dd className="text-muted">{setup.inboxReview.instagram ? "Review required" : "No items flagged for review"}</dd></div>
      </dl>}
      {["platform_owner", "cofounder_admin", "technical_admin"].includes(role) &&
        <AssistantSettingsEditor brandId={brandId} loadSettings={api.platformAssistantSettings}
          updateSettings={api.updatePlatformAssistantSettings} errorText={errorText} />}
      {["platform_owner", "cofounder_admin"].includes(role) && <>
        <WorkspaceLedger brandId={brandId} ledger={subscriptionLedger} />
        <WorkspaceLedger brandId={brandId} ledger={billedGroqLedger} />
        {role === "cofounder_admin" && <ScopedWalletRefund brandId={brandId} />}
      </>}
      {role === "platform_owner" && <>
        <WorkspaceLedger brandId={brandId} ledger={prepaidWalletLedger} />
        <WorkspaceFundedUsageReview brandId={brandId} />
        {import.meta.env.VITE_REGIONAL_FUNDED_USAGE_REVIEW_TEST_ENABLED === "true" && brandId !== "teviq" &&
          <WorkspaceRegionalFundedUsageReview key={brandId} brandId={brandId} scopeExpiresAt={setup.scopeExpiresAt}
            platformErrorText={errorText} />}
      </>}
      {role === "platform_owner" && (setup.inboxReview?.whatsapp || setup.inboxReview?.instagram) &&
        <PlatformDeliveryRetry workspace={setup} />}
    </>}
    {(setup || error) && <Button variant="secondary" onClick={() => {
      setSetup(null);
      setError("");
      setRevision(value => value + 1);
    }}>Refresh setup status</Button>}
  </Card>;
}

export function PlatformTeam({ onSignOut, billingReview, currentUserId, customerWorkspaceAvailable = false }) {
  const visibleRevision = useVisibleTab();
  if (visibleRevision === null) return null;
  return <PlatformTeamContent key={visibleRevision} onSignOut={onSignOut} billingReview={billingReview} currentUserId={currentUserId}
    customerWorkspaceAvailable={customerWorkspaceAvailable} />;
}

function PlatformTeamContent({ onSignOut, billingReview, currentUserId, customerWorkspaceAvailable }) {
  const billingPage = Boolean(billingReview);
  const [profile, setProfile] = useState(null);
  const [directory, setDirectory] = useState(emptyPage);
  const [directoryNow, setDirectoryNow] = useState(Date.now);
  const [members, setMembers] = useState(emptyPage);
  const [filteredMembers, setFilteredMembers] = useState(null);
  const [countsRevision, setCountsRevision] = useState(0);
  const [grantDirectoryRevision, setGrantDirectoryRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [confirmId, setConfirmId] = useState(null);
  const staffHeading = useRef(null);
  const removeOpener = useRef(null);
  const [transfers, setTransfers] = useState([]);
  const [recipientId, setRecipientId] = useState("");
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(null);
  const visibleWorkspaces = directory.items.filter(item => Date.parse(item.expiresAt) > directoryNow);

  useEffect(() => {
    const nextExpiry = Math.min(...directory.items.map(item => Date.parse(item.expiresAt))
      .filter(expiry => expiry > directoryNow));
    if (!Number.isFinite(nextExpiry)) return;
    const timeout = window.setTimeout(() => setDirectoryNow(Date.now()),
      Math.max(0, Math.min(nextExpiry - Date.now(), 86400000)));
    return () => window.clearTimeout(timeout);
  }, [directory, directoryNow]);

  useEffect(() => {
    const controller = startWorkspaceAccessCheck(() => {
      setError("Platform access could not be verified.");
      setLoading(false);
    });
    async function load() {
      setLoading(true);
      setProfile(null);
      setError("");
      try {
        const current = await api.platformTeamProfile(controller.signal);
        if (billingPage) {
          if (!controller.signal.aborted) setProfile(current);
          return;
        }
        const [workspaces, staff, existingTransfers] = await Promise.all([
          api.platformTeamWorkspaces(null, controller.signal),
          current.role === "platform_owner" ? api.platformTeamMembers(null, controller.signal) : null,
          api.platformOwnerTransfers(controller.signal)
        ]);
        if (controller.signal.aborted) return;
        setDirectoryNow(Date.now());
        setDirectory({ items: workspaces.workspaces, next: workspaces.next });
        setMembers(staff ? { items: staff.members, next: staff.next } : emptyPage);
        setFilteredMembers(null);
        setTransfers(existingTransfers.transfers);
        setProfile(current);
      } catch (failure) {
        if (!controller.signal.aborted) setError(errorText(failure));
      } finally {
        controller.finish();
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [billingPage, revision]);

  const revalidateDirectory = useEffectEvent(async signal => {
    if (billingPage || !directory.items.length) return;
    const entries = new Map(directory.items.map(item => [item.brandId, item]));
    const brandIds = [...entries.keys()];
    const deadlines = new Map();
    for (let start = 0; start < brandIds.length; start += 50) {
      const page = await api.revalidatePlatformWorkspaceDirectory(brandIds.slice(start, start + 50), signal);
      if (signal.aborted) return;
      const grants = page.grants ?? page.brandIds.map(brandId => ({ brandId, expiresAt: entries.get(brandId)?.expiresAt }));
      for (const { brandId, expiresAt } of grants) deadlines.set(brandId, expiresAt);
    }
    const denied = brandIds.filter(id => !deadlines.has(id));
    const updated = brandIds.some(id => deadlines.get(id) !== entries.get(id).expiresAt);
    setDirectoryNow(Date.now());
    if (!updated) return;
    setDirectory(current => ({ ...current, items: current.items.flatMap(item => {
      if (entries.get(item.brandId) !== item) return [item];
      const expiresAt = deadlines.get(item.brandId);
      if (!expiresAt) return [];
      return [item.expiresAt === expiresAt ? item : { ...item, expiresAt }];
    }) }));
    setSelectedWorkspaceId(current => denied.includes(current) ? null : current);
  });

  const activeRole = profile?.role;
  useEffect(() => {
    if (!activeRole) return;
    let pending;
    let deadline;
    function hide(error) {
      setProfile(null);
      setNotice("");
      setError(error);
    }
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible" || pending) return;
      const controller = new AbortController();
      pending = controller;
      deadline = window.setTimeout(() => {
        controller.abort();
        hide("Platform access could not be verified. Check access again.");
      }, 8000);
      try {
        const current = await api.platformTeamProfile(controller.signal);
        if (!controller.signal.aborted && current?.role !== activeRole) {
          setProfile(null);
          setNotice("");
          setSelectedWorkspaceId(null);
          setConfirmId(null);
          setRevision(value => value + 1);
        } else if (!controller.signal.aborted) {
          await revalidateDirectory(controller.signal);
        }
      } catch (failure) {
        if (!controller.signal.aborted) hide(errorText(failure));
      } finally {
        window.clearTimeout(deadline);
        pending = null;
      }
    }, 30000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(deadline);
      pending?.abort();
    };
  }, [activeRole]);

  async function more(kind) {
    setBusy(true);
    setError("");
    try {
      if (kind === "workspaces") {
        const page = await api.platformTeamWorkspaces(directory.next);
        setDirectoryNow(Date.now());
        setDirectory(current => current === directory
          ? { items: [...current.items, ...page.workspaces], next: page.next }
          : current);
      } else if (filteredMembers) {
        const page = await api.platformTeamMembers(filteredMembers.next, undefined, filteredMembers.filters);
        setFilteredMembers(current => ({ ...current, items: [...current.items, ...page.members], next: page.next }));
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

  async function filterMembers(event) {
    event.preventDefault();
    const filters = Object.fromEntries([...new FormData(event.currentTarget)]
      .map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    setConfirmId(null);
    setError("");
    if (Object.keys(filters).length === 0) {
      setFilteredMembers(null);
      return;
    }
    setBusy(true);
    try {
      const page = await api.platformTeamMembers(null, undefined, filters);
      setFilteredMembers({ filters, items: page.members, next: page.next });
    } catch (failure) {
      if (failure.status === 401 || failure.status === 403) setProfile(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function update(member, changes) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await api.updatePlatformTeamMember(member.userId, changes);
      setMembers(current => ({
        ...current, items: current.items.map(item => item.userId === member.userId ? { ...item, ...changes } : item)
      }));
      setFilteredMembers(current => current && ({
        ...current,
        items: current.items
          .map(item => item.userId === member.userId ? { ...item, ...changes } : item)
          .filter(item => (!current.filters.role || item.role === current.filters.role) &&
            (!current.filters.status || item.status === current.filters.status))
      }));
      setCountsRevision(value => value + 1);
      if (changes.status === "removed") {
        setGrantDirectoryRevision(value => value + 1);
        setNotice("Staff access removed and workspace grants revoked.");
        staffHeading.current?.focus();
      } else {
        setNotice("Staff access updated.");
      }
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

  function cancelStaffRemoval() {
    setConfirmId(null);
    removeOpener.current?.focus();
  }

  async function transfer(action, message, reload = true) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(message);
      if (reload) {
        setRecipientId("");
        setRevision(value => value + 1);
      }
    } catch (failure) {
      if (failure.status === 401 || failure.data?.error === "platform_access_denied") setProfile(null);
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (billingPage) {
    return (
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <a href="/platform/team" className="text-sm font-semibold text-ink underline">Platform team</a>
          {customerWorkspaceAvailable && <a href="/" className="text-sm font-semibold text-ink underline">Customer workspace</a>}
          <Button variant="secondary" onClick={onSignOut}>Sign out</Button>
        </header>
        {loading && <p role="status">Checking platform access…</p>}
        {error && <p role="alert">{error}</p>}
        {!loading && !profile && <Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Check access again</Button>}
        {profile && (profile.role === "platform_owner" ? <>{billingReview}<GroqBillingEvidence /></> : <p role="alert">Platform owner access is required.</p>)}
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Platform team</h1>
          {profile && <p className="text-sm text-muted">{roleNames[profile.role]}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {customerWorkspaceAvailable && <a href="/" className="text-sm font-semibold text-ink underline">Customer workspace</a>}
          {profile?.role === "platform_owner" &&
            <a href="/admin/billing-review" className="text-sm font-semibold text-ink underline">Billing review</a>}
          <Button variant="secondary" onClick={onSignOut}>Sign out</Button>
        </div>
      </header>
      {loading && <p role="status" className="text-sm text-muted">Checking platform access…</p>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {!loading && !profile && <Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Check access again</Button>}
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}

      {["platform_owner", "cofounder_admin"].includes(profile?.role) && <SubscriptionPortfolio />}
      {profile?.role === "platform_owner" && <PlatformTrials workspaces={visibleWorkspaces} />}

      {profile && <Card className="space-y-3">
        <h2 className="text-lg font-semibold text-ink">Assigned workspaces</h2>
        {visibleWorkspaces.length ? <ul className="divide-y divide-line">
          {visibleWorkspaces.map(workspace => <li key={workspace.brandId} className="flex flex-wrap justify-between gap-2 py-2">
            <span className="font-medium text-ink">{workspace.name}</span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted">Access expires {new Date(workspace.expiresAt).toLocaleString()}</span>
              <Button variant="secondary" onClick={() => setSelectedWorkspaceId(workspace.brandId)}>View setup status</Button>
            </div>
          </li>)}
        </ul> : <p className="text-sm text-muted">No workspace grants are active.</p>}
        {directory.next && <Button variant="secondary" disabled={busy} onClick={() => void more("workspaces")}>Load more workspaces</Button>}
      </Card>}

      {profile && selectedWorkspaceId && visibleWorkspaces.some(item => item.brandId === selectedWorkspaceId) &&
        <WorkspaceSetupStatus key={selectedWorkspaceId} brandId={selectedWorkspaceId}
          role={profile.role} onClose={() => setSelectedWorkspaceId(null)} />}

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

      {profile?.role === "platform_owner" &&
        <WorkspaceScopeControls key={grantDirectoryRevision} members={members.items} currentUserId={currentUserId} busy={busy}
          onAction={(action, message) => transfer(action, message, false)} />}
      {profile?.role === "platform_owner" && <Card className="space-y-3">
        <h2 ref={staffHeading} tabIndex={-1} className="text-lg font-semibold text-ink">Staff access</h2>
        <PlatformMemberCounts revision={countsRevision} />
        <form className="flex flex-wrap items-end gap-3" onSubmit={filterMembers}>
          <label className="grid gap-1 text-sm text-muted">User ID starts with
            <input name="userPrefix" pattern="[A-Za-z0-9_\-]+" maxLength={200} disabled={busy}
              className="rounded-xl border border-line bg-transparent px-3 py-2 text-ink" />
          </label>
          <label className="grid gap-1 text-sm text-muted">Role
            <select name="role" disabled={busy} className="rounded-xl border border-line bg-panel px-3 py-2 text-ink">
              <option value="">All roles</option>
              {Object.entries(roleNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm text-muted">Status
            <select name="status" disabled={busy} className="rounded-xl border border-line bg-panel px-3 py-2 text-ink">
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="removed">Removed</option>
            </select>
          </label>
          <Button type="submit" disabled={busy}>Apply filters</Button>
          {filteredMembers && <Button type="reset" variant="secondary" disabled={busy}
            onClick={() => { setFilteredMembers(null); setConfirmId(null); }}>Clear filters</Button>}
        </form>
        {(filteredMembers ?? members).items.length === 0 &&
          <p className="text-sm text-muted">{filteredMembers ? "No staff match these filters." : "No staff members."}</p>}
        <ul className="divide-y divide-line">
          {(filteredMembers ?? members).items.map(member => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="break-all text-sm font-semibold text-ink">{member.userId}</p>
              <p className="text-sm capitalize text-muted">{roleNames[member.role]} · {member.status}</p>
              {member.status !== "removed" && <PlatformMemberMfa key={member.status} memberId={member.userId} busy={busy} />}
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
              <Button variant="danger" disabled={busy} aria-expanded={confirmId === member.userId}
                onClick={event => {
                  removeOpener.current = event.currentTarget;
                  setConfirmId(member.userId);
                }}>Remove</Button>
            </div>}
            {member.role === "cofounder_admin" && <PlatformInvitationDelegations
              memberId={member.userId} active={member.status === "active"} staffRoles={staffRoles} errorText={errorText} />}
            {confirmId === member.userId && <fieldset className="w-full min-w-0 space-y-3 border-t border-line pt-3"
              onKeyDown={event => {
                if (event.key !== "Escape" || busy) return;
                event.stopPropagation();
                cancelStaffRemoval();
              }}>
              <legend className="font-semibold text-ink">Remove staff access?</legend>
              <p className="text-sm text-muted">This ends Platform access and revokes every workspace grant for this staff member.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy} autoFocus onClick={cancelStaffRemoval}>Keep staff member</Button>
                <Button variant="danger" aria-disabled={busy} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
                  onClick={() => void update(member, { status: "removed" })}>Confirm removal</Button>
              </div>
            </fieldset>}
          </li>)}
        </ul>
        {(filteredMembers ?? members).next && <Button variant="secondary" disabled={busy} onClick={() => void more("members")}>Load more members</Button>}
      </Card>}
      {profile?.role === "platform_owner" && <PlatformInvitations staffRoles={staffRoles} errorText={errorText} />}
      {profile?.role === "cofounder_admin" && <DelegatedPlatformInvitations staffRoles={staffRoles} errorText={errorText} />}
      {profile?.role === "platform_owner" && <PlatformAudit />}
    </main>
  );
}
