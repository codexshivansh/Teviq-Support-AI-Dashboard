import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Send, UserRound } from "lucide-react";
import { PageHeader } from "../components/PageHeader";
import { Card } from "../components/Card";
import { Button } from "../components/Button";
import { ErrorState } from "../components/States";
import { api } from "../services/api";
import { workspaceTeamAvailable } from "../lib/workspaceTeam";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { useVisibleTab } from "../hooks/useVisibleTab";

const defaultQuestion = "Suggest earbuds for calls";
const accessDenied = "You do not have access to this workspace’s AI Playground.";
const accessUnavailable = "AI Playground access could not be verified.";

export function Playground(props) {
  const teamMode = workspaceTeamAvailable();
  const visibleRevision = useVisibleTab();
  if (teamMode && visibleRevision === null) return null;
  return <PlaygroundContent {...props} teamMode={teamMode}
    key={teamMode ? JSON.stringify([props.brandId, props.workspaceRole, visibleRevision]) : "legacy"} />;
}

function PlaygroundContent({ brandId, onBrandChange, workspaceRole, teamMode }) {
  const roleAllowed = !teamMode || ["owner", "admin"].includes(workspaceRole);
  const [access, setAccess] = useState({ allowed: !teamMode, error: "" });
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState(defaultQuestion);
  const [response, setResponse] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const sessions = useRef({});
  const pendingChat = useRef(null);
  const pendingAccess = useRef(null);

  useEffect(() => {
    setResponse(null);
    setError("");
    setLoading(false);
    return () => {
      pendingChat.current?.abort();
      pendingChat.current = null;
    };
  }, [brandId]);

  const clearPrivateState = useCallback(message => {
    pendingAccess.current?.abort();
    pendingAccess.current = null;
    pendingChat.current?.abort();
    pendingChat.current = null;
    delete sessions.current[brandId];
    setLoading(false);
    setResponse(null);
    setMessage(defaultQuestion);
    setError("");
    setAccess({ allowed: false, error: message });
  }, [brandId]);

  useEffect(() => {
    if (!teamMode || !roleAllowed) return;
    function check() {
      if (pendingAccess.current || document.visibilityState !== "visible") return;
      const controller = startWorkspaceAccessCheck(() => clearPrivateState(accessUnavailable));
      pendingAccess.current = controller;
      api.checkPlaygroundAccess(brandId, controller.signal).then(() => {
        if (!controller.signal.aborted) setAccess({ allowed: true, error: "" });
      }).catch(failure => {
        if (!controller.signal.aborted) {
          clearPrivateState([401, 403].includes(failure.status) ? accessDenied : accessUnavailable);
        }
      }).finally(() => {
        controller.finish();
        if (pendingAccess.current === controller) pendingAccess.current = null;
      });
    }
    check();
    const timer = window.setInterval(check, 30000);
    return () => {
      pendingAccess.current?.abort();
      pendingAccess.current = null;
      window.clearInterval(timer);
    };
  }, [brandId, clearPrivateState, revision, roleAllowed, teamMode]);

  async function submit(nextMessage = message) {
    const clean = nextMessage.trim();
    if (!roleAllowed || !access.allowed || !clean || pendingChat.current) return;
    const request = new AbortController();
    pendingChat.current = request;

    setMessage(clean);
    setLoading(true);
    setError("");
    setResponse(null);

    try {
      const data = await api.chat({
        brandId,
        message: clean,
        sessionToken: sessions.current[brandId],
        teamMode,
        signal: request.signal
      });
      if (request.signal.aborted) return;
      sessions.current[brandId] = data.sessionToken;
      setResponse(data);
    } catch (err) {
      if (request.signal.aborted) return;
      if (teamMode && [401, 403].includes(err.status)) {
        clearPrivateState(accessDenied);
        return;
      }
      if (err.status === 401 || err.status === 403) delete sessions.current[brandId];
      setError(err.status === 403 ? "You do not have access to this workspace’s AI Playground." : err.message);
    } finally {
      if (pendingChat.current === request) {
        pendingChat.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="AI test lab"
        title="AI Playground"
        description="Test customer questions against the Support Brain for this workspace."
        brandId={brandId}
        onBrandChange={onBrandChange}
      />

      {!roleAllowed ? <Card><p className="text-sm text-muted">Workspace owners and admins can use AI Playground.</p></Card> :
      !access.allowed ? <Card className="space-y-3">
        {access.error ? <>
          <p role="alert" className="text-sm text-ink">{access.error}</p>
          <Button variant="secondary" onClick={() => {
            setAccess({ allowed: false, error: "" });
            setRevision(value => value + 1);
          }}>Check Playground access again</Button>
        </> : <p role="status" className="text-sm text-muted">Checking AI Playground access…</p>}
      </Card> :
      <div className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
        <Card>
          <label htmlFor="playground-question" className="text-sm font-semibold text-ink">Customer question</label>
          <textarea id="playground-question"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={7}
            className="mt-3 w-full resize-none rounded-3xl border border-line bg-white/80 p-4 text-sm leading-6 text-ink outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-200/70 dark:bg-white/5"
            placeholder="Ask about orders, returns, shipping, products..."
          />

          <Button className="mt-5 w-full" onClick={() => submit()} disabled={loading || !message.trim()}>
            <Send className="h-4 w-4" />
            {loading ? "Thinking" : "Send to Support Brain"}
          </Button>
        </Card>

        <Card className="min-h-[420px]">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-2xl bg-slate-950 text-white">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">AI response</p>
            </div>
          </div>

          {error ? <div className="mt-5"><ErrorState message={error} /></div> : null}

          {!response && !error ? (
            <div className="mt-8 rounded-3xl border border-dashed border-line bg-white/55 p-8 text-center dark:bg-white/5">
              <UserRound className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-4 text-sm font-semibold text-ink">No response yet</p>
              <p className="mt-1 text-sm text-muted">Send a test message to preview the brand support answer.</p>
            </div>
          ) : null}

          {response ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-3xl bg-slate-950 p-5 text-white shadow-card">
                <p className="whitespace-pre-wrap text-sm leading-6">{response.reply}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ["Intent", response.intent],
                  ["Source", response.source],
                  ["Language", response.language],
                  ["Sentiment", response.sentiment],
                  ["Escalated", response.escalated ? "Yes" : "No"],
                  ["Warnings", response.warnings?.length ? response.warnings.join(", ") : "None"]
                ].map(([label, value]) => (
                  <div key={label} className="rounded-2xl border border-line bg-white/70 p-3 dark:bg-white/5">
                    <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">{value || "Not available"}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted">Knowledge confidence is internal today; it appears in backend logs/retrieval debug when available.</p>
            </div>
          ) : null}
        </Card>
      </div>}
    </>
  );
}
