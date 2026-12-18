import { useEffect, useState } from "react";
import { useTeviqAuth } from "../auth/AuthContext";
import { api } from "../services/api";

const roles = { owner: "Owner", admin: "Admin", manager: "Manager", agent: "Support agent" };

export function ConversationAssignmentControl({ brandId, channel, customerId, assignedUserId, onAssigned }) {
  const { user } = useTeviqAuth();
  const [assignees, setAssignees] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const current = assignedUserId || "";

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setAssignees(null);
    setError("");
    api.getConversationAssignees(brandId, controller.signal).then(result => {
      if (!controller.signal.aborted) setAssignees(result.assignees);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Assignees could not be loaded.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [brandId, version]);

  async function assign(assigneeId) {
    setBusy(true);
    setError("");
    try {
      await api.assignConversation(brandId, channel, customerId, assigneeId || null);
      onAssigned(assigneeId || null);
    } catch (failure) {
      setError(failure.status === 403
        ? "Assignment is unavailable. Refresh the assignee list and try again."
        : "The assignment could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink">
      <label className="flex items-center gap-2">
        Assigned to
        <select className="max-w-60 rounded-lg border border-line bg-transparent px-2 py-1"
          value={current} disabled={!assignees || loading || busy || !customerId}
          onChange={event => void assign(event.target.value)}>
          <option value="">Unassigned</option>
          {current && !assignees?.some(member => member.userId === current) &&
            <option value={current} disabled>Current assignee unavailable</option>}
          {assignees?.map(member => (
            <option key={member.userId} value={member.userId}>
              {member.userId === user?.id ? "Me" : member.userId} · {roles[member.role]}
            </option>
          ))}
        </select>
      </label>
      {(loading || busy) && <span role="status" className="text-xs text-muted">{loading ? "Loading…" : "Saving…"}</span>}
      {error && <>
        <span role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</span>
        <button type="button" className="text-xs underline" onClick={() => setVersion(value => value + 1)}>Refresh assignees</button>
      </>}
    </div>
  );
}
