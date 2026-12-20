import { useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { Button } from "./Button";
import { Card } from "./Card";

const inputClass = "block w-full min-w-0 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500";
const moneyLabels = {
  subtotalMinor: "Subtotal",
  taxMinor: "Tax",
  appliedCreditsMinor: "Applied credits",
  totalMinor: "Invoice total"
};
const moneyFields = Object.keys(moneyLabels);
const textFields = [
  { name: "accountRef", label: "Groq account reference" },
  { name: "invoiceRef", label: "Invoice number" },
  { name: "issuedOn", label: "Issue date", type: "date" },
  { name: "periodFrom", label: "Coverage starts", type: "date" },
  { name: "periodThrough", label: "Coverage ends", type: "date" },
  { name: "documentRef", label: "Secure document reference" },
  { name: "documentSha256", label: "SHA-256 of the document" }
];

const formatters = Object.fromEntries(["INR", "USD"].map(currency => [
  currency,
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency })
]));

function decimalAmount(minor) {
  const padded = minor.padStart(3, "0");
  return padded.slice(0, -2) + "." + padded.slice(-2);
}

function formatAmount(minor, currency) {
  const [whole, fractional] = decimalAmount(minor).split(".");
  return formatters[currency].formatToParts(BigInt(whole))
    .map(part => part.type === "fraction" ? fractional : part.value).join("");
}

function minorAmount(decimal) {
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(decimal)) throw new Error("invalid_amount");
  const [whole, fraction = ""] = decimal.split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))).toString();
}

function defaultPeriod() {
  const now = Date.now();
  const date = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);
  return { from: date(now - 29 * 86400000), through: date(now) };
}

function paidAmountRows(row) {
  return moneyFields.map(field => <div key={field} className="min-w-0">
    <dt className="text-xs font-medium text-muted">{moneyLabels[field]}</dt>
    <dd className="mt-0.5 break-words font-semibold tabular-nums text-ink">{formatAmount(row[field], row.currency)}</dd>
  </div>);
}

function InvoiceForm({ invoice, busy, onSave, onClose }) {
  return <form className="space-y-4 rounded-xl border border-line p-4" onSubmit={onSave}>
    <h3 className="font-semibold text-ink">{invoice ? `Correct ${invoice.invoiceRef}` : "Record reviewed invoice"}</h3>
    <p className="text-sm text-muted">Compare the values with the original bill in the secure finance archive. Enter its reference and file digest.</p>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <legend className="sr-only">Invoice details</legend>
      {textFields.map(({ name, label, type }) => <label key={name} className="min-w-0 space-y-1 text-sm font-medium text-ink">
        <span>{label}</span>
        <input name={name} type={type ?? "text"} className={inputClass} required autoComplete="off"
          readOnly={Boolean(invoice && (name === "accountRef" || name === "invoiceRef"))}
          maxLength={name === "documentSha256" ? 64 : 80}
          pattern={name === "documentSha256" ? "[a-f0-9]{64}" : type ? undefined : "[A-Za-z0-9][A-Za-z0-9_.\\-]{0,79}"}
          defaultValue={invoice?.[name] ?? ""} />
      </label>)}
      <label className="space-y-1 text-sm font-medium text-ink">
        <span>Currency</span>
        {invoice ? <input className={inputClass} name="currency" value={invoice.currency} readOnly /> :
          <select className={inputClass} name="currency" defaultValue="USD">
            <option value="USD">USD</option>
            <option value="INR">INR</option>
          </select>}
      </label>
      {moneyFields.map(field => <label key={field} className="space-y-1 text-sm font-medium text-ink">
        <span>{moneyLabels[field]}</span>
        <input required className={inputClass} name={field} inputMode="decimal" maxLength={19} autoComplete="off"
          defaultValue={invoice ? decimalAmount(invoice[field]) : field === "taxMinor" || field === "appliedCreditsMinor" ? "0.00" : ""} />
      </label>)}
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>{busy ? "Saving evidence…" : "Save invoice evidence"}</Button>
      <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Close form</Button>
    </div>
  </form>;
}

export function GroqBillingEvidence() {
  const [period, setPeriod] = useState(defaultPeriod);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState({ loading: true });
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const saveRequest = useRef(null);

  useEffect(() => {
    setState({ loading: true });
    const request = startWorkspaceAccessCheck(() => {
      setDraft(null);
      setState({ error: "Groq invoice evidence could not be loaded." });
    });
    api.readGroqBillingEvidence(period, request.signal).then(
      payload => { if (!request.signal.aborted) setState({ payload }); },
      failure => {
        if (request.signal.aborted) return;
        setDraft(null);
        setState({ error: failure.status === 400
          ? "Choose a date range of up to 93 days ending today or earlier."
          : "Groq invoice evidence is unavailable for this session." });
      }
    ).finally(request.finish);
    return () => request.abort();
  }, [period, version]);

  useEffect(() => {
    if (!state.payload) return;
    let current;
    const closePrivateState = () => {
      saveRequest.current?.abort();
      setBusy(false);
      setMessage("");
      setFormError("");
      setDraft(null);
      setState({ error: "Platform owner access could not be verified." });
    };
    const interval = window.setInterval(() => {
      if (current) return;
      current = startWorkspaceAccessCheck(closePrivateState);
      const check = current;
      api.platformTeamProfile(check.signal).then(profile => {
        if (!check.signal.aborted && profile.role !== "platform_owner") closePrivateState();
      }, () => {
        if (!check.signal.aborted) closePrivateState();
      }).finally(() => {
        check.finish();
        current = undefined;
      });
    }, 30000);
    return () => {
      window.clearInterval(interval);
      current?.abort();
    };
  }, [state.payload]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  function loadPeriod(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setDraft(null);
    setMessage("");
    setFormError("");
    setPeriod({ from: form.get("from"), through: form.get("through") });
  }

  async function saveInvoice(event) {
    event.preventDefault();
    if (!draft || saveRequest.current) return;
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    try {
      for (const field of moneyFields) payload[field] = minorAmount(payload[field].trim());
      if (BigInt(payload.subtotalMinor) + BigInt(payload.taxMinor) - BigInt(payload.appliedCreditsMinor) !==
          BigInt(payload.totalMinor)) throw new Error("invalid_total");
    } catch {
      setFormError("Enter valid amounts. Subtotal plus tax minus applied credits must equal the invoice total.");
      return;
    }
    setBusy(true);
    setFormError("");
    setMessage("");
    if (draft.invoice) payload.expectedRevision = draft.invoice.revision;
    const check = startWorkspaceAccessCheck(() => {
      saveRequest.current = null;
      setBusy(false);
      setFormError("The save could not be confirmed. Retry with the same details to check it safely.");
    });
    saveRequest.current = check;
    try {
      const result = await api.recordGroqBillingEvidence(payload, check.signal);
      if (check.signal.aborted) return;
      setDraft(null);
      setMessage(`Invoice ${payload.invoiceRef} saved at revision ${result.revision}.`);
      if (payload.issuedOn < period.from || payload.issuedOn > period.through) {
        setPeriod({ from: payload.issuedOn, through: payload.issuedOn });
      } else {
        setVersion(value => value + 1);
      }
    } catch (failure) {
      if (check.signal.aborted) return;
      if (["platform_mfa_required", "platform_reverification_required"].includes(failure.data?.error)) {
        setFormError("Sign in again and complete multi-factor verification before saving.");
      } else if (failure.status === 401 || failure.status === 403 || failure.status === 404) {
        setDraft(null);
        setState({ error: "Platform owner access is required." });
      } else if (failure.data?.error === "groq_billing_evidence_conflict") {
        setFormError("This document or currency conflicts with recorded evidence. Compare it with the archived invoice.");
      } else if (failure.status === 409) {
        setFormError("A revision already exists. Load the period again and open the latest invoice before correcting it.");
      } else {
        setFormError(failure.status === 400
          ? "Check the references, invoice dates and amounts."
          : "The save could not be confirmed. Retry with the same details to check it safely.");
      }
    } finally {
      check.finish();
      if (saveRequest.current === check) {
        saveRequest.current = null;
        setBusy(false);
      }
    }
  }

  const report = state.payload;

  return <Card className="space-y-4">
    <header>
      <h2 className="text-xl font-semibold text-ink">Groq account invoices</h2>
      <p className="mt-1 text-sm text-muted">Reviewed account billing in original currency. Workspace estimates and payment receipt evidence are tracked separately.</p>
    </header>
    <form key={period.from + period.through} className="flex flex-wrap items-end gap-3" onSubmit={loadPeriod}>
      <label className="min-w-0 space-y-1 text-sm font-medium text-ink"><span>Issued from</span>
        <input className={inputClass} name="from" type="date" required defaultValue={period.from} /></label>
      <label className="min-w-0 space-y-1 text-sm font-medium text-ink"><span>Issued through</span>
        <input className={inputClass} name="through" type="date" required defaultValue={period.through} /></label>
      <Button type="submit" variant="secondary" disabled={busy || state.loading}>Load invoices</Button>
    </form>
    {state.loading && <p role="status" className="text-sm text-muted">Loading Groq invoice evidence…</p>}
    {state.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{state.error}</p>}
    {message && <p role="status" className="text-sm text-ink">{message}</p>}
    {report && <>
      {!draft && <Button type="button" onClick={() => setDraft({})}>Record invoice evidence</Button>}
      {draft && <InvoiceForm key={draft.invoice?.invoiceId ?? "new"} invoice={draft.invoice} busy={busy} onSave={saveInvoice}
        onClose={() => { setDraft(null); setFormError(""); }} />}
      {formError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{formError}</p>}
      {report.totalInvoices === 0 ? <p className="text-sm text-muted">No reviewed invoices for these issue dates.</p> :
        <div className="space-y-3">
          <div className="grid gap-3 lg:grid-cols-2">
            {report.currencies.map(row => <div key={row.currency} className="space-y-2 rounded-xl border border-line p-3">
              <h3 className="text-sm font-semibold text-ink">{row.currency} · {row.invoices} {row.invoices === 1 ? "invoice" : "invoices"}</h3>
              <dl className="grid grid-cols-2 gap-2">{paidAmountRows(row)}</dl>
            </div>)}
          </div>
          {report.totalInvoices > report.invoices.length && <p className="text-sm text-muted">Showing the latest {report.invoices.length} of {report.totalInvoices} invoices.</p>}
          {report.invoices.map(invoice => <article key={invoice.invoiceId} className="min-w-0 space-y-3 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words font-semibold text-ink">{invoice.invoiceRef}</h3>
                <p className="break-words text-sm text-muted">{invoice.accountRef} · Issued {invoice.issuedOn} · Revision {invoice.revision}</p>
              </div>
              <Button type="button" variant="secondary" disabled={Boolean(draft)}
                onClick={() => { setMessage(""); setDraft({ invoice }); }}>Correct invoice</Button>
            </div>
            <dl className="grid gap-2 sm:grid-cols-4">{paidAmountRows(invoice)}</dl>
            <details className="text-sm text-muted">
              <summary className="cursor-pointer font-medium text-ink">Source and review details</summary>
              <dl className="mt-2 grid gap-2 break-all sm:grid-cols-2">
                <div><dt className="font-medium">Coverage</dt><dd>{invoice.periodFrom} to {invoice.periodThrough}</dd></div>
                <div><dt className="font-medium">Archive reference</dt><dd>{invoice.documentRef}</dd></div>
                <div><dt className="font-medium">Reviewed by</dt><dd>{invoice.reviewedBy}</dd></div>
                <div><dt className="font-medium">Reviewed at</dt><dd>{new Date(invoice.reviewedAt).toISOString()}</dd></div>
                <div className="sm:col-span-2"><dt className="font-medium">SHA-256</dt><dd>{invoice.documentSha256}</dd></div>
              </dl>
            </details>
          </article>)}
        </div>}
    </>}
  </Card>;
}
