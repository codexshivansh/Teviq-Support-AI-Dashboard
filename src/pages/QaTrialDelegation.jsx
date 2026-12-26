import { useState } from "react";
import { api } from "../services/api";

const inputClass = "block w-full rounded border border-line bg-transparent p-2";
const buttonClass = "rounded border border-line px-3 py-2 font-medium disabled:opacity-50";
const uuidPattern = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

function readError(error) {
  if (error.status === 401 || error.status === 403) {
    return "Access denied. Confirm the intended account and sign in again with both factors.";
  }
  if (error.status === 404) return "Trial delegation is unavailable in this staging deployment.";
  if (error.status === 409) return "The action could not be applied. Read the delegation before retrying.";
  return "The request failed. Verify the current state before retrying.";
}

export function QaTrialDelegation({ onSignOut }) {
  const [id, setId] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [pilot, setPilot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function run(event, action) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action(fields);
    } catch (cause) {
      if (cause.status === 401 || cause.status === 403 || cause.status === 409) setSnapshot(null);
      setError(readError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function read() {
    setSnapshot(null);
    const result = await api.qaTrialDelegationAction(id, { action: "read" });
    setSnapshot(result);
    setStatus("Delegation verified for this session.");
  }

  function updateId(value) {
    setId(value);
    setSnapshot(null);
    setPilot(null);
  }

  return <main className="mx-auto max-w-2xl space-y-5 p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">Staging QA trial delegation</h1>
      <button className={buttonClass} type="button" onClick={onSignOut} disabled={busy}>Sign out</button>
    </header>
    <p>Synthetic workspace <code>teviq-billing-qa-5b5960340dba</code></p>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}

    <form className="space-y-2" onSubmit={event => run(event, async fields => {
      const result = await api.issueQaTrialDelegation(fields.get("delegateId"), fields.get("reviewReference"));
      updateId(result.delegationId);
      setStatus("The 90-minute delegation is ready. Keep its ID for the QA owner.");
    })}>
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="font-semibold">Issue as Platform Owner</legend>
        <label className="block">Verified QA owner ID
          <input className={inputClass} name="delegateId" pattern="user_[a-zA-Z0-9]+" maxLength={200} required />
        </label>
        <label className="block">Approval reference
          <input className={inputClass} name="reviewReference" minLength={3} maxLength={200} required />
        </label>
        <button className={buttonClass} type="submit">Issue delegation</button>
      </fieldset>
    </form>

    <form className="space-y-2" onSubmit={event => {
      const revoke = event.nativeEvent.submitter?.value === "revoke";
      return run(event, async () => {
        if (!revoke) return read();
        await api.revokeQaTrialDelegation(id);
        setSnapshot(null);
        setStatus("Delegation revoked.");
      });
    }}>
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="font-semibold">Verify or revoke a delegation</legend>
        <label className="block">Delegation ID
          <input className={inputClass} value={id} onChange={event => updateId(event.target.value)}
            pattern={uuidPattern} required />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={buttonClass} type="submit">Read as QA owner</button>
          <button className={buttonClass} type="submit" value="revoke">Revoke as Platform Owner</button>
        </div>
      </fieldset>
    </form>

    {snapshot && <section className="space-y-2">
      <h2 className="font-semibold">Trial and caps</h2>
      <p>Delegation expires <time dateTime={snapshot.scopeExpiresAt}>{new Date(snapshot.scopeExpiresAt).toLocaleString()}</time>.</p>
      {snapshot.trial && <p>Current caps: {snapshot.trial.tokenCap.toLocaleString()} tokens and ₹{snapshot.trial.costCapMicrorupees / 1_000_000}.</p>}
      <form key={JSON.stringify(snapshot.trial)} onSubmit={event => run(event, async fields => {
        const reason = String(fields.get("reason")).trim();
        if (snapshot.trial) {
          await api.qaTrialDelegationAction(id, {
            action: "adjust_caps", reason,
            tokenCap: Number(fields.get("tokens")),
            costCapMicrorupees: Math.round(Number(fields.get("rupees")) * 1_000_000),
            expectedTokenCap: snapshot.trial.tokenCap,
            expectedCostCapMicrorupees: snapshot.trial.costCapMicrorupees
          });
        } else {
          const expiresAt = Math.min(Date.now() + 20 * 60_000, Date.parse(snapshot.scopeExpiresAt) - 5_000);
          if (expiresAt <= Date.now()) {
            setSnapshot(null);
            setError("The delegation is about to expire.");
            return;
          }
          const planned = pilot ?? { trialId: globalThis.crypto.randomUUID(), expiresAt: new Date(expiresAt).toISOString() };
          setPilot(planned);
          await api.qaTrialDelegationAction(id, { action: "grant_pilot", reason, ...planned });
        }
        await read();
      })}>
        <fieldset className="space-y-2" disabled={busy}>
          {snapshot.trial && <>
            <label className="block">Token cap
              <input className={inputClass} name="tokens" type="number" min="1" max="500000"
                defaultValue={snapshot.trial.tokenCap} required />
            </label>
            <label className="block">Expenditure cap in INR
              <input className={inputClass} name="rupees" type="number" min="0.000001" max="30" step="0.000001"
                defaultValue={snapshot.trial.costCapMicrorupees / 1_000_000} required />
            </label>
          </>}
          <label className="block">Audit reason
            <input className={inputClass} name="reason" minLength={3} maxLength={240} required />
          </label>
          <button className={buttonClass} type="submit">{snapshot.trial ? "Adjust caps" : "Allocate QA trial"}</button>
        </fieldset>
      </form>
    </section>}
  </main>;
}
