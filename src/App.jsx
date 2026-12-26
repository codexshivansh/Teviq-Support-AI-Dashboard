import { rememberPurchase } from "./services/billingJourney";
import { AnimatePresence, motion } from "framer-motion";
import { lazy, Suspense, useEffect, useState } from "react";
import { Layout } from "./components/Layout";
import { DEFAULT_BRAND_ID, DEMO_BRAND_ID } from "./data/brands";
import { useBrands } from "./hooks/useBrands";
import { LoginPage } from "./components/LoginPage";
import { useTeviqAuth } from "./auth/AuthContext";
import { setAuthTokenGetter } from "./services/api";
import { platformInvitationPath, platformTeamAvailable, platformTeamPath, qaTrialDelegationPath, qaTrialDelegationAvailable } from "./lib/platformTeam";
import { workspaceActivityPath, workspaceInvitationPath, workspaceTeamAvailable } from "./lib/workspaceTeam";

rememberPurchase(window.location.search, sessionStorage);

const ONBOARDING_MINIMIZED_KEY = "teviq_onboarding_minimized";

function lazyNamed(factory, exportName) {
  return lazy(() => factory().then((module) => ({ default: module[exportName] })));
}

const Home = lazyNamed(() => import("./pages/Home"), "Home");
const Conversations = lazyNamed(() => import("./pages/Conversations"), "Conversations");
const KnowledgeBase = lazyNamed(() => import("./pages/KnowledgeBase"), "KnowledgeBase");
const Playground = lazyNamed(() => import("./pages/Playground"), "Playground");
const ShopifyStatus = lazyNamed(() => import("./pages/ShopifyStatus"), "ShopifyStatus");
const AnalyticsPreview = lazyNamed(() => import("./pages/AnalyticsPreview"), "AnalyticsPreview");
const WidgetInstall = lazyNamed(() => import("./pages/WidgetInstall"), "WidgetInstall");
const qaTrialBuild = import.meta.env.MODE === "billing-test" &&
  import.meta.env.VITE_QA_TRIAL_DELEGATION_STAGING_ENABLED === "true";
const QaTrialDelegation = qaTrialBuild
  ? lazyNamed(() => import("./pages/QaTrialDelegation"), "QaTrialDelegation")
  : null;
const PlatformTeam = lazyNamed(() => import("./pages/PlatformTeam"), "PlatformTeam");
const WorkspaceActivity = lazyNamed(() => import("./pages/WorkspaceActivity"), "WorkspaceActivity");
const WorkspaceInvitation = lazyNamed(() => import("./pages/WorkspaceInvitation"), "WorkspaceInvitation");
const Settings = lazyNamed(() => import("./pages/Settings"), "Settings");
const Onboarding = lazyNamed(() => import("./pages/Onboarding"), "Onboarding");

const Billing = lazyNamed(() => import("./pages/Billing"), "Billing");
const AdminBillingReview = lazyNamed(() => import("./pages/AdminBillingReview"), "AdminBillingReview");

const pages = {
  billing: import.meta.env.MODE !== "production" && import.meta.env.VITE_BILLING_TEST_ENABLED === "true" ? Billing : Home,
  "admin-billing": AdminBillingReview,
  home: Home,
  conversations: Conversations,
  knowledge: KnowledgeBase,
  playground: Playground,
  shopify: ShopifyStatus,
  analytics: AnalyticsPreview,
  "widget-install": WidgetInstall,
  settings: Settings
};

const pagePaths = {
  billing: "/billing",
  "admin-billing": "/admin/billing-review",
  home: "/",
  conversations: "/conversations",
  knowledge: "/knowledge",
  playground: "/playground",
  shopify: "/shopify",
  analytics: "/analytics",
  "widget-install": "/widget-install",
  "team-activity": workspaceActivityPath,
  settings: "/settings"
};

function pageFromPath(pathname) {
  const found = Object.entries(pagePaths).find(([, path]) => path === pathname);
  return found?.[0] || "home";
}

function getInitialBrandId() {
  try {
    return localStorage.getItem("teviq:selectedBrandId") || DEFAULT_BRAND_ID;
  } catch {
    return DEFAULT_BRAND_ID;
  }
}

function getBrandIdFromMetadata(metadata = {}, brands = []) {
  const candidates = [
    metadata.brandId,
    metadata.brand_id,
    metadata.workspaceBrandId,
    metadata.workspace_brand_id
  ];

  return candidates.find((candidate) => {
    if (typeof candidate !== "string") return false;
    if (brands.some((brand) => brand.id === candidate)) return true;
    return Boolean(metadata.brand_name) && /^[a-z0-9-]+$/.test(candidate);
  }) || "";
}

function BrandNotConfigured({ onSignOut, showTeamActivity }) {
  return (
    // Fixed light page background regardless of dashboard theme, so the
    // --color-* vars are pinned to light values here too (see the same
    // pattern/reasoning in OnboardingWizard.jsx's StepShell).
    <div
      className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top,_rgba(15,23,42,0.08),_transparent_34%),#f8fafc] px-4 text-ink"
      style={{
        "--color-ink": "15 23 42",
        "--color-muted": "100 116 139",
        "--color-line": "226 232 240",
        "--color-panel": "rgba(255, 255, 255, 0.78)",
        colorScheme: "light"
      }}
    >
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24 }}
        className="w-full max-w-lg rounded-[32px] border border-white/80 bg-white/82 p-8 text-center shadow-card backdrop-blur-2xl"
      >
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-slate-950 text-sm font-black text-white">
          T
        </div>
        <p className="mt-6 text-xs font-bold uppercase tracking-[0.18em] text-muted">Workspace setup required</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-ink">Brand not configured yet.</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-muted">
          Contact Teviq support to complete setup.
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="mt-7 inline-flex items-center justify-center rounded-2xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-slate-950/10"
        >
          Sign out
        </button>
          {showTeamActivity && <a className="ml-3 text-sm font-semibold text-ink underline" href={workspaceActivityPath}>Team activity</a>}
      </motion.div>
    </div>
  );
}

function WorkspaceLoading({ fullScreen = false }) {
  return (
    <div
      className={`${fullScreen ? "min-h-screen" : "min-h-[360px]"} grid place-items-center bg-slate-50/40 text-slate-500 dark:bg-slate-950/20 dark:text-slate-400`}
      role="status"
      aria-live="polite"
    >
      <div className="rounded-3xl border border-line bg-white px-5 py-4 text-sm font-semibold shadow-card dark:bg-slate-900 dark:text-slate-200">
        Loading secure workspace...
      </div>
    </div>
  );
}

export default function App() {
  const auth = useTeviqAuth();
  const qaTrialPage = qaTrialBuild && qaTrialDelegationAvailable() && window.location.pathname === qaTrialDelegationPath;
  const platformBillingPage = platformTeamAvailable() && window.location.pathname === pagePaths["admin-billing"];
  const platformInvitationPage = platformTeamAvailable() && window.location.pathname === platformInvitationPath;
  const platformPage = platformTeamAvailable() && (window.location.pathname === platformTeamPath || platformBillingPage || platformInvitationPage);
  const teamMode = workspaceTeamAvailable();
  const activityPage = teamMode && window.location.pathname === workspaceActivityPath;
  const { brands, loading: brandsLoading, error: brandsError } = useBrands(
    auth.isAuthenticated && !activityPage && !qaTrialPage && (!platformPage || (teamMode && !auth.isDemoSession && !platformInvitationPage)),
    { refreshMembership: true, accountId: auth.user?.id }
  );
  const [activePage, setActivePage] = useState(() => pageFromPath(window.location.pathname));
  const [brandId, setBrandId] = useState(getInitialBrandId);
  const [onboardingCompleteOverride, setOnboardingCompleteOverride] = useState(false);
  const [onboardingMinimized, setOnboardingMinimized] = useState(() => {
    try {
      return localStorage.getItem(ONBOARDING_MINIMIZED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const Page = pages[activePage] || Home;
  const user = auth.user;
  const publicMetadata = user?.publicMetadata || {};
  const isTeviqAdmin = !auth.isDemoSession && publicMetadata.role === "teviq_admin";
  const invitationPage = teamMode && window.location.pathname === workspaceInvitationPath;
  const canSelectWorkspace = teamMode ? brands.length > 1 : isTeviqAdmin || auth.isDemoSession;
  const onboardingComplete = publicMetadata.onboarding_complete === true || onboardingCompleteOverride;
  const shouldShowOnboarding = !auth.isDemoSession && !isTeviqAdmin && !onboardingComplete && !onboardingMinimized;
  const assignedBrandId = teamMode ? brands[0]?.id : getBrandIdFromMetadata(publicMetadata, brands);
  const hasAssignedBrand = Boolean(assignedBrandId);
  const storedBrandIsValid = brandsLoading ? true : brands.some((brand) => brand.id === brandId);
  const activeBrandId = teamMode
    ? brands.find((brand) => brand.id === brandId)?.id || assignedBrandId
    : canSelectWorkspace
      ? (storedBrandIsValid ? brandId : auth.isDemoSession ? DEMO_BRAND_ID : DEFAULT_BRAND_ID)
      : assignedBrandId;
  const workspaceRole = teamMode ? brands.find(brand => brand.id === activeBrandId)?.role : undefined;
  const canManageBilling = !teamMode || workspaceRole === "owner";
  const canManageSettings = !teamMode || ["owner", "admin"].includes(workspaceRole);
  const workspaceContextKey = teamMode
    ? JSON.stringify([user?.id, activeBrandId, workspaceRole])
    : "legacy";
  const handleBrandChange = canSelectWorkspace ? setBrandId : undefined;

  setAuthTokenGetter(auth.getAuthToken, {
    isDemoSession: () => auth.isDemoSession
  });

  useEffect(() => {
    setAuthTokenGetter(auth.getAuthToken, {
      isDemoSession: () => auth.isDemoSession
    });
  }, [auth]);

  useEffect(() => {
    if (platformPage || activityPage || qaTrialPage || !activeBrandId) return;
    try {
      localStorage.setItem("teviq:selectedBrandId", activeBrandId);
    } catch {
      // Local storage can be unavailable in restricted browsers; ignore for demo mode.
    }
  }, [activeBrandId, activityPage, platformPage, qaTrialPage]);

  useEffect(() => {
    if (platformPage || activityPage || qaTrialPage || !auth.isAuthenticated || (teamMode && brandsLoading)) return;
    if (brandId === activeBrandId) return;
    setBrandId(activeBrandId);
  }, [activeBrandId, activityPage, auth.isAuthenticated, brandId, brandsLoading, platformPage, qaTrialPage, teamMode]);

  useEffect(() => {
    const handlePopState = () => setActivePage(pageFromPath(window.location.pathname));
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  function navigate(pageId) {
    setOnboardingMinimized(() => {
      try {
        return localStorage.getItem(ONBOARDING_MINIMIZED_KEY) === "true";
      } catch {
        return false;
      }
    });
    setActivePage(pageId);
    const path = pagePaths[pageId] || "/";
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  }

  if (!auth.isLoaded) {
    return <WorkspaceLoading fullScreen />;
  }

  if (!auth.isAuthenticated) {
    return <LoginPage returnPath={qaTrialPage ? qaTrialDelegationPath : platformBillingPage ? pagePaths["admin-billing"] : platformInvitationPage ? platformInvitationPath : platformPage ? platformTeamPath : activityPage ? workspaceActivityPath : invitationPage ? workspaceInvitationPath : undefined} />;
  }

  if (qaTrialPage) {
    const signOut = () => auth.signOut({ redirectUrl: qaTrialDelegationPath });
    if (auth.isDemoSession) {
      return <main className="p-6">
        <p>A Clerk staging account is required.</p>
        <button type="button" onClick={signOut}>Sign out</button>
      </main>;
    }
    return <Suspense fallback={<WorkspaceLoading fullScreen />}>
      <QaTrialDelegation key={auth.user?.id} onSignOut={signOut} />
    </Suspense>;
  }

  if (platformInvitationPage) {
    return <Suspense fallback={<WorkspaceLoading fullScreen />}>
      <WorkspaceInvitation key={user?.id} platform onSignOut={() => auth.signOut({ redirectUrl: platformInvitationPath })} />
    </Suspense>;
  }

  if (platformPage) {
    return <Suspense fallback={<WorkspaceLoading fullScreen />}>
      <PlatformTeam
        key={user?.id}
        currentUserId={user?.id}
        customerWorkspaceAvailable={teamMode && !brandsLoading && brands.length > 0}
        onSignOut={() => auth.signOut({ redirectUrl: platformTeamPath })}
        billingReview={platformBillingPage ? <AdminBillingReview isTeviqAdmin /> : null}
      />
    </Suspense>;
  }

  if (activityPage) {
    return <Suspense fallback={<WorkspaceLoading fullScreen />}><WorkspaceActivity key={user?.id} /></Suspense>;
  }

  if (invitationPage) {
    return <Suspense fallback={<WorkspaceLoading fullScreen />}>
      <WorkspaceInvitation key={user?.id} onSignOut={() => auth.signOut({ redirectUrl: workspaceInvitationPath })} />
    </Suspense>;
  }

  if (teamMode && brandsLoading) return <WorkspaceLoading fullScreen />;
  if (teamMode && brandsError) {
    return <main className="grid min-h-screen place-items-center"><p role="alert">Workspace access could not be loaded. Refresh to try again.</p></main>;
  }

  if (shouldShowOnboarding && !(teamMode && hasAssignedBrand)) {
    return (
      <Suspense fallback={<WorkspaceLoading fullScreen />}>
        <Onboarding
          showRegionalPricingPreview={teamMode && import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED === "true"}
          metadata={publicMetadata}
          refreshUser={auth.refreshUser}
          onNavigate={navigate}
          onComplete={() => {
            setOnboardingCompleteOverride(true);
            setOnboardingMinimized(false);
            navigate(rememberPurchase(window.location.search, sessionStorage) ? "billing" : "home");
          }}
        />
      </Suspense>
    );
  }

  if (!canSelectWorkspace && !auth.isDemoSession && !hasAssignedBrand) {
    return <BrandNotConfigured onSignOut={auth.signOut} showTeamActivity={teamMode} />;
  }

  return (
    <Layout canManageSettings={canManageSettings} key={workspaceContextKey} workspaceMemberships={teamMode ? brands : undefined} canManageBilling={canManageBilling} activePage={activePage} onNavigate={navigate} brandId={activeBrandId} onBrandChange={handleBrandChange} isTeviqAdmin={isTeviqAdmin}>
      <AnimatePresence mode="wait">
        <motion.div
          key={activePage}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
          className={activePage === "conversations" ? "xl:h-full xl:min-h-0" : ""}
        >
          <Suspense fallback={<WorkspaceLoading />}>
            {activePage === "billing" && !canManageBilling ? (
              <section className="rounded-2xl border border-line p-6">
                <h1 className="text-xl font-semibold">Plans &amp; payment</h1>
                <p className="mt-2 text-sm text-muted">The workspace owner manages billing.</p>
              </section>
            ) : activePage === "settings" && !canManageSettings ? (
              <section className="rounded-2xl border border-line p-6">
                <h1 className="text-xl font-semibold">Settings</h1>
                <p className="mt-2 text-sm text-muted">Workspace owners and admins manage settings.</p>
              </section>
            ) : <Page workspaceRole={workspaceRole} brandId={activeBrandId} onBrandChange={handleBrandChange} onNavigate={navigate} isTeviqAdmin={isTeviqAdmin} />}
          </Suspense>
        </motion.div>
      </AnimatePresence>
    </Layout>
  );
}
