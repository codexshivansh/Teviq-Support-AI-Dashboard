import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("Team inbox clears hidden or unverifiable conversations and restores only current assignments", { timeout: 25000 }, async t => {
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
  await page.clock.install();
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden });
    window.setTestVisibility = value => {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });

  const timestamp = new Date(Date.now() - 60000).toISOString();
  function thread(id, customer, message) {
    return {
      id, customer, customerId: id, channel: "whatsapp", status: "open", timestamp,
      lastMessage: message, messages: [{ role: "customer", text: message, timestamp }]
    };
  }
  const first = thread("first", "First QA customer", "Private first transcript");
  const second = thread("second", "Second QA customer", "Second transcript");
  const requested = Promise.withResolvers();
  const stale = Promise.withResolvers();
  const finished = Promise.withResolvers();
  t.after(() => stale.resolve());
  let mode = "initial";

  await page.route("**/api/conversations/fixture?**", async route => {
    assert.equal(route.request().headers().authorization, "Bearer fixture-agent-session");
    assert.equal(new URL(route.request().url()).searchParams.get("scope"), "mine");
    if (mode === "denied") return route.fulfill({ status: 403, json: { error: "workspace_access_denied" } });
    if (mode === "stall") {
      requested.resolve();
      await stale.promise;
      try {
        await route.fulfill({ json: { conversations: [first, second] } });
      } finally {
        finished.resolve();
      }
      return;
    }
    return route.fulfill({ json: { conversations: mode === "initial" ? [first, second] : [second] } });
  });

  await page.goto(new URL("/tests/fixtures/conversation-access.html", server.resolvedUrls.local[0]).href);
  const firstTranscript = page.getByLabel("Conversation with First QA customer", { exact: true });
  const reply = page.getByRole("textbox", { name: "WhatsApp reply message" });
  await firstTranscript.getByText("Private first transcript").waitFor();
  await reply.fill("Private unsent draft");
  mode = "stall";
  await page.clock.fastForward(15001);
  await requested.promise;
  assert.equal(await reply.inputValue(), "Private unsent draft");
  await page.clock.fastForward(10001);
  await page.getByRole("alert").getByText("Workspace conversation access could not be checked.").waitFor();
  await firstTranscript.waitFor({ state: "detached" });
  await reply.waitFor({ state: "detached" });
  stale.resolve();
  await finished.promise;
  await page.clock.runFor(50);
  assert.equal(await page.getByText("Private first transcript").count(), 0);

  mode = "initial";
  await page.clock.fastForward(5001);
  await firstTranscript.waitFor();
  assert.equal(await reply.inputValue(), "");
  await reply.fill("Discard on tab hide");
  await page.evaluate(() => window.setTestVisibility(true));
  await page.getByText("Loading conversations", { exact: true }).waitFor();
  assert.equal(await page.getByText("Private first transcript").count(), 0);
  assert.equal(await reply.count(), 0);

  mode = "reassigned";
  await page.evaluate(() => window.setTestVisibility(false));
  await page.getByRole("button", { name: /Second QA customer/ }).waitFor();
  await page.getByText("Select a conversation", { exact: true }).waitFor();
  assert.equal(await page.getByText("Private first transcript").count(), 0);

  await page.getByRole("button", { name: /Second QA customer/ }).click();
  assert.equal(await reply.inputValue(), "");
  mode = "denied";
  await page.clock.fastForward(15001);
  await page.getByRole("alert").getByText("Workspace conversation access is unavailable.").waitFor();
  assert.equal(await page.getByText("Second transcript").count(), 0);
  assert.equal(await reply.count(), 0);
});
