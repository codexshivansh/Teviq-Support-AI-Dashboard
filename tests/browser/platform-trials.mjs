import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

let vite, browser, url;
before(async () => {
  vite = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await vite.listen();
  url = new URL("/tests/fixtures/platform-trials.html", vite.resolvedUrls.local[0]).href;
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => {
  try { await browser?.close(); } finally { await vite?.close(); }
});

test("platform owner adjusts caps and suspends without changing the schedule", async t => {
  const page = await browser.newPage({ viewport: { width: 420, height: 820 } });
  t.after(() => page.close());
  await page.goto(url);
  await page.getByRole("heading", { name: "Scoped trial workspace" }).waitFor();
  await page.getByText("5,100 / 500,000").waitFor();
  await page.getByRole("button", { name: "Adjust caps" }).click();
  await page.getByLabel("Token cap", { exact: true }).fill("450000");
  await page.getByLabel("Whole-trial AI cost cap in INR").fill("25.000001");
  await page.getByLabel("Reason for adjustment").fill("Approved trial cost review");
  await page.getByRole("button", { name: "Save trial caps" }).click();
  await page.getByText("Trial caps updated.").waitFor();
  await page.getByText("5,100 / 450,000").waitFor();
  assert.deepEqual(await page.evaluate(() => window.trialRequests[0]), {
    brandId: "qa-trial", values: { action: "adjust_caps", reason: "Approved trial cost review",
      tokenCap: 450000, costCapMicrorupees: 25000001, expectedTokenCap: 500000, expectedCostCapMicrorupees: 30000000 }
  });
  await page.getByRole("button", { name: "Suspend trial" }).click();
  await page.getByLabel("Reason for suspension").fill("Confirmed pilot abuse");
  await page.getByRole("button", { name: "Confirm suspension" }).click();
  await page.getByText("Trial AI access suspended.").waitFor();
  await page.getByText("Suspended", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Adjust caps" }).count(), 0);
});

test("an ambiguous pilot response reuses the exact approved attempt", async t => {
  const page = await browser.newPage({ timezoneId: "UTC" });
  t.after(() => page.close());
  await page.goto(url);
  await page.getByText("Grant a reviewed pilot").click();
  await page.getByLabel("Reviewed workspace").selectOption("qa-pilot");
  await page.getByLabel("Pilot expiry (local time)").fill(new Date(Date.now() + 3600000).toISOString().slice(0, 16));
  await page.getByLabel("Approval reference or reason").fill("Verified pilot approval");
  await page.getByRole("button", { name: "Grant pilot", exact: true }).click();
  await page.getByRole("button", { name: "Retry same pilot grant" }).click();
  await page.getByText("Pilot already granted.").waitFor();
  const calls = await page.evaluate(() => window.trialRequests);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
});

test("the staging feature can be disabled without a broken admin control", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(url + "?scenario=disabled");
  await page.waitForFunction(() => Array.isArray(window.trialRequests));
  assert.equal(await page.getByRole("heading", { name: "Workspace trials" }).count(), 0);
});
