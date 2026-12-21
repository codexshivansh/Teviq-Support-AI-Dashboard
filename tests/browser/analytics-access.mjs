import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

async function openAnalyticsFixture(t, { creditBilling = false } = {}) {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' },
    plugins: [{
      name: "analytics-workspace-team-fixture",
      enforce: "pre",
      resolveId(source) {
        if (creditBilling && source === "../lib/billingTest") return "\0analytics-billing-fixture";
        return source === "../lib/workspaceTeam" ? "\0analytics-workspace-team-fixture" : null;
      },
      load(id) {
        if (id === "\0analytics-billing-fixture") return "export const billingTestAvailable = () => true;";
        return id === "\0analytics-workspace-team-fixture" ? "export const workspaceTeamAvailable = () => true;" : null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  return {
    page,
    fixtureUrl: new URL("/tests/fixtures/analytics-access.html", server.resolvedUrls.local[0]).href
  };
}

test("delegated Analytics shows ledger-backed credit usage and clears it after revocation", { timeout: 20000 }, async t => {
  const { page, fixtureUrl } = await openAnalyticsFixture(t, { creditBilling: true });
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 740 });
  let authorized = true;
  const ranges = [];
  const financialReads = [];
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.startsWith("/api/wallet/") || path.startsWith("/api/subscriptions/")) financialReads.push(path);
    if (path === "/api/analytics/fixture") return route.fulfill({ json: {
      totalConversations: 73, deflectionRate: { rate: 0.2 }, escalationRate: { rate: 0, escalatedCount: 0 },
      responseTimeStats: { medianMs: 24, sampleCount: 0, trend: [] }, failedAnswersCount: 0,
      escalationTrend: [], topQuestions: [], topIntents: [], topUnresolvedQuestions: []
    } });
    if (path === "/api/analytics/fixture/credit-usage") {
      assert.equal(route.request().headers().authorization, "Bearer fixture-session");
      if (!authorized) return route.fulfill({ status: 403 });
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const days = 1 + (Date.parse(to) - Date.parse(from)) / 86400000;
      ranges.push(days);
      const manualOnlyDay = new Date(Date.parse(to) - 86400000).toISOString().slice(0, 10);
      const dailyChannels = days === 7 ? [
        { day: manualOnlyDay, channel: "instagram", credits: "0", aiConversations: 0, humanConversations: 1,
          aiReplies: 0, humanReplies: 2 },
        { day: to, channel: "whatsapp", credits: "3.2", aiConversations: 2, humanConversations: 1,
          aiReplies: 3, humanReplies: 1 }
      ] : undefined;
      return route.fulfill({ json: { usage: {
        from, to, consumedCredits: days === 7 ? "3.2" : "11.6", completedRequests: 14, pendingRequests: 1,
        channels: days === 7 ? { website: "0", whatsapp: "3.2", instagram: "0" }
          : { website: "7.4", whatsapp: "3.2", instagram: "1" },
        conversations: { ai: 10, human: 2, aiReplies: 11, humanReplies: 3, averageCredits: "1.12",
          playgroundCredits: "0.2", otherCredits: "0.2" },
        daily: [{ day: to, credits: days === 7 ? "3.2" : "11.6" }], dailyChannels
      } } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(fixtureUrl);
  const report = page.getByRole("region", { name: "Credit usage" });
  await report.getByText("11.6 credits used", { exact: true }).waitFor();
  await report.getByText("Average 1.12 credits per AI conversation").waitFor();
  await report.getByText("11 AI replies · 3 team replies").waitFor();
  await report.getByText("3.2 credits", { exact: true }).waitFor();
  await report.getByLabel("Usage range").selectOption("7");
  await report.getByText("3.2 credits used", { exact: true }).waitFor();
  assert.deepEqual(ranges, [30, 7]);
  await report.getByText("Usage history", { exact: true }).click();
  const manualDay = report.getByRole("button", { name: /\d{4}-\d{2}-\d{2}, 0 credits/ });
  const settledDay = report.getByRole("button", { name: /\d{4}-\d{2}-\d{2}, 3\.2 credits/ });
  assert.equal(await manualDay.getAttribute("aria-expanded"), "false");
  await manualDay.press("Enter");
  const manualDetails = report.locator(`[id="${await manualDay.getAttribute("aria-controls")}"]`);
  await manualDetails.getByText("Instagram", { exact: true }).waitFor();
  await manualDetails.getByText("Team replies", { exact: true }).waitFor();
  await manualDetails.getByText("2", { exact: true }).waitFor();
  await settledDay.press("Enter");
  await manualDetails.waitFor({ state: "hidden" });
  const settledDetails = report.locator(`[id="${await settledDay.getAttribute("aria-controls")}"]`);
  await settledDetails.getByText("WhatsApp", { exact: true }).waitFor();
  await settledDetails.getByText("3.2 credits", { exact: true }).waitFor();
  assert.ok(await report.evaluate(node => node.scrollWidth <= node.clientWidth));
  await report.getByLabel("Group by").selectOption("week");
  await report.getByText(/^Week of /).waitFor();
  assert.ok(await report.evaluate(node => node.scrollWidth <= node.clientWidth));
  authorized = false;
  await page.clock.fastForward(30001);
  await report.waitFor({ state: "detached" });
  assert.equal(await page.getByText("73", { exact: true }).count(), 1);
  assert.deepEqual(financialReads, []);
});

test("Analytics and Overview hide metrics on access denial or timeout and recover on a fresh read", { timeout: 15000 }, async t => {
  const { page, fixtureUrl } = await openAnalyticsFixture(t);
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setFixtureVisibility = value => {
      visibility = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  const metrics = {
    totalConversations: 73, deflectionRate: { rate: 0.2 }, escalationRate: { rate: 0, escalatedCount: 0, totalConversations: 73 },
    responseTimeStats: { medianMs: 24, sampleCount: 0, trend: [] }, failedAnswersCount: 0,
    escalationTrend: [], topQuestions: [], topIntents: [], topUnresolvedQuestions: []
  };
  let denial;
  let stall;
  let total = 73;
  await page.clock.install();
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/analytics/fixture" || path === "/api/knowledge/fixture/documents") {
      if (stall && path === "/api/analytics/fixture") {
        const current = stall;
        current.started.resolve();
        await current.release.promise;
        return route.fulfill({ json: metrics });
      }
      if (denial) {
        const current = denial;
        if (path === "/api/analytics/fixture") current.started.resolve();
        await current.release.promise;
        return route.fulfill({ status: 403, json: {} });
      }
      return route.fulfill({ json: path.includes("/analytics/") ? { ...metrics, totalConversations: total } : { stats: { documentCount: 11, chunkCount: 17 } } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  for (const screen of ["", "?overview"]) {
    denial = null;
    total = 73;
    await page.goto(fixtureUrl + screen);
    const metric = page.getByText("73", { exact: true });
    await metric.waitFor();
    if (screen) await page.getByText("11", { exact: true }).waitFor();
    denial = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    try {
      await page.evaluate(() => {
        window.setFixtureVisibility("hidden");
        window.setFixtureVisibility("visible");
      });
      await denial.started.promise;
      await metric.waitFor({ state: "detached", timeout: 5000 });
    } finally {
      denial.release.resolve();
    }
    if (screen) await page.getByText("Knowledge docs", { exact: true }).waitFor();
    else await page.getByText("You do not have access to this workspace’s Analytics.", { exact: true }).waitFor();
    assert.equal(await metric.count(), 0);
    assert.equal(await page.getByText("11", { exact: true }).count(), 0);

    denial = null;
    await page.reload();
    await metric.waitFor();
    stall = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    try {
      await page.clock.fastForward(30001);
      await stall.started.promise;
      await page.clock.fastForward(10001);
      await page.getByText(screen ? "Overview access could not be checked." : "Analytics access could not be checked.",
        { exact: true }).waitFor();
      assert.equal(await metric.count(), 0);
      assert.equal(await page.getByText("11", { exact: true }).count(), 0);
    } finally {
      stall.release.resolve();
      stall = null;
    }
    total = 91;
    await page.clock.fastForward(20001);
    await page.getByText("91", { exact: true }).waitFor();
    assert.equal(await metric.count(), 0);
  }
});

test("Growth report revocation clears contributor pages while ordinary Analytics and live usage continue", { timeout: 20000 }, async t => {
  const { page, fixtureUrl } = await openAnalyticsFixture(t);
  await page.clock.install();
  const metrics = {
    totalConversations: 73, deflectionRate: { rate: 0.2 },
    escalationRate: { rate: 0, escalatedCount: 0, totalConversations: 73 },
    responseTimeStats: { medianMs: 24, sampleCount: 0, trend: [] }, failedAnswersCount: 0,
    escalationTrend: [], topQuestions: [], topIntents: [], topUnresolvedQuestions: []
  };
  let allowed = true;
  let paginationAllowed = true;
  let accessReads = 0;
  let reportReads = 0;
  let tokens = 4132;
  let stall;
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    assert.equal(route.request().headers().authorization, "Bearer fixture-session");
    if (url.pathname === "/api/analytics/fixture") return route.fulfill({ json: metrics });
    if (url.pathname === "/api/ai-trial/fixture") {
      return route.fulfill({ json: { meteringEnabled: true, calls: 7, tokens, trial: null, estimatedUsd: 10 } });
    }
    assert.equal(url.pathname, "/api/workspace-team/fixture/activity-analytics");
    if (url.searchParams.get("view") === "access") {
      accessReads++;
      if (stall) {
        const request = stall;
        request.started.resolve();
        await request.release.promise;
      }
      return allowed ? route.fulfill({ status: 204 }) : route.fulfill({ status: 403, json: {} });
    }
    reportReads++;
    if (!allowed) return route.fulfill({ status: 403, json: {} });
    const cursor = url.searchParams.get("after");
    if (cursor && !paginationAllowed) return route.fulfill({ status: 503, json: {} });
    const actorId = cursor ? "qa-second-contributor" : "qa-first-contributor";
    return route.fulfill({ json: {
      contributors: [{ actorId, replies: 1, assignments: 2, handoffs: 3 }],
      next: cursor ? null : actorId
    } });
  });

  await page.goto(fixtureUrl);
  const metric = page.getByText("73", { exact: true });
  const first = page.getByText("qa-first-contributor", { exact: true });
  const second = page.getByText("qa-second-contributor", { exact: true });
  const refresh = page.getByRole("button", { name: "Refresh team activity", exact: true });
  const loadMore = page.getByRole("button", { name: "Load more contributors", exact: true });
  await page.getByText("AI credits today", { exact: false }).waitFor();
  await page.getByText("4.132", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Estimated Groq cost/).count(), 0);
  await page.getByRole("button", { name: "View team activity", exact: true }).click();
  await first.waitFor();
  await loadMore.click();
  await second.waitFor();
  await page.clock.fastForward(30001);
  await page.waitForFunction(() => document.body.innerText.includes("qa-second-contributor"));
  assert.equal(await first.count(), 1);
  assert.equal(reportReads, 2);

  allowed = false;
  tokens = 5418;
  await page.clock.fastForward(30001);
  await page.getByRole("alert").getByText(/authorized Growth teams/).waitFor();
  await page.getByText("5.418", { exact: true }).waitFor();
  assert.equal(await first.count(), 0);
  assert.equal(await second.count(), 0);
  assert.equal(await metric.count(), 1);
  assert.equal(accessReads, 2);
  assert.equal(reportReads, 2);

  allowed = true;
  await refresh.click();
  await first.waitFor();
  stall = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  try {
    await page.clock.fastForward(30001);
    await stall.started.promise;
    await page.clock.fastForward(10001);
    await page.getByRole("alert").getByText("Team activity access could not be checked. Try again.").waitFor();
    assert.equal(await first.count(), 0);
    assert.equal(await metric.count(), 1);
  } finally {
    stall.release.resolve();
    stall = null;
  }
  await page.clock.runFor(50);
  assert.equal(await first.count(), 0);

  await refresh.click();
  await first.waitFor();
  paginationAllowed = false;
  await loadMore.click();
  await page.getByRole("alert").getByText("Team activity access could not be checked. Try again.").waitFor();
  assert.equal(await first.count(), 0);
});
