import { Bell, Check, CheckCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../services/api";

const empty = { events: [], unread: 0, next: null };
const creditFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const credits = tokens => creditFormat.format(tokens / 1000);

const titles = {
  trial_activated: "Your trial is active",
  trial_expired: "Your trial has ended",
  trial_low_balance: "Your trial is running low",
  trial_credits_carried: "Trial credits added",
  payment_succeeded: "Subscription payment confirmed",
  payment_failed: "Subscription payment failed",
  credit_recharged: "Prepaid credits added",
  workspace_access_changed: "Workspace team access changed",
  whatsapp_connected: "WhatsApp connected",
  whatsapp_disconnected: "WhatsApp disconnected",
  instagram_connected: "Instagram connected",
  instagram_disconnected: "Instagram disconnected",
};

function description(event) {
  switch (event.kind) {
    case "trial_credits_carried":
      return `Your subscription is active. We added ${credits(event.creditTokens)} unused trial credits to your 1,000 monthly credits. Your first paid cycle started with ${credits(event.totalTokens)} credits.`;
    case "trial_low_balance":
      return `${credits(event.creditTokens)} trial credits remaining.`;
    case "credit_recharged":
      return Number.isSafeInteger(event.creditTokens) ? `${credits(event.creditTokens)} credits added to your wallet.` : null;
    default:
      return null;
  }
}

export function useNotificationCenter(brandId, enabled) {
  const [feed, setFeed] = useState(empty);
  const [status, setStatus] = useState("loading");
  const [busy, setBusy] = useState(false);
  const activeRequest = useRef(null);

  async function load(mode) {
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    const next = mode === "more" ? feed.next : null;
    const result = await api.workspaceNotifications(brandId, { before: next, signal: request.signal });
    if (request.signal.aborted) return;
    setFeed(previous => ({
      events: next ? [...previous.events, ...result.events.filter(event => !previous.events.some(old => old.id === event.id))] : result.events,
      unread: result.unread,
      next: result.next,
    }));
    setStatus("ready");
  }

  async function refresh(mode) {
    try {
      await load(mode);
    } catch (error) {
      if (error.name === "AbortError") return;
      setFeed(empty);
      setStatus([401, 403, 404].includes(error.status) ? "hidden" : "error");
    }
  }

  useEffect(() => {
    if (!enabled) return;
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") refresh();
      else {
        activeRequest.current?.abort();
        setFeed(empty);
        setStatus("loading");
      }
    }
    refreshWhenVisible();
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      activeRequest.current?.abort();
    };
  }, [brandId, enabled]);

  async function change(event) {
    if (busy) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    setBusy(true);
    try {
      await api.setWorkspaceNotificationRead(brandId, event?.id, !event?.read, request.signal);
      if (request.signal.aborted) return;
      if (!event) {
        await refresh();
        return;
      }
      setFeed(previous => ({
        ...previous,
        unread: Math.max(0, previous.unread + (event.read ? 1 : -1)),
        events: previous.events.map(item => item.id === event.id ? { ...item, read: !event.read } : item),
      }));
    } catch (error) {
      if (error.name === "AbortError") return;
      setFeed(empty);
      setStatus([401, 403, 404].includes(error.status) ? "hidden" : "error");
    } finally {
      setBusy(false);
    }
  }

  return { feed, status, busy, refresh, change };
}

export function NotificationBell({ center }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);
  const toggle = useRef(null);
  const { feed, status, busy, refresh, change } = center;

  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (!wrapper.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape" && wrapper.current?.getClientRects().length) {
        setOpen(false);
        toggle.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (status === "hidden") return null;
  return (
    <div className="relative" ref={wrapper}>
      <button
        ref={toggle}
        type="button"
        className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-white text-ink transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 dark:bg-white/5 dark:hover:bg-white/10"
        aria-label={feed.unread ? `Notifications, ${feed.unread} unread` : "Notifications"}
        aria-expanded={open}
        onClick={() => {
          if (!open && !busy) refresh();
          setOpen(!open);
        }}
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
        {feed.unread > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-600 px-1 text-center text-[10px] font-bold tabular-nums leading-4 text-white ring-2 ring-white dark:ring-slate-950">
            {feed.unread > 99 ? "99+" : feed.unread}
          </span>
        )}
      </button>
      {open && (
        <section aria-label="Notification history"
          className="fixed inset-x-3 top-[4.25rem] z-30 overflow-hidden rounded-2xl border border-line bg-white shadow-2xl dark:bg-slate-950 sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[24rem]">
          <div className="flex items-center justify-between gap-3 border-b border-line p-4">
            <h2 className="text-sm font-bold text-ink">Notifications</h2>
            <button type="button" disabled={!feed.unread || busy} onClick={() => change()}
              className="flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline disabled:text-muted disabled:no-underline dark:text-sky-300">
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
              Mark all as read
            </button>
          </div>
          <div className="teviq-scrollbar max-h-[min(60dvh,28rem)] overflow-y-auto overscroll-contain">
            {status === "loading" && <p className="p-4 text-sm text-muted" role="status">Loading notifications…</p>}
            {status === "error" && (
              <div className="p-4 text-sm text-muted" role="status">
                Could not load notifications. <button className="font-semibold text-ink underline" onClick={() => refresh()}>Retry</button>
              </div>
            )}
            {status === "ready" && feed.events.length === 0 && <p className="p-4 text-sm text-muted">No notifications yet.</p>}
            {feed.events.length > 0 && (
              <ul className="divide-y divide-line">
                {feed.events.map(event => (
                  <li key={event.id} className={`flex items-start gap-3 px-4 py-3 ${event.read ? "" : "bg-sky-50/70 dark:bg-sky-500/10"}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${event.read ? "bg-transparent" : "bg-sky-500"}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">{titles[event.kind] ?? "Workspace update"}</p>
                      {description(event) && <p className="mt-1 text-sm leading-relaxed text-muted">{description(event)}</p>}
                      <time className="mt-1 block text-xs text-muted" dateTime={event.at}>
                        {new Date(event.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      </time>
                    </div>
                    <button type="button" disabled={busy} onClick={() => change(event)}
                      aria-label={event.read ? "Mark as unread" : "Mark as read"}
                      title={event.read ? "Mark as unread" : "Mark as read"}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line text-muted hover:text-ink disabled:opacity-50">
                      {event.read ? <Bell className="h-3.5 w-3.5" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {feed.next && (
              <button type="button" disabled={busy} onClick={() => refresh("more")}
                className="w-full border-t border-line p-3 text-sm font-semibold text-ink hover:bg-slate-50 dark:hover:bg-white/5">
                Load earlier notifications
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
