import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("Playground clears private replies, drafts and session state on access changes", { timeout: 20000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": "window.location.origin" },
    plugins: [{
      name: "playground-team-fixture",
      enforce: "pre",
      resolveId(source) {
        if (source === "../lib/workspaceTeam") return "\0fixture-playground-team";
        return null;
      },
      load(id) {
        if (id === "\0fixture-playground-team") return "export const workspaceTeamAvailable = () => true;";
        return null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  page.setDefaultTimeout(5000);
  await page.clock.install();
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setPlaygroundVisibility = value => {
      visibility = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });

  let allowed = false;
  const requests = [];
  const followup = { started: Promise.withResolvers(), release: Promise.withResolvers(), settled: Promise.withResolvers() };
  await page.route(/\/api\/chat\/playground(?:\/.*)?$/, async route => {
    assert.equal(route.request().headers().authorization, "Bearer fixture-playground-admin");
    if (route.request().method() === "GET") {
      assert.equal(new URL(route.request().url()).pathname, "/api/chat/playground/fixture/access");
      return route.fulfill({ status: allowed ? 204 : 403 });
    }
    assert.equal(route.request().method(), "POST");
    requests.push(route.request().postDataJSON());
    if (requests.length === 2) {
      followup.started.resolve();
      await followup.release.promise;
      try {
        return await route.fulfill({ json: { reply: "Late private reply", sessionToken: "late-token" } });
      } finally {
        followup.settled.resolve();
      }
    }
    return route.fulfill({ json: { reply: "Current private reply", sessionToken: "current-token" } });
  });
  await page.goto(new URL("/tests/fixtures/playground-access.html", server.resolvedUrls.local[0]).href);
  const question = page.getByLabel("Customer question");
  const send = page.getByRole("button", { name: "Send to Support Brain" });
  const retry = page.getByRole("button", { name: "Check Playground access again" });
  await retry.waitFor();
  assert.equal(await question.count(), 0);
  assert.equal(requests.length, 0);

  allowed = true;
  await retry.click();
  await question.fill("Synthetic private question");
  await send.click();
  await page.getByText("Current private reply", { exact: true }).waitFor();
  await question.fill("Synthetic pending follow-up");
  await send.click();
  try {
    await followup.started.promise;
    assert.equal(requests[1].sessionToken, "current-token");
    allowed = false;
    await page.clock.fastForward(30001);
    await retry.waitFor();
    assert.equal(await question.count(), 0);
    assert.equal(await page.getByText("Current private reply", { exact: true }).count(), 0);
  } finally {
    followup.release.resolve();
  }
  await followup.settled.promise;
  assert.equal(await page.getByText("Late private reply", { exact: true }).count(), 0);
  allowed = true;
  await retry.click();
  await question.waitFor();
  assert.equal(await question.inputValue(), "Suggest earbuds for calls");
  await send.click();
  await page.getByText("Current private reply", { exact: true }).waitFor();
  assert.equal(requests[2].sessionToken, undefined);

  allowed = false;
  await page.evaluate(() => {
    window.setPlaygroundVisibility("hidden");
    window.setPlaygroundVisibility("visible");
  });
  await retry.waitFor();
  assert.equal(await page.getByText("Current private reply", { exact: true }).count(), 0);
  assert.equal(requests.length, 3);
});
