import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

let vite, browser;
before(async () => {
  vite = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await vite.listen();
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => {
  try { await browser?.close(); } finally { await vite?.close(); }
});

test("approved grant, scoped trial, compare-and-set caps and revocation use the authenticated delegate API", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const id = "00000000-0000-4000-8000-000000000001";
  const scopeExpiresAt = new Date(Date.now() + 90 * 60_000).toISOString();
  let trial = null;
  let revoked = false;
  const calls = [];
  await page.route("**/api/staging-trial-qa/**", async route => {
    const req = route.request();
    assert.equal(req.headers().authorization, "Bearer fixture-only-token");
    const endpoint = new URL(req.url()).pathname;
    const payload = req.postDataJSON();
    calls.push({ endpoint, method: req.method(), payload });
    if (req.method() === "DELETE") {
      revoked = true;
      return route.fulfill({ status: 204 });
    }
    if (endpoint.endsWith("/grants")) return route.fulfill({ status: 201, json: { delegationId: id } });
    if (revoked) return route.fulfill({ status: 403 });
    if (payload.action === "read") return route.fulfill({ json: { status: "ok", scopeExpiresAt, trial } });
    if (payload.action === "grant_pilot") trial = { tokenCap: 500000, costCapMicrorupees: 30000000 };
    if (payload.action === "adjust_caps") trial = { tokenCap: payload.tokenCap, costCapMicrorupees: payload.costCapMicrorupees };
    return route.fulfill({ json: { status: "ok" } });
  });
  await page.goto(new URL("/tests/fixtures/qa-trial-delegation.html", vite.resolvedUrls.local[0]).href);
  await page.getByLabel("Verified QA owner ID").fill("user_syntheticQA");
  await page.getByLabel("Approval reference").fill("PR 107 staging smoke");
  await page.getByRole("button", { name: "Issue delegation" }).click();
  await page.getByText(/90-minute delegation is ready/).waitFor();
  assert.deepEqual(calls[0].payload, { delegateId: "user_syntheticQA", reviewReference: "PR 107 staging smoke" });
  assert.equal(await page.getByLabel("Delegation ID").inputValue(), id);
  await page.getByRole("button", { name: "Read as QA owner" }).click();
  await page.getByLabel("Audit reason").fill("Synthetic allocation");
  await page.getByRole("button", { name: "Allocate QA trial" }).click();
  await page.getByText(/500,000 tokens and ₹30/).waitFor();
  const pilot = calls.find(call => call.payload?.action === "grant_pilot").payload;
  assert.ok(Date.parse(pilot.expiresAt) < Date.parse(scopeExpiresAt));
  await page.getByLabel("Token cap").fill("475000");
  await page.getByLabel("Expenditure cap in INR").fill("28.000001");
  await page.getByLabel("Audit reason").fill("Synthetic cap check");
  await page.getByRole("button", { name: "Adjust caps" }).click();
  await page.getByText(/475,000 tokens and ₹28/).waitFor();
  assert.deepEqual(calls.find(call => call.payload?.action === "adjust_caps").payload, {
    action: "adjust_caps", reason: "Synthetic cap check", tokenCap: 475000, costCapMicrorupees: 28000001,
    expectedTokenCap: 500000, expectedCostCapMicrorupees: 30000000
  });
  await page.getByRole("button", { name: "Revoke as Platform Owner" }).click();
  await page.getByText("Delegation revoked.").waitFor();
  assert.equal(calls.at(-1).endpoint, "/api/staging-trial-qa/grants/" + id);
  await page.getByRole("button", { name: "Read as QA owner" }).click();
  await page.getByRole("alert").getByText(/Access denied/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Adjust caps" }).count(), 0);
});
