import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("owner details clear on tab changes and when another tab receives a definitive access denial", { timeout: 25000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' }
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setTestVisibility = state => {
      visibility = state;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  const first = await context.newPage();
  const second = await context.newPage();
  const pending = Promise.withResolvers();
  const completePending = Promise.withResolvers();
  const firstVisibleRead = Promise.withResolvers();
  const completeVisibleRead = Promise.withResolvers();
  t.after(() => completePending.resolve());
  t.after(() => completeVisibleRead.resolve());
  let denied = false;
  let delaySecond = false;
  let receivedRecheck = false;
  let currentMember = "member-before-visibility";
  const email = "pending@example.test";

  await context.route("**/api/workspace-team/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "PATCH") {
      assert.ok(denied);
      return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
    }
    if (request.method() === "POST") {
      pending.resolve();
      await completePending.promise;
      return route.fulfill({ status: 201, json: { token: "late-private-invitation-code" } }).catch(() => {});
    }
    if (path.endsWith("/members") && request.frame().page() === second && delaySecond) {
      delaySecond = false;
      firstVisibleRead.resolve();
      await completeVisibleRead.promise;
    }
    if (denied) {
      if (request.frame().page() === second && path.endsWith("/members")) receivedRecheck = true;
      return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
    }
    if (path.endsWith("/members")) return route.fulfill({ json: {
      ownerUserId: "owner", members: [{ userId: currentMember, role: "agent", status: "active" }],
      paidEntitlements: { seatLimit: 3, customPermissions: false }
    } });
    if (path.endsWith("/invitations")) return route.fulfill({ json: { invitations: [{
      id: "test-invite", email, role: "agent", expiresAt: "2026-12-20T14:00:00Z"
    }] } });
    if (path.endsWith("/member-audit")) return route.fulfill({ json: { events: [] } });
    return route.fulfill({ status: 404 });
  });

  const url = new URL("/tests/fixtures/workspace-member-removal.html", server.resolvedUrls.local[0]).href;
  await Promise.all([first.goto(url), second.goto(url)]);
  const owner = page => page.getByText("Owner access", { exact: true });
  await Promise.all([owner(first).waitFor(), owner(second).waitFor()]);

  await second.evaluate(() => window.setTestVisibility("hidden"));
  await second.getByRole("heading", { name: "Workspace team" }).waitFor({ state: "detached" });
  delaySecond = true;
  currentMember = "member-after-visibility";
  await second.evaluate(() => window.setTestVisibility("visible"));
  await firstVisibleRead.promise;
  await second.getByText("Loading team details…", { exact: true }).waitFor();
  assert.equal(await second.getByText(email, { exact: true }).count(), 0);
  assert.equal(await second.getByText("member-before-visibility", { exact: true }).count(), 0);
  completeVisibleRead.resolve();
  await second.getByText("member-after-visibility", { exact: true }).waitFor();

  await second.getByRole("textbox", { name: "Email address", exact: true }).fill("new@example.test");
  await second.getByRole("button", { name: "Create invitation", exact: true }).click();
  await pending.promise;
  denied = true;
  await first.getByRole("button", { name: "Suspend", exact: true }).click();
  await Promise.all([owner(first).waitFor({ state: "detached" }), owner(second).waitFor({ state: "detached" })]);
  completePending.resolve();
  await second.getByRole("heading", { name: "Workspace team" }).waitFor({ state: "detached" });
  assert.equal(receivedRecheck, true);
  assert.equal(await second.getByText(email, { exact: true }).count(), 0);
  assert.equal(await second.locator('input[value="late-private-invitation-code"]').count(), 0);
});
