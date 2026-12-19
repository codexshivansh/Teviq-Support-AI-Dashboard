import { useEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { platformTeamPath } from "../lib/platformTeam";
import { api } from "../services/api";

export function WorkspaceInvitation({ onSignOut, platform = false }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [joined, setJoined] = useState(false);
  const heading = useRef(null);

  useEffect(() => {
    if (joined) heading.current?.focus();
  }, [joined]);

  async function accept(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await (platform ? api.acceptPlatformInvitation(code.trim()) : api.acceptWorkspaceInvitation(code.trim()));
      if (!platform && !result?.brandId) throw new Error("Missing workspace");
      setCode("");
      setJoined(true);
      if (!platform) {
        try { localStorage.setItem("teviq:selectedBrandId", result.brandId); } catch { /* Membership is stored on the server. */ }
      }
    } catch (failure) {
      if (["platform_mfa_required", "platform_reverification_required"].includes(failure.data?.error)) {
        setError("Sign in again with multi-factor verification, then enter your invitation code.");
        return;
      }
      if (!platform && failure.status === 409 && failure.data?.error === "team_invitation_permissions_unavailable") {
        setError("The workspace plan changed and this invitation includes custom permissions. Ask the owner for a new invitation.");
        return;
      }
      setError(failure.status === 403
        ? "This invitation is unavailable. Check that you signed in with the invited email, or ask the owner for a new code."
        : "The invitation could not be checked. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const teamName = platform ? "platform team" : "workspace";
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <Card className="w-full max-w-lg space-y-5">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold text-ink">{joined ? (platform ? "Invitation accepted" : "Workspace joined") : `Accept a ${teamName} invitation`}</h1>
        {joined ? <a href={platform ? platformTeamPath : "/conversations"} className="inline-block rounded-2xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white dark:bg-white dark:text-slate-950">{platform ? "Open Platform Team" : "Open conversations"}</a> : <>
          <p id="workspace-invitation-help" className="text-sm text-muted">Paste the code from your {teamName} owner. Sign in with the verified email on the invitation.{platform && " Multi-factor verification is required."}</p>
          <form onSubmit={accept} className="space-y-4">
            <label className="grid gap-2 text-sm font-semibold text-ink">
              Invitation code
              <input type="password" className="rounded-xl border border-line bg-transparent px-3 py-2"
                autoComplete="off" spellCheck={false}
                aria-describedby={error ? "workspace-invitation-help workspace-invitation-error" : "workspace-invitation-help"} required value={code} maxLength={60}
                onChange={event => setCode(event.target.value)} disabled={busy} />
            </label>
            {error && <p id="workspace-invitation-error" role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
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
