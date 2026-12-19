import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button";

export const assistantToneLabels = {
  default: "Default",
  friendly: "Friendly",
  formal: "Formal"
};

function settingsForm(settings, notice = "") {
  return { settings, replyTone: settings.replyTone, salesLanguage: settings.salesLanguage, notice };
}

export function AssistantSettingsEditor({ brandId, loadSettings, updateSettings, loadHistory, errorText }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const opener = useRef(null);
  const formElement = useRef(null);
  const recover = useRef(null);
  const focusRecovery = useRef(false);
  const read = useRef(null);
  const save = useRef(null);

  function reportError(message) {
    focusRecovery.current = formElement.current?.contains(document.activeElement) === true;
    setForm(null);
    setError(message);
  }

  useLayoutEffect(() => {
    if (!error || !focusRecovery.current) return;
    focusRecovery.current = false;
    recover.current?.focus();
  }, [error]);

  useEffect(() => {
    if (!open) return;
    let timeout;
    function refresh() {
      if (document.visibilityState !== "visible" || save.current) return;
      read.current?.abort();
      clearTimeout(timeout);
      const request = new AbortController();
      read.current = request;
      timeout = setTimeout(() => {
        if (request.signal.aborted) return;
        request.abort();
        reportError("Assistant settings access could not be checked.");
      }, 10000);
      loadSettings(brandId, request.signal).then(settings => {
        if (request.signal.aborted) return;
        setError("");
        setForm(current => current?.settings.version === settings.version
          ? current
          : settingsForm(settings, current ? "Settings changed. The latest values are shown." : ""));
      }).catch(failure => {
        if (request.signal.aborted) return;
        reportError(errorText(failure));
      }).finally(() => {
        if (read.current === request) clearTimeout(timeout);
      });
    }
    function onVisibility() {
      if (document.visibilityState === "visible") {
        refresh();
        return;
      }
      read.current?.abort();
      save.current?.abort();
      save.current = null;
      setSaving(false);
      setForm(null);
      setError("");
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      read.current?.abort();
      clearTimeout(timeout);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [brandId, open, revision, errorText, loadSettings]);

  useEffect(() => () => save.current?.abort(), [brandId]);

  const toneChanged = form && form.replyTone !== form.settings.replyTone;
  const languageChanged = form && form.salesLanguage !== form.settings.salesLanguage;

  async function submit(event) {
    event.preventDefault();
    if (!form || save.current || !(toneChanged || languageChanged)) return;
    read.current?.abort();
    const request = new AbortController();
    save.current = request;
    const timeout = setTimeout(() => {
      if (request.signal.aborted) return;
      request.abort();
      reportError("The save could not be confirmed. Reload the current settings.");
      setSaving(false);
    }, 10000);
    setSaving(true);
    setError("");
    try {
      const result = await updateSettings(brandId, {
        version: form.settings.version,
        ...(toneChanged ? { replyTone: form.replyTone } : {}),
        ...(languageChanged ? { salesLanguage: form.salesLanguage } : {})
      }, request.signal);
      if (!request.signal.aborted) setForm(settingsForm(result, "Assistant settings saved."));
    } catch (failure) {
      if (request.signal.aborted) return;
      reportError(failure.status === 409
        ? "Someone changed these settings. Reload the latest values before saving."
        : errorText(failure));
    } finally {
      clearTimeout(timeout);
      if (save.current === request) save.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  return <section className="space-y-2" aria-label="Assistant settings">
    <Button ref={opener} variant="secondary" aria-expanded={open} aria-disabled={saving} onClick={() => {
      if (saving) return;
      setOpen(value => !value);
      setForm(null);
      setError("");
    }}>{open ? "Close assistant settings" : "Edit assistant settings"}</Button>
    {open && !form && !error && <p role="status" className="text-sm text-muted">Checking assistant settings…</p>}
    {open && error && <div className="space-y-2">
      <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>
      <Button ref={recover} variant="secondary" onClick={() => {
        opener.current?.focus();
        setError("");
        setRevision(value => value + 1);
      }}>Reload assistant settings</Button>
    </div>}
    {open && form && <form ref={formElement} className="space-y-3" onSubmit={submit}>
      <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1 text-sm">
          <label htmlFor={formId + "-tone"}>AI support reply tone</label>
          <select id={formId + "-tone"} className="rounded-lg border border-line bg-transparent p-2" value={form.replyTone}
            onChange={event => setForm({ ...form, replyTone: event.target.value, notice: "" })}>
            {Object.entries(assistantToneLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="grid gap-1 text-sm">
          <label htmlFor={formId + "-language"}>Sales reply language</label>
          <select id={formId + "-language"} className="rounded-lg border border-line bg-transparent p-2" value={form.salesLanguage ?? ""}
            onChange={event => setForm({ ...form, salesLanguage: event.target.value || null, notice: "" })}>
            {form.settings.salesLanguage === null && <option value="">Existing preference</option>}
            {["English", "Hindi", "Hinglish"].map(language => <option key={language}>{language}</option>)}
          </select>
        </div>
      </fieldset>
      {form.notice && <p role="status" className="text-sm text-muted">{form.notice}</p>}
      <Button type="submit" aria-disabled={saving || !(toneChanged || languageChanged)}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-55">
        {saving ? "Saving…" : "Save assistant settings"}
      </Button>
    </form>}
    {open && form && loadHistory &&
      <AssistantSettingsHistory brandId={brandId} version={form.settings.version} loadHistory={loadHistory}
        errorText={errorText} />}
  </section>;
}

function AssistantSettingsHistory({ brandId, version, loadHistory, errorText }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let request;
    let timeout;
    function refresh() {
      request?.abort();
      clearTimeout(timeout);
      setEvents(null);
      setError("");
      if (document.visibilityState !== "visible") return;
      const controller = new AbortController();
      request = controller;
      timeout = setTimeout(() => {
        controller.abort();
        setError("Assistant settings history could not be checked.");
      }, 10000);
      loadHistory(brandId, controller.signal).then(result => {
        if (!controller.signal.aborted) setEvents(result.events);
      }).catch(failure => {
        if (!controller.signal.aborted) setError(errorText(failure));
      }).finally(() => {
        if (request === controller) clearTimeout(timeout);
      });
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      clearTimeout(timeout);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [brandId, version, open, loadHistory, errorText]);

  return <div className="space-y-2">
    <Button variant="secondary" aria-expanded={open} onClick={() => {
      setOpen(value => !value);
      setEvents(null);
      setError("");
    }}>{open ? "Hide change history" : "View change history"}</Button>
    {open && <section className="space-y-2 text-sm" aria-label="Assistant settings change history">
      {error && <p role="alert" className="text-rose-700 dark:text-rose-300">{error}</p>}
      {!events && !error && <p role="status" className="text-muted">Checking change history…</p>}
      {events?.length === 0 && <p className="text-muted">No assistant settings changes yet.</p>}
      {events?.length > 0 && <ul className="divide-y divide-line">
        {events.map(event => <li key={event.eventId} className="space-y-1 py-2">
          <p className="break-all font-medium text-ink">{event.source === "platform"
            ? "Teviq Platform"
            : `${event.actorRole === "owner" ? "Workspace owner" : "Workspace admin"} · ${event.actorId}`}</p>
          <time dateTime={event.occurredAt} className="text-muted">{new Date(event.occurredAt).toLocaleString()}</time>
          {event.changes.before.replyTone !== event.changes.after.replyTone && <p className="text-muted">
            Reply tone changed from {assistantToneLabels[event.changes.before.replyTone]} to {assistantToneLabels[event.changes.after.replyTone]}.
          </p>}
          {event.changes.before.salesLanguage !== event.changes.after.salesLanguage && <p className="text-muted">
            Sales reply language changed from {event.changes.before.salesLanguage ?? "existing preference"} to {event.changes.after.salesLanguage}.
          </p>}
        </li>)}
      </ul>}
    </section>}
  </div>;
}
