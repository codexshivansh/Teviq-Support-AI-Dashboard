import { useEffect, useState } from "react";
import { api } from "../services/api";
import { Button } from "./Button";
import { Card } from "./Card";

const statuses = { active: "Active", upcoming: "Scheduled", expired: "Expired", suspended: "Suspended", converted: "Converted" };
const todayMoney = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 6
});
const money = microrupees => todayMoney.format(microrupees / 1_000_000);

function rupeeInput(microrupees) {
  const units = BigInt(microrupees);
  const fraction = (units % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return (units / 1000000n).toString() + (fraction ? "." + fraction : "");
}

function parseCost(value) {
  if (!/^\d{1,10}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const result = Number(BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0")));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}

function failureText(error) {
  switch (error.data?.error) {
    case "platform_reverification_required":
      return "Sign in again and complete multi-factor verification.";
    case "platform_trial_cap_below_usage":
      return "The new caps must cover settled usage and outstanding reservations.";
    case "platform_trial_changed":
      return "The caps changed. Refresh and review the current values.";
    case "platform_trial_unavailable":
      return "This workspace trial is unavailable for the requested action.";
    case "platform_trial_access_denied":
      return "The workspace grant is no longer active.";
    default:
      return "The platform trial request could not be completed.";
  }
}

function TrialAction({ item, onDone }) {
  const [action, setAction] = useState("");
  const [tokens, setTokens] = useState(String(item.tokenCap));
  const [cost, setCost] = useState(rupeeInput(item.costCapMicrorupees));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const tokenCap = /^\d{1,16}$/.test(tokens) ? Number(tokens) : NaN;
    const costCapMicrorupees = parseCost(cost);
    if (action === "adjust_caps" && (!Number.isSafeInteger(tokenCap) || tokenCap <= 0 || tokenCap > 9_007_199_252_740_991 || !costCapMicrorupees)) {
      setError("Enter a supported whole token limit and INR amount with up to six decimal places.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.updatePlatformTrial(item.brandId, {
        action, reason: reason.trim(),
        ...(action === "adjust_caps" ? {
          tokenCap, costCapMicrorupees, expectedTokenCap: item.tokenCap,
          expectedCostCapMicrorupees: item.costCapMicrorupees
        } : {})
      });
      setAction("");
      setReason("");
      onDone(result.status === "unchanged" ? "Trial already had those settings." :
        action === "suspend" ? "Trial AI access suspended." : "Trial caps updated.");
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!action) return <div className="flex flex-wrap gap-2">
    <Button variant="secondary" onClick={() => setAction("adjust_caps")}>Adjust caps</Button>
    <Button variant="danger" onClick={() => setAction("suspend")}>Suspend trial</Button>
  </div>;

  return <form onSubmit={submit} className="space-y-3 rounded-xl border border-line p-3">
    {action === "adjust_caps" ? <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
      <label className="space-y-1 text-sm text-ink">
        <span>Token cap</span>
        <input required inputMode="numeric" value={tokens} onChange={event => setTokens(event.target.value)}
          className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
      </label>
      <label className="space-y-1 text-sm text-ink">
        <span>Whole-trial AI cost cap in INR</span>
        <input required inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)}
          className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
      </label>
    </fieldset> : <p className="text-sm text-muted">Suspension stops further trial AI usage.</p>}
    <label className="block space-y-1 text-sm text-ink">
      <span>Reason for {action === "suspend" ? "suspension" : "adjustment"}</span>
      <input required minLength={3} maxLength={240} disabled={busy} value={reason}
        onChange={event => setReason(event.target.value)} className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
    </label>
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || reason.trim().length < 3}>{action === "suspend" ? "Confirm suspension" : "Save trial caps"}</Button>
      <Button variant="secondary" disabled={busy} onClick={() => { setAction(""); setReason(""); setError(""); }}>Cancel</Button>
    </div>
  </form>;
}

function PilotGrant({ workspaces, onDone }) {
  const [brandId, setBrandId] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    const workspace = workspaces.find(item => item.brandId === (pending?.brandId ?? brandId));
    if (!workspace || Date.parse(workspace.expiresAt) <= Date.now()) {
      setError("Select a workspace with a current grant.");
      return;
    }
    const expiresAt = pending ? Date.parse(pending.values.expiresAt) : Date.parse(end);
    if (!pending && (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 72 * 3600 * 1000)) {
      setError("Select an expiry within the next 72 hours.");
      return;
    }
    const attempt = pending ?? { brandId, values: { trialId: crypto.randomUUID(), expiresAt: new Date(expiresAt).toISOString(), reason: reason.trim() } };
    setBusy(true);
    setError("");
    try {
      const result = await api.grantPlatformTrialPilot(attempt.brandId, attempt.values);
      setPending(null);
      setBrandId("");
      setEnd("");
      setReason("");
      onDone(result.status === "already_granted" ? "Pilot already granted." : "Pilot trial granted.");
    } catch (failure) {
      setPending(failure.status === undefined || failure.status >= 500 ? attempt : null);
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  return <details className="space-y-2 rounded-xl border border-line p-3">
    <summary className="cursor-pointer font-medium text-ink">Grant a reviewed pilot</summary>
    <p className="text-sm text-muted">A pilot starts with 500,000 tokens and a ₹30 AI cost cap.</p>
    <form onSubmit={submit} className="space-y-3">
      <fieldset disabled={busy || pending !== null} className="grid gap-2 sm:grid-cols-2">
        <label className="block space-y-1 text-sm text-ink">
          <span>Reviewed workspace</span>
          <select required value={brandId} onChange={event => setBrandId(event.target.value)}
            className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink">
            <option value="">Select a workspace</option>
            {workspaces.map(item => <option key={item.brandId} value={item.brandId}>{item.name}</option>)}
          </select>
        </label>
        <label className="block space-y-1 text-sm text-ink">
          <span>Pilot expiry (local time)</span>
          <input required type="datetime-local" value={end} onChange={event => setEnd(event.target.value)}
            className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
        </label>
        <label className="block space-y-1 text-sm text-ink sm:col-span-2">
          <span>Approval reference or reason</span>
          <input required minLength={3} maxLength={240} value={reason} onChange={event => setReason(event.target.value)}
            className="block w-full rounded-lg border border-line bg-surface px-3 py-2 text-ink" />
        </label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      <Button type="submit" disabled={busy || (!pending && (!brandId || !end || reason.trim().length < 3))}>
        {pending ? "Retry same pilot grant" : "Grant pilot"}
      </Button>
    </form>
  </details>;
}

export function PlatformTrials({ workspaces }) {
  const [cursor, setCursor] = useState(null);
  const [request, setRequest] = useState(0);
  const [view, setView] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    api.platformTrials(cursor, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setView({ page });
      const nextRefresh = Math.min(30000, ...page.items.map(item => Date.parse(item.scopeExpiresAt) - Date.now()));
      timer = setTimeout(() => {
        setView(current => current?.page ? { page: { ...current.page,
          items: current.page.items.filter(item => Date.parse(item.scopeExpiresAt) > Date.now())
        } } : current);
        setRequest(revision => revision + 1);
      }, Math.max(0, nextRefresh));
    }).catch(failure => {
      if (!controller.signal.aborted) setView(failure.status === 404 ? { disabled: true } : { error: failureText(failure) });
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [cursor, request]);

  function done(message) {
    setNotice(message);
    setRequest(revision => revision + 1);
  }

  if (!view || view.disabled) return null;
  const items = view.page?.items.filter(item => Date.parse(item.scopeExpiresAt) > Date.now()) ?? [];
  return <Card className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold text-ink">Workspace trials</h2>
      <Button variant="secondary" onClick={() => setRequest(revision => revision + 1)}>Refresh trials</Button>
    </div>
    {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
    {view.error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{view.error}</p>}
    {!view.error && !items.length && <p className="text-sm text-muted">No trials in this workspace scope.</p>}
    {items.length > 0 && <ul className="space-y-3">
      {items.map(item => <li key={item.brandId} className="space-y-3 rounded-xl border border-line p-3">
        <div className="flex flex-wrap justify-between gap-2">
          <h3 className="font-semibold text-ink">{item.name}</h3>
          <span className="text-sm text-muted">{statuses[item.state]}</span>
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-3">
          <div><dt>Tokens used / cap</dt><dd className="text-muted">{item.usedTokens.toLocaleString()} / {item.tokenCap.toLocaleString()}</dd></div>
          <div><dt>Estimated AI cost / cap</dt><dd className="text-muted">{money(item.estimatedCostMicrorupees)} / {money(item.costCapMicrorupees)}</dd></div>
          <div><dt>Trial expiry</dt><dd className="text-muted"><time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString()}</time></dd></div>
        </dl>
        {(item.heldTokens > 0 || item.heldCostMicrorupees > 0) &&
          <p className="text-sm text-muted">{item.heldTokens.toLocaleString()} tokens and {money(item.heldCostMicrorupees)} held for outstanding requests.</p>}
        {["active","upcoming"].includes(item.state) &&
          <TrialAction key={`${item.tokenCap}:${item.costCapMicrorupees}`} item={item} onDone={done} />}
      </li>)}
    </ul>}
    <div className="flex flex-wrap gap-2">
      {cursor && <Button variant="secondary" onClick={() => { setView(null); setCursor(null); }}>First trials</Button>}
      {view.page?.next && <Button variant="secondary" onClick={() => { setView(null); setCursor(view.page.next); }}>More trials</Button>}
    </div>
    {view.page && workspaces.length > 0 && <PilotGrant workspaces={workspaces} onDone={done} />}
  </Card>;
}
