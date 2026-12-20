import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const productionOrigins = new Set([
  "https://teviq.in",
  "https://www.teviq.in",
  "https://dashboard.teviq.in",
  "https://teviq-support-ai-dashboard-ph9p.vercel.app",
  "https://teviq-support-ai-backend.onrender.com"
]);

function httpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.search && !url.hash && url.pathname === "/" ? url.origin : null;
  } catch { return null; }
}

export default defineConfig(({ mode }) => {
  if (mode === "billing-test") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    const api = env.VITE_API_BASE_URL;
    const widget = env.VITE_WIDGET_URL;
    const testSite = env.VITE_TEST_SITE_URL;
    const testDashboard = env.VITE_TEST_DASHBOARD_URL;
    const apiOrigin = httpsOrigin(api);
    const testSiteOrigin = httpsOrigin(testSite);
    const testDashboardOrigin = httpsOrigin(testDashboard);
    const widgetConfigured = testSiteOrigin && ['v1.4.0', 'v1.4.1']
      .some(version => widget === `${testSiteOrigin}/widget-${version}.js`);
    if (env.VITE_BILLING_TEST_ENABLED !== "true" || env.VITE_ENABLE_DEMO_LOGIN === "true" || !apiOrigin || !testDashboardOrigin ||
        !widgetConfigured ||
        new Set([apiOrigin, testSiteOrigin, testDashboardOrigin]).size !== 3 ||
        !/^pk_test_[A-Za-z0-9]+$/.test(env.VITE_CLERK_PUBLISHABLE_KEY || "") ||
        [apiOrigin, testSiteOrigin, testDashboardOrigin].some(origin => productionOrigins.has(origin))) {
      throw new Error("Billing test build requires distinct isolated HTTPS API, dashboard and widget/site URLs, a test Clerk publishable key and the test flag with demo login disabled.");
    }
  }
  return { plugins: [react()] };
});
