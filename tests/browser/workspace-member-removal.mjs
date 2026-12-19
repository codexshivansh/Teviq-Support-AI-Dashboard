import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("owner confirmation removes a member and refreshes capacity and audit", { timeout: 15000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' }
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const changes = [];
  let removed = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "PATCH") {
      changes.push([path, request.postDataJSON()]);
      removed = true;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/members")) return route.fulfill({ json: {
      ownerUserId: "owner", members: removed ? [] : [{ userId: "agent", status: "active", role: "agent" }],
      paidEntitlements: { seatLimit: 3, customPermissions: false }
    } });
    if (path.endsWith("/invitations")) return route.fulfill({ json: { invitations: [] } });
    if (path.endsWith("/member-audit")) return route.fulfill({ json: { events: removed ? [{
      id: "audit-entry", previous_status: "active", new_status: "removed",
      member_user_id: "agent", occurred_at: "2026-12-18T00:00:00Z"
    }] : [] } });
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto(new URL("/tests/fixtures/workspace-member-removal.html", server.resolvedUrls.local[0]).href);
  await page.getByText("2 active · 0 reserved · 1 available of 3", { exact: true }).waitFor();
  const remove = page.getByRole("button", { name: "Remove", exact: true });
  await remove.click();
  const confirmation = page.getByRole("group", { name: "Remove member access?" });
  const keep = confirmation.getByRole("button", { name: "Keep member" });
  assert.equal(await keep.evaluate(node => node === document.activeElement), true);
  assert.deepEqual(changes, []);
  await keep.click();
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await remove.evaluate(node => node === document.activeElement), true);
  assert.deepEqual(changes, []);
  await remove.click();
  await confirmation.getByRole("button", { name: "Confirm removal" }).click();
  await page.getByText("Member removed.", { exact: true }).waitFor();
  await page.getByText("1 active · 0 reserved · 2 available of 3", { exact: true }).waitFor();
  assert.equal(await remove.count(), 0);
  assert.deepEqual(changes, [["/api/workspace-team/fixture/members/agent/status", { status: "removed" }]]);
  await page.getByText("Membership activity", { exact: true }).click();
  await page.getByText("Status: active → removed", { exact: true }).waitFor();
});
