import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("changing the signed-in account clears the previous account's team activity", { timeout: 15000 }, async t => {
  const fixtures = {
    AuthContext: `
      import { useSyncExternalStore } from "react";
      let account = "account-a";
      const listeners = new Set();
      window.switchFixtureAccount = id => {
        account = id;
        for (const listener of listeners) listener();
      };
      function subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }
      export function useTeviqAuth() {
        const id = useSyncExternalStore(subscribe, () => account);
        return { isLoaded: true, isAuthenticated: true, isDemoSession: false,
          user: { id }, getAuthToken: async () => id };
      }
    `,
    workspaceTeam: `
      export const workspaceTeamAvailable = () => true;
      export const workspaceActivityPath = "/team/activity";
      export const workspaceInvitationPath = "/team/invitation";
    `
  };
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    plugins: [{
      name: "team-activity-account-fixture",
      enforce: "pre",
      resolveId(source) {
        const name = source.split("/").at(-1);
        return Object.hasOwn(fixtures, name) ? "\0team-activity-fixture:" + name : null;
      },
      load(id) {
        return id.startsWith("\0team-activity-fixture:") ? fixtures[id.split(":")[1]] : null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const secondRequest = Promise.withResolvers();
  const releaseSecondResponse = Promise.withResolvers();
  t.after(() => releaseSecondResponse.resolve());
  await page.route("**/api/**", async route => {
    const request = route.request();
    if (!new URL(request.url()).pathname.endsWith("/workspace-team/activity")) {
      return route.fulfill({ json: { transfers: [] } });
    }
    const isSecondAccount = request.headers().authorization === "Bearer account-b";
    const older = new URL(request.url()).searchParams.get("after") === "first";
    if (isSecondAccount) {
      secondRequest.resolve();
      await releaseSecondResponse.promise;
    }
    return route.fulfill({ json: { activity: [{
      id: isSecondAccount ? "second" : older ? "older" : "first",
      workspaceName: isSecondAccount ? "Account B workspace" : older ? "Account A older workspace" : "Account A private workspace",
      kind: "membership_status_changed", status: "active",
      read: false, occurredAt: "2026-12-18T00:00:00Z"
    }], next: isSecondAccount || older ? null : "first" } });
  });
  await page.goto(new URL("/tests/fixtures/team-activity-account-switch.html", server.resolvedUrls.local[0]).href);
  const previous = page.getByText("Account A private workspace", { exact: true });
  await previous.waitFor();
  const loadOlder = page.getByRole("button", { name: "Load older activity" });
  await loadOlder.click();
  const older = page.getByText("Account A older workspace", { exact: true });
  await older.waitFor();
  await loadOlder.waitFor({ state: "hidden" });
  assert.equal(await previous.count(), 1);
  try {
    await page.evaluate(() => window.switchFixtureAccount("account-b"));
    await page.getByText("Loading activity…", { exact: true }).waitFor({ timeout: 5000 });
    await secondRequest.promise;
    assert.equal(await previous.count(), 0);
    assert.equal(await older.count(), 0);
    assert.equal(await page.getByRole("button", { name: "Mark as read" }).count(), 0);
  } finally {
    releaseSecondResponse.resolve();
  }
  await page.getByText("Account B workspace", { exact: true }).waitFor();
  assert.equal(await previous.count(), 0);
});
