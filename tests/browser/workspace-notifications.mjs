import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("owner notification history, read controls and mobile denial", { timeout: 25_000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: {
      "import.meta.env.VITE_API_BASE_URL": "window.location.origin",
      "import.meta.env.VITE_WORKSPACE_NOTIFICATIONS_STAGING_ENABLED": JSON.stringify("true"),
    },
    plugins: [{
      name: "notification-fixture-auth",
      enforce: "pre",
      resolveId(source) {
        return source.endsWith("/AuthContext") ? "notification-fixture:auth" : null;
      },
      load(id) {
        return id === "notification-fixture:auth" ? "export const useTeviqAuth = () => ({ isDemoSession: false, user: null });" : null;
      },
      transform(source, id) {
        if (!id.endsWith("/tests/fixtures/mobile-workspace-layout.jsx")) return;
        return `import { setAuthTokenGetter } from "/src/services/api.js";
          setAuthTokenGetter(async () => "synthetic-test-only");
          ${source}`;
      },
    }],
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5_000);
  let initialRead = false;
  let denied = false;
  let allRead = false;
  const event = {
    id: "5", kind: "trial_credits_carried", at: "2026-12-26T14:00:00Z",
    creditTokens: 125500, totalTokens: 1125500,
  };
  await page.route("**/api/workspace-notifications/**", async route => {
    const url = new URL(route.request().url());
    assert.match(url.pathname, /\/owner-qa(?:\/|$)/);
    if (denied) return route.fulfill({ status: 403 });
    if (route.request().method() === "PUT") {
      if (url.pathname.endsWith("/read-all")) {
        allRead = true;
        initialRead = true;
      } else {
        assert.ok(url.pathname.endsWith("/5"));
        initialRead = route.request().postDataJSON().read;
      }
      return route.fulfill({ status: 204 });
    }
    if (url.searchParams.has("before")) {
      assert.equal(url.searchParams.get("before"), "5");
      return route.fulfill({ json: { events: [{
        id: "4", kind: "payment_succeeded", at: "2026-12-25T14:00:00Z", read: allRead,
      }], unread: allRead ? 0 : initialRead ? 1 : 2, next: null } });
    }
    return route.fulfill({ json: { events: [{ ...event, read: initialRead }],
      unread: allRead ? 0 : initialRead ? 1 : 2, next: "5" } });
  });
  await page.goto(new URL("/tests/fixtures/mobile-workspace-layout.html", server.resolvedUrls.local[0]).href);
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
  const history = page.getByRole("region", { name: "Notification history" });
  await history.getByText(/125\.5 unused trial credits/).waitFor();
  await history.getByRole("button", { name: "Load earlier notifications" }).click();
  await history.getByText("Subscription payment confirmed").waitFor();
  await history.getByRole("button", { name: "Mark as read", exact: true }).first().click();
  await page.getByRole("button", { name: "Notifications, 1 unread" }).waitFor();
  await history.getByRole("button", { name: "Mark as unread", exact: true }).first().click();
  await page.getByRole("button", { name: "Notifications, 2 unread" }).waitFor();
  await history.getByRole("button", { name: "Mark all as read" }).click();
  await page.getByRole("button", { name: "Notifications", exact: true }).waitFor();
  assert.equal(allRead, true);
  await page.keyboard.press("Escape");
  await history.waitFor({ state: "hidden" });
  denied = true;
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  await page.getByRole("button", { name: "Notifications", exact: true }).waitFor({ state: "hidden" });
  await history.waitFor({ state: "hidden" });
});
