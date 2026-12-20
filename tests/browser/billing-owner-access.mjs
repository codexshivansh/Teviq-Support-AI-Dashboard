import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

async function openFixture(t) {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": "window.location.origin" },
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
    if (path === "/api/subscriptions/plans") {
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
    const catalogRecovered = page.waitForResponse(response => response.url().endsWith("/api/subscriptions/plans") && response.ok());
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
    if (path === "/api/subscriptions/plans") {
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
    if (path === "/api/subscriptions/plans") return route.fulfill({ json: starter });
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
    if (path === "/api/subscriptions/plans") return route.fulfill({ json: starter });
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
