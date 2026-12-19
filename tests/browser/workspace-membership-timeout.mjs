import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("workspace membership timeout clears stale access and later polling restores only the current role", { timeout: 20000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' },
    plugins: [{
      name: "workspace-membership-timeout-fixture",
      enforce: "pre",
      resolveId(source) {
        return source === "../lib/workspaceTeam" ? "\0workspace-team-fixture" : null;
      },
      load(id) {
        return id === "\0workspace-team-fixture" ? "export const workspaceTeamAvailable = () => true;" : null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const stalledRequest = Promise.withResolvers();
  const releaseStaleResponse = Promise.withResolvers();
  t.after(() => releaseStaleResponse.resolve());
  let requests = 0;
  await page.route("**/api/workspace-team", async route => {
    const requestNumber = ++requests;
    assert.equal(route.request().headers().authorization, "Bearer fixture-owner-session");
    if (requestNumber === 2) {
      stalledRequest.resolve();
      await releaseStaleResponse.promise;
    }
    return route.fulfill({ json: { workspaces: [{
      brand_id: "fixture-workspace",
      brand_name: "QA Workspace",
      role: requestNumber > 2 ? "admin" : "owner"
    }] } });
  });
  await page.clock.install();
  await page.goto(new URL("/tests/fixtures/workspace-membership-timeout.html", server.resolvedUrls.local[0]).href);
  const owner = page.getByText("QA Workspace / owner", { exact: true });
  await owner.waitFor();
  await page.clock.fastForward(30001);
  await stalledRequest.promise;
  assert.equal(await owner.count(), 1);
  await page.clock.fastForward(10001);
  await page.getByRole("alert").getByText(/Workspace access could not be verified/).waitFor();
  await owner.waitFor({ state: "hidden" });
  releaseStaleResponse.resolve();
  await page.clock.fastForward(20001);
  await page.getByText("QA Workspace / admin", { exact: true }).waitFor();
  assert.equal(await owner.count(), 0);
  assert.equal(await page.getByRole("alert").count(), 0);
});
