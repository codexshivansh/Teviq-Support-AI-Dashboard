import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

async function openFixture(t, { regionalPreview = false, regionalConsent = false, regionalPaidHistory = false, regionalPaidCaps = false, regionalPrepaidBalance = false, regionalWebsiteUsage = false } = {}) {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: {
      "import.meta.env.VITE_API_BASE_URL": "window.location.origin",
      "import.meta.env.VITE_REGIONAL_CREDIT_PRICING_TEST_ENABLED": JSON.stringify(String(regionalPreview)),
      "import.meta.env.VITE_REGIONAL_MANDATE_CONSENT_TEST_ENABLED": JSON.stringify(String(regionalConsent)),
      "import.meta.env.VITE_REGIONAL_PAID_CAP_SETTINGS_TEST_ENABLED": JSON.stringify(String(regionalPaidCaps)),
      "import.meta.env.VITE_REGIONAL_PAID_HISTORY_TEST_ENABLED": JSON.stringify(String(regionalPaidHistory)),
      "import.meta.env.VITE_REGIONAL_PREPAID_BALANCE_TEST_ENABLED": JSON.stringify(String(regionalPrepaidBalance)),
      "import.meta.env.VITE_REGIONAL_WEBSITE_USAGE_TEST_ENABLED": JSON.stringify(String(regionalWebsiteUsage)),
    },
    plugins: [{
      name: "billing-owner-access-fixture",
      enforce: "pre",
      resolveId(source) {
        if (source === "../lib/workspaceTeam") return "\0fixture-billing-team";
        if (source === "../lib/billingTest") return "\0fixture-billing-test";
        return null;
      },
      load(id) {
        if (id === "\0fixture-billing-team") return "export const workspaceTeamAvailable = () => true;";
        if (id === "\0fixture-billing-test") return "export const billingTestAvailable = () => true;";
        return null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install();
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setBillingVisibility = value => {
      visibility = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  return { page, url: new URL("/tests/fixtures/billing-owner-access.html", server.resolvedUrls.local[0]).href };
}

const plan = { id: "starter-test-v1", name: "Starter", amount_paise: 99900, features: ["widget"] };
const starter = { plans: [plan], consentVersion: "trial-test-v1" };

test("a denied credit usage read revokes Billing before an older owner probe can confirm", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const planId = "credit-subscription-inr-v1";
  const paidUntil = new Date(Date.now() + 86400000).toISOString();
  let checks = 0;
  let usageStatus = 200;
  let balanceStatus = 200;
  let balance = "750.501";

  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/owner-access")) {
      if (++checks === 2) {
        started.resolve();
        await release.promise;
      }
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: {
      subscription: { id: "fixture-subscription", planId, amount: 99900, status: "active", paidUntil }
    } });
    if (path.endsWith("/plans")) return route.fulfill({ json: { ...starter, plans: [{ ...plan, id: planId }] } });
    if (path.endsWith("/credit-balance")) return balanceStatus === 200
      ? route.fulfill({ json: { balance: {
        mode: "paid", totalAvailableCredits: balance, reservedCredits: "0",
        purchasedCredits: { available: balance, onHold: "0", retained: "0" }
      } } }) : route.fulfill({ status: balanceStatus });
    if (path.endsWith("/credit-usage")) return usageStatus === 200
      ? route.fulfill({ json: { usage: { consumedCredits: "0", completedRequests: 0, pendingRequests: 0,
        channels: { website: "0", whatsapp: "0", instagram: "0" }, daily: [] } } })
      : route.fulfill({ status: usageStatus });
    return route.fulfill({ status: 404 });
  });

  await page.goto(url);
  const panel = page.getByRole("region", { name: "AI credit balance", exact: true });
  const original = panel.getByText("750.501", { exact: true }).first();
  await original.waitFor();
  const dateRange = panel.getByRole("combobox", { name: "Usage range" });
  usageStatus = 503;
  await dateRange.selectOption("7");
  await panel.getByRole("alert").filter({ hasText: "Could not load credit usage." }).waitFor();
  assert.equal(await original.isVisible(), true);

  try {
    await page.clock.fastForward(30001);
    await started.promise;
    usageStatus = 403;
    await dateRange.selectOption("90");
    await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
    assert.equal(await panel.count(), 0);
  } finally {
    release.resolve();
  }
  await page.clock.runFor(100);
  assert.equal(await panel.count(), 0);
  assert.equal(checks, 2);

  usageStatus = 200;
  balance = "125.75";
  await page.getByRole("button", { name: "Check billing access again" }).click();
  await panel.getByText("125.75", { exact: true }).first().waitFor();
  assert.equal(await original.count(), 0);
  assert.equal(checks, 3);

  balanceStatus = 401;
  await panel.getByRole("button", { name: "Refresh credits" }).click();
  await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(checks, 3);
});

test("a pending credit recharge resumes and verifies only its exact order after a stalled read", { timeout: 25000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.addInitScript(() => {
    window.Razorpay = class {
      constructor(options) { window.rechargeCheckout = options; }
      open() { window.rechargeOpens = (window.rechargeOpens || 0) + 1; }
    };
  });
  const order = {
    id: "22c5d9b1-8ebb-4a60-b839-27d8d2caeedf", status: "order_created", orderId: "order_FixtureCredits",
    credits: 500, priceVersion: "credit-recharge-inr-test-v1", netPaise: 9950, taxPaise: 1791, totalPaise: 11741, currency: "INR"
  };
  const until = new Date(Date.now() + 86400000).toISOString();
  const creditPlan = { ...plan, id: "credit-subscription-inr-v1", name: "Teviq", monthlyCredits: 1000 };
  let checkoutReady = true;
  let paid = false;
  let reviews = 0;
  let checks = 0;
  const statusStarted = Promise.withResolvers();
  const lateStatus = Promise.withResolvers();
  const mutations = [];
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") mutations.push(path);
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path.endsWith("/plans")) return route.fulfill({ json: { ...starter, plans: [creditPlan] } });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: {
      subscription: { id: "credit-fixture", planId: creditPlan.id, amount: 99900, status: "active",
        accessStartedAt: until, paidUntil: until },
      trialEligibility: "used"
    } });
    if (path.endsWith("/credit-balance")) return route.fulfill({ json: { balance: {
      mode: "paid", totalAvailableCredits: paid ? "500" : "0", paidThrough: until, reservedCredits: "0",
      purchasedCredits: { available: paid ? "500" : "0", reserved: "0", retained: "0", onHold: "0" },
      manualRechargeAvailable: true, pendingRechargeId: paid ? null : order.id
    } } });
    if (path.endsWith("/credit-recharges/" + order.id + "/checkout")) {
      assert.equal(route.request().headers().authorization, "Bearer fixture-billing-owner");
      reviews++;
      if (!checkoutReady) return route.fulfill({ status: 409 });
      return route.fulfill({ json: { keyId: "rzp_test_Fixture", recharge: order } });
    }
    if (path.endsWith("/recharges/" + order.id)) {
      checks++;
      if (checks === 1) {
        statusStarted.resolve();
        await lateStatus.promise;
        return route.fulfill({ json: { recharge: { ...order, status: "paid" } } });
      }
      if (checks === 2) return route.fulfill({ json: { recharge: { ...order, id: "another-order", status: "paid" } } });
      if (checks === 3) return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
      paid = true;
      return route.fulfill({ json: { recharge: { ...order, status: "paid" } } });
    }
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    return route.fulfill({ status: 404 });
  });

  await page.goto(url);
  const section = page.getByRole("region", { name: "Recharge credits", exact: true });
  const review = section.getByRole("button", { name: "Review pending recharge" });
  const resume = section.getByRole("button", { name: "Resume Razorpay test checkout" });
  await review.click();
  await section.getByText("₹117.41 total", { exact: true }).waitFor();
  await section.getByText("About 50–100 conversations", { exact: false }).waitFor();
  await resume.click();
  await page.waitForFunction(() => window.rechargeOpens === 1);
  assert.equal(await page.evaluate(() => window.rechargeCheckout.order_id), order.orderId);
  await page.evaluate(() => window.rechargeCheckout.modal.ondismiss());
  await section.getByRole("status").getByText(/Checkout closed/).waitFor();

  await page.reload();
  await review.click();
  await resume.waitFor();
  checkoutReady = false;
  await resume.click();
  await section.getByRole("status").getByText(/Checkout is unavailable/).waitFor();
  assert.equal(await page.evaluate(() => window.rechargeOpens), undefined);
  assert.equal(await resume.count(), 0);

  checkoutReady = true;
  await review.click();
  await resume.click();
  await page.waitForFunction(() => window.rechargeOpens === 1);
  assert.equal(await page.evaluate(() => window.rechargeCheckout.order_id), order.orderId);
  await page.evaluate(() => window.rechargeCheckout.handler());
  const checkStatus = section.getByRole("button", { name: "Check payment status" });
  try {
    await statusStarted.promise;
    await section.getByRole("status").getByText("Verifying payment…").waitFor();
    assert.equal(await checkStatus.isEnabled(), false);
    await page.clock.fastForward(10001);
    await section.getByRole("status").getByText("Payment verification is still pending. Check again before paying.").waitFor();
  } finally {
    lateStatus.resolve();
  }
  await checkStatus.click();
  await section.getByRole("status").getByText("Could not verify this recharge. Check its status again before paying.").waitFor();
  assert.equal(await section.getByRole("button", { name: "Choose credits" }).count(), 0);
  await checkStatus.click();
  await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await section.count(), 0);
  await page.getByRole("button", { name: "Check billing access again" }).click();
  await checkStatus.click();
  await section.getByRole("status").getByText("Payment verified. Recharge recorded.").waitFor();
  await section.getByRole("button", { name: "Choose credits" }).waitFor();
  assert.equal(reviews, 6);
  assert.equal(checks, 4);
  assert.equal(await page.evaluate(() => window.rechargeOpens), 1);
  assert.deepEqual(mutations, []);
});

test("Overview exposes credit warnings to the current owner and opens the recharge section", { timeout: 25000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.setViewportSize({ width: 320, height: 740 });
  let reads = 0;
  let allowed = true;
  let reserved = "0";
  let available = "24.001";
  let pendingRechargeId;
  const until = new Date(Date.now() + 86400000).toISOString();
  const accessStartedAt = new Date(Date.now() - 86400000).toISOString();
  const creditPlan = { ...plan, id: "credit-subscription-inr-v1", name: "Teviq", monthlyCredits: 1000 };
  await page.route(new URL("/billing", url).href, async route => {
    const fixture = await route.fetch({ url });
    return route.fulfill({ response: fixture });
  });
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    assert.equal(route.request().method(), "GET");
    if (path.endsWith("/credit-balance")) {
      assert.equal(path, "/api/wallet/fixture/credit-balance");
      assert.equal(route.request().headers().authorization, "Bearer fixture-billing-owner");
      reads += 1;
      if (!allowed) return route.fulfill({ status: 403 });
      return route.fulfill({ json: { balance: {
        mode: "paid", totalAvailableCredits: available, paidThrough: until, reservedCredits: reserved,
        includedCredits: { used: "1000", available: "0", reserved: "0", allowance: "1000", purchasedUsed: "0" },
        purchasedCredits: { available, reserved, onHold: "0", retained: "0" },
        manualRechargeAvailable: true, paymentReview: false, pendingRechargeId
      } } });
    }
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path.endsWith("/credit-usage")) return route.fulfill({ json: { usage: {
      consumedCredits: "0", completedRequests: 0, pendingRequests: 0,
      channels: { website: "0", whatsapp: "0", instagram: "0" }, daily: [],
      conversations: { ai: 0, human: 0, aiReplies: 0, humanReplies: 0, playgroundCredits: "0", otherCredits: "0" }
    } } });
    if (path.endsWith("/plans")) return route.fulfill({ json: { ...starter, plans: [creditPlan] } });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: {
      subscription: { id: "credit-fixture", planId: creditPlan.id, amount: 99900, status: "active", paidUntil: until,
        accessStartedAt, cancelled: false, cancelRequested: false },
      trialEligibility: "used"
    } });
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    if (path.endsWith("/credit-history")) return route.fulfill({ json: { entries: [], next: null } });
    return route.fulfill({ status: 404 });
  });

  await page.goto(url + "?view=overview");
  const warning = page.getByRole("complementary", { name: "AI credit status" });
  await warning.getByText("24.001 credits are available for AI requests.").waitFor();
  assert.equal(await warning.getByRole("link", { name: "Recharge credits" }).getAttribute("href"), "/billing#credit-recharge");
  assert.ok(await warning.evaluate(node => node.scrollWidth <= node.clientWidth));
  available = "0";
  reserved = "2.001";
  await page.clock.runFor(61000);
  await warning.getByText("Credits are reserved", { exact: true }).waitFor();
  assert.equal(await warning.getByText("AI credits exhausted", { exact: true }).count(), 0);
  reserved = "0";
  pendingRechargeId = "recharge-pending";
  await page.clock.runFor(61000);
  await warning.getByRole("link", { name: "Check recharge payment" }).waitFor();
  await warning.getByText("AI credits exhausted", { exact: true }).waitFor();
  allowed = false;
  await page.evaluate(() => window.setBillingVisibility("hidden"));
  await warning.waitFor({ state: "hidden" });
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/credit-balance") && response.status() === 403),
    page.evaluate(() => window.setBillingVisibility("visible"))
  ]);
  assert.equal(await warning.count(), 0);
  const readsAtDenial = reads;
  await page.goto(url + "?view=overview&role=admin");
  await page.getByRole("heading", { name: "Launch your AI support workspace" }).waitFor();
  assert.equal(reads, readsAtDenial);
  assert.equal(await warning.count(), 0);

  allowed = true;
  pendingRechargeId = undefined;
  await page.goto(url + "?view=overview");
  await warning.getByRole("link", { name: "Recharge credits" }).click();
  await page.waitForURL("**/billing#credit-recharge");
  const recharge = page.getByRole("heading", { name: "Recharge credits", exact: true });
  await recharge.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "credit-recharge-heading");
  await page.getByRole("button", { name: "Choose credits", exact: true }).waitFor();
});

test("Overview shows exact credits and reconciled activity, and clears them after access changes", { timeout: 30000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.setViewportSize({ width: 320, height: 740 });
  let balanceStatus = 200;
  let usageStatus = 503;
  let usageReads = 0;
  let scheduleStatus = 200;
  let scheduleReads = 0;
  let mode = "paid";
  const boundary = new Date(Date.now() + 86400000).toISOString();
  let nextDebit = { kind: "renewal", at: boundary };
  await page.route("**/api/**", route => {
    const request = route.request();
    const api = new URL(request.url());
    assert.equal(request.method(), "GET");
    if (api.pathname === "/api/wallet/fixture/credit-balance") {
      if (balanceStatus !== 200) return route.fulfill({ status: balanceStatus });
      return route.fulfill({ json: { balance: {
        mode, totalAvailableCredits: mode === "grace" ? "50.502" : "750.501",
        includedCredits: mode === "paid"
          ? { used: "250.25", available: "699.999", allowance: "1000", purchasedUsed: "5.125", reserved: "49.751" } : null,
        purchasedCredits: { available: "50.502", reserved: "0", retained: "0" },
        reservedCredits: mode === "paid" ? "49.751" : "0",
        paidThrough: mode === "paid" ? boundary : new Date(Date.now() - 86400000).toISOString(),
        graceEndsAt: mode === "grace" ? boundary : null,
        manualRechargeAvailable: true
      } } });
    }
    if (api.pathname === "/api/wallet/fixture/credit-usage") {
      assert.equal(request.headers().authorization, "Bearer fixture-billing-owner");
      assert.equal((Date.parse(api.searchParams.get("to")) - Date.parse(api.searchParams.get("from"))) / 86400000, 29);
      usageReads += 1;
      if (usageStatus !== 200) return route.fulfill({ status: usageStatus });
      return route.fulfill({ json: { usage: { conversations: {
        ai: 12, human: 4, aiReplies: 28, humanReplies: 9, averageCredits: "7.5"
      } } } });
    }
    if (api.pathname === "/api/wallet/fixture/credit-debit-schedule") {
      assert.equal(request.headers().authorization, "Bearer fixture-billing-owner");
      scheduleReads += 1;
      if (scheduleStatus !== 200) return route.fulfill({ status: scheduleStatus });
      return route.fulfill({ json: { nextDebit } });
    }
    return route.fulfill({ status: 404 });
  });

  await page.goto(url + "?view=overview");
  const overview = page.getByRole("region", { name: "AI credit overview" });
  await overview.getByText("750.501", { exact: true }).waitFor();
  await overview.getByText("255.375 credits used in this period", { exact: true }).waitFor();
  await overview.getByText("250.25 of 1,000 included credits used · 25.02%", { exact: true }).waitFor();
  await overview.getByText(/About 75–150 conversations/).waitFor();
  await overview.getByText("Recent conversation activity is unavailable.", { exact: true }).waitFor();
  assert.equal(await overview.getByRole("progressbar", { name: "Included credits used" }).getAttribute("value"), "25.02");
  assert.ok(await overview.evaluate(node => node.scrollWidth <= node.clientWidth));
  assert.equal(await overview.getByRole("link", { name: "Recharge credits" }).getAttribute("href"), "/billing#credit-recharge");
  assert.equal(scheduleReads, 0);
  await overview.getByRole("button", { name: "Check next debit" }).click();
  const renewal = overview.getByRole("status").filter({ hasText: "Next scheduled renewal" });
  await renewal.waitFor();
  assert.equal(await renewal.locator("time").getAttribute("datetime"), boundary);
  assert.equal(scheduleReads, 1);
  scheduleStatus = 503;
  await overview.getByRole("button", { name: "Refresh next debit" }).click();
  await overview.getByRole("alert").getByText("Could not verify the next debit. Try again.").waitFor();
  assert.equal(await renewal.count(), 0);
  scheduleStatus = 200;
  nextDebit = { kind: "renewal", at: new Date(Date.now() - 1000).toISOString() };
  await overview.getByRole("button", { name: "Refresh next debit" }).click();
  await overview.getByRole("status").getByText("No upcoming debit is confirmed.").waitFor();
  assert.equal(await renewal.count(), 0);

  balanceStatus = 503;
  await page.clock.fastForward(61000);
  await overview.getByRole("alert").waitFor();
  assert.equal(await overview.getByText("750.501", { exact: true }).count(), 0);
  balanceStatus = 200;
  usageStatus = 200;
  await overview.getByRole("button", { name: "Retry credits" }).click();
  await overview.getByText(/About 100 conversations/).waitFor();
  const activity = await overview.locator("dl").last().innerText();
  assert.match(activity, /AI-handled conversations\s*12/);
  assert.match(activity, /Conversations with team replies\s*4/);
  assert.match(activity, /AI replies\s*28/);
  assert.match(activity, /Team replies\s*9/);
  await overview.getByText(/Verified paid access through/).waitFor();
  const usageReadsAfterRetry = usageReads;
  assert.equal(await renewal.count(), 0);

  mode = "grace";
  await page.clock.fastForward(61000);
  await overview.getByText(/during renewal grace/).waitFor();
  assert.equal(await overview.getByRole("progressbar").count(), 0);
  assert.equal(await overview.getByRole("button", { name: "Check next debit" }).count(), 0);
  assert.equal(await overview.getByText(/Verified paid access through/).count(), 0);
  assert.equal(usageReads, usageReadsAfterRetry);

  usageStatus = 403;
  await page.evaluate(() => window.setBillingVisibility("hidden"));
  await overview.waitFor({ state: "hidden" });
  await Promise.all([
    page.waitForResponse(response => response.url().includes("/credit-usage") && response.status() === 403),
    page.evaluate(() => window.setBillingVisibility("visible"))
  ]);
  await overview.waitFor({ state: "hidden" });
});

test("single-plan trial shows the consented credit allowance and waits for verified authorization", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.addInitScript(() => {
    window.fixtureAuthorizations = [];
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      open() { window.fixtureAuthorizations.push(this.options.subscription_id); }
      close() {}
    };
  });
  const offer = { id: "credit-subscription-inr-v1", name: "Teviq", amount_paise: 99900,
    features: ["widget", "whatsapp", "instagram"], monthlyCredits: 1000, trialCredits: 27 };
  const posts = [];
  let current = null;
  const setup = Date.now();
  await page.route("https://checkout.razorpay.com/**", route => route.abort());
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture/plans") {
      return route.fulfill({ json: { plans: [offer], consentVersion: starter.consentVersion } });
    }
    if (path === "/api/subscriptions/fixture") {
      if (route.request().method() === "POST") {
        posts.push(route.request().postDataJSON());
        current = { id: "credit-fixture", planId: offer.id, trialCredits: 27, amount: 99900,
          status: "created", providerSubscriptionId: "sub_CreditFixture", accessStartedAt: null,
          authorizationDeadlineAt: new Date(setup + 6 * 3600000).toISOString(),
          firstChargeAt: new Date(setup + 78 * 3600000).toISOString() };
        return route.fulfill({ json: { subscription: current, keyId: "rzp_test_Fixture" } });
      }
      return route.fulfill({ json: { subscription: current, trialEligibility: "available" } });
    }
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    if (path.endsWith("/credit-balance") || path.endsWith("/credit-usage")) return route.fulfill({ json: {} });
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${url}?plan=teviq`);
  await page.getByRole("heading", { name: "Start your 3-day trial" }).waitFor();
  await page.getByText("27 trial credits · 1,000 credits per paid cycle").waitFor();
  assert.equal(await page.getByRole("radio").count(), 0);
  const authorize = page.getByRole("button", { name: "Continue to Razorpay", exact: true });
  assert.equal(await authorize.isDisabled(), true);
  assert.equal(await page.locator("body").evaluate(body => body.scrollWidth <= window.innerWidth), true);
  if (process.env.CREDIT_TRIAL_SCREENSHOT) await page.screenshot({ path: process.env.CREDIT_TRIAL_SCREENSHOT });
  await page.getByRole("checkbox", { name: /I agree to the trial and ₹999\/month AutoPay terms/ }).check();
  await authorize.click();
  await page.getByText("Complete authorization in Razorpay. Teviq is checking for confirmation.").waitFor();
  assert.deepEqual(posts, [{ planId: offer.id, consentVersion: starter.consentVersion, expectedTrialCredits: 27 }]);
  assert.deepEqual(await page.evaluate(() => window.fixtureAuthorizations), ["sub_CreditFixture"]);
  assert.equal(await page.getByRole("heading", { name: "Your trial has started" }).count(), 0);
  current = { ...current, status: "authenticated", accessStartedAt: new Date(setup).toISOString(),
    trialAccessEndsAt: new Date(setup + 72 * 3600000).toISOString() };
  await page.clock.runFor(6000);
  await page.getByRole("heading", { name: "Your trial has started" }).waitFor();
});

test("a single-plan pricing link cannot open a legacy checkout for an out-of-cohort workspace", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path.endsWith("/plans")) return route.fulfill({ json: starter });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null, trialEligibility: "available" } });
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    return route.fulfill({ status: 404 });
  });
  await page.goto(`${url}?plan=teviq`);
  await page.getByText("Trial checkout is currently unavailable for this workspace.").waitFor();
  assert.equal(await page.getByRole("radio").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Continue to Razorpay", exact: true }).count(), 0);
});

for (const hasPaidAccess of [false, true]) {
  test(`cancellation recovers a saved request after provider failure during ${hasPaidAccess ? "paid access" : "trial"}`, { timeout: 20000 }, async t => {
    const { page, url } = await openFixture(t);
    const until = new Date(Date.now() + 86400000).toISOString();
    const started = new Date(Date.now() - 86400000).toISOString();
    const current = {
      id: "fixture-subscription", providerSubscriptionId: "sub_fixture", planId: plan.id, amount: 99900,
      status: hasPaidAccess ? "active" : "authenticated",
      accessStartedAt: started, trialAccessEndsAt: until, firstChargeAt: until,
      paidUntil: hasPaidAccess ? until : null, cancelRequested: false, cancelled: false
    };
    const replacement = {
      providerSubscriptionId: "sub_fixture_replacement", status: "authenticated",
      scheduledDowngrade: true, planId: plan.id, authorizationDeadlineAt: until,
      scheduledStartAt: until, cancelRequested: true
    };
    const actions = [];
    let checkoutRequests = 0;
    let renewalReads = 0;
    const initialRead = Promise.withResolvers();
    t.after(() => initialRead.resolve());
    await page.route("https://checkout.razorpay.com/**", route => {
      checkoutRequests++;
      return route.abort();
    });
    await page.route("**/api/**", route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
      if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: starter });
      if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: current } });
      if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
      if (path.endsWith("/renewal")) {
        renewalReads++;
        if (hasPaidAccess && renewalReads === 1) {
          return initialRead.promise.then(() => route.fulfill({ json: { renewal: replacement } }));
        }
        return route.fulfill({ json: {
          renewal: hasPaidAccess && current.cancelRequested && !current.cancelled ? replacement : null
        } });
      }
      if (path.endsWith("/cancel")) {
        actions.push("cancel");
        current.cancelRequested = true;
        return route.fulfill({ status: 503, json: { message: "Provider confirmation unavailable." } });
      }
      if (path.endsWith("/refresh")) {
        actions.push("refresh");
        current.status = "cancelled";
        current.cancelled = true;
        return route.fulfill({ json: { subscription: current } });
      }
      return route.fulfill({ status: 404 });
    });

    await page.goto(url);
    const paidPeriod = page.getByText(/^Verified paid access until /);
    if (hasPaidAccess) {
      await paidPeriod.waitFor();
      await page.getByRole("button", { name: "Cancel autopay", exact: true }).click();
    } else {
      await page.getByText(/^First monthly charge ·/).waitFor();
      await page.getByRole("button", { name: "Cancel trial", exact: true }).click();
      await page.getByRole("button", { name: "End trial and cancel AutoPay", exact: true }).click();
    }
    await page.getByRole("heading", { name: "Confirming cancellation", exact: true }).waitFor();
    await page.getByText("Razorpay has yet to confirm cancellation.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("button", { name: /^(Cancel autopay|Cancel trial|Set up autopay again)$/ }).count(), 0);
    if (hasPaidAccess) {
      await page.getByText("Cancellation of the new mandate is still pending with Razorpay.", { exact: true }).waitFor();
      assert.equal(await paidPeriod.isVisible(), true);
    } else {
      await page.getByText("Trial access has ended.", { exact: true }).waitFor();
      await page.getByText(/^Original first charge date ·/).waitFor();
      assert.equal(await page.getByText(/^Trial period ·/).count(), 0);
    }

    await page.getByRole("button", { name: "Refresh status", exact: true }).click();
    await page.getByRole("heading", { name: "Autopay cancelled", exact: true }).waitFor();
    await page.getByText("This mandate’s cancellation is confirmed.", { exact: true }).waitFor();
    initialRead.resolve();
    await page.clock.runFor(50);
    assert.equal(await page.getByText(/^(First monthly charge|Original first charge date) ·/).count(), 0);
    if (hasPaidAccess) assert.equal(await paidPeriod.isVisible(), true);
    assert.equal(await page.getByText(/cancellation is still pending/).count(), 0);
    assert.deepEqual(actions, ["cancel", "refresh"]);
    assert.equal(checkoutRequests, 0);
  });
}

test("a stalled status read and a failed catalog recover without opening trial checkout", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  const stalled = Promise.withResolvers();
  const release = Promise.withResolvers();
  let statusReads = 0;
  let catalogReads = 0;
  const writes = [];
  const checkoutRequests = [];

  await page.route("https://checkout.razorpay.com/**", route => {
    checkoutRequests.push(route.request().url());
    return route.abort();
  });
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      writes.push(path);
      return route.abort();
    }
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture/plans") {
      catalogReads++;
      if (catalogReads === 1) return route.fulfill({ status: 503 });
      return route.fulfill({ json: starter });
    }
    if (path === "/api/subscriptions/fixture") {
      statusReads++;
      if (statusReads === 1) {
        stalled.resolve();
        await release.promise;
        return route.fulfill({ json: { subscription: null, trialEligibility: "used" } });
      }
      return route.fulfill({ json: { subscription: null, trialEligibility: "available" } });
    }
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto(url + "?plan=starter");
    await stalled.promise;
    const status = page.getByText("Checking workspace billing status…", { exact: true });
    const review = page.getByRole("heading", { name: "2. Review Starter and authorize", exact: true });
    const checkout = page.getByRole("button", { name: "Continue to Razorpay", exact: true });
    await status.waitFor();
    await page.getByText("Could not load the current plans.", { exact: true }).waitFor();
    const catalogRecovered = page.waitForResponse(response => response.url().endsWith("/api/subscriptions/fixture/plans") && response.ok());
    await page.getByRole("button", { name: "Retry loading plans", exact: true }).click();
    await catalogRecovered;
    await page.getByText("Could not load the current plans.", { exact: true }).waitFor({ state: "detached" });
    await status.waitFor();
    assert.equal(await review.count(), 0);
    assert.equal(await checkout.count(), 0);

    await page.clock.fastForward(20001);
    await page.getByText("Could not verify this workspace’s billing status.", { exact: true }).waitFor();
    await status.waitFor({ state: "detached" });
    assert.equal(await review.count(), 0);
    await page.getByRole("button", { name: "Retry billing status", exact: true }).click();
    await review.waitFor();
    assert.equal(await page.getByRole("radio", { name: /Starter/ }).isChecked(), true);
    assert.equal(await checkout.isDisabled(), true);
    release.resolve();
    await page.clock.runFor(50);
    assert.equal(await review.isVisible(), true);
    assert.equal(await checkout.isDisabled(), true);
    assert.deepEqual([statusReads, catalogReads, writes, checkoutRequests], [2, 2, [], []]);
  } finally {
    release.resolve();
  }
});

test("a changed downgrade date requires fresh consent before Razorpay opens", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  const standard = { id: "standard-test-v1", name: "Standard", amount_paise: 249900, currency: "INR", features: ["widget"] };
  const originalDate = new Date(Date.now() + 7 * 86400000).toISOString();
  const revisedDate = new Date(Date.now() + 8 * 86400000).toISOString();
  const consentVersion = "scheduled-downgrade-autopay-v1";
  const attempts = [];
  let checkoutRequests = 0;
  let paidUntil = originalDate;

  await page.route("https://checkout.razorpay.com/**", route => {
    checkoutRequests++;
    return route.abort();
  });
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture/plans") {
      return route.fulfill({ json: { ...starter, plans: [{ ...plan, currency: "INR" }, standard] } });
    }
    if (path === "/api/subscriptions/fixture") {
      return route.fulfill({ json: { subscription: {
        id: "fixture-subscription", planId: standard.id, amount: standard.amount_paise, currency: standard.currency,
        status: "completed", paidUntil, accessStartedAt: new Date(Date.now() - 86400000).toISOString()
      } } });
    }
    if (path === "/api/subscriptions/fixture/renewal") {
      if (request.method() === "GET") return route.fulfill({ json: { renewal: null, downgradeConsentVersion: consentVersion } });
      attempts.push(request.postDataJSON());
      if (attempts.length === 1) {
        paidUntil = revisedDate;
        return route.fulfill({ status: 409, json: {
          error: "downgrade_billing_date_changed",
          message: "Review the current billing date and confirm the lower plan again."
        } });
      }
      return route.fulfill({ json: { renewal: { scheduledDowngrade: true, planId: plan.id,
        scheduledStartAt: revisedDate, authorizationDeadlineAt: originalDate, status: "creating" } } });
    }
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    return route.fulfill({ status: 404 });
  });

  await page.goto(url);
  await page.getByLabel("Plan for the next cycle").selectOption(plan.id);
  const consent = page.getByRole("checkbox", { name: /authorize recurring payments for the selected lower plan/ });
  const submit = page.getByRole("button", { name: "Authorize lower plan" });
  await consent.check();
  await submit.click();
  await page.getByText("Review the current billing date and confirm the lower plan again.").waitFor();
  const displayedDate = new Date(revisedDate).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short"
  });
  await page.getByText(new RegExp(`Your current plan remains available until ${displayedDate}`, "i")).waitFor();
  assert.equal(await consent.isChecked(), false);
  assert.equal(await submit.isDisabled(), true);
  assert.equal(checkoutRequests, 0);
  await consent.check();
  await submit.click();
  await page.getByText("Mandate creation is being verified. Refresh renewal status before continuing.").waitFor();
  assert.deepEqual(attempts, [originalDate, revisedDate].map(expectedPaidUntil => ({
    consentVersion, targetPlanId: plan.id, expectedPaidUntil
  })));
});

test("owner billing keeps wallet and invoice details hidden until access is verified", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  const wallet = {
    mode: "active", balance: { availableSubpaise: "125000000", reservedSubpaise: "0" },
    spendingCaps: { dailyCapSubpaise: null, cycleCapSubpaise: null, businessTimezone: "Asia/Kolkata" },
    usageAlerts: [], recharges: [], transactions: []
  };
  let allowed = false;
  let pendingCheck;
  let paymentStatus = 200;
  let detailReads = 0;
  const subscription = { id: "fixture-subscription", planId: plan.id, amount: 99900,
    status: "active", paidUntil: new Date(Date.now() + 86400000).toISOString() };
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    assert.equal(route.request().headers().authorization, "Bearer fixture-billing-owner");
    assert.equal(route.request().method(), path.endsWith("/refresh") ? "POST" : "GET");
    if (path === "/api/subscriptions/fixture/owner-access") {
      if (pendingCheck) {
        const check = pendingCheck;
        check.started.resolve();
        return check.release.promise.then(() => route.fulfill({ status: check.status }));
      }
      return route.fulfill({ status: allowed ? 204 : 403 });
    }
    detailReads++;
    if (path === "/api/subscriptions/fixture" || path === "/api/subscriptions/fixture/refresh") {
      return route.fulfill({ json: { subscription } });
    }
    if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: starter });
    if (path === "/api/subscriptions/fixture/payments") {
      if (paymentStatus !== 200) return route.fulfill({ status: paymentStatus, json: { error: "workspace_access_denied" } });
      return route.fulfill({ json: {
        payments: [{ invoiceId: "private-fixture-invoice", amount: 99900,
          periodStart: new Date(Date.now() - 86400000).toISOString(), periodEnd: new Date(Date.now() + 86400000).toISOString() }]
      } });
    }
    if (path === "/api/wallet/fixture/summary") return route.fulfill({ json: { wallet } });
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    return route.fulfill({ status: 404 });
  });

  await page.goto(url);
  const denied = page.getByRole("alert").getByText("The workspace owner manages billing.");
  const retry = page.getByRole("button", { name: "Check billing access again", exact: true });
  await denied.waitFor();
  assert.equal(detailReads, 0);

  allowed = true;
  await retry.click();
  const invoice = page.getByText(/private-fixture-invoice/);
  const balance = page.getByText("₹125.000000", { exact: true });
  await invoice.waitFor();
  await balance.waitFor();

  const refresh = page.getByRole("button", { name: "Refresh status", exact: true });
  paymentStatus = 403;
  await refresh.click();
  await invoice.waitFor({ state: "detached" });
  assert.equal(await denied.count(), 0);
  paymentStatus = 200;
  await refresh.click();
  await invoice.waitFor();

  pendingCheck = { started: Promise.withResolvers(), release: Promise.withResolvers(), status: 403 };
  try {
    await page.evaluate(() => {
      window.setBillingVisibility("hidden");
      window.setBillingVisibility("visible");
    });
    await pendingCheck.started.promise;
    await invoice.waitFor({ state: "hidden" });
    assert.equal(await balance.isVisible(), false);
  } finally {
    pendingCheck.release.resolve();
    pendingCheck = null;
  }
  await denied.waitFor();
  assert.equal(await invoice.count(), 0);
  assert.equal(await balance.count(), 0);

  await retry.click();
  await balance.waitFor();
  pendingCheck = { started: Promise.withResolvers(), release: Promise.withResolvers(), status: 204 };
  try {
    await page.clock.fastForward(30001);
    await pendingCheck.started.promise;
    await page.clock.fastForward(10001);
    await page.getByRole("alert").getByText("Billing access could not be checked.").waitFor();
    assert.equal(await invoice.count(), 0);
    assert.equal(await balance.count(), 0);
  } finally {
    pendingCheck.release.resolve();
    pendingCheck = null;
  }
  await page.clock.runFor(50);
  assert.equal(await balance.count(), 0);
  await retry.click();
  await balance.waitFor();
});

test("billing access refresh preserves an open checkout until access actually ends", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.addInitScript(() => {
    window.checkoutCalls = { opened: 0, closed: 0 };
    window.Razorpay = class {
      open() { window.checkoutCalls.opened++; }
      close() { window.checkoutCalls.closed++; }
    };
  });
  let allowed = true;
  let checks = 0;
  let creates = 0;
  const subscription = {
    id: "fixture-subscription", planId: plan.id, amount: 99900, status: "created",
    providerSubscriptionId: "sub_browser_fixture",
    authorizationDeadlineAt: new Date(Date.now() + 3600000).toISOString()
  };
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/owner-access")) {
      checks++;
      return route.fulfill({ status: allowed ? 204 : 403 });
    }
    if (path === "/api/subscriptions/fixture") {
      if (route.request().method() === "POST") {
        creates++;
        return route.fulfill({ json: { subscription, keyId: "rzp_test_browser_fixture" } });
      }
      return route.fulfill({ json: { subscription } });
    }
    if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: starter });
    if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
    return route.fulfill({ status: 404 });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Continue authorization", exact: true }).click();
  await page.getByText(/Complete authorization in Razorpay/).waitFor();
  const revisit = () => page.evaluate(() => {
    window.setBillingVisibility("hidden");
    window.setBillingVisibility("visible");
  });
  await revisit();
  await page.getByText(/Complete authorization in Razorpay/).waitFor();
  assert.equal(checks, 2);
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls), { opened: 1, closed: 0 });
  allowed = false;
  await revisit();
  await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
  assert.deepEqual(await page.evaluate(() => window.checkoutCalls), { opened: 1, closed: 1 });
  assert.equal(creates, 1);
});

for (const revokeWhile of ["open", "creating the renewal", "loading checkout"]) {
  test(`losing billing access while ${revokeWhile} prevents further renewal checkout activity`, { timeout: 20000 }, async t => {
    const { page, url } = await openFixture(t);
    const release = Promise.withResolvers();
    const pending = Promise.withResolvers();
    let allowed = true;
    let creates = 0;
    let refreshes = 0;
    let scriptReads = 0;
    const subscription = {
      id: "fixture-subscription", planId: plan.id, amount: 99900,
      status: "cancelled", cancelled: true, paidUntil: new Date(Date.now() + 7 * 86400000).toISOString()
    };
    await page.route("https://checkout.razorpay.com/v1/checkout.js", async route => {
      scriptReads++;
      if (revokeWhile === "loading checkout") {
        pending.resolve();
        await release.promise;
      }
      return route.fulfill({
        contentType: "application/javascript",
        body: `
          window.checkoutCalls = { opened: 0, closed: 0 };
          window.Razorpay = class {
            constructor(options) { window.checkoutOptions = options; }
            open() { window.checkoutCalls.opened++; }
            close() {
              window.checkoutCalls.closed++;
              window.checkoutOptions.modal.ondismiss();
            }
          };
        `
      });
    });
    await page.route("**/api/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/owner-access")) return route.fulfill({ status: allowed ? 204 : 403 });
      if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: starter });
      if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription } });
      if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
      if (path.endsWith("/renewal/refresh")) {
        refreshes++;
        return route.fulfill({ status: 403 });
      }
      if (path.endsWith("/renewal")) {
        if (request.method() === "GET") return route.fulfill({ json: { renewal: null, consentVersion: "renewal-test-v1" } });
        creates++;
        assert.deepEqual(request.postDataJSON(), { consentVersion: "renewal-test-v1" });
        if (revokeWhile === "creating the renewal") {
          pending.resolve();
          await release.promise;
        }
        return route.fulfill({ json: {
          renewal: { status: "created", providerSubscriptionId: "sub_renewal_fixture" },
          keyId: "rzp_test_browser_fixture"
        } });
      }
      return route.fulfill({ status: 404 });
    });

    try {
      await page.goto(url);
      await page.getByRole("checkbox", { name: /authorize a new 12-cycle mandate/ }).check();
      await page.getByRole("button", { name: "Resume AutoPay", exact: true }).click();
      if (revokeWhile === "open") {
        await page.getByText(/Complete fresh authorization for the next billing cycle/).waitFor();
        await page.evaluate(() => {
          window.setBillingVisibility("hidden");
          window.setBillingVisibility("visible");
        });
        await page.getByText(/Complete fresh authorization for the next billing cycle/).waitFor();
        assert.deepEqual(await page.evaluate(() => window.checkoutCalls), { opened: 1, closed: 0 });
      } else {
        await pending.promise;
      }
      allowed = false;
      await page.evaluate(() => {
        window.setBillingVisibility("hidden");
        window.setBillingVisibility("visible");
      });
      await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
      if (revokeWhile === "creating the renewal") {
        const responded = page.waitForResponse(response => response.url().endsWith("/renewal") && response.request().method() === "POST");
        release.resolve();
        await (await responded).finished();
      } else {
        release.resolve();
        await page.waitForFunction(() => window.checkoutCalls);
      }
      await page.evaluate(() => window.checkoutOptions?.handler());
      await page.clock.runFor(50);
      assert.deepEqual(await page.evaluate(() => window.checkoutCalls ?? null),
        revokeWhile === "open" ? { opened: 1, closed: 1 } : revokeWhile === "loading checkout" ? { opened: 0, closed: 0 } : null);
      assert.equal(creates, 1);
      assert.equal(refreshes, 0);
      assert.equal(scriptReads, revokeWhile === "creating the renewal" ? 0 : 1);
    } finally {
      release.resolve();
    }
  });
}

for (const operation of ["manual recharge", "upgrade AutoPay"]) {
  test(`billing access loss closes ${operation} and ignores its callback`, { timeout: 20000 }, async t => {
    const { page, url } = await openFixture(t);
    await page.addInitScript(() => {
      window.checkoutCalls = { opened: 0, closed: 0 };
      window.Razorpay = class {
        constructor(options) { window.checkoutOptions = options; }
        open() { window.checkoutCalls.opened++; }
        close() {
          window.checkoutCalls.closed++;
          window.checkoutOptions.modal.ondismiss();
        }
      };
    });
    let allowed = true;
    const followUps = [];
    const standard = { id: "standard-test-v1", name: "Standard", amount_paise: 249900, features: ["widget", "whatsapp"] };
    const paidUntil = new Date(Date.now() + 7 * 86400000).toISOString();
    const subscription = { id: "fixture-subscription", planId: plan.id, amount: plan.amount_paise, status: "active", paidUntil };
    const wallet = {
      mode: "active", manualRechargeAvailable: true, balance: { availableSubpaise: "0", reservedSubpaise: "0" },
      spendingCaps: { dailyCapSubpaise: null, cycleCapSubpaise: null, businessTimezone: "Asia/Kolkata" },
      usageAlerts: [], recharges: [], transactions: []
    };
    const recharge = { id: "fixture-recharge", orderId: "order_fixture", netPaise: 10000,
      totalPaise: 11800, taxPaise: 1800, taxBps: 1800, currency: "INR" };
    const quote = {
      id: "fixture-upgrade", currentPlan: "Starter", targetPlan: "Standard", targetPlanId: standard.id,
      addedFeatures: ["whatsapp"], subtotalPaise: 82000, taxPaise: 14760, totalPaise: 96760,
      nextMonthlyPaise: standard.amount_paise, currency: "INR", includedTokenIncrement: "1080000",
      renewalAt: paidUntil, expiresAt: new Date(Date.now() + 600000).toISOString(),
      consentVersion: "upgrade-test-v1"
    };
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/owner-access")) return route.fulfill({ status: allowed ? 204 : 403 });
      if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: { ...starter, plans: [plan, standard] } });
      if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription } });
      if (path.endsWith("/payments")) return route.fulfill({ json: { payments: [] } });
      if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
      if (path === "/api/wallet/fixture/summary") return route.fulfill({ json: { wallet } });
      if (path === "/api/wallet/fixture/quote") return route.fulfill({ json: { quote: recharge } });
      if (path === "/api/wallet/fixture/recharges") return route.fulfill({ json: { recharge, keyId: "rzp_test_fixture" } });
      if (path.endsWith("/paid-upgrade")) return route.fulfill({ json: { available: true, upgrade: null } });
      if (path.endsWith("/paid-upgrade/quote")) return route.fulfill({ json: { quote } });
      if (path.endsWith("/paid-upgrade/fixture-upgrade/confirm")) return route.fulfill({ json: {
        upgrade: { stage: "authorize", quote },
        authorization: { keyId: "rzp_test_fixture", providerSubscriptionId: "sub_fixture_upgrade" }
      } });
      if (path.endsWith("/fixture-recharge") || path.endsWith("/fixture-upgrade/refresh")) followUps.push(path);
      return route.fulfill({ status: 403 });
    });

    await page.goto(url);
    if (operation === "manual recharge") {
      await page.getByRole("button", { name: "Get total", exact: true }).click();
      await page.getByRole("button", { name: "Continue to Razorpay test checkout", exact: true }).click();
    } else {
      await page.getByLabel("Target plan", { exact: true }).selectOption(standard.id);
      await page.getByRole("button", { name: "Get exact quote for Standard", exact: true }).click();
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Continue to AutoPay", exact: true }).click();
    }
    await page.waitForFunction(() => window.checkoutCalls.opened === 1);
    allowed = false;
    await page.evaluate(() => {
      window.setBillingVisibility("hidden");
      window.setBillingVisibility("visible");
    });
    await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
    await page.evaluate(() => window.checkoutOptions.handler());
    await page.clock.runFor(50);
    assert.deepEqual(await page.evaluate(() => window.checkoutCalls), { opened: 1, closed: 1 });
    assert.deepEqual(followUps, []);
  });
}

test("single-plan mobile billing displays usage and cycle spending and verifies a quoted recharge", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(() => {
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      open() {
        window.rechargeCheckouts = (window.rechargeCheckouts || 0) + 1;
        this.options.handler();
      }
    };
  });
  let captured = false;
  let realCheckoutRequests = 0;
  let spendingRequests = 0;
  let notificationReads = 0;
  const notificationWrites = [];
  let notificationPreferences = { usage:true, payments:true };
  let legacyPaymentReads = 0;
  const historyRequests = [];
  const invoiceRequests = [];
  const invoiceUrl = "https://rzp.io/i/VerifiedFixture";
  const firstSpendingResponse = Promise.withResolvers();
  const usageRanges = [];
  const checkoutPosts = [];
  const capWrites = [];
  const firstCapSave = Promise.withResolvers();
  const until = new Date(Date.now() + 86400000).toISOString();
  const startAt = new Date(Date.now() - 86400000).toISOString();
  const singlePlan = { id: "credit-subscription-inr-v1", name: "Teviq", amount_paise: 99900,
    features: ["widget", "whatsapp", "instagram"] };
  const quote = { credits: 500, priceVersion: "credit-recharge-inr-test-v1", totalMinor: 11741,
    netMinor: 9950, taxMinor: 1791, taxBps: 1800, currency: "INR" };
  const order = { id: "22c5d9b1-8ebb-4a60-b839-27d8d2caeedf", orderId: "order_FixtureCredits",
    credits: 500, priceVersion: quote.priceVersion, totalPaise: quote.totalMinor,
    netPaise: quote.netMinor, taxPaise: quote.taxMinor, currency: quote.currency };
  await page.route("https://checkout.razorpay.com/**", route => {
    realCheckoutRequests++;
    return route.abort();
  });
  await page.route("**/api/**", async route => {
    const requestUrl = new URL(route.request().url());
    const path = requestUrl.pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture/plans") return route.fulfill({ json: { plans: [singlePlan], consentVersion: "fixture" } });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: {
      id: "fixture", planId: singlePlan.id, amount: 99900, status: "active", paidUntil: until,
      accessStartedAt: startAt, cancelled: false, cancelRequested: false
    } } });
    if (path.endsWith("/payments")) {
      legacyPaymentReads++;
      return route.fulfill({ json: { payments: [] } });
    }
    if (path.endsWith("/credit-history")) {
      const cursor = requestUrl.searchParams.get("cursor");
      historyRequests.push(cursor);
      const base = { occurredAt: startAt, currency: "INR", invoiceId: null, periodStart: null, periodEnd: null,
        credits: null, netMinor: null, taxMinor: null, underReview: false };
      const subscription = { ...base, id: "subscription:inv_Fixture", kind: "subscription", status: "paid",
        amountMinor: "99900", invoiceId: "inv_Fixture", periodStart: startAt, periodEnd: until };
      const recharge = { ...base, id: "manual:fixture", kind: "manual_recharge", status: "paid",
        credits: "500", netMinor: "9950", taxMinor: "1791", amountMinor: "11741" };
      const refund = { ...base, id: "manual_refund:fixture", kind: "uncredited_recharge_refund",
        status: "refunded", amountMinor: "2000" };
      const automatic = { ...base, id: "auto:fixture", kind: "auto_recharge", status: "paid", amountMinor: "11800" };
      return route.fulfill({ json: cursor === "olderFixture"
        ? { entries: [automatic], next: null }
        : { entries: captured ? [recharge, subscription, refund] : [subscription, refund], next: "olderFixture" } });
    }
    if (path.endsWith("/credit-history/invoices/inv_Fixture")) {
      invoiceRequests.push(path);
      if (invoiceRequests.length === 1) return route.fulfill({ status: 503 });
      return route.fulfill({ json: { url: invoiceUrl } });
    }
    if (path.endsWith("/renewal")) return route.fulfill({ json: { renewal: null } });
    if (path.endsWith("/credit-balance")) return route.fulfill({ json: { balance: {
      mode: "paid", totalAvailableCredits: captured ? "1250.501" : "750.501", paidThrough: until, reservedCredits: "0.1",
      includedCredits: { allowance: "1000", used: "250.499", reserved: "0.1", available: "749.401", purchasedUsed: "1.234" },
      purchasedCredits: { available: captured ? "501.1" : "1.1", reserved: "0", retained: "0", onHold: "0" },
      manualRechargeAvailable: true
    } } });
    if (path.endsWith("/spending-caps")) {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { spendingCaps: {
          daily_cap_subpaise: null, cycle_cap_subpaise: 125000000, business_timezone: "Asia/Kolkata"
        } } });
      }
      const body = route.request().postDataJSON();
      capWrites.push(body);
      if (capWrites.length === 1) {
        await firstCapSave.promise;
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ json: { spendingCaps: {
        daily_cap_subpaise: body.dailyCapSubpaise, cycle_cap_subpaise: body.cycleCapSubpaise,
        business_timezone: body.businessTimezone
      } } });
    }
    if (path.endsWith("/credit-notifications")) {
      if (route.request().method() === "PUT") {
        notificationPreferences = route.request().postDataJSON();
        notificationWrites.push(notificationPreferences);
      } else {
        notificationReads++;
      }
      const alerts = [
        { id:"credit-threshold",kind:"credit_included_usage",threshold:75,at:startAt },
        { id:"subscription-failed",kind:"credit_subscription_payment_failed",at:startAt },
        { id:"subscription-renewed",kind:"credit_renewal_paid",at:startAt },
        { id:"upcoming-trial-end",kind:"credit_trial_conversion",at:startAt,scheduledAt:"2026-12-23T18:00:00Z" },
        { id:"subscription-cancelled",kind:"credit_subscription_cancelled",at:startAt }
      ];
      if (captured) alerts.unshift({ id:"recharge-confirmation",kind:"credit_recharge_paid",threshold:null,at:startAt });
      return route.fulfill({ json:{ notifications:{ ...notificationPreferences, events:alerts } } });
    }
    if (path.endsWith("/credit-spending")) {
      if (++spendingRequests === 1) {
        await firstSpendingResponse.promise;
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ json: { spending: { period: {
        mode: "paid", startsAt: startAt, endsAt: until, currency: "INR",
        payments: { total: captured ? "111641" : "99900", subscription: "99900", manualRecharge: captured ? "11741" : "0", autoRecharge: "0" },
        refunds: { total: "2500", subscription: "500", manualRecharge: "2000", autoRecharge: "0", uncreditedRecharge: "2000" }
      } } } });
    }
    if (path.endsWith("/credit-usage")) {
      usageRanges.push(requestUrl.searchParams.get("from"));
      const filtered = usageRanges.length === 2;
      const credits = filtered ? "82.123" : "105.733";
      return route.fulfill({ json: { usage: { consumedCredits: credits, completedRequests: 14, pendingRequests: 1,
        conversations: { ai: 10, human: 3, aiReplies: 11, humanReplies: 4, averageCredits: filtered ? "7.7" : null,
          matchedCredits: "77", playgroundCredits: "1.012", otherCredits: filtered ? "4.111" : "27.721" },
        channels: { website: "1.012", whatsapp: "55.5", instagram: filtered ? "25.611" : "49.221" },
        daily: [{ day: "2026-12-21", credits }] } } });
    }
    if (path === "/api/billing/credit-offer") return route.fulfill({ json: { recharge: {
      minimumCredits: 500, maximumCredits: 10000, recommendedQuantity: 1000, taxConfigured: true,
      packages: [quote, { ...quote, credits: 1000, totalMinor: 23482 }]
    } } });
    if (path.endsWith("/credit-offer/recharge-quote")) {
      assert.equal(requestUrl.searchParams.get("credits"),"500");
      return route.fulfill({ json: quote });
    }
    if (path.endsWith("/credit-recharges")) {
      checkoutPosts.push(route.request().postDataJSON());
      return route.fulfill({ json: { keyId: "rzp_test_Fixture", recharge: { ...order, status: "order_created" } } });
    }
    if (path.endsWith(order.id)) {
      captured = true;
      return route.fulfill({ json: { recharge: { ...order, status: "paid" } } });
    }
    return route.fulfill({ status: 404 });
  });

  await page.goto(url);
  const panel = page.getByRole("region", { name: "AI credit balance", exact: true });
  const spending = panel.getByRole("region", { name: "Billing cycle spending", exact: true });
  await spending.getByRole("status").getByText("Loading billing cycle spending…").waitFor();
  firstSpendingResponse.resolve();
  await spending.getByRole("alert").getByText("Could not load billing cycle spending.").waitFor();
  await spending.getByRole("button", { name: "Retry spending summary" }).click();
  await spending.getByRole("row", { name: "Total ₹999 ₹25" }).waitFor();
  await spending.getByText("Includes ₹20 refunded before credits were added.").waitFor();
  const history = panel.getByRole("region", { name: "Billing history", exact: true });
  await history.getByText("Monthly subscription", { exact:true }).waitFor();
  await history.getByText("−₹20", { exact:true }).waitFor();
  assert.equal(invoiceRequests.length,0);
  const checkInvoice = history.getByRole("button", { name:"Find Razorpay invoice" });
  await checkInvoice.click();
  await history.getByRole("alert").getByText("Could not check the invoice. Try again.").waitFor();
  await checkInvoice.click();
  const invoiceLink = history.getByRole("link", { name:"Open Razorpay invoice" });
  assert.equal(await invoiceLink.getAttribute("href"), invoiceUrl);
  assert.equal(await invoiceLink.getAttribute("rel"), "noopener noreferrer");
  await history.getByRole("button", { name:"Load older activity" }).click();
  await history.getByText("Automatic recharge", { exact:true }).waitFor();
  assert.deepEqual(historyRequests, [null, "olderFixture"]);
  assert.equal(legacyPaymentReads, 0);
  await panel.getByText("750.501", { exact: true }).waitFor();
  await panel.getByText("About 75–150 conversations", { exact: false }).waitFor();
  assert.equal(await panel.getByRole("progressbar").getAttribute("value"), "25.04");
  await panel.getByLabel("Usage range", { exact: true }).selectOption("7");
  await panel.getByText("82.123 credits used", { exact: true }).waitFor();
  await panel.getByText("About 97 conversations", { exact: false }).waitFor();
  await panel.getByText("11 AI replies · 4 team replies", { exact: true }).waitFor();
  await panel.getByText("AI Playground usage 1.012 credits", { exact: true }).waitFor();
  await panel.getByText("Usage history", { exact: true }).click();
  await panel.getByLabel("Group by", { exact: true }).selectOption("month");
  await panel.getByText("Dec 2026", { exact: true }).waitFor();
  if (process.env.CREDIT_ANALYTICS_SCREENSHOT) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 1100 });
    await panel.getByRole("region", { name: "Credit usage" }).screenshot({ path: process.env.CREDIT_ANALYTICS_SCREENSHOT });
    await page.setViewportSize(viewport);
  }
  assert.equal(usageRanges.length, 2);
  assert.notEqual(usageRanges[0], usageRanges[1]);

  await panel.getByText("Purchased-credit spending limits", { exact: true }).click();
  const daily = panel.getByLabel("Daily limit (₹)", { exact: true });
  const cycle = panel.getByLabel("Billing-cycle limit (₹)", { exact: true });
  const saveLimits = panel.getByRole("button", { name: "Save spending limits" });
  await daily.waitFor();
  assert.equal(await cycle.inputValue(), "125");
  assert.equal(await saveLimits.isDisabled(), true);
  await daily.fill("0.1234567");
  await saveLimits.click();
  await panel.getByRole("alert").getByText("Enter a non-negative amount with up to six decimal places.").waitFor();
  assert.deepEqual(capWrites, []);
  await daily.fill("0");
  await cycle.fill("");
  await saveLimits.click();
  await panel.getByRole("button", { name: "Saving…" }).waitFor();
  firstCapSave.resolve();
  await panel.getByRole("alert").getByText("Could not save limits. Check your changes and try again.").waitFor();
  assert.equal(await daily.inputValue(), "0");
  await saveLimits.click();
  await panel.getByRole("status").getByText("Limits saved. They apply to new AI requests.").waitFor();
  const expectedCaps = { dailyCapSubpaise: 0, cycleCapSubpaise: null, businessTimezone: "Asia/Kolkata" };
  assert.deepEqual(capWrites, [expectedCaps, expectedCaps]);
  assert.equal(await saveLimits.isDisabled(), true);

  assert.equal(notificationReads,0);
  await panel.getByText("Credit notifications", { exact:true }).click();
  const usageAlerts = panel.getByRole("checkbox", { name:"Usage and spending alerts", exact:true });
  const paymentAlerts = panel.getByRole("checkbox", { name:"Recharge and subscription updates", exact:true });
  await usageAlerts.waitFor();
  await panel.getByText("75% of included credits used", { exact:true }).waitFor();
  await panel.getByText("Scheduled subscription payment failed", { exact:true }).waitFor();
  await panel.getByText("Subscription renewal verified", { exact:true }).waitFor();
  await panel.getByText(/Scheduled for 23 Dec 2026, 11:30 pm IST/i).waitFor();
  await panel.getByText("Subscription AutoPay cancelled", { exact:true }).waitFor();
  assert.equal(await usageAlerts.isChecked(),true);
  assert.equal(await paymentAlerts.isChecked(),true);
  await usageAlerts.uncheck();
  await panel.getByRole("button", { name:"Save notification preferences", exact:true }).click();
  await panel.getByRole("status").getByText("Notification preferences saved.").waitFor();
  assert.deepEqual(notificationWrites, [{ usage:false,payments:true }]);

  await panel.getByRole("button", { name: "Choose credits" }).click();
  await panel.getByRole("button", { name: "500 · ₹117.41", exact: true }).click();
  await panel.getByRole("button", { name: "Review total" }).click();
  await panel.getByText("₹117.41 total", { exact: true }).waitFor();
  assert.equal(checkoutPosts.length, 0);
  await panel.getByRole("button", { name: "Continue to Razorpay test checkout" }).click();
  await panel.getByText("1,250.501", { exact: true }).waitFor();
  await history.getByText("500-credit recharge", { exact: true }).waitFor();
  await history.getByText("₹99.50 subtotal · ₹17.91 tax", { exact:true }).waitFor();
  await panel.getByText("Manual recharge verified", { exact:true }).waitFor();
  assert.equal(await usageAlerts.isChecked(),false);
  assert.equal(await paymentAlerts.isChecked(),true);
  await spending.getByRole("row", { name: "Total ₹1,116.41 ₹25" }).waitFor();
  assert.equal(spendingRequests, 3);
  assert.equal(await daily.inputValue(), "0");
  assert.equal(await cycle.inputValue(), "");
  assert.deepEqual(checkoutPosts, [{
    credits: 500, expectedPriceVersion: quote.priceVersion, expectedTotalPaise: 11741, expectedTaxBps: 1800
  }]);
  assert.equal(await page.evaluate(() => window.rechargeCheckouts), 1);
  assert.equal(realCheckoutRequests, 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /\btoken(s)?\b/i);
  assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true);
  if (process.env.CREDIT_BILLING_SCREENSHOT) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: process.env.CREDIT_BILLING_SCREENSHOT });
  }
});

test("credit payment methods separate card history, require an explicit update and surface recovery", {
  timeout: 20000
}, async t => {
  const { page, url } = await openFixture(t);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript(() => {
    window.cardCheckoutOpens = 0;
    window.Razorpay = class {
      constructor(options) { this.options = options; }
      open() {
        window.cardCheckoutOpens++;
        window.cardOptions = this.options;
      }
    };
  });
  const paidUntil = new Date(Date.now() + 86400000).toISOString();
  const paidAt = new Date(Date.now() - 86400000).toISOString();
  const subscription = { id:"fixture", planId:"credit-subscription-inr-v1", providerSubscriptionId:"sub_Observed",
    amount:99900, status:"active", paidUntil, accessStartedAt:paidAt, cancelled:false, cancelRequested:false };
  let method = "card";
  let recoveryUrl = null;
  let allowed = true;
  let checkoutPrepares = 0;
  let refreshes = 0;
  let externalCheckoutRequests = 0;
  let delayedCheckout;
  await page.route("https://checkout.razorpay.com/**", route => {
    externalCheckoutRequests++;
    return route.abort();
  });
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: allowed ? 204 : 403 });
    if (path.endsWith("/credit-payment-method")) return route.fulfill({ json:{
      status:recoveryUrl ? "payment_due" : "active", method, lastPayment:{ method:"card", last4:"0291", network:"Visa", paidAt },
      nextDebit:recoveryUrl ? null : {kind:"renewal",at:paidUntil},
      supportedMethods:["card","upi"], canChangeCard:!recoveryUrl && method==="card", recoveryUrl, managedByOtherOwner:false
    } });
    if (path.endsWith("/credit-payment-method/card-checkout")) {
      checkoutPrepares++;
      if (delayedCheckout) {
        delayedCheckout.started.resolve();
        await delayedCheckout.release.promise;
      }
      return route.fulfill({ json:{ keyId:"rzp_test_Observed", subscriptionId:"sub_Observed" } });
    }
    if (path.endsWith("/subscriptions/fixture/refresh")) {
      refreshes++;
      assert.equal(route.request().postData(),null);
      method="upi";
      return route.fulfill({ json:{subscription} });
    }
    if (path.endsWith("/subscriptions/fixture")) return route.fulfill({ json:{subscription} });
    if (path.endsWith("/plans")) return route.fulfill({ json:{ plans:[{
      id:subscription.planId,name:"Teviq",amount_paise:99900,features:["widget","whatsapp","instagram"]
    }],consentVersion:"fixture" } });
    if (path.endsWith("/renewal")) return route.fulfill({ json:{renewal:null} });
    return route.fulfill({ status:404 });
  });
  await page.goto(url);
  await page.getByText("Subscription payment method", { exact:true }).click();
  const paymentPanel = page.locator("details").filter({ has:page.locator("summary").getByText("Subscription payment method", { exact:true }) });
  await paymentPanel.getByText("Visa ending in 0291", { exact:true }).waitFor();
  await paymentPanel.getByText("Next scheduled renewal", { exact:true }).waitFor();
  assert.equal(await paymentPanel.locator("time").getAttribute("datetime"),paidUntil);
  if (process.env.CREDIT_PAYMENT_METHOD_SCREENSHOT) {
    await paymentPanel.screenshot({ path:process.env.CREDIT_PAYMENT_METHOD_SCREENSHOT });
  }
  assert.equal(checkoutPrepares,0);
  await paymentPanel.getByRole("button", { name:"Update card in Razorpay" }).click();
  await paymentPanel.getByRole("status").getByText("Follow the steps in Razorpay to update your card.").waitFor();
  assert.deepEqual(await page.evaluate(() => ({
    subscription:window.cardOptions.subscription_id,
    key:window.cardOptions.key,
    update:window.cardOptions.subscription_card_change
  })),{ subscription:"sub_Observed",key:"rzp_test_Observed",update:true });
  await page.evaluate(() => window.cardOptions.handler({ razorpay_payment_id:"pay_UntrustedCallback" }));
  await paymentPanel.getByText("UPI AutoPay", { exact:true }).waitFor();
  await paymentPanel.getByText("Visa ending in 0291", { exact:true }).waitFor();
  assert.equal(await paymentPanel.getByRole("button", { name:"Update card in Razorpay" }).count(),0);
  assert.equal(refreshes,1);

  method="card";
  await paymentPanel.getByRole("button", { name:"Refresh payment method" }).click();
  await paymentPanel.getByRole("button", { name:"Update card in Razorpay" }).waitFor();
  delayedCheckout={started:Promise.withResolvers(),release:Promise.withResolvers()};
  await paymentPanel.getByRole("button", { name:"Update card in Razorpay" }).click();
  try{
    await delayedCheckout.started.promise;
    allowed=false;
    await page.evaluate(() => {
      window.setBillingVisibility("hidden");
      window.setBillingVisibility("visible");
    });
    await page.getByRole("alert").getByText("The workspace owner manages billing.").waitFor();
  } finally{
    delayedCheckout.release.resolve();
  }
  assert.equal(await page.evaluate(() => window.cardCheckoutOpens),1);
  assert.equal(externalCheckoutRequests,0);

  allowed=true;
  subscription.status="pending";
  subscription.paidUntil=paidAt;
  recoveryUrl="https://rzp.io/rzp/CreditRecovery";
  await page.reload();
  const recoveryLink = paymentPanel.getByRole("link", { name:"Open Razorpay payment recovery" });
  await recoveryLink.waitFor();
  assert.equal(await paymentPanel.getByText("Next scheduled renewal", { exact:true }).count(),0);
  assert.equal(await recoveryLink.getAttribute("href"),recoveryUrl);
  assert.equal(await paymentPanel.getByRole("button", { name:"Update card in Razorpay" }).count(),0);
  assert.equal(checkoutPrepares,2);
  assert.equal(externalCheckoutRequests,0);
});

test("regional pricing preview reads both markets for an owner without offering regional checkout", { timeout: 20000 }, async t => {
  const { page, url } = await openFixture(t, { regionalPreview: true });
  const channels = ["widget", "whatsapp", "instagram"];
  const catalog = {
    preview: "regional-credit-preview-v1",
    checkoutAvailable: false,
    offers: [
      { market: "india", currency: "INR", version: "credit-subscription-inr-v2", interval: "month",
        amountMinor: 99900, monthlyCredits: 1000, channels,
        trial: { requiresAutopay: true, authorizationWindowHours: 6, minimumAccessHours: 66, maximumAccessHours: 72, firstChargeAfterSetupHours: 72 },
        recharge: { version: "credit-recharge-inr-v3", amountMinor: 19900, priceQuantity: 1000 } },
      { market: "international", currency: "USD", version: "credit-subscription-usd-v1", interval: "month",
        amountMinor: 1999, monthlyCredits: 1000, channels,
        trial: { requiresAutopay: true, authorizationWindowHours: 6, minimumAccessHours: 72, maximumAccessHours: 72, firstChargeAfterSetupHours: 78 },
        recharge: { version: "credit-recharge-usd-v1", amountMinor: 399, priceQuantity: 1000 } }
    ]
  };
  let previewReads = 0;
  let owner = false;
  let valid = true;
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route("**/api/**", route => {
    const request = new URL(route.request().url());
    assert.equal(route.request().method(), "GET");
    if (request.pathname.endsWith("/owner-access")) return route.fulfill({ status: owner ? 204 : 403 });
    if (request.pathname === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (request.pathname.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    if (request.pathname === "/api/checkout-plans") {
      assert.equal(request.searchParams.get("offer"), "regional-credit-preview-v1");
      previewReads++;
      return route.fulfill({ json: { ...catalog, checkoutAvailable: !valid } });
    }
    return route.fulfill({ status: 404 });
  });

  const panel = page.getByRole("region", { name: "Regional credit pricing preview" });
  await page.goto(url);
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(previewReads, 0);

  owner = true;
  await page.reload();
  for (const price of ["₹999", "₹199", "$19.99", "$3.99"]) await panel.getByText(price, { exact: false }).waitFor();
  await panel.getByText("Regional checkout and recharge are unavailable in this preview.").waitFor();
  await panel.getByRole("article").filter({ has: page.getByRole("heading", { name: "India", exact: true }) }).getByText(/first debit is scheduled 72 hours/).waitFor();
  assert.equal(await panel.getByRole("button").count(), 0);
  assert.equal(await panel.getByRole("link").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  valid = false;
  await page.reload();
  await panel.getByText("Regional pricing is currently unavailable.").waitFor();
  assert.equal(await panel.getByText("$19.99", { exact: false }).count(), 0);
  assert.equal(previewReads, 2);

  owner = false;
  await page.clock.fastForward(30001);
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(previewReads, 2);
});

test("owner reviews original USD mandate terms and retries the exact consent", { timeout: 120000 }, async t => {
  const { page, url } = await openFixture(t, { regionalConsent: true });
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 320, height: 900 });
  const terms = {
    consentVersion: "regional-mandate-v1", reviewId: "1a000000-0000-4000-8000-000000000001",
    countryCode: "BR", countryPolicyVersion: "fixture-country-v1", priceVersion: "credit-subscription-usd-v1", currency: "USD",
    netMinor: 1999, taxMinor: 100, totalMinor: 2099, authorizationMinor: 50, billingInterval: "month",
    billingIntervalCount: 1, monthlyCredits: 1000, channels: ["widget", "whatsapp", "instagram"],
    authorizationWindowHours: 6, trialHoursFromVerifiedAuthorization: 72, firstDebitHoursFromSetup: 78,
    validUntil: new Date(Date.now() + 600000).toISOString()
  };
  let readTerms = terms;
  const posts = [];
  let acceptedReview;
  const results = [503, 409, 200, 403];
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (path.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    if (!path.endsWith("/mandate-consent")) return route.fulfill({ status: 404 });
    if (request.method() === "GET") return route.fulfill({ json: { terms: readTerms, accepted: acceptedReview === readTerms.reviewId, checkoutAvailable: false } });
    posts.push(request.postDataJSON());
    const status = results.shift();
    if (status === 200) acceptedReview = readTerms.reviewId;
    return status === 200
      ? route.fulfill({ json: { status: "already_accepted", checkoutAvailable: false } })
      : route.fulfill({ status });
  });

  await page.goto(url, { timeout: 45000, waitUntil: "domcontentloaded" });
  const region = page.getByRole("region", { name: "Reviewed regional subscription terms" });
  await region.getByText("USD 20.99", { exact: true }).waitFor();
  await region.getByText("USD 0.50", { exact: true }).waitFor();
  const confirm = region.getByRole("checkbox");
  const accept = region.getByRole("button", { name: "Accept reviewed terms" });
  assert.equal(await accept.isDisabled(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  await confirm.check();
  await accept.click();
  await region.getByRole("alert").filter({ hasText: "Retry with the same reviewed terms" }).waitFor();
  await accept.click();
  await region.getByRole("alert").filter({ hasText: "reviewed terms changed" }).waitFor();
  assert.deepEqual(posts, [{ terms }, { terms }]);
  readTerms = { ...terms, reviewId: "1a000000-0000-4000-8000-000000000002", taxMinor: 200, totalMinor: 2199 };
  await region.getByRole("button", { name: "Load reviewed terms" }).click();
  await region.getByText("USD 21.99", { exact: true }).waitFor();
  assert.equal(await accept.isDisabled(), true);
  await confirm.check();
  await accept.click();
  await region.getByRole("status").filter({ hasText: "Reviewed terms accepted" }).waitFor();
  assert.deepEqual(posts[2], { terms: readTerms });

  await page.reload({ timeout: 45000, waitUntil: "domcontentloaded" });
  await region.getByRole("status").filter({ hasText: "Reviewed terms accepted" }).waitFor();
  assert.equal(await accept.count(), 0);
  assert.equal(posts.length, 3);

  readTerms = { ...readTerms, reviewId: "1a000000-0000-4000-8000-000000000003" };
  await page.reload({ timeout: 45000, waitUntil: "domcontentloaded" });
  await confirm.check();
  await accept.click();
  await page.getByRole("alert").filter({ hasText: "The workspace owner manages billing." }).waitFor();
  assert.equal(await region.count(), 0);
});

test("INR v2 keeps one setup request and treats the Checkout callback as unverified", { timeout: 60000 }, async t => {
  const { page, url } = await openFixture(t, { regionalConsent: true });
  const now = Date.now();
  const terms = {
    consentVersion: "regional-mandate-inr-72h-v2", reviewId: "1a000000-0000-4000-8000-000000000011",
    countryCode: "IN", countryPolicyVersion: "india-billing-country-v1",
    priceVersion: "credit-subscription-inr-v2", currency: "INR",
    netMinor: 99900, taxMinor: 0, totalMinor: 99900, authorizationMinor: 50,
    billingInterval: "month", billingIntervalCount: 1, monthlyCredits: 1000,
    channels: ["widget", "whatsapp", "instagram"], authorizationWindowHours: 6,
    minimumTrialHoursFromVerifiedAuthorization: 66, maximumTrialHoursFromVerifiedAuthorization: 72,
    firstDebitHoursFromSetup: 72, validUntil: new Date(now + 600000).toISOString()
  };
  const setup = {
    status: "ready", checkoutAvailable: true, publicKeyId: "rzp_test_India",
    subscriptionId: "sub_TestIndia", authorizationBefore: new Date(now + 6 * 3600000).toISOString(),
    firstDebitAt: new Date(now + 72 * 3600000).toISOString()
  };
  let accepted = false;
  let setupEnabled = false;
  const requests = [];
  await page.addInitScript(() => {
    window.testRazorpayCalls = [];
    window.Razorpay = class {
      constructor(options) {
        window.testRazorpayCalls.push({ key: options.key, subscription: options.subscription_id });
        this.options = options;
      }
      open() { this.options.handler({ razorpay_payment_id: "pay_UnverifiedFixture" }); }
    };
  });
  await page.route("https://checkout.razorpay.com/**", route => route.abort());
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ json: { billingMode: "regional-inr-qa" } });
    assert(path !== "/api/subscriptions/fixture" && !path.endsWith("/plans"), "Regional QA must not call the legacy billing router");
    if (path.endsWith("/mandate-consent")) {
      if (request.method() === "GET") {
        return route.fulfill({ json: { terms, accepted, checkoutAvailable: false, setupAvailable: setupEnabled } });
      }
      assert.deepEqual(request.postDataJSON(), { terms });
      accepted = true;
      return route.fulfill({ json: { status: "accepted", checkoutAvailable: false } });
    }
    if (path.endsWith("/mandate-setup")) {
      assert.equal(request.method(), "POST");
      assert.equal(accepted && setupEnabled, true);
      requests.push(request.postDataJSON());
      return route.fulfill({ json: setup });
    }
    return route.fulfill({ status: 404 });
  });

  const region = page.getByRole("region", { name: "Reviewed regional subscription terms" });
  const prepare = region.getByRole("button", { name: "Prepare Test Mode mandate" });
  const open = region.getByRole("button", { name: "Open Razorpay Test Mode Checkout" });
  await page.goto(url);
  await region.getByText(/lasts 66 to 72 hours/).waitFor();
  await region.getByRole("checkbox").check();
  await region.getByRole("button", { name: "Accept reviewed terms" }).click();
  await region.getByText("Reviewed terms accepted.").waitFor();
  assert.equal(await prepare.count(), 0);
  assert.equal(requests.length, 0);

  setupEnabled = true;
  await page.reload();
  await prepare.click();
  await region.getByText("Authorize before", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.testRazorpayCalls.length), 0);
  assert.equal(requests.length, 1);

  await page.reload();
  await prepare.click();
  await open.click();
  await region.getByRole("status").filter({ hasText: "Teviq must verify it before starting trial access" }).waitFor();
  assert.equal(requests.length, 3);
  assert.deepEqual(requests, Array(3).fill({ reviewId: terms.reviewId, requestId: requests[0].requestId }));
  assert.deepEqual(await page.evaluate(() => window.testRazorpayCalls), [{ key: setup.publicKeyId, subscription: setup.subscriptionId }]);
});

test("regional payment evidence keeps exact currency, tax and owner-only visibility", { timeout: 120000 }, async t => {
  const { page, url } = await openFixture(t, { regionalPaidHistory: true });
  let owner = true;
  let currency = "USD";
  let reads = 0;
  page.setDefaultTimeout(15000);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route("**/api/**", route => {
    const request = new URL(route.request().url());
    assert.equal(route.request().method(), "GET");
    if (request.pathname.endsWith("/owner-access")) return route.fulfill({ status: owner ? 204 : 403 });
    if (request.pathname === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (request.pathname.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    if (request.pathname.endsWith("/regional-payment-evidence")) {
      assert.equal(request.search, "");
      reads++;
      const usd = currency === "USD";
      return route.fulfill({ json: {
        payments: [{
          currency, netMinor: usd ? 1999 : 99900, taxMinor: usd ? 100 : 17982, totalMinor: usd ? 2099 : 117882,
          periodStart: "2026-11-21T23:45:00Z", periodEnd: "2026-12-21T23:45:00Z", paidAt: "2026-11-21T23:50:00Z",
          providerInvoiceId: "inv_ProviderPrivate", checkoutUrl: "https://checkout.example.invalid/private"
        }],
        hasOlderPayments: false
      } });
    }
    return route.fulfill({ status: 404 });
  });

  const history = page.getByRole("region", { name: "Regional Test Mode payments" });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  for (const amount of ["USD 19.99", "USD 1.00", "USD 20.99"]) {
    await history.getByText(amount, { exact: true }).waitFor();
  }
  await history.getByText("Paid 21 Nov 2026", { exact: true }).waitFor();
  assert.equal(await history.getByRole("link").count(), 0);
  assert.equal(await history.getByText("inv_ProviderPrivate").count(), 0);

  currency = "INR";
  await page.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
  for (const amount of ["INR 999.00", "INR 179.82", "INR 1,178.82"]) {
    await history.getByText(amount, { exact: true }).waitFor();
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  owner = false;
  await page.clock.fastForward(30001);
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await history.count(), 0);
  assert.equal(reads, 2);
});


test("regional spending caps keep the exact quote revision, retry once, and require fresh review on conflict", { timeout: 120000 }, async t => {
  const { page, url } = await openFixture(t, { regionalPaidCaps: true });
  const contractRequestId = "12425c05-6d6b-443a-ba44-4482b4c55e32";
  const originalRevision = "22425c05-6d6b-443a-ba44-4482b4c55e32";
  const concurrentRevision = "32425c05-6d6b-443a-ba44-4482b4c55e32";
  let policy = {
    contractRequestId, policyRequestId: originalRevision, currency: "USD",
    usagePriceVersion: "credit-recharge-usd-v1", dailyCapSubminor: "1", cycleCapSubminor: "0",
    businessTimezone: "UTC"
  };
  const writes = [];
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  let reads = 0;
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route("**/api/**", route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    if (pathname.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (pathname === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (pathname.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    if (pathname !== "/api/subscriptions/fixture/regional-spending-caps") return route.fulfill({ status: 404 });
    assert.ok(req.headers().authorization?.startsWith("Bearer "));
    if (req.method() === "GET") {
      reads++;
      return route.fulfill({ json: { policy } });
    }
    assert.equal(req.method(), "PUT");
    writes.push(req.postDataJSON());
    if (writes.length === 1) return route.fulfill({
      status: 503, json: { error: "regional_cap_save_unconfirmed", retryWithSameRequestId: true }
    });
    if (writes.length === 2) {
      policy = { ...policy, policyRequestId: writes[0].requestId, dailyCapSubminor: "9007199254740993",
        cycleCapSubminor: null, businessTimezone: "America/Sao_Paulo" };
      return route.fulfill({ json: { status: "already_recorded" } });
    }
    if (writes.length === 3) {
      policy = { ...policy, policyRequestId: concurrentRevision, dailyCapSubminor: null, cycleCapSubminor: "0" };
      return route.fulfill({ status: 409, json: { error: "policy_changed" } });
    }
    return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
  });

  await page.goto(url, { waitUntil: "commit", timeout: 20000 });
  const panel = page.getByRole("region", { name: "Regional spending caps · Staging" });
  const daily = panel.getByRole("textbox", { name: "Daily cap (USD)" });
  const cycle = panel.getByRole("textbox", { name: "Billing-cycle cap (USD)" });
  const timezone = panel.getByRole("textbox", { name: "Business time zone" });
  const save = panel.getByRole("button", { name: "Save regional caps" });
  try {
    await daily.waitFor({ timeout: 45000 });
  } catch (error) {
    throw new Error(`Regional cap policy did not render (reads=${reads}): ${pageErrors.join(", ")}`, { cause: error });
  }
  assert.equal(await daily.inputValue(), "0.00000001");
  assert.equal(await cycle.inputValue(), "0");

  await daily.fill("90071992.54740993");
  await cycle.fill("");
  await timezone.fill("America/Sao_Paulo");
  await save.click();
  const retry = panel.getByRole("button", { name: "Retry same save" });
  await retry.waitFor();
  assert.equal(await daily.isDisabled(), true);
  assert.equal(reads, 1);
  const { requestId, ...initialWrite } = writes[0];
  assert.match(requestId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(initialWrite, {
    contractRequestId, expectedPolicyRequestId: originalRevision, dailyCapSubminor: "9007199254740993",
    cycleCapSubminor: null, businessTimezone: "America/Sao_Paulo"
  });

  await retry.click();
  await save.waitFor();
  assert.equal(reads, 2);
  assert.deepEqual(writes[1], writes[0]);
  assert.equal(await daily.inputValue(), "90071992.54740993");
  assert.equal(await cycle.inputValue(), "");
  await daily.fill("0");
  await save.click();
  const load = panel.getByRole("button", { name: "Load current caps" });
  await load.waitFor();
  assert.equal(await save.count(), 0);
  assert.equal(reads, 2);
  assert.equal(writes[2].expectedPolicyRequestId, requestId);

  await load.click();
  await daily.waitFor();
  assert.equal(reads, 3);
  assert.equal(await daily.inputValue(), "");
  assert.equal(await cycle.inputValue(), "0");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await daily.fill("0.00000001");
  await save.click();
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(writes[3].expectedPolicyRequestId, concurrentRevision);
  assert.ok(writes[3].requestId !== writes[2].requestId);
});


test("regional prepaid balance separates blocked and held credits and hides on revocation", { timeout: 120000 }, async t => {
  const { page, url } = await openFixture(t, { regionalPrepaidBalance: true });
  const balance = {
    contractRequestId: "12425c05-6d6b-443a-ba44-4482b4c55e32", commercialVersion: "credit-subscription-usd-v1",
    currency: "USD", usagePriceVersion: "credit-recharge-usd-v1", postedTokens: "1609", availableTokens: "0",
    heldTokens: "501", consumedTokens: "103", adjustmentBlockedTokens: "1000", reviewBlockedTokens: "5"
  };
  let reads = 0;
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route("**/api/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ status: 204 });
    if (path === "/api/subscriptions/fixture") return route.fulfill({ json: { subscription: null } });
    if (path.endsWith("/plans")) return route.fulfill({ json: { checkoutAvailability: "unavailable" } });
    if (path !== "/api/subscriptions/fixture/regional-prepaid-balance") return route.fulfill({ status: 404 });
    assert.equal(req.method(), "GET");
    assert.ok(req.headers().authorization?.startsWith("Bearer "));
    if (++reads === 1) return route.fulfill({ json: { balance } });
    if (reads === 2) return route.fulfill({ json: { balance: { ...balance, availableTokens: "1000" } } });
    return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
  });

  await page.goto(url, { waitUntil: "commit", timeout: 25000 });
  const panel = page.getByRole("region", { name: "Regional prepaid credit balance · Staging" });
  await panel.getByText("Original billing currency USD.", { exact: false }).waitFor({ timeout: 45000 });
  for (const [label, amount] of [
    ["Available", "0"], ["Held for AI requests", "0.501"], ["Consumed", "0.103"],
    ["Blocked by payment adjustments", "1"], ["Blocked pending review", "0.005"], ["Total posted", "1.609"]
  ]) {
    const entry = panel.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
    assert.equal(await entry.locator("dd").innerText(), `${amount} credits`);
  }
  assert.equal(await panel.getByText(balance.contractRequestId).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  const refresh = panel.getByRole("button", { name: "Refresh prepaid balance" });
  await refresh.click();
  await panel.getByRole("alert").filter({ hasText: "Could not verify the regional prepaid balance." }).waitFor();
  assert.equal(await panel.locator("dl").count(), 0);
  await refresh.click();
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(reads, 3);
});

test("INR ₹199 wallet Checkout keeps one reviewed quote and grants no browser-side credits", { timeout: 60000 }, async t => {
  const { page, url } = await openFixture(t, { regionalPrepaidBalance: true });
  const packageVersion = "fixture-inr-200";
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  const balance = {
    contractRequestId: "1a000000-0000-4000-8000-000000000015", currency: "INR",
    commercialVersion: "credit-subscription-inr-v2", usagePriceVersion: "credit-recharge-inr-v2",
    postedTokens: "0", availableTokens: "0", heldTokens: "0", consumedTokens: "0",
    adjustmentBlockedTokens: "0", reviewBlockedTokens: "0"
  };
  let showCheckout = false;
  let quote;
  let windowMismatch = true;
  const writes = [];
  await page.addInitScript(() => {
    window.prepaidRazorpay = [];
    window.Razorpay = class {
      constructor(options) {
        this.options = options;
        window.prepaidRazorpay.push([options.key, options.order_id, options.amount, options.currency]);
      }
      open() { this.options.handler({ razorpay_payment_id: "pay_UnverifiedWalletFixture" }); }
    };
  });
  await page.route("https://checkout.razorpay.com/**", route => route.abort());
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/owner-access")) return route.fulfill({ json: { billingMode: "regional-inr-qa" } });
    assert(path !== "/api/subscriptions/fixture" && !path.endsWith("/plans"), "Regional QA must not call the legacy billing router");
    if (path.endsWith("/regional-prepaid-balance")) return route.fulfill({
      json: { balance, ...(showCheckout ? { checkout: { packageVersion, checkoutAvailable: true } } : {}) }
    });
    if (!path.includes("/regional-recharge/")) return route.fulfill({ status: 404 });
    assert.equal(request.method(), "POST");
    const body = request.postDataJSON();
    writes.push([path, body]);
    if (path.endsWith("/quote")) {
      assert.equal(body.packageVersion, packageVersion);
      quote = {
        quoteId: body.requestId, packageVersion, priceVersion: "credit-recharge-inr-v3", currency: "INR",
        creditTokens: 1000000, netMinor: 19900, totalMinor: 19900, taxBasisPoints: 0, taxMinor: 0, expiresAt
      };
      return route.fulfill({ json: { quote, checkoutAvailable: false } });
    }
    if (path.endsWith("/quote/accept")) {
      assert.deepEqual(body, { consentVersion: "regional-prepaid-v1", quote });
      return route.fulfill({ json: { status: "already_accepted", checkoutAvailable: false } });
    }
    if (path.endsWith("/order")) {
      assert.deepEqual(body, { requestId: quote.quoteId });
      return route.fulfill({ json: { status: "already_bound", checkoutAvailable: false } });
    }
    assert(path.endsWith("/" + quote.quoteId + "/checkout-window"));
    return route.fulfill({ json: {
      accessMode: "paid", checkoutAvailable: true, checkoutBefore: expiresAt,
      orderId: "order_IndiaQA", amountMinor: windowMismatch ? 20000 : 19900, currency: "INR", publicKeyId: "rzp_test_India"
    } });
  });

  const panel = page.getByRole("region", { name: /regional prepaid credit balance/i });
  const review = panel.getByRole("button", { name: "Review Test Mode recharge" });
  const open = panel.getByRole("button", { name: "Accept quote and open Test Mode Checkout" });
  await page.goto(url);
  await panel.getByText("Original billing currency INR", { exact: false }).waitFor();
  assert.equal(await review.count(), 0);
  assert.deepEqual(writes, []);

  showCheckout = true;
  await page.reload();
  await review.click();
  const originalId = quote.quoteId;
  await panel.getByText("1,000 prepaid credits. Total ₹199.00. GST collected ₹0.").waitFor();
  await open.click();
  await panel.getByRole("status").filter({ hasText: "Recharge could not be confirmed" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.prepaidRazorpay), []);

  windowMismatch = false;
  await page.reload();
  await review.click();
  assert.equal(quote.quoteId, originalId);
  await open.click();
  await panel.getByRole("status").filter({ hasText: "after Teviq verifies and posts the payment" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.prepaidRazorpay), [["rzp_test_India", "order_IndiaQA", 19900, "INR"]]);
  assert.equal(await panel.getByText("0 credits", { exact: true }).count(), 6);
  assert.equal(writes.length, 8);
});

test("regional Website usage renders settled credits, verified average and hides on owner denial", { timeout: 30000 }, async t => {
  const { page, url } = await openFixture(t, { regionalWebsiteUsage: true, regionalPaidHistory: true });
  await page.clock.setFixedTime(new Date("2026-12-26T20:00:00Z"));
  let sample = "insufficient";
  let authorized = true;
  await page.route("**/api/**", route => {
    const request = route.request();
    const endpoint = new URL(request.url());
    assert.equal(request.method(), "GET");
    assert.equal(request.headers().authorization, "Bearer fixture-billing-owner");
    if (endpoint.pathname.endsWith("/owner-access")) {
      return route.fulfill({ json: { billingMode: "regional-inr-qa" } });
    }
    if (endpoint.pathname.endsWith("/regional-payment-evidence")) {
      return route.fulfill({ json: { payments: [], hasOlderPayments: false } });
    }
    assert.equal(endpoint.pathname, "/api/staging-website-qa/usage/fixture", "Regional QA must remain independent of legacy billing");
    assert.deepEqual(Object.fromEntries(endpoint.searchParams), { from: "2026-11-28", to: "2026-12-27" });
    if (!authorized) return route.fulfill({ status: 403 });
    const measured = sample === "measured";
    return route.fulfill({ json: { from: "2026-11-28", to: "2026-12-27",
      consumedCredits: "0.495", matchedCredits: "0.495", aiConversations: measured ? 10 : 1,
      aiReplies: measured ? 11 : 1, averageCredits: measured ? "0.05" : null, sampleStatus: sample } });
  });

  await page.goto(url);
  const panel = page.getByRole("region", { name: "Website credit usage" });
  await panel.getByText("0.495 settled credits used").waitFor();
  await panel.getByText("Not enough verified Website conversations to calculate an average yet.").waitFor();
  await page.getByText("No verified regional Test Mode payments yet.").waitFor();
  assert.doesNotMatch(await panel.innerText(), /\b(?:tokens?|Groq|expenditure|provider)\b/i);
  sample = "measured";
  await panel.getByRole("button", { name: "Refresh Website usage" }).click();
  await panel.getByText("Average 0.05 credits per Website AI conversation").waitFor();
  authorized = false;
  await panel.getByRole("button", { name: "Refresh Website usage" }).click();
  await page.getByText("The workspace owner manages billing.").waitFor();
  assert.equal(await panel.count(), 0);
  assert.equal(await page.getByRole("region", { name: "Regional Test Mode payments" }).count(), 0);
});

test("regional Website usage quietly hides an unavailable route and rejects internal fields", { timeout: 30000 }, async t => {
  const { page, url } = await openFixture(t, { regionalWebsiteUsage: true });
  let status = 404;
  const read = Promise.withResolvers();
  await page.route("**/api/**", route => {
    const endpoint = new URL(route.request().url());
    if (endpoint.pathname.endsWith("/owner-access")) {
      return route.fulfill({ json: { billingMode: "regional-inr-qa" } });
    }
    assert.equal(endpoint.pathname, "/api/staging-website-qa/usage/fixture");
    if (status === 404) {
      read.resolve();
      return route.fulfill({ status });
    }
    return route.fulfill({ json: { ...Object.fromEntries(endpoint.searchParams), consumedCredits: "0.045",
      matchedCredits: "0.045", aiConversations: 1, aiReplies: 1, averageCredits: null,
      sampleStatus: "insufficient", internalCost: "private-source-value" } });
  });

  const response = page.waitForResponse(result => result.url().includes("/api/staging-website-qa/usage/"));
  await page.goto(url);
  await read.promise;
  await response;
  const panel = page.getByRole("region", { name: "Website credit usage" });
  await panel.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("heading", { name: "India billing · Test Mode" }).count(), 1);
  await page.getByRole("region", { name: "Regional Test Mode payments" }).waitFor({ state: "hidden" });

  status = 200;
  await page.reload();
  await panel.getByRole("alert").filter({ hasText: "Could not verify Website usage." }).waitFor();
  assert.equal(await panel.getByText(/settled credits/).count(), 0);
  assert.doesNotMatch(await page.locator("body").innerText(), /private-source-value/);
});
