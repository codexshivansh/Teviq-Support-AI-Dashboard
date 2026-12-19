import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./Button";
import { api } from "../services/api";

export const assistantToneLabels = {
  default: "Default",
  friendly: "Friendly",
  formal: "Formal"
};

function settingsForm(settings, notice = "") {
  return { settings, replyTone: settings.replyTone, salesLanguage: settings.salesLanguage, notice };
}

export function PlatformAssistantSettings({ brandId, errorText }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const read = useRef(null);
  const save = useRef(null);

  useEffect(() => {
    if (!open) return;
    let timeout;
    function refresh() {
      if (save.current) return;
      read.current?.abort();
      const request = new AbortController();
      read.current = request;
      timeout = setTimeout(() => {
        if (request.signal.aborted) return;
        request.abort();
        setForm(null);
        setError("Assistant settings access could not be checked.");
      }, 10000);
      api.platformAssistantSettings(brandId, request.signal).then(settings => {
        if (request.signal.aborted) return;
        setError("");
        setForm(current => current?.settings.version === settings.version
          ? current
          : settingsForm(settings, current ? "Settings changed. The latest values are shown." : ""));
      }).catch(failure => {
        if (request.signal.aborted) return;
        setForm(null);
        setError(errorText(failure));
      }).finally(() => {
        if (read.current === request) clearTimeout(timeout);
      });
    }
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      read.current?.abort();
      clearTimeout(timeout);
      clearInterval(timer);
    };
  }, [brandId, open, revision, errorText]);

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
      request.abort();
      setForm(null);
      setError("The save could not be confirmed. Reload the current settings.");
      setSaving(false);
    }, 10000);
    setSaving(true);
    setError("");
    try {
      const result = await api.updatePlatformAssistantSettings(brandId, {
        version: form.settings.version,
        ...(toneChanged ? { replyTone: form.replyTone } : {}),
        ...(languageChanged ? { salesLanguage: form.salesLanguage } : {})
      }, request.signal);
      if (!request.signal.aborted) setForm(settingsForm(result, "Assistant settings saved."));
    } catch (failure) {
      if (request.signal.aborted) return;
      setForm(null);
      setError(failure.status === 409
        ? "Someone changed these settings. Reload the latest values before saving."
        : errorText(failure));
    } finally {
      clearTimeout(timeout);
      if (save.current === request) save.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  return <section className="space-y-2" aria-label="Assistant settings">
    <Button variant="secondary" aria-expanded={open} disabled={saving} onClick={() => {
      setOpen(value => !value);
      setForm(null);
      setError("");
    }}>{open ? "Close assistant settings" : "Edit assistant settings"}</Button>
    {open && !form && !error && <p role="status" className="text-sm text-muted">Checking assistant settings…</p>}
    {open && error && <div className="space-y-2">
      <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>
      <Button variant="secondary" onClick={() => {
        setError("");
        setRevision(value => value + 1);
      }}>Reload assistant settings</Button>
    </div>}
    {open && form && <form className="space-y-3" onSubmit={submit}>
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
      <Button type="submit" disabled={saving || !(toneChanged || languageChanged)}>{saving ? "Saving…" : "Save assistant settings"}</Button>
    </form>}
  </section>;
}
