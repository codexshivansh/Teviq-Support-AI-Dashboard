import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("a pending status read cannot overwrite a successful handoff change", { timeout: 15000 }, async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    let statusReads = 0;
    let finishRead;
    window.releaseFixtureStatus = () => finishRead(
      new Response(JSON.stringify({ paused: false }), { status: 200 })
    );
    // Deliberately ignore abort during the held read to simulate a response
    // already delivered to application code while cancellation takes effect.
    window.fetch = async (url, options) => {
      if (!String(url).endsWith("/fixture/widget/customer/handoff")) {
        throw new Error("Unexpected request in handoff fixture");
      }
      if (options.method === "PUT") {
        window.savedFixturePause = JSON.parse(options.body).paused;
        return new Response(JSON.stringify({ paused: window.savedFixturePause }), { status: 200 });
      }
      if (++statusReads === 1) {
        return new Response(JSON.stringify({ paused: false }), { status: 200 });
      }
      return new Promise(resolve => {
        finishRead = resolve;
        window.fixtureStatusPending = true;
      });
    };
  });
  await page.goto(new URL("/tests/fixtures/conversation-handoff-order.html", server.resolvedUrls.local[0]).href);
  const pause = page.getByRole("button", { name: "Take over · Pause AI" });
  const resume = page.getByRole("button", { name: "Resume AI" });
  await pause.waitFor();
  await page.getByRole("button", { name: "Load conversation status" }).click();
  await page.waitForFunction(() => window.fixtureStatusPending);
  await pause.click();
  await resume.waitFor();
  await page.evaluate(async () => {
    window.releaseFixtureStatus();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await resume.count(), 1);
  assert.equal(await pause.count(), 0);
  assert.equal(await page.evaluate(() => window.savedFixturePause), true);
});
