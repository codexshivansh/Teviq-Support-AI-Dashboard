import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("returning to a platform workspace rechecks access and hides revoked setup data", async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  const fixturePath = "/tests/fixtures/platform-workspace-scope.html";
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setTestVisibility = state => {
      visibility = state;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  let allowed = true;
  let setupReads = 0;
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    assert.equal(request.headers().authorization, "Bearer qa-browser-token");
    const path = new URL(request.url()).pathname;
    let response;
    if (path.endsWith("/me")) response = { json: { role: "support_staff" } };
    if (path.endsWith("/owner-transfers")) response = { json: { transfers: [] } };
    if (path.endsWith("/workspaces")) response = { json: { workspaces: [{ brandId: "scope-qa", name: "Scope QA" }] } };
    if (path.endsWith("/scope-qa/setup")) {
      setupReads += 1;
      response = allowed
        ? { json: { name: "Scope QA", scopeExpiresAt: new Date(Date.now() + 60000).toISOString(), websiteInstallationConfirmed: true } }
        : { status: 403, json: { error: "workspace_access_denied" } };
    }
    assert.ok(response, path);
    await route.fulfill({ ...response, headers: cors });
  });
  await page.goto(new URL(fixturePath, server.resolvedUrls.local[0]).href);
  await page.getByRole("button", { name: "View setup status" }).click();
  const status = page.getByText("Installation confirmed", { exact: true });
  await status.waitFor();
  allowed = false;
  await page.evaluate(() => window.setTestVisibility("hidden"));
  await status.waitFor({ state: "hidden" });
  assert.equal(setupReads, 1);
  await page.evaluate(() => window.setTestVisibility("visible"));
  await page.getByRole("alert").getByText("Platform team access is unavailable for this session.").waitFor();
  assert.equal(setupReads, 2);
  assert.equal(await status.count(), 0);
});
