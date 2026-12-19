import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

const id = "228f3986-1f35-4895-860d-4ac5b400a9ba";
const base = "/api/workspace-team";
const list = `${base}/ownership-transfers`;
const workspace = `${base}/qa-workspace/ownership-transfers`;
const billingPath = `${workspace}/billing-blockers`;
const transfer = { id, brand_id: "qa-workspace", brand_name: "QA workspace", recipient_user_id: "recipient",
  expires_at: "2099-10-01T00:00:00Z" };
let server;
let browser;
let url;

before(async () => {
  server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await server.listen();
  url = new URL("/tests/fixtures/workspace-transfer.html", server.resolvedUrls.local[0]);
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});

after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

async function openTransfer(t, respond, { owner = false, viewport } = {}) {
  const page = await browser.newPage({ viewport });
  t.after(() => page.close());
  const calls = [];
  await page.route("**/api/workspace-team/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: {
        "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*"
      } });
      return;
    }
    const call = { path: new URL(request.url()).pathname, method: request.method(), body: request.postDataJSON() };
    assert.equal(request.headers().authorization, "Bearer qa-browser-token");
    calls.push(call);
    const response = await respond(call);
    await route.fulfill({ ...response, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto(owner ? `${url.href}?view=owner` : url.href);
  return { page, calls };
}

test("owner nominates an active member and cancels the resulting request", async t => {
  let outgoing = false;
  const { page, calls } = await openTransfer(t, ({ path, method }) => {
    if (path === list && method === "GET") {
      return { json: { transfers: outgoing ? [{ ...transfer, direction: "outgoing" }] : [] } };
    }
    if (path === workspace && method === "POST") {
      outgoing = true;
      return { status: 201, json: { requestId: id } };
    }
    if (path === `${workspace}/${id}` && method === "DELETE") {
      outgoing = false;
      return { status: 204 };
    }
    throw new Error("Unexpected owner transfer request");
  }, { owner: true });
  await page.getByRole("combobox", { name: "New owner" }).selectOption({ label: "QA teammate" });
  assert.equal(await page.getByRole("option", { name: "Suspended teammate" }).count(), 0);
  await page.getByRole("button", { name: "Request transfer" }).click();
  await page.getByText("Requested for recipient").waitFor();
  assert.deepEqual(calls.find(call => call.method === "POST").body, { recipientId: "recipient" });
  await page.getByRole("button", { name: "Cancel request" }).click();
  await page.getByText("Request cancelled.", { exact: true }).waitFor();
  await page.getByRole("combobox", { name: "New owner" }).waitFor();
});

test("recipient sees the billing hold and can retry after it clears", async t => {
  let attempts = 0;
  const { page, calls } = await openTransfer(t, ({ path, method }) => {
    if (path === list && method === "GET") {
      return { json: { transfers: attempts < 2 ? [{ ...transfer, direction: "incoming" }] : [] } };
    }
    if (path === `${workspace}/${id}/accept` && method === "POST") {
      attempts++;
      return attempts === 1 ? { status: 409, json: { error: "billing_handoff_required" } } : { json: { accepted: true } };
    }
    throw new Error("Unexpected recipient transfer request");
  });
  const accept = page.getByRole("button", { name: "Accept ownership" });
  await accept.waitFor();
  assert.equal(await page.getByRole("region", { name: "Transfer billing readiness" }).count(), 0);
  page.once("dialog", dialog => dialog.dismiss());
  await accept.click();
  assert.equal(calls.filter(call => call.method === "POST").length, 0);
  page.on("dialog", dialog => dialog.accept());
  await accept.click();
  await page.getByRole("alert").getByText(/Billing is still being reconciled/).waitFor();
  await accept.click();
  await page.getByRole("status").getByText(/Ownership accepted/).waitFor();
  await accept.waitFor({ state: "detached" });
  assert.deepEqual(calls.filter(call => call.method === "POST").map(call => call.body), [null, null]);
});

test("the owner can check transfer billing without changing nomination or exposing billing data", async t => {
  let checks = 0;
  const { page, calls } = await openTransfer(t, ({ path }) => {
    if (path === list) return { json: { transfers: [] } };
    assert.equal(path, billingPath);
    checks += 1;
    if (checks === 1) return { json: { blockers: [
      "subscription_payment_review", "checkout_unresolved", "fixture_unknown_private_code"
    ], snapshot: "fixture_private_snapshot" } };
    if (checks === 2) return { status: 403, json: { error: "workspace_transfer_unavailable" } };
    return { json: { blockers: [] } };
  }, { owner: true, viewport: { width: 320, height: 740 } });
  const region = page.getByRole("region", { name: "Transfer billing readiness" });
  const check = region.getByRole("button", { name: "Check billing readiness" });
  const nomination = page.getByRole("combobox", { name: "New owner" });
  await nomination.selectOption("recipient");
  assert.equal(checks, 0);
  await check.press("Enter");
  await region.getByText("A subscription payment needs review.", { exact: true }).waitFor();
  assert.equal(await region.getByRole("listitem").count(), 3);
  assert.equal(await region.getByText("fixture_unknown_private_code").count(), 0);
  assert.equal(await region.getByText("fixture_private_snapshot").count(), 0);
  assert.equal(await region.getByRole("link", { name: "Review plans and payment" }).getAttribute("href"), "/billing");
  assert.equal(await region.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
  assert.equal(await nomination.inputValue(), "recipient");

  await check.press("Enter");
  await region.getByRole("alert").filter({ hasText: "Only the current workspace owner can check transfer billing." }).waitFor();
  assert.equal(await region.getByRole("listitem").count(), 0);
  await check.press("Enter");
  await region.getByRole("status").filter({ hasText: "Billing is checked again when the nominee accepts." }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Request transfer" }).isEnabled(), true);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("disabled staging endpoint hides transfer controls", async t => {
  const { page } = await openTransfer(t, () => ({ status: 404, json: { error: "not_found" } }), { owner: true });
  await page.waitForLoadState("networkidle");
  assert.equal(await page.getByRole("region", { name: "Workspace ownership transfer" }).count(), 0);
});

test("workspace scope keeps nomination hidden for other owners", async t => {
  const { page } = await openTransfer(t, () => ({
    json: { transfers: [], scopedBrandId: "different-qa-workspace" }
  }), { owner: true });
  await page.waitForLoadState("networkidle");
  assert.equal(await page.getByRole("region", { name: "Workspace ownership transfer" }).count(), 0);
});

test("returning to a tab clears stale nominee actions and ignores a timed-out response", async t => {
  const incoming = [{ ...transfer, direction: "incoming" }];
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const late = Promise.withResolvers();
  t.after(() => release.resolve());
  let reads = 0;
  const { page, calls } = await openTransfer(t, async ({ path, method }) => {
    assert.equal(path, list);
    assert.equal(method, "GET");
    reads += 1;
    if (reads === 1) return { json: { transfers: incoming } };
    if (reads === 2) {
      started.resolve();
      await release.promise;
      late.resolve();
      return { json: { transfers: incoming } };
    }
    return { json: { transfers: [] } };
  });
  const accept = page.getByRole("button", { name: "Accept ownership" });
  await accept.waitFor();
  await page.clock.install();
  await page.evaluate(() => {
    let visibility = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await started.promise;
  assert.equal(await accept.count(), 0);
  await page.clock.fastForward(10001);
  const alert = page.getByRole("alert").filter({ hasText: "Ownership requests could not be verified." });
  await alert.waitFor();
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === list);
  await page.getByRole("button", { name: "Refresh requests" }).click();
  await refreshed;
  await alert.waitFor({ state: "detached" });
  release.resolve();
  await late.promise;
  assert.equal(await accept.count(), 0);
  assert.equal(calls.every(call => call.method === "GET"), true);
});
