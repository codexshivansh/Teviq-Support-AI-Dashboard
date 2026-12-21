import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Clock3,
  Code2,
  Database,
  Instagram,
  MessageSquare,
  MessageCircle,
  Globe2,
  Rocket
} from "lucide-react";
import { motion } from "framer-motion";
import { PageHeader } from "../components/PageHeader";
import { Card, MetricCard } from "../components/Card";
import { CreditOverviewWarning } from "../components/CreditOverviewWarning";
import { ErrorState, LoadingState } from "../components/States";
import { api } from "../services/api";
import { startWorkspaceAccessCheck } from "../lib/workspaceAccessCheck";
import { getBrand } from "../data/brands";
import { getSetupCompletion } from "../lib/setupProgress";
import { billingTestAvailable } from "../lib/billingTest";

const setupCopy = {
  knowledge: {
    title: "Upload Knowledge",
    detail: "Add policies, FAQs and support docs so the AI answers with brand context.",
    page: "knowledge",
    icon: Database
  },
  channels: {
    title: "Connect Channels",
    detail: "Connect Instagram and WhatsApp so customers can message this workspace.",
    page: "settings",
    icon: MessageCircle
  },
  playground: {
    title: "Test AI in Playground",
    detail: "Ask order, return and product questions before showing the widget live.",
    page: "playground",
    icon: Bot
  },
  install: {
    title: "Install Widget",
    detail: "Copy the production script and share it with the storefront team.",
    page: "widget-install",
    icon: Code2
  },
  live: {
    title: "AI Live",
    detail: "Confirm the launcher is working on the production storefront.",
    page: "widget-install",
    icon: Rocket
  }
};

function getLocalSetupFlags(brandId) {
  try {
    const raw = localStorage.getItem(`teviq:onboarding:${brandId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalSetupFlags(brandId, flags) {
  try {
    localStorage.setItem(`teviq:onboarding:${brandId}`, JSON.stringify(flags));
  } catch {
    // Demo-only setup progress should never block the dashboard.
  }
}

function SetupStepCard({ step, index, completed, onOpen, brandColor }) {
  const Icon = step.icon;

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: index * 0.04 }}
      className="group flex h-full flex-col rounded-3xl border border-line/80 bg-white/72 p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:bg-white hover:shadow-card focus:outline-none focus:ring-2 focus:ring-slate-950/10 dark:bg-white/5 dark:hover:bg-white/10"
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className="grid h-10 w-10 place-items-center rounded-2xl text-white shadow-sm"
          style={{ background: completed ? "#059669" : brandColor }}
        >
          {completed ? <Check className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
            completed ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
          }`}
        >
          {completed ? "Done" : `Step ${index + 1}`}
        </span>
      </div>
      <div className="mt-4 flex-1">
        <p className="text-sm font-semibold text-ink">{step.title}</p>
        <p className="mt-2 text-xs leading-5 text-slate-500">{step.detail}</p>
      </div>
      <div className="mt-4 flex items-center justify-between text-xs font-bold text-slate-500">
        <span>{completed ? "Completed" : "Open setup"}</span>
        <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
      </div>
    </motion.button>
  );
}

function EmptyMetricValue() {
  return <span className="text-xl text-slate-500">No data yet</span>;
}

function formatMs(ms) {
  if (ms === null || ms === undefined) return "n/a";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatPercent(rate) {
  return `${Math.round((rate || 0) * 100)}%`;
}

export function Home({ brandId, onBrandChange, onNavigate, workspaceRole }) {
  const teamMode = Boolean(workspaceRole);
  const [serverSetup, setServerSetup] = useState(null);
  const [setupError, setSetupError] = useState("");
  const [setupBusy, setSetupBusy] = useState(false);
  const [knowledge, setKnowledge] = useState(null);
  const [instagramStatus, setInstagramStatus] = useState(null);
  const [whatsappStatus, setWhatsAppStatus] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [localSetup, setLocalSetup] = useState(() => getLocalSetupFlags(brandId));

  useEffect(() => {
    let request;

    async function refresh(includeKnowledge, foreground = includeKnowledge) {
      if (teamMode && document.visibilityState !== "visible") return;
      if (!teamMode && request) return;
      request?.abort();
      const controller = teamMode ? startWorkspaceAccessCheck(() => {
        request = null;
        setAnalytics(null);
        setKnowledge(null);
        setError("Overview access could not be checked.");
        setLoading(false);
      }) : new AbortController();
      request = controller;
      if (foreground) {
        setLoading(true);
        setError("");
      }

      const readings = [api.getAnalytics(brandId, 30, controller.signal)];
      if (includeKnowledge) readings.push(api.getKnowledgeDocuments(brandId, controller.signal));
      const [analyticsReading, knowledgeReading] = await Promise.allSettled(readings);
      controller.finish?.();
      if (controller.signal.aborted) return;

      if (analyticsReading.status === "fulfilled") setAnalytics(analyticsReading.value);
      else if (teamMode) setAnalytics(null);
      if (knowledgeReading?.status === "fulfilled") setKnowledge(knowledgeReading.value);
      else if (teamMode && includeKnowledge) setKnowledge(null);

      if (foreground || teamMode) {
        const unavailable = [analyticsReading, knowledgeReading].find(reading =>
          reading?.status === "rejected" && (!teamMode || ![401, 403].includes(reading.reason?.status))
        );
        setError(unavailable ? unavailable.reason?.message || "Overview could not be loaded." : "");
      }
      setLoading(false);
      request = null;
    }

    function handleVisibilityChange() {
      if (teamMode) {
        request?.abort();
        setAnalytics(null);
        setKnowledge(null);
      }
      if (document.visibilityState === "visible") void refresh(teamMode);
    }

    function handleFocus() {
      if (!teamMode) void refresh(false);
    }

    setAnalytics(null);
    setKnowledge(null);
    void refresh(true);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);
    const timer = teamMode ? window.setInterval(() => void refresh(true, false), 30000) : null;
    return () => {
      request?.abort();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [brandId, teamMode]);

  useEffect(() => {
    let active = true;
    setInstagramStatus(null);
    api.getInstagramStatus(brandId).then(status => {
      if (active) setInstagramStatus(status);
    }).catch(() => {
      if (active) setInstagramStatus({ error: true });
    });
    return () => { active = false; };
  }, [brandId]);

  useEffect(() => {
    let active = true;
    setWhatsAppStatus(null);
    api.getWhatsAppStatus(brandId).then(status => {
      if (active) setWhatsAppStatus(status);
    }).catch(() => {
      if (active) setWhatsAppStatus({ error: true });
    });
    return () => { active = false; };
  }, [brandId]);

  useEffect(() => {
    setLocalSetup(getLocalSetupFlags(brandId));
  }, [brandId]);

  useEffect(() => {
    if (!teamMode) return;
    const controller = new AbortController();
    api.workspaceSetupProgress(brandId, controller.signal).then(({ flags }) => {
      if (!controller.signal.aborted) setServerSetup(flags);
    }).catch(() => {
      if (!controller.signal.aborted) setSetupError("Workspace setup progress could not be loaded.");
    });
    return () => controller.abort();
  }, [brandId, teamMode]);

  async function confirmSetup(flag) {
    setSetupBusy(true);
    setSetupError("");
    try {
      const { flags } = await api.confirmWorkspaceSetup(brandId, flag);
      setServerSetup(flags);
    } catch (failure) {
      setSetupError(failure.data?.error === "ai_reply_not_verified"
        ? "Run a successful Playground test before confirming."
        : "Setup could not be confirmed. Check your workspace access and prerequisites.");
    } finally {
      setSetupBusy(false);
    }
  }

  const brand = getBrand(brandId);
  const setupSteps = useMemo(() => {
    const completion = getSetupCompletion({
      knowledge,
      localSetup: teamMode
        ? { ...serverSetup, channels: Boolean(instagramStatus?.connected || whatsappStatus?.connected) }
        : localSetup
    });

    return [
      { id: "knowledge", completed: completion.knowledge, ...setupCopy.knowledge },
      { id: "channels", completed: completion.channels, ...setupCopy.channels },
      { id: "playground", completed: completion.playground, ...setupCopy.playground },
      { id: "install", completed: completion.install, ...setupCopy.install },
      { id: "live", completed: completion.live, ...setupCopy.live }
    ];
  }, [knowledge, localSetup, teamMode, serverSetup, instagramStatus, whatsappStatus]);

  const completedSteps = setupSteps.filter((step) => step.completed).length;
  const progress = Math.round((completedSteps / setupSteps.length) * 100);

  function openSetupStep(step) {
    if (teamMode) {
      onNavigate?.(step.page);
      return;
    }
    const nextSetup = { ...localSetup };
    if (step.id === "channels") nextSetup.channels = true;
    if (step.id === "playground") nextSetup.playground = true;
    if (step.id === "install") nextSetup.install = true;
    if (step.id === "live" && completedSteps >= 4) nextSetup.live = true;
    setLocalSetup(nextSetup);
    saveLocalSetupFlags(brandId, nextSetup);
    onNavigate?.(step.page);
  }

  return (
    <>
      <PageHeader
        eyebrow="Command center"
        title="Launch your AI support workspace"
        description="A guided setup hub for getting brand knowledge, commerce data, AI testing and widget installation ready for launch."
        brandId={brandId}
        onBrandChange={onBrandChange}
      />

      {workspaceRole === "owner" && billingTestAvailable() && <CreditOverviewWarning key={brandId} brandId={brandId} />}

      {loading ? <LoadingState label="Loading dashboard signals" /> : null}
      {error && !loading ? <ErrorState message={error} /> : null}

      {!loading && !error ? (
        (() => {
          const hasChats = Boolean(analytics?.totalConversations > 0);
          return (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <MetricCard
                icon={MessageSquare}
                label="Total chats"
                value={hasChats ? analytics.totalConversations : <EmptyMetricValue />}
                detail={hasChats ? "Last 30 days" : "Install widget to start seeing conversations"}
                tone="blue"
              />
              <MetricCard
                icon={Bot}
                label="Resolution rate"
                value={hasChats ? formatPercent(analytics.deflectionRate?.rate) : <EmptyMetricValue />}
                detail={hasChats ? "Handled without escalation" : "Install widget to start seeing conversations"}
                tone="green"
              />
              <MetricCard
                icon={AlertTriangle}
                label="Escalations"
                value={hasChats ? analytics.escalationRate?.escalatedCount ?? 0 : <EmptyMetricValue />}
                detail={hasChats ? `${formatPercent(analytics.escalationRate?.rate)} of conversations` : "Install widget to start seeing conversations"}
                tone="amber"
              />
              <MetricCard icon={Database} label="Knowledge docs" value={knowledge?.stats?.documentCount || 0} detail={`${knowledge?.stats?.chunkCount || 0} indexed chunks`} />
              <MetricCard
                icon={Clock3}
                label="Avg response time"
                value={hasChats && analytics.responseTimeStats?.sampleCount > 0 ? formatMs(analytics.responseTimeStats.medianMs) : <EmptyMetricValue />}
                detail={hasChats && analytics.responseTimeStats?.sampleCount > 0 ? `${analytics.responseTimeStats.sampleCount} samples (median)` : "Install widget to start seeing conversations"}
              />
            </div>
          );
        })()
      ) : null}

      <section className="mt-6">
        <div className="mb-3">
          <p className="text-sm font-semibold text-ink">Messaging channels</p>
          <p className="mt-1 text-xs text-muted">Connect social channels and manage customer messages from one place.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Card>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-slate-900 text-white"><Globe2 className="h-5 w-5" /></span>
                <div><p className="text-sm font-semibold text-ink">Website Widget</p><p className="mt-1 text-xs leading-5 text-muted">Install Teviq AI support on your website and customize its appearance.</p></div>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">Available</span>
            </div>
            <button type="button" onClick={() => onNavigate?.("widget-install")} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-ink hover:underline">Set up website widget <ArrowRight className="h-4 w-4" /></button>
          </Card>
          <Card>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-emerald-600 text-white"><MessageCircle className="h-5 w-5" /></span>
                <div><p className="text-sm font-semibold text-ink">WhatsApp</p><p className="mt-1 text-xs leading-5 text-muted">Connect a WhatsApp Business number and manage customer messages in the shared inbox.</p></div>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${whatsappStatus?.connected ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{whatsappStatus?.connected ? "Connected" : whatsappStatus?.error ? "Status unavailable" : "Not connected"}</span>
            </div>
            <button type="button" onClick={() => onNavigate?.(whatsappStatus?.connected ? "conversations" : "settings")} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-ink hover:underline">{whatsappStatus?.connected ? "Open WhatsApp inbox" : "Connect WhatsApp"} <ArrowRight className="h-4 w-4" /></button>
          </Card>
          <Card>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-fuchsia-600 text-white"><Instagram className="h-5 w-5" /></span>
                <div><p className="text-sm font-semibold text-ink">Instagram</p><p className="mt-1 text-xs leading-5 text-muted">Route Instagram DMs through Teviq Brain and reply from the shared inbox.</p></div>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${instagramStatus?.connected ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{instagramStatus?.connected ? "Connected" : instagramStatus?.error ? "Status unavailable" : "Not connected"}</span>
            </div>
            <button type="button" onClick={() => onNavigate?.("settings")} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-ink hover:underline">{instagramStatus?.connected ? "Manage Instagram" : "Connect Instagram"} <ArrowRight className="h-4 w-4" /></button>
          </Card>
        </div>
      </section>

      <div className="mt-6 grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <p className="text-sm font-semibold text-ink">Setup Progress</p>
              <p className="mt-1 text-sm text-muted">
                Complete these steps to make {brand.name} ready for a client demo or first launch.
              </p>
            </div>
            <span className="w-fit rounded-full bg-slate-950 px-3 py-1.5 text-xs font-bold text-white">
              {completedSteps}/{setupSteps.length} complete
            </span>
          </div>

          <div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-100">
            <motion.div
              className="h-full rounded-full bg-emerald-500"
              initial={{ width: 0 }}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>

          {teamMode && setupError && <p className="mt-3 text-sm text-rose-700 dark:text-rose-300" role="alert">{setupError}</p>}
          {teamMode && serverSetup && ["owner", "admin"].includes(workspaceRole) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {!serverSetup.playground && <button disabled={setupBusy} className="rounded-lg border border-line px-3 py-2 text-sm" onClick={() => void confirmSetup("playground")}>Confirm Playground test</button>}
              {workspaceRole === "owner" && !serverSetup.install && <button disabled={setupBusy} className="rounded-lg border border-line px-3 py-2 text-sm" onClick={() => void confirmSetup("install")}>Confirm widget installation</button>}
              {workspaceRole === "owner" && serverSetup.install && !serverSetup.live && setupSteps.slice(0, 4).every(step => step.completed) &&
                <button disabled={setupBusy} className="rounded-lg border border-line px-3 py-2 text-sm" onClick={() => void confirmSetup("live")}>Confirm storefront widget is live</button>}
            </div>
          )}
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {setupSteps.map((step, index) => (
              <SetupStepCard
                key={step.id}
                step={step}
                index={index}
                completed={step.completed}
                brandColor={brand.themeColor}
                onOpen={() => openSetupStep(step)}
              />
            ))}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">First-time user flow</p>
              <p className="mt-1 text-xs text-muted">Current workspace: {brand.name}</p>
            </div>
            <span
              className="grid h-10 w-10 place-items-center rounded-2xl text-white"
              style={{ background: brand.themeColor }}
            >
              <Rocket className="h-5 w-5" />
            </span>
          </div>
          <ol className="mt-5 space-y-4">
            {setupSteps.map((step, index) => (
              <li key={step.id} className="flex gap-3 text-sm text-slate-600">
                <span
                  className={`mt-0.5 grid h-6 w-6 flex-none place-items-center rounded-full text-[11px] font-black ${
                    step.completed ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {step.completed ? <Check className="h-3.5 w-3.5" /> : index + 1}
                </span>
                <span>
                  <span className="font-semibold text-ink">{step.title}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted">{step.detail}</span>
                </span>
              </li>
            ))}
          </ol>
          <button
            type="button"
            onClick={() => openSetupStep(setupSteps.find((step) => !step.completed) || setupSteps[4])}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-950/15"
          >
            Continue setup
            <ArrowRight className="h-4 w-4" />
          </button>
        </Card>
      </div>
    </>
  );
}
