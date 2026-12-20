import { useEffect, useRef, useState } from "react";
import { decimalAmount, formatMinorCurrency, parseMinorCurrency } from "../lib/minorCurrency";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { api } from "../services/api";
import { Button } from "./Button";

const fieldClass = "block w-full min-w-0 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500";
const moneyLabels = { subtotalMinor: "Subtotal", taxMinor: "Tax", creditsMinor: "Applied credits", totalMinor: "Total" };
const editableAmounts = ["subtotalMinor", "taxMinor", "creditsMinor"];

export function AllocatedGroqAmounts({ amounts, currency }) {
  return <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
    {Object.entries(moneyLabels).map(([key, label]) => <div key={key} className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words font-semibold tabular-nums text-ink">{formatMinorCurrency(amounts[key], currency)}</dd>
    </div>)}
  </dl>;
}

function editableLine(original) {
  const amounts = Object.fromEntries(editableAmounts.map(key => [key, original ? decimalAmount(original[key]) : "0.00"]));
  return { key: crypto.randomUUID(), brandId: original?.brandId ?? "", projectRef: original?.projectRef ?? "", ...amounts };
}

function AllocationForm({ report, busy, save, onClose }) {
  const [lines, setLines] = useState(() => report.lines.map(editableLine));
  const update = (key, field, value) => setLines(current => current.map(line =>
    line.key === key ? { ...line, [field]: value } : line));

  function submit(event) {
    event.preventDefault();
    const source = new FormData(event.currentTarget);
    save(lines, { archiveRef: source.get("archiveRef"), archiveSha256: source.get("archiveSha256") });
  }

  return <form className="space-y-3" onSubmit={submit}>
    <p className="text-sm text-muted">Enter the reviewed amounts from the project and workspace allocation file in {report.currency}.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <legend className="sr-only">Reviewed workspace allocation</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="min-w-0 space-y-1 text-sm text-ink">Allocation archive reference
          <input className={fieldClass} name="archiveRef" required maxLength={80} autoComplete="off" defaultValue={report.archiveRef ?? ""} />
        </label>
        <label className="min-w-0 space-y-1 text-sm text-ink">Allocation document SHA-256
          <input className={fieldClass} name="archiveSha256" required maxLength={64} pattern="[a-f0-9]{64}"
            autoComplete="off" defaultValue={report.archiveSha256 ?? ""} />
        </label>
      </div>
      {lines.map(line => <div key={line.key} className="space-y-2 rounded-xl border border-line p-3">
        <div className="grid gap-2 sm:grid-cols-2">
          {[["brandId", "Workspace ID"], ["projectRef", "Groq project reference"]].map(([field, label]) =>
            <label key={field} className="min-w-0 space-y-1 text-sm text-ink">{label}
              <input className={fieldClass} required maxLength={field === "brandId" ? 200 : 80} autoComplete="off"
                value={line[field]} onChange={event => update(line.key, field, event.target.value)} />
            </label>)}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {editableAmounts.map(field => <label key={field} className="space-y-1 text-sm text-ink">Allocated {moneyLabels[field].toLowerCase()}
            <input className={fieldClass} required maxLength={19} inputMode="decimal" autoComplete="off"
              value={line[field]} onChange={event => update(line.key, field, event.target.value)} />
          </label>)}
        </div>
        <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>
          Remove allocation
        </Button>
      </div>)}
      <Button variant="secondary" disabled={lines.length === 100} onClick={() => setLines(current => [...current, editableLine()])}>
        Add workspace allocation
      </Button>
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || (lines.length === 0 && report.allocationRevision === 0)}>
        {busy ? "Saving allocation…" : lines.length ? "Save reviewed allocations" : "Leave invoice unallocated"}
      </Button>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Close allocation form</Button>
    </div>
  </form>;
}

export function GroqWorkspaceAllocations({ invoice }) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState({ loading: true });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const saveCheck = useRef(null);
  const nextPoll = useRef(null);
  const observedRevision = useRef(null);

  useEffect(() => {
    if (!open) return;
    let request;
    let cutoff;
    const clear = message => {
      saveCheck.current?.abort();
      saveCheck.current = null;
      setBusy(false);
      setEditing(false);
      setState({ loading: false });
      setError(message);
    };
    function load() {
      request = startWorkspaceAccessCheck(() => clear("Allocation access could not be verified."));
      const active = request;
      api.readGroqWorkspaceAllocations(invoice.invoiceId, active.signal).then(report => {
        if (active.signal.aborted) return;
        clearTimeout(cutoff);
        if (report.invoiceRevision !== invoice.revision) {
          clear("The invoice was corrected. Reload invoices before recording allocations.");
          return;
        }
        if (observedRevision.current !== null && observedRevision.current !== report.allocationRevision) {
          setEditing(false);
          setError("The allocation changed. Review the latest revision before editing.");
        }
        observedRevision.current = report.allocationRevision;
        setState({ report });
        if (report.scopeExpiresAt) {
          cutoff = setTimeout(() => {
            active.abort();
            clearTimeout(nextPoll.current);
            clear("Workspace access expired. Reload the allocation review.");
          }, Math.max(0, Math.min(Date.parse(report.scopeExpiresAt) - Date.now(), 86400000)));
        }
        nextPoll.current = setTimeout(load, 30000);
      }).catch(failure => {
        if (!active.signal.aborted) clear(failure.status === 403
          ? "The current owner needs access to every workspace in this allocation."
          : "The allocation review could not be loaded.");
      }).finally(active.finish);
    }
    load();
    return () => {
      request?.abort();
      clearTimeout(cutoff);
      clearTimeout(nextPoll.current);
    };
  }, [open, refresh, invoice.invoiceId, invoice.revision]);
  useEffect(() => () => saveCheck.current?.abort(), []);

  async function save(rows, source) {
    if (saveCheck.current || !state.report) return;
    let lines;
    try {
      lines = rows.map(({ brandId, projectRef, ...entered }) => ({
        brandId: brandId.trim(), projectRef: projectRef.trim(),
        ...Object.fromEntries(editableAmounts.map(field => [field, parseMinorCurrency(entered[field].trim())]))
      }));
    } catch {
      setError("Enter valid amounts with up to two decimal places.");
      return;
    }
    setBusy(true);
    setNotice("");
    setError("");
    const check = startWorkspaceAccessCheck(() => {
      saveCheck.current = null;
      setBusy(false);
      setError("Save could not be confirmed. Retry with the same details to check safely.");
    });
    saveCheck.current = check;
    try {
      const saved = await api.recordGroqWorkspaceAllocations(invoice.invoiceId, {
        ...source, lines, invoiceRevision: state.report.invoiceRevision,
        expectedAllocationRevision: state.report.allocationRevision
      }, check.signal);
      if (check.signal.aborted) return;
      setEditing(false);
      observedRevision.current = saved.allocationRevision;
      setNotice(`Allocation revision ${saved.allocationRevision} saved.`);
      setState({ loading: true });
      setRefresh(value => value + 1);
    } catch (failure) {
      if (check.signal.aborted) return;
      const code = failure.data?.error;
      if (code === "platform_reverification_required" || code === "platform_mfa_required") {
        setError("Complete a fresh MFA sign-in before saving.");
      } else if (failure.status === 403 || failure.status === 401) {
        setEditing(false);
        setState({ loading: false });
        setError("The current owner needs access to every workspace in this allocation.");
      } else if (code === "groq_invoice_budget_exceeded") {
        setError("Allocated amounts exceed the recorded invoice amounts.");
      } else if (failure.status === 409) {
        setError("Evidence conflicts with a recorded revision. Reload the allocation review before retrying.");
      } else {
        setError(failure.status === 400 ? "Check the references and the amounts in each workspace row." :
          "Save could not be confirmed. Retry with the same details to check safely.");
      }
    } finally {
      check.finish();
      if (saveCheck.current === check) {
        saveCheck.current = null;
        setBusy(false);
      }
    }
  }

  if (!open) return <Button variant="secondary" onClick={() => {
    observedRevision.current = null;
    setState({ loading: true });
    setOpen(true);
  }}>Workspace allocations</Button>;
  const report = state.report;
  return <section className="min-w-0 space-y-3 rounded-xl border border-line p-3" aria-label="Groq workspace allocations">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold text-ink">Reviewed workspace allocations</h4>
      <Button variant="secondary" disabled={busy} onClick={() => {
        setOpen(false); setEditing(false); setError(""); setNotice("");
      }}>Hide allocations</Button>
    </div>
    {state.loading && <p role="status" className="text-sm text-muted">Loading allocations…</p>}
    {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {error && !state.loading && <Button variant="secondary" disabled={busy} onClick={() => {
      setError(""); setEditing(false); setState({ loading: true }); setRefresh(value => value + 1);
    }}>Reload allocation review</Button>}
    {report && <>
      <h5 className="text-sm font-semibold text-ink">Unallocated invoice amounts</h5>
      <AllocatedGroqAmounts amounts={report.unallocated} currency={report.currency} />
      {!editing && <>
        {report.lines.map(line => <p className="break-words text-sm text-muted" key={line.brandId + ":" + line.projectRef}>
          {line.brandId} · {line.projectRef}
        </p>)}
        {report.allocationRevision > 0 && <p className="break-words text-xs text-muted">Revision {report.allocationRevision} · {report.archiveRef}</p>}
        <Button variant="secondary" onClick={() => { setEditing(true); setError(""); }}>Edit reviewed allocations</Button>
      </>}
      {editing && <AllocationForm key={report.allocationRevision} report={report} busy={busy} save={save}
        onClose={() => { setEditing(false); setError(""); }} />}
    </>}
  </section>;
}
