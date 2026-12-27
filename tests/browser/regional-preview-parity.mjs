// Run against local, dependency-installed staging worktrees.
// TEVIQ_BACKEND_WORKTREE=... TEVIQ_SITE_WORKTREE=... node --test tests/browser/regional-preview-parity.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const priceLabels = ["₹999", "₹199", "$19.99", "$3.99"];
const previewPath = "/api/checkout-plans?offer=regional-credit-preview-v1";

async function openFrontend(t, root, extraEnv) {
  const strings = Object.fromEntries(Object.entries(extraEnv)
    .map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)]));
  const server = await createServer({
    root, mode: "billing-test", configFile: false, logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    plugins: [react()],
    define: {
      ...strings,
      "import.meta.env.VITE_BILLING_TEST_ENABLED": '"true"',
      "import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED": '"true"',
      "import.meta.env.VITE_API_BASE_URL": "window.location.origin",
      "import.meta.env.VITE_TEST_DASHBOARD_URL": "window.location.origin",
      "import.meta.env.VITE_TEST_SITE_URL": "window.location.origin"
    }
  });
  t.after(() => server.close());
  await server.listen();
  return server.resolvedUrls.local[0];
}

test("the owner Dashboard and Brain use the same regional catalog and the protected Website fails closed", { timeout: 30000 }, async t => {
  const { TEVIQ_BACKEND_WORKTREE: backendRoot, TEVIQ_SITE_WORKTREE: siteRoot } = process.env;
  assert.ok(backendRoot && siteRoot, "Supply both local staging worktree paths");
  const require = createRequire(resolve(backendRoot, "package.json"));
  const express = require("express");
  const { createCheckoutRouter } = require("./routes/checkout.routes");
  const { resolveStructuredFaq } = require("./services/structuredFaqResolver.service");
  const stagingDb = "https://eqhuiejxacgjmgrbubgw.supabase.co";
  const stage = {
    NODE_ENV: "staging", SUPABASE_URL: stagingDb, ISOLATED_TEST_SUPABASE_URL: stagingDb,
    PRODUCTION_SUPABASE_URL: "https://production-fixture.supabase.co",
    CREDIT_BILLING_OFFER_TEST_ENABLED: "true", REGIONAL_CREDIT_OFFER_PREVIEW_TEST_ENABLED: "true"
  };
  const before = Object.fromEntries(Object.keys(stage).map(key => [key, process.env[key]]));
  Object.assign(process.env, stage);
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const app = express();
  const forbidden = () => assert.fail("The regional preview must not access checkout, the database or Razorpay");
  app.use("/api", createCheckoutRouter({ getDb: forbidden, getGateway: forbidden, authenticate: forbidden }));
  const backend = app.listen(0, "127.0.0.1");
  t.after(() => backend.close());
  await new Promise(resolve => backend.once("listening", resolve));
  const backendUrl = `http://127.0.0.1:${backend.address().port}${previewPath}`;
  const catalogResponse = await fetch(backendUrl);
  assert.equal(catalogResponse.status, 200);
  assert.equal(catalogResponse.headers.get("cache-control"), "no-store");
  const catalog = await catalogResponse.json();
  assert.equal(catalog.checkoutAvailable, false);
  assert.deepEqual(catalog.offers.map(({ currency, amountMinor, monthlyCredits, recharge }) =>
    [currency, amountMinor, monthlyCredits, recharge.amountMinor]), [
    ["INR", 99900, 1000, 19900], ["USD", 1999, 1000, 399]
  ]);

  const faq = await resolveStructuredFaq({ brandId: "teviq", message: "What is the regional credit pricing?", env: stage });
  for (const amount of priceLabels) assert.ok(faq.answer.includes(amount));
  assert.match(faq.answer, /checkout and recharge are unavailable/);
  assert.match(faq.answer, /66[–-]72 hours/);
  assert.match(faq.answer, /first debit[^.]*72 hours after setup/i);

  const [siteOrigin, dashboardOrigin] = await Promise.all([
    openFrontend(t, resolve(siteRoot), { VITE_CREDIT_PRICING_TEST_ENABLED: "true" }),
    openFrontend(t, process.cwd(), { VITE_WORKSPACE_TEAM_STAGING_ENABLED: "true" })
  ]);
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 320, height: 900 } });
  const origins = new Set([new URL(siteOrigin).origin, new URL(dashboardOrigin).origin]);
  const catalogReaders = new Set();
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (!origins.has(url.origin)) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    assert.equal(route.request().method(), "GET");
    if (url.pathname + url.search === previewPath) {
      catalogReaders.add(url.origin);
      return route.fulfill({ response: await context.request.get(backendUrl) });
    }
    if (url.pathname.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (url.pathname === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (url.pathname.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    return route.fulfill({ status: 404 });
  });

  const [site, dashboard] = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all([
    site.goto(new URL("/pricing", siteOrigin).href),
    dashboard.goto(new URL("/tests/fixtures/billing-owner-access.html", dashboardOrigin).href)
  ]);
  const sitePricing = site.locator("#pricing");
  const ownerPricing = dashboard.getByRole("region", { name: "Regional credit pricing preview" });
  for (const amount of priceLabels) {
    await ownerPricing.getByText(amount, { exact: false }).first().waitFor({ timeout: 8000 });
  }
  const copy = await ownerPricing.innerText();
  assert.match(copy, /Website[\s\S]*WhatsApp[\s\S]*Instagram/);
  assert.match(copy, /checkout.*unavailable/i);
  assert.equal(await ownerPricing.getByRole("button").count(), 0);
  assert.equal(await ownerPricing.locator("a[href*='checkout'], a[href*='/billing']").count(), 0);
  assert.equal(await dashboard.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const indiaCard = ownerPricing.getByRole("article").filter({
    has: dashboard.getByRole("heading", { name: "India", exact: true })
  });
  const usdCard = ownerPricing.getByRole("article").filter({
    has: dashboard.getByRole("heading", { name: "Supported international markets", exact: true })
  });
  assert.match(await indiaCard.innerText(), /6 hours.*66–72 hours.*72 hours after setup/);
  assert.match(await usdCard.innerText(), /6 hours.*72 hours.*78 hours after setup/);
  // The protected Website Preview still requires historical aggregate trial terms.
  // It must hide prices when it cannot interpret the current regional response.
  await sitePricing.getByText("Regional pricing is temporarily unavailable.").waitFor({ timeout: 8000 });
  for (const amount of priceLabels) {
    assert.equal(await sitePricing.getByText(amount, { exact: false }).count(), 0);
  }
  assert.deepEqual(catalogReaders, origins, "Both consumers must read the same real staging preview response");

  process.env.REGIONAL_CREDIT_OFFER_PREVIEW_TEST_ENABLED = "false";
  await Promise.all([site.reload(), dashboard.reload()]);
  await sitePricing.getByText("Regional pricing is temporarily unavailable.").waitFor({ timeout: 8000 });
  await ownerPricing.getByText("Regional pricing is currently unavailable.").waitFor({ timeout: 8000 });
  for (const pricing of [sitePricing, ownerPricing]) {
    for (const amount of priceLabels) assert.equal(await pricing.getByText(amount, { exact: false }).count(), 0);
  }
});
