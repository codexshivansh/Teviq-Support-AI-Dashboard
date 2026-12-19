import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("Analytics and Overview hide metrics on access denial or timeout and recover on a fresh read", { timeout: 15000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' },
    plugins: [{
      name: "analytics-workspace-team-fixture",
      enforce: "pre",
      resolveId(source) {
        return source === "../lib/workspaceTeam" ? "\0analytics-workspace-team-fixture" : null;
      },
      load(id) {
        return id === "\0analytics-workspace-team-fixture" ? "export const workspaceTeamAvailable = () => true;" : null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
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
    await page.goto(new URL("/tests/fixtures/analytics-access.html" + screen, server.resolvedUrls.local[0]).href);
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
