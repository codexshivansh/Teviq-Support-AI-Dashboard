import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { api } from "../services/api";
import { creditBalanceWarning, formatCredits } from "../lib/creditPresentation";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";

const warnings = {
  "payment-review": ["Purchased credits are on hold", "A payment is under review. Included credits remain available while your plan allows them."],
  reserved: ["Credits are reserved", "AI requests have reserved your remaining credits. Unused credits return after those requests settle."],
  exhausted: ["AI credits exhausted", "New AI replies need credits. Your inbox is still available."]
};

export function CreditOverviewWarning({ brandId }) {
  const [balance, setBalance] = useState(null);

  useEffect(() => {
    let accessCheck;
    let timer;
    let hasCreditPlan = false;
    const schedule = () => { timer = window.setTimeout(refresh, 60000); };

    function refresh() {
      if (document.visibilityState !== "visible") return;
      setBalance(null);
      const check = startWorkspaceAccessCheck(() => {
        if (hasCreditPlan) schedule();
      });
      accessCheck = check;
      api.creditBalance(brandId, check.signal).then(({ balance: result }) => {
        if (check.signal.aborted) return;
        hasCreditPlan = Boolean(result);
        setBalance(result);
        if (hasCreditPlan) schedule();
      }).catch(error => {
        if (check.signal.aborted) return;
        if ([401, 403, 404].includes(error.status)) hasCreditPlan = false;
        if (hasCreditPlan) schedule();
      }).finally(check.finish);
    }

    function reset() {
      accessCheck?.abort();
      window.clearTimeout(timer);
    }

    function onVisibilityChange() {
      reset();
      setBalance(null);
      refresh();
    }

    refresh();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      reset();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [brandId]);

  const warning = creditBalanceWarning(balance);
  if (!warning) return null;

  const [title, detail] = warning === "low"
    ? ["AI credits are running low", `${formatCredits(balance.totalAvailableCredits)} credits are available for AI requests.`]
    : warnings[warning];
  const pending = Boolean(balance.pendingRechargeId);
  const canRecharge = warning !== "payment-review" && warning !== "reserved" && balance.manualRechargeAvailable === true;
  const href = pending || canRecharge ? "/billing#credit-recharge" : "/billing";

  return <aside aria-label="AI credit status" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4 text-ink">
    <Wallet aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
    <div role="status" className="min-w-0 flex-1 basis-44">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 break-words text-sm">{detail}</p>
    </div>
    <a href={href} className="inline-flex min-h-11 items-center rounded-lg border border-line bg-panel px-3 text-sm font-semibold hover:border-amber-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
      {pending ? "Check recharge payment" : canRecharge ? "Recharge credits" : "Open Billing"}
    </a>
  </aside>;
}
