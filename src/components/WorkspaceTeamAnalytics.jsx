import { useEffect, useState } from "react";
import { api } from "../services/api";
import { Button } from "./Button";
import { Card } from "./Card";

export function WorkspaceTeamAnalytics({ brandId }) {
  const [request, setRequest] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    api.workspaceTeamAnalytics(brandId, request.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setReport(current => request.after && current ? {
        ...result, contributors: [...current.contributors, ...result.contributors]
      } : result);
    }).catch(failure => {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(failure.status)) {
        setReport(null);
        setError("Team activity is available to authorized Growth teams with a current paid cycle.");
      } else {
        setError("Team activity could not be loaded. Try again.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [brandId, request]);

  function load(after = null) {
    if (!after) setReport(null);
    setLoading(true);
    setError("");
    setRequest({ after });
  }

  return <Card className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold text-ink">Team activity</h2>
        <p className="text-sm text-muted">Attributed replies, assignments and handoff actions over the last 30 days.</p>
      </div>
      <Button variant="secondary" disabled={loading} onClick={() => load()}>
        {request ? "Refresh team activity" : "View team activity"}
      </Button>
    </div>
    {loading && <p role="status" className="text-sm text-muted">Loading team activity…</p>}
    {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {report && report.contributors.length === 0 && <p className="text-sm text-muted">No attributed activity in this period.</p>}
    {report?.contributors.length > 0 && <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-sm">
        <caption className="sr-only">Team activity by contributor</caption>
        <thead className="text-left text-muted">
          <tr><th scope="col" className="p-2">Contributor ID</th><th scope="col" className="p-2">Human replies</th>
            <th scope="col" className="p-2">Assignments</th><th scope="col" className="p-2">Handoff actions</th></tr>
        </thead>
        <tbody className="divide-y divide-line text-ink">
          {report.contributors.map(row => <tr key={row.actorId}>
            <th scope="row" className="break-all p-2 text-left font-normal">{row.actorId}</th>
            <td className="p-2">{row.replies}</td><td className="p-2">{row.assignments}</td><td className="p-2">{row.handoffs}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {report?.next && <Button variant="secondary" disabled={loading} onClick={() => load(report.next)}>Load more contributors</Button>}
  </Card>;
}
