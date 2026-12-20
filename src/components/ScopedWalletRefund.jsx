import { useEffect, useRef, useState } from "react";
import { formatMinorCurrency } from "../lib/minorCurrency";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";
import { Button } from "./Button";

const refundErrors = {
  provider_refund_not_full: "Razorpay must confirm a full processed refund.",
  incomplete_processed_refunds: "The processed refund records are incomplete. The wallet remains on hold.",
  dispute_requires_review: "A linked dispute needs review in Billing Review.",
  insufficient_available_credit: "The remaining wallet credit is below the original recharge credit.",
  platform_reverification_required: "Complete a fresh MFA sign-in before reconciling this refund.",
  wallet_recharge_not_found: "No posted recharge matches this reference in the workspace."
};

export function WalletRefundPermission({ scopeId }) {
  const [permission, setPermission] = useState(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const changeRequest = useRef(null);

  useEffect(() => {
    const check = startWorkspaceAccessCheck(() => setPermission(null));
    api.platformWalletRefundDelegation(scopeId, check.signal).then(data => {
      if (!check.signal.aborted) setPermission(data);
    }, () => {
      if (!check.signal.aborted) setPermission(null);
    }).finally(check.finish);
    return () => check.abort();
  }, [scopeId, reload]);

  useEffect(() => () => changeRequest.current?.abort(), []);

  async function setAllowed(allowed) {
    if (changeRequest.current) return;
    setBusy(true);
    setFeedback("");
    setError("");
    const check = startWorkspaceAccessCheck(() => {
      setBusy(false);
      changeRequest.current = null;
      setError("The permission change could not be confirmed.");
      setReload(value => value + 1);
    });
    changeRequest.current = check;
    try {
      await api.setPlatformWalletRefundDelegation(scopeId, allowed, check.signal);
      if (check.signal.aborted) return;
      setPermission(previous => ({ ...previous, granted: allowed }));
      setFeedback(allowed ? "Wallet refund permission granted." : "Wallet refund permission revoked.");
      setReload(value => value + 1);
    } catch (failure) {
      if (check.signal.aborted) return;
      setError(failure.data?.error === "platform_reverification_required"
        ? "Complete a fresh MFA sign-in before changing this permission."
        : "Check the active Co-founder grant and finance access for this workspace.");
      setReload(value => value + 1);
    } finally {
      check.finish();
      if (changeRequest.current === check) {
        changeRequest.current = null;
        setBusy(false);
      }
    }
  }

  if (!permission?.eligible && !permission?.granted) return null;
  return <section aria-label="Wallet refund permission" className="space-y-2 border-t border-line pt-3">
    <h4 className="text-sm font-semibold text-ink">Wallet refund reconciliation</h4>
    <p className="text-sm text-muted">Applies to processed manual wallet refunds for this workspace until the workspace grant expires.</p>
    <Button variant={permission.granted ? "danger" : "secondary"} disabled={busy}
      onClick={() => void setAllowed(!permission.granted)}>
      {permission.granted ? "Revoke wallet refund permission" : "Grant wallet refund permission"}
    </Button>
    {feedback && <p role="status" className="text-sm text-muted">{feedback}</p>}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
  </section>;
}

export function ScopedWalletRefund({ brandId }) {
  const [access, setAccess] = useState(false);
  const [reference, setReference] = useState("");
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const action = useRef(null);

  useEffect(() => {
    let request;
    let refresh;
    let cutoff;
    function clearAccess() {
      action.current?.abort();
      action.current = null;
      setBusy(false);
      setAccess(false);
      setReference("");
      setTarget(null);
      setError("");
      setMessage("");
    }
    function poll() {
      const check = startWorkspaceAccessCheck(() => {
        clearAccess();
        refresh = setTimeout(poll, 30000);
      });
      request = check;
      api.platformWalletRefundAccess(brandId, check.signal).then(result => {
        if (check.signal.aborted) return;
        const remaining = Date.parse(result.expiresAt) - Date.now();
        clearTimeout(cutoff);
        if (remaining > 0) {
          setAccess(true);
          cutoff = setTimeout(clearAccess, Math.min(remaining, 86400000));
        } else clearAccess();
        refresh = setTimeout(poll, 30000);
      }, () => {
        if (check.signal.aborted) return;
        clearAccess();
        refresh = setTimeout(poll, 30000);
      }).finally(check.finish);
    }
    poll();
    return () => {
      request?.abort();
      action.current?.abort();
      action.current = null;
      clearTimeout(refresh);
      clearTimeout(cutoff);
    };
  }, [brandId]);

  async function run(kind, send, receive) {
    if (action.current) return;
    setBusy(true);
    setMessage("");
    setError("");
    const check = startWorkspaceAccessCheck(() => {
      action.current = null;
      setBusy(false);
      setError(kind === "lookup" ? "The recharge lookup timed out." :
        "Reconciliation could not be confirmed. Check the same recharge again.");
    });
    action.current = check;
    try {
      const data = await send(check.signal);
      if (!check.signal.aborted) receive(data);
    } catch (failure) {
      if (check.signal.aborted) return;
      const code = failure.data?.error;
      if (code === "wallet_refund_permission_required" || failure.status === 401 ||
          code === "platform_access_denied") {
        setAccess(false);
        setTarget(null);
        setReference("");
      } else {
        setError(refundErrors[code] ?? (kind === "lookup" ? "Could not find the recharge." : "Could not confirm the wallet refund."));
      }
    } finally {
      check.finish();
      if (action.current === check) {
        action.current = null;
        setBusy(false);
      }
    }
  }

  if (!access) return null;
  return <section className="space-y-3 rounded-xl border border-line p-3" aria-label="Wallet refund reconciliation">
    <h3 className="text-sm font-semibold text-ink">Wallet refund reconciliation</h3>
    <p className="text-sm text-muted">Find a posted recharge and reconcile its processed Razorpay refund.</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      setTarget(null);
      void run("lookup", signal => api.lookupScopedWalletRefund(brandId, reference.trim(), signal), setTarget);
    }}>
      <label className="grid min-w-0 flex-1 gap-1 text-sm text-ink">Recharge or payment ID
        <input className="w-full min-w-0 rounded-lg border border-line bg-panel px-3 py-2" required maxLength={104}
          value={reference} disabled={busy} autoComplete="off" onChange={event => {
            setReference(event.target.value);
            setTarget(null);
            setMessage("");
            setError("");
          }} />
      </label>
      <Button type="submit" variant="secondary" disabled={busy || !reference.trim()}>Find wallet recharge</Button>
    </form>
    {target && <div className="space-y-2">
      <p className="text-sm text-ink">Original payment {formatMinorCurrency(target.totalPaise, target.currency)}</p>
      {target.refundReversed ? <p className="text-sm text-muted">Wallet refund reconciled.</p> :
        <Button disabled={busy} onClick={() => void run("reconcile",
          signal => api.reconcileScopedWalletRefund(brandId, target.rechargeId, signal),
          result => {
            setTarget(current => ({ ...current, refundReversed: true }));
            setMessage(result.status === "already_reversed" ? "This wallet refund was already reconciled." : "Wallet credit reversal recorded.");
          })}>Reconcile processed refund</Button>}
    </div>}
    {busy && <p role="status" className="text-sm text-muted">Checking wallet evidence…</p>}
    {message && <p role="status" className="text-sm text-ink">{message}</p>}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
  </section>;
}
