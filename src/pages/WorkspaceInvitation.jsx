import { useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { api } from "../services/api";

export function WorkspaceInvitation({ onSignOut }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [joined, setJoined] = useState(false);

  async function accept(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { brandId } = await api.acceptWorkspaceInvitation(code.trim());
      if (!brandId) throw new Error("Missing workspace");
      setCode("");
      setJoined(true);
      try { localStorage.setItem("teviq:selectedBrandId", brandId); } catch { /* Membership is stored on the server. */ }
    } catch (failure) {
      setError(failure.status === 403
        ? "This invitation is unavailable. Check that you signed in with the invited email, or ask the owner for a new code."
        : "The invitation could not be checked. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <Card className="w-full max-w-lg space-y-5">
        <h1 className="text-2xl font-bold text-ink">{joined ? "Workspace joined" : "Accept a workspace invitation"}</h1>
        {joined ? <a href="/conversations" className="inline-block rounded-2xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white dark:bg-white dark:text-slate-950">Open conversations</a> : <>
          <p className="text-sm text-muted">Paste the code from your workspace owner. Your account must have the invited email verified.</p>
          <form onSubmit={accept} className="space-y-4">
            <label className="grid gap-2 text-sm font-semibold text-ink">
              Invitation code
              <input type="password" className="rounded-xl border border-line bg-transparent px-3 py-2"
                autoComplete="off" spellCheck={false} required value={code} maxLength={60}
                onChange={event => setCode(event.target.value)} disabled={busy} />
            </label>
            {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !/^[A-Za-z0-9_-]{43}$/.test(code.trim())}>
                {busy ? "Checking invitation…" : "Accept invitation"}
              </Button>
              <Button variant="secondary" onClick={() => onSignOut()} disabled={busy}>Switch account</Button>
            </div>
          </form>
        </>}
      </Card>
    </main>
  );
}
