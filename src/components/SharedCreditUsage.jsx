import { useEffect, useState } from "react";
import { api } from "../services/api";
import { billingRange } from "../lib/creditPresentation";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { CreditUsageReport } from "./CreditUsageReport";

export function SharedCreditUsage({ brandId }) {
  const [range, setRange] = useState(30);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState({ data: null, status: "checking" });
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let request;
    let timer;

    function reset() {
      request?.abort();
      window.clearTimeout(timer);
    }

    function refresh() {
      reset();
      setReport({ data: null, status: "loading" });
      if (document.visibilityState !== "visible") return;
      const retry = () => { timer = window.setTimeout(refresh, 30000); };
      const check = startWorkspaceAccessCheck(() => {
        setRevealed(true);
        setReport({ data: null, status: "failed" });
        retry();
      });
      request = check;
      const { from, to } = billingRange(range);
      api.sharedCreditUsage(brandId, from, to, check.signal).then(({ usage }) => {
        if (check.signal.aborted) return;
        setRevealed(true);
        setReport({ data: usage, status: "ready" });
        retry();
      }).catch(error => {
        if (check.signal.aborted) return;
        if ([401, 403, 404].includes(error.status)) {
          setRevealed(false);
          setReport({ data: null, status: "unavailable" });
          return;
        }
        setRevealed(true);
        setReport({ data: null, status: "failed" });
        retry();
      }).finally(check.finish);
    }

    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      reset();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [brandId, range, revision]);

  if (!revealed) return null;
  return <div className="mt-5">
    <CreditUsageReport report={report} range={range} onRange={setRange} onRetry={() => setRevision(current => current + 1)} />
  </div>;
}
