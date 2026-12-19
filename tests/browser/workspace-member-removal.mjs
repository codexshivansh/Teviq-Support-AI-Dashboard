import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("owner can review a full plan and remove a member by keyboard without losing focus", { timeout: 15000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' }
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  page.setDefaultTimeout(5000);
  const changes = [];
  const releaseFailure = Promise.withResolvers();
  t.after(() => releaseFailure.resolve());
  let removed = false;
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "PATCH") {
      changes.push([path, request.postDataJSON()]);
      if (changes.length === 1) {
        await releaseFailure.promise;
        return route.fulfill({ status: 409, json: {} });
      }
      removed = true;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith("/members")) return route.fulfill({ json: {
      ownerUserId: "owner", members: removed ? [] : [{ userId: "agent", status: "active", role: "agent" }],
      paidEntitlements: { planName: "Starter", seatLimit: 3, customPermissions: false }
    } });
    if (path.endsWith("/invitations")) return route.fulfill({ json: { invitations: [{
      id: "pending-code", email: "pending@example.com", role: "agent", expiresAt: "2027-01-01T00:00:00Z"
    }] } });
    if (path.endsWith("/member-audit")) return route.fulfill({ json: { events: removed ? [{
      id: "audit-entry", previous_status: "active", new_status: "removed",
      member_user_id: "agent", occurred_at: "2026-12-18T00:00:00Z"
    }] : [] } });
    await route.fulfill({ status: 404, json: {} });
  });
  await page.goto(new URL("/tests/fixtures/workspace-member-removal.html", server.resolvedUrls.local[0]).href);
  await page.getByText("Starter plan", { exact: true }).waitFor();
  await page.getByText("2 active · 1 reserved · 0 available of 3", { exact: true }).waitFor();
  const billing = page.getByRole("link", { name: "Review plans and payment" });
  assert.equal(await billing.getAttribute("href"), "/billing");
  const role = page.getByRole("combobox", { name: "Role", exact: true });
  await role.selectOption("viewer");
  assert.equal(await role.evaluate(node => document.getElementById(node.getAttribute("aria-describedby")).textContent),
    "Reads Knowledge or Analytics when the owner explicitly allows access.");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const remove = page.getByRole("button", { name: "Remove", exact: true });
  await remove.press("Enter");
  const confirmation = page.getByRole("group", { name: "Remove member access?" });
  const keep = confirmation.getByRole("button", { name: "Keep member" });
  assert.equal(await keep.evaluate(node => node === document.activeElement), true);
  assert.deepEqual(changes, []);
  await page.keyboard.press("Escape");
  await confirmation.waitFor({ state: "hidden" });
  assert.equal(await remove.evaluate(node => node === document.activeElement), true);
  assert.deepEqual(changes, []);
  await remove.press("Enter");
  await page.keyboard.press("Tab");
  const confirm = confirmation.getByRole("button", { name: "Confirm removal" });
  assert.equal(await confirm.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Enter");
  await confirm.and(page.locator('[aria-disabled="true"]')).waitFor();
  await page.keyboard.press("Enter");
  releaseFailure.resolve();
  await page.getByRole("alert").getByText("This change could not be completed.").waitFor();
  assert.equal(await confirm.evaluate(node => node === document.activeElement), true);
  const mutation = ["/api/workspace-team/fixture/members/agent/status", { status: "removed" }];
  assert.deepEqual(changes, [mutation]);
  await page.keyboard.press("Enter");
  await page.getByText("Member removed.", { exact: true }).waitFor();
  await page.getByText("1 active · 1 reserved · 1 available of 3", { exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Members", exact: true }).evaluate(node => node === document.activeElement), true);
  assert.equal(await remove.count(), 0);
  assert.equal(await billing.count(), 0);
  assert.deepEqual(changes, [mutation, mutation]);
  await page.getByText("Membership activity", { exact: true }).click();
  await page.getByText("Status: active → removed", { exact: true }).waitFor();
});
