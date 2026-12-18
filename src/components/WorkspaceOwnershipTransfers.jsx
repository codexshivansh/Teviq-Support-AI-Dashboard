import { useEffect, useState } from "react";
import { api } from "../services/api";
import { Button } from "./Button";

const messages = {
  workspace_transfer_reverification_required: "Sign in again to verify your identity, then retry.",
  workspace_transfer_session_required: "Use your signed-in staging account to continue.",
  workspace_transfer_unavailable: "This request is no longer available. Refresh the list.",
  billing_handoff_required: "Billing is still being reconciled. Ask the current owner to check billing before retrying.",
  subscription_billing_state_changed: "Billing changed during verification. Retry to check the latest state.",
  wallet_alert_delivery_pending: "A wallet alert is still being processed. Retry after it finishes."
};

export function WorkspaceOwnershipTransfers({ brandId, members = [], onUpdated }) {
  const [transfers, setTransfers] = useState(null);
  const [scope, setScope] = useState(null);
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.listWorkspaceOwnershipTransfers(controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setTransfers(result.transfers);
        setScope(result.scopedBrandId || null);
      }
    }).catch(failure => {
      if (!controller.signal.aborted && failure.status !== 404) setError("Ownership requests could not be loaded.");
    });
    return () => controller.abort();
  }, [revision]);

  async function run(action, success) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
      setRecipient("");
      setRevision(value => value + 1);
      onUpdated?.();
    } catch (failure) {
      setError(messages[failure.data?.error] || "Could not update the ownership request. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const visible = transfers?.filter(item => brandId ? item.brand_id === brandId : item.direction === "incoming") || [];
  if (brandId && scope && brandId !== scope) return null;
  if (!error && !notice && (!transfers || (!brandId && visible.length === 0))) return null;
  const eligibleMembers = members.filter(member => member.status === "active");
  const canNominate = Boolean(transfers && brandId && eligibleMembers.length && !visible.length);

  return (
    <section aria-label="Workspace ownership transfer" className="space-y-3 rounded-xl border border-line px-4 py-3">
      <h3 className="font-semibold text-ink">Workspace ownership transfer</h3>
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
      {visible.map(item => (
        <div key={item.id} className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium text-ink">{item.brand_name || item.brand_id}</p>
            <p className="text-sm text-muted">
              {item.direction === "incoming" ? "You have been nominated as the new owner." : `Requested for ${item.recipient_user_id}`}
            </p>
            <p className="text-xs text-muted">Expires {new Date(item.expires_at).toLocaleString()}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.direction === "incoming" && <Button disabled={busy} onClick={() => {
              if (window.confirm(`Accept ownership of ${item.brand_name || item.brand_id}? The current owner will lose workspace access.`)) {
                void run(() => api.resolveWorkspaceOwnershipTransfer(item.brand_id, item.id, true), "Ownership accepted. Return to the dashboard to see your updated access.");
              }
            }}>Accept ownership</Button>}
            <Button variant="secondary" disabled={busy} onClick={() => void run(
              () => api.resolveWorkspaceOwnershipTransfer(item.brand_id, item.id, false),
              item.direction === "incoming" ? "Request declined." : "Request cancelled."
            )}>{item.direction === "incoming" ? "Decline" : "Cancel request"}</Button>
          </div>
        </div>
      ))}
      {canNominate && <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        void run(() => api.requestWorkspaceOwnershipTransfer(brandId, recipient), "Request sent. The recipient can respond from Team activity.");
      }}>
        <p className="text-sm text-muted">When the recipient accepts, your workspace access ends.</p>
        <label className="block text-sm font-medium text-ink">
          New owner
          <select required disabled={busy} value={recipient} onChange={event => setRecipient(event.target.value)}
            className="mt-1 block w-full rounded-xl border border-line bg-transparent px-3 py-2 text-sm text-ink">
            <option value="">Choose an active team member</option>
            {eligibleMembers.map(member => <option key={member.userId} value={member.userId}>{member.displayName || member.userId}</option>)}
          </select>
        </label>
        <Button type="submit" disabled={busy || !recipient}>{busy ? "Saving…" : "Request transfer"}</Button>
      </form>}
      {busy && !canNominate && <p role="status" className="text-sm text-muted">Updating request…</p>}
    </section>
  );
}
