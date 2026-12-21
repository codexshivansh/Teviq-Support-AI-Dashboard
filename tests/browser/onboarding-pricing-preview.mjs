import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("unassigned staging onboarding compares public regional prices and continues when denied", { timeout: 120000 }, async t => {
  const server = await createServer({
    mode: "billing-test",
    configFile: false,
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: {
      "import.meta.env.VITE_API_BASE_URL": "window.location.origin",
      "import.meta.env.VITE_TEST_DASHBOARD_URL": "window.location.origin",
      "import.meta.env.VITE_BILLING_TEST_ENABLED": '"true"',
      "import.meta.env.VITE_WORKSPACE_TEAM_STAGING_ENABLED": '"true"',
      "import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED": '"true"'
    },
    plugins: [react(), {
      name: "onboarding-session-fixture",
      enforce: "pre",
      resolveId(source) {
        return /\/AuthContext(?:\.jsx)?$/.test(source) ? "\0onboarding-fixture-auth" : null;
      },
      load(id) {
        if (id !== "\0onboarding-fixture-auth") return null;
        return `
          const user = { id: "user_OnboardingFixture", publicMetadata: {} };
          export const useTeviqAuth = () => ({
            isLoaded: true, isAuthenticated: true, isDemoSession: false, user,
            getAuthToken: async () => "fixture", refreshUser: async () => {}
          });
        `;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const address = new URL("/tests/fixtures/onboarding-pricing-preview.html?country=US&currency=USD", server.resolvedUrls.local[0]);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
  const channels = ["widget", "whatsapp", "instagram"];
  const catalog = {
    preview: "regional-credit-preview-v1", checkoutAvailable: false,
    trial: { requiresAutopay: true, accessHours: 72, authorizationWindowHours: 6, firstChargeAfterSetupHours: 78 },
    offers: [
      { market: "india", currency: "INR", version: "credit-subscription-inr-v2", interval: "month",
        amountMinor: 99900, monthlyCredits: 1000, channels,
        recharge: { version: "credit-recharge-inr-v2", amountMinor: 20000, priceQuantity: 1000 } },
      { market: "international", currency: "USD", version: "credit-subscription-usd-v1", interval: "month",
        amountMinor: 1999, monthlyCredits: 1000, channels,
        recharge: { version: "credit-recharge-usd-v1", amountMinor: 399, priceQuantity: 1000 } }
    ]
  };
  const setupRequests = [];
  let previewReads = 0;
  let allowPreview = true;
  await page.route(url => url.origin !== address.origin, route => route.abort());
  await page.route("**/api/**", route => {
    const req = route.request();
    const request = new URL(req.url());
    if (request.origin !== address.origin) return route.abort();
    if (request.pathname === "/api/workspace-team") return route.fulfill({ json: { workspaces: [] } });
    if (request.pathname === "/api/checkout-plans") {
      previewReads++;
      assert.equal(req.method(), "GET");
      assert.equal(req.headers().authorization, undefined);
      assert.equal(request.search, "?offer=regional-credit-preview-v1");
      return allowPreview ? route.fulfill({ json: catalog }) : route.fulfill({ status: 503 });
    }
    if (request.pathname === "/api/onboarding/brand-setup") {
      assert.equal(req.method(), "POST");
      setupRequests.push(req.postDataJSON());
      return route.fulfill({ json: { publicMetadata: { brandId: "fixture" } } });
    }
    assert.ok(!/\/(?:billing|subscriptions|checkout|wallet)(?:\/|$)/.test(request.pathname), request.pathname);
    return route.fulfill({ status: 404 });
  });

  function open(reload = false) {
    const options = { waitUntil: "commit", timeout: 30000 };
    return reload ? page.reload(options) : page.goto(address.href, options);
  }
  const setup = page.getByRole("heading", { name: "Set up your brand" });
  const panel = page.getByRole("region", { name: "Regional credit pricing preview" });
  await open();
  await setup.waitFor();
  for (const price of ["₹999", "₹200", "$19.99", "$3.99"]) await panel.getByText(price, { exact: false }).waitFor();
  await panel.getByText("Regional checkout and recharge are unavailable in this preview.").waitFor();
  assert.equal(await panel.locator("button, a, input, select").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  allowPreview = false;
  await open(true);
  await panel.getByText("Regional pricing is currently unavailable.").waitFor();
  assert.equal(await panel.getByText("$19.99", { exact: false }).count(), 0);
  await page.getByRole("textbox", { name: "Brand name" }).fill("Fixture Brand");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("heading", { name: "Connect Shopify" }).waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(previewReads, 2);
  assert.deepEqual(setupRequests, [{
    brandName: "Fixture Brand", brandCategory: "Fashion", supportLanguage: "Hinglish", escalationWhatsapp: ""
  }]);
});
