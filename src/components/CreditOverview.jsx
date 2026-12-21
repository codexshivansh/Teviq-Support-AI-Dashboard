import { useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { api } from "../services/api";
import {
  billingRange, creditBalanceWarning, creditUnits, estimateConversations, formatBillingDate,
  formatCredits, formatCreditUnits, includedUsagePercentage, upcomingDebitLabel
} from "../lib/creditPresentation";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";

const warnings = {
  "payment-review": ["Purchased credits are on hold", "A payment is under review. Included credits remain available while your plan allows them."],
  reserved: ["Credits are reserved", "AI requests have reserved your remaining credits. Unused credits return after those requests settle."],
  exhausted: ["AI credits exhausted", "New AI replies need credits. Your inbox is still available."]
};

const usageRefreshInterval = 5 * 60_000;
const billingLinkClass = "inline-flex min-h-11 items-center rounded-lg border border-line bg-panel px-3 text-sm font-semibold hover:border-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500";

export function CreditOverview({ brandId }) {
  const [summary, setSummary] = useState(null);
  const [status, setStatus] = useState(null);
  const reload = useRef(null);
  useEffect(() => {
    let accessCheck;
    let timer;
    let confirmed = false;
    let recentUsage = null;
    let usageCheckedAt = 0;
    const schedule = () => { timer = window.setTimeout(refresh, 60_000); };

    async function refresh() {
      if (document.visibilityState !== "visible") return;
      setSummary(null);
      setStatus(confirmed ? "checking" : null);
      let loadedBalance = null;
      const check = startWorkspaceAccessCheck(() => {
        recentUsage = null;
        if (confirmed) {
          if (loadedBalance) setSummary({ balance: loadedBalance, conversations: null });
          else setStatus("failed");
          schedule();
        }
      });
      accessCheck = check;
      try {
        const { balance } = await api.creditBalance(brandId, check.signal);
        if (check.signal.aborted) return;
        if (!balance) {
          confirmed = false;
          recentUsage = null;
          setStatus(null);
          return;
        }
        confirmed = true;
        loadedBalance = balance;
        setStatus(null);
        if (!recentUsage || Date.now() - usageCheckedAt >= usageRefreshInterval) {
          setSummary({ balance, conversations: undefined });
          const { from, to } = billingRange(30);
          try {
            const { usage } = await api.creditUsage(brandId, from, to, check.signal);
            if (check.signal.aborted) return;
            recentUsage = usage;
            usageCheckedAt = Date.now();
          } catch (error) {
            if (check.signal.aborted) return;
            if ([401, 403, 404].includes(error.status)) throw error;
            recentUsage = null;
          }
        }
        if (check.signal.aborted) return;
        setSummary({ balance, conversations: recentUsage?.conversations ?? null });
        setStatus(null);
        schedule();
      } catch (error) {
        if (check.signal.aborted) return;
        recentUsage = null;
        setSummary(null);
        if ([401, 403, 404].includes(error.status)) confirmed = false;
        setStatus(confirmed ? "failed" : null);
        if (confirmed) schedule();
      } finally {
        check.finish();
      }
    }

    function reset() {
      accessCheck?.abort();
      window.clearTimeout(timer);
    }

    function onVisibilityChange() {
      reset();
      recentUsage = null;
      setSummary(null);
      setStatus(null);
      refresh();
    }

    reload.current = () => {
      reset();
      recentUsage = null;
      refresh();
    };
    refresh();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      reload.current = null;
      reset();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [brandId]);

  if (!summary && !status) return null;
  return <section aria-labelledby="credit-overview-heading" className="mb-4 space-y-4 rounded-2xl border border-line bg-panel p-4 text-ink sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="credit-overview-heading" className="text-lg font-semibold">AI credit overview</h2>
        <p className="mt-1 text-sm text-muted">Credits are used when Teviq AI handles customer conversations. Longer or more complex conversations may use more credits.</p>
      </div>
      {status === "failed" && <button type="button" className={billingLinkClass} onClick={() => reload.current?.()}>Retry credits</button>}
    </header>
    {status === "checking" && <p role="status" className="text-sm text-muted">Refreshing credits…</p>}
    {status === "failed" && <p role="alert" className="text-sm text-muted">Could not load credit details.</p>}
    {summary && <CreditSummary {...summary} brandId={brandId} onAccessDenied={() => setSummary(null)} />}
  </section>;
}

function CreditSummary({ balance, conversations, brandId, onAccessDenied }) {
  const warning = creditBalanceWarning(balance);
  const included = balance.includedCredits;
  const estimate = estimateConversations(balance.totalAvailableCredits, conversations?.averageCredits);
  const pending = Boolean(balance.pendingRechargeId);
  const canRecharge = warning !== "payment-review" && warning !== "reserved" && balance.manualRechargeAvailable === true;
  const billingHref = pending || canRecharge ? "/billing#credit-recharge" : "/billing";
  const billingLabel = pending ? "Check recharge payment" : canRecharge ? "Recharge credits" : "Open Billing";
  const includedUsed = included && includedUsagePercentage(included);
  const reserved = creditUnits(balance.reservedCredits);
  return <>
    <div className="grid gap-4 rounded-xl border border-line p-4 md:grid-cols-2">
      <div>
        <p className="text-sm text-muted">Available credits</p>
        <p className="break-words text-3xl font-semibold tabular-nums">{formatCredits(balance.totalAvailableCredits)}</p>
        {estimate && <p className="mt-2 text-sm text-muted">{estimate} · {conversations?.averageCredits ? "estimate based on the last 30 days" : "estimate based on 5–10 credits each"}</p>}
      </div>
      <dl className="space-y-1.5 text-sm">
        <div className="flex flex-wrap justify-between gap-x-3"><dt>Included credits available</dt><dd className="font-semibold tabular-nums">{formatCredits(included?.available ?? "0")}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-3"><dt>Purchased credits available</dt><dd className="font-semibold tabular-nums">{formatCredits(balance.purchasedCredits.available)}</dd></div>
        {reserved > 0n && <div className="flex flex-wrap justify-between gap-x-3"><dt>Reserved for AI requests</dt><dd className="font-semibold tabular-nums">{formatCreditUnits(reserved)}</dd></div>}
        <div className="flex flex-wrap justify-between gap-x-3"><dt>Auto Recharge</dt><dd className="text-muted">Unavailable</dd></div>
      </dl>
    </div>
    {included && <div className="space-y-1.5 text-sm">
      <p className="font-semibold">{balance.mode === "trial" ? "Trial allowance" : "Monthly allowance"}</p>
      <p className="text-muted">{formatCredits(included.used)} of {formatCredits(included.allowance)} included credits used · {includedUsed}%</p>
      <progress value={includedUsed} max={100} aria-label="Included credits used"
        className="block h-2 w-full appearance-none overflow-hidden rounded-full bg-line accent-indigo-600 [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-600" />
      <p className="text-muted">{formatCreditUnits(creditUnits(included.used) + creditUnits(included.purchasedUsed))} credits used in this period</p>
    </div>}
    {balance.mode === "paid" && balance.paidThrough && <p className="text-sm text-muted">Verified paid access through {formatBillingDate(balance.paidThrough)}</p>}
    {["trial", "paid"].includes(balance.mode) && <CreditDebitSchedule brandId={brandId} onAccessDenied={onAccessDenied} />}
    {balance.mode === "grace" && balance.graceEndsAt && <p className="text-sm text-muted">Purchased credits can be used until {formatBillingDate(balance.graceEndsAt)} during renewal grace.</p>}
    {balance.mode === "inactive" && <p className="text-sm text-muted">AI credit spending is paused. {formatCredits(balance.purchasedCredits.retained)} purchased credits remain saved for eligible access.</p>}
    {conversations ? <div className="border-t border-line pt-3">
      <h3 className="text-sm font-semibold">Activity in the last 30 days</h3>
      <dl className="mt-2 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
        <div><dt className="text-muted">AI-handled conversations</dt><dd className="font-semibold">{conversations.ai.toLocaleString("en-IN")}</dd></div>
        <div><dt className="text-muted">Conversations with team replies</dt><dd className="font-semibold">{conversations.human.toLocaleString("en-IN")}</dd></div>
        <div><dt className="text-muted">AI replies</dt><dd className="font-semibold">{conversations.aiReplies.toLocaleString("en-IN")}</dd></div>
        <div><dt className="text-muted">Team replies</dt><dd className="font-semibold">{conversations.humanReplies.toLocaleString("en-IN")}</dd></div>
      </dl>
    </div> : <p className="text-sm text-muted">{conversations === undefined ? "Loading recent conversation activity…" : "Recent conversation activity is unavailable."}</p>}
    {warning
      ? <CreditWarning warning={warning} balance={balance} billingHref={billingHref} billingLabel={billingLabel} />
      : <a href={billingHref} className={billingLinkClass}>{billingLabel}</a>}
  </>;
}

function CreditDebitSchedule({ brandId, onAccessDenied }) {
  const requestRef = useRef(null);
  const [result, setResult] = useState({ state: "idle" });

  useEffect(() => () => requestRef.current?.abort(), []);

  async function checkSchedule() {
    if (requestRef.current) return;
    const request = startWorkspaceAccessCheck(() => {
      requestRef.current = null;
      setResult({ state: "failed" });
    });
    requestRef.current = request;
    setResult({ state: "loading" });
    try {
      const { nextDebit } = await api.creditDebitSchedule(brandId, request.signal);
      if (!request.signal.aborted) setResult({ state: "ready", nextDebit });
    } catch (error) {
      if (request.signal.aborted) return;
      if ([401, 403].includes(error.status)) onAccessDenied();
      else setResult({ state: "failed" });
    } finally {
      request.finish();
      if (requestRef.current === request) requestRef.current = null;
    }
  }

  const label = upcomingDebitLabel(result.nextDebit);
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
    <button type="button" className={billingLinkClass} disabled={result.state === "loading"} onClick={checkSchedule}>
      {result.state === "idle" ? "Check next debit" : "Refresh next debit"}
    </button>
    {result.state === "loading" && <p role="status" className="text-muted">Checking Razorpay…</p>}
    {result.state === "failed" && <p role="alert" className="text-muted">Could not verify the next debit. Try again.</p>}
    {result.state === "ready" && <p role="status" className="text-muted">{label
      ? <>{label} · <time dateTime={result.nextDebit.at}>{formatBillingDate(result.nextDebit.at)}</time></>
      : "No upcoming debit is confirmed."}</p>}
  </div>;
}

function CreditWarning({ warning, balance, billingHref, billingLabel }) {
  const [title, detail] = warning === "low"
    ? ["AI credits are running low", `${formatCredits(balance.totalAvailableCredits)} credits are available for AI requests.`]
    : warnings[warning];
  return <aside aria-label="AI credit status" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4 text-ink">
    <Wallet aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
    <div role="status" className="min-w-0 flex-1 basis-44">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 break-words text-sm">{detail}</p>
    </div>
    <a href={billingHref} className={billingLinkClass}>{billingLabel}</a>
  </aside>;
}
