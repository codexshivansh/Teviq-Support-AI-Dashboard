import { useEffect, useRef, useState } from "react";
import { Instagram, Loader2, X } from "lucide-react";
import { Button } from "./Button";
import { api } from "../services/api";

export function InstagramConnectDialog({ brandId, onClose, onConnected }) {
  const dialog = useRef(null);
  const popup = useRef(null);
  const active = useRef(true);
  const [username, setUsername] = useState("");
  const [phase, setPhase] = useState("details");
  const [error, setError] = useState("");
  const [authorizationUrl, setAuthorizationUrl] = useState("");
  const [startedAt, setStartedAt] = useState(0);
  const expectedUsername = username.trim().replace(/^@/, "").toLowerCase();

  useEffect(() => {
    active.current = true;
    dialog.current.showModal();
    return () => {
      active.current = false;
      popup.current?.close();
    };
  }, []);

  useEffect(() => {
    if (phase !== "waiting") return undefined;
    let stopped = false;
    let timer;
    async function check() {
      try {
        const status = await api.getInstagramStatus(brandId);
        if (stopped) return;
        if (status.connected) {
          if (status.connection?.username?.toLowerCase() !== expectedUsername) {
            setError("A different Instagram account is connected. Close this window and review the account in Settings.");
            setPhase("details");
            return;
          }
          popup.current?.close();
          onConnected(status);
          return;
        }
        if (Date.now() - startedAt >= 10 * 60 * 1000) {
          setError("This approval request expired. Continue with Instagram to start again.");
          setPhase("details");
          return;
        }
        if (popup.current?.closed) {
          setError("The Instagram window closed before a connection was confirmed. You can try again.");
          setPhase("details");
          return;
        }
      } catch {
        if (stopped) return;
        setError("Unable to check approval right now. Retrying automatically…");
        if (Date.now() - startedAt >= 10 * 60 * 1000) {
          setPhase("details");
          return;
        }
      }
      timer = window.setTimeout(check, 2000);
    }
    const receive = event => {
      if (event.origin !== window.location.origin || event.source !== popup.current || event.data?.type !== "teviq-instagram-result") return;
      if (event.data.result === "error") {
        setError(event.data.code === "instagram_account_mismatch"
          ? "The approved account differs from the username entered. Confirm the username below and retry using that Instagram account."
          : "Instagram approval could not be completed. Try again and approve the requested permissions.");
        setPhase("details");
      }
    };
    window.addEventListener("message", receive);
    check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, [phase, brandId, expectedUsername, startedAt, onConnected]);

  async function start(event) {
    event.preventDefault();
    if (phase === "starting" || phase === "waiting") return;
    setError("");
    setPhase("starting");
    popup.current?.close();
    popup.current = window.open("about:blank", "teviq-instagram-authorization", "popup,width=520,height=720");
    try {
      const result = await api.startInstagramConnection(brandId, expectedUsername);
      if (!active.current) return;
      const url = new URL(result.authorizationUrl);
      if (url.origin !== "https://www.instagram.com" || url.pathname !== "/oauth/authorize") throw new Error("Instagram returned an unexpected authorization address. Please retry.");
      setAuthorizationUrl(url.href);
      setStartedAt(Date.now());
      if (popup.current && !popup.current.closed) {
        popup.current.location.replace(url.href);
        setPhase("waiting");
      } else {
        setPhase("blocked");
      }
    } catch (err) {
      popup.current?.close();
      if (!active.current) return;
      setError(err.message);
      setPhase("details");
    }
  }

  return (
    <dialog ref={dialog} onCancel={onClose} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-3xl border border-line bg-white p-6 text-ink shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900" aria-labelledby="instagram-connect-title" aria-describedby="instagram-connect-description">
      <div className="flex items-start justify-between gap-4">
        <Instagram className="h-7 w-7 text-fuchsia-600" aria-hidden="true" />
        <button type="button" onClick={onClose} aria-label="Close Instagram connection" className="rounded-lg p-2 focus-visible:ring-2"><X className="h-5 w-5" /></button>
      </div>
      <h2 id="instagram-connect-title" className="mt-3 text-xl font-semibold">Connect Instagram</h2>
      <p id="instagram-connect-description" className="mt-2 text-sm text-muted">Connect your Business or Creator account. Instagram will ask you to approve profile and messaging access.</p>
      <form onSubmit={start} className="mt-5 space-y-4">
        <label className="block text-sm font-semibold">Instagram username
          <input autoFocus required pattern="@?[A-Za-z0-9._]{1,30}" maxLength={31} autoComplete="off" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} disabled={phase !== "details"} placeholder="@yourbrand" className="mt-2 block w-full rounded-xl border border-line bg-transparent px-3 py-3 font-normal" />
        </label>
        {phase === "waiting" ? <div role="status" className="rounded-xl bg-violet-500/10 p-4 text-sm"><p className="flex items-center gap-2 font-semibold"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Waiting for Instagram approval…</p><ol className="mt-3 list-decimal space-y-2 pl-5"><li>Sign in as @{expectedUsername} in the Instagram window.</li><li>Review and approve access for Teviq.</li><li>Return here. Your connection will update automatically.</li></ol><p className="mt-3 text-muted">Complete approval using this authorization window. Opening the Instagram home page alone will not complete setup.</p></div> : null}
        {error ? <p role="alert" className="text-sm text-rose-600">{error}</p> : null}
        {phase === "blocked" ? <><p role="status" className="text-sm text-muted">Your browser blocked the approval window. Continue in this tab to approve access, then Instagram will return you to Settings.</p><Button className="w-full" onClick={() => window.location.assign(authorizationUrl)}>Continue in this tab</Button><Button variant="secondary" onClick={() => setPhase("details")}>Try popup again</Button></> : phase === "waiting" ? <Button variant="secondary" className="w-full" onClick={() => popup.current?.focus()}>Open Instagram approval window</Button> : <Button type="submit" className="w-full" disabled={phase === "starting"}>{phase === "starting" ? <><Loader2 className="h-4 w-4 animate-spin" />Preparing secure connection…</> : "Continue with Instagram"}</Button>}
        <p className="text-xs leading-5 text-muted">Enter your password only on Instagram’s own sign-in page. You can disconnect the account from Settings.</p>
      </form>
    </dialog>
  );
}
