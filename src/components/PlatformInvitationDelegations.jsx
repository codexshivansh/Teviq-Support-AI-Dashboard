import { useEffect, useRef, useState } from "react";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";
import { Button } from "./Button";
import { PlatformInvitations } from "./PlatformInvitations";

const fieldClass = "block w-full min-w-0 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500";
const grantableRoles = ["technical_admin", "operations_manager", "support_staff"];
const refreshAfter = 30000;

export function DelegatedPlatformInvitations({ staffRoles, errorText }) {
  const [permissions, setPermissions] = useState([]);
  useEffect(() => {
    let request;
    let refresh;
    let expires;
    function schedule() {
      refresh = setTimeout(load, refreshAfter);
    }
    function clearAccess() {
      clearTimeout(expires);
      setPermissions([]);
      schedule();
    }
    function load() {
      request = startWorkspaceAccessCheck(clearAccess);
      const check = request;
      api.platformInvitationPermissions(check.signal).then(({ permissions: items }) => {
        if (check.signal.aborted) return;
        clearTimeout(expires);
        const current = items.filter(permission => Date.parse(permission.expiresAt) > Date.now());
        setPermissions(current);
        const earliest = Math.min(...current.map(permission => Date.parse(permission.expiresAt)));
        if (Number.isFinite(earliest)) {
          expires = setTimeout(() => {
            clearTimeout(refresh);
            request?.abort();
            setPermissions([]);
            load();
          }, Math.max(0, Math.min(earliest - Date.now(), 86400000)));
        }
        schedule();
      }).catch(() => {
        if (!check.signal.aborted) clearAccess();
      }).finally(check.finish);
    }
    load();
    return () => {
      request?.abort();
      clearTimeout(refresh);
      clearTimeout(expires);
    };
  }, []);
  if (!permissions.length) return null;
  const roles = Object.fromEntries(permissions.map(({ role }) => [role, staffRoles[role]]));
  return <PlatformInvitations key={permissions.map(({ role, expiresAt }) => role + ":" + expiresAt).join("|")}
    staffRoles={staffRoles} allowedRoles={roles} errorText={errorText} />;
}

export function PlatformInvitationDelegations({ memberId, active, staffRoles, errorText }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState({ delegations: [], next: null });
  const [request, setRequest] = useState({ after: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(null);
  const mutation = useRef(null);
  const formRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const check = startWorkspaceAccessCheck(() => {
      setLoading(false);
      setPage({ delegations: [], next: null });
      setError("Invitation permissions could not be verified.");
    });
    api.platformInvitationDelegations(memberId, request.after, check.signal).then(result => {
      if (check.signal.aborted) return;
      setPage(previous => ({
        delegations: request.after ? [...previous.delegations, ...result.delegations] : result.delegations,
        next: result.next
      }));
    }).catch(failure => {
      if (check.signal.aborted) return;
      setPage({ delegations: [], next: null });
      setError(errorText(failure));
    }).finally(() => {
      check.finish();
      if (!check.signal.aborted) setLoading(false);
    });
    return () => check.abort();
  }, [open, memberId, request, errorText]);

  useEffect(() => () => mutation.current?.abort(), []);

  function load(after = null) {
    setLoading(true);
    setError("");
    setRequest({ after });
  }

  async function mutate(action, status) {
    if (mutation.current) return;
    setBusy(true);
    setError("");
    setNotice("");
    const check = startWorkspaceAccessCheck(() => {
      mutation.current = null;
      setBusy(false);
      setError("The change could not be confirmed. Refresh invitation permissions to check its status.");
    });
    mutation.current = check;
    try {
      await action(check.signal);
      if (check.signal.aborted) return;
      setConfirm(null);
      setNotice(status);
      formRef.current?.reset();
      load();
    } catch (failure) {
      if (check.signal.aborted) return;
      if (failure.status === 403 || failure.status === 401 || failure.status === 404) {
        setPage({ delegations: [], next: null });
        setConfirm(null);
      }
      setError(failure.status === 409
        ? "Check that the Co-founder is active and this role has no current grant."
        : errorText(failure));
    } finally {
      check.finish();
      if (mutation.current === check) {
        mutation.current = null;
        setBusy(false);
      }
    }
  }

  if (!open) return <div className="w-full">
    <Button variant="secondary" onClick={() => { setOpen(true); load(); }}>Manage invitation permissions</Button>
  </div>;
  return <section aria-label="Staff invitation permissions" className="w-full min-w-0 space-y-3 rounded-xl border border-line p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-ink">Staff invitation permissions</h3>
      <Button variant="secondary" disabled={busy} onClick={() => { setOpen(false); setConfirm(null); setNotice(""); }}>
        Hide invitation permissions
      </Button>
    </div>
    {active && <form ref={formRef} className="grid gap-2 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const expiration = new Date(form.get("expires"));
      if (!Number.isFinite(expiration.getTime()) || expiration.getTime() <= Date.now()) {
        setError("Choose an expiry in the future.");
        return;
      }
      void mutate(signal => api.grantPlatformInvitationDelegation(memberId, {
        role: form.get("role"), expiresAt: expiration.toISOString()
      }, signal), "Invitation permission granted.");
    }}>
      <label className="min-w-0 space-y-1 text-sm text-ink">Can invite this role
        <select className={fieldClass} name="role" aria-label="Can invite this role" disabled={busy || loading}>
          {grantableRoles.map(role => <option key={role} value={role}>{staffRoles[role]}</option>)}
        </select>
      </label>
      <label className="min-w-0 space-y-1 text-sm text-ink">Permission expiry (local time)
        <input className={fieldClass} name="expires" type="datetime-local" aria-label="Permission expiry (local time)"
          required disabled={busy || loading} />
      </label>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy || loading}>Grant invitation permission</Button>
      </div>
    </form>}
    {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {loading && <p role="status" className="text-sm text-muted">Loading invitation permissions…</p>}
    {!loading && !error && page.delegations.length === 0 && <p className="text-sm text-muted">No invitation permissions recorded.</p>}
    {page.delegations.length > 0 && <ul className="divide-y divide-line">
      {page.delegations.map(grant => {
        const usable = active && !grant.revokedAt && Date.parse(grant.expiresAt) > Date.now();
        return <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 break-words">
            <p className="text-sm font-semibold text-ink">{staffRoles[grant.role]}</p>
            <p className="text-xs text-muted">{grant.revokedAt ? "Revoked" : usable ? "Active" : "Expired"} ·
              {" "}<time dateTime={grant.expiresAt}>{new Date(grant.expiresAt).toLocaleString()}</time></p>
          </div>
          {usable && (confirm === grant.id ? <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void mutate(signal =>
              api.revokePlatformInvitationDelegation(memberId, grant.id, signal), "Invitation permission revoked.")}>
              Confirm permission revoke
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>Keep permission</Button>
          </div> : <Button variant="danger" disabled={busy} onClick={() => setConfirm(grant.id)}>Revoke invitation permission</Button>)}
        </li>;
      })}
    </ul>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy || loading} onClick={() => load()}>Refresh invitation permissions</Button>
      {page.next && <Button variant="secondary" disabled={busy || loading} onClick={() => load(page.next)}>Load more permissions</Button>}
    </div>
  </section>;
}
