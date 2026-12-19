import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("delivery review binds retries to their event and clears stale preview data", { timeout: 20000 }, async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install();

  const whatsapp = { id: "9007199254740993", channel: "whatsapp", customer_id: "qa-wa", message: "WhatsApp review item" };
  const instagram = { id: "9007199254740995", channel: "instagram", customer_id: "qa-ig", message: "Instagram review item" };
  let includeWhatsApp = true;
  let waitOnQueue = false;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  const attempts = [];
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

  await page.route("**/api/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    assert.equal(request.headers().authorization, "Bearer fixture-manager");
    const path = new URL(request.url()).pathname;
    if (path === "/api/channel-inbox/fixture") {
      if (waitOnQueue) {
        started.resolve();
        await release.promise;
      }
      return route.fulfill({ headers, json: {
        items: includeWhatsApp ? [whatsapp, instagram] : [instagram], nextCursor: null
      } });
    }
    attempts.push({ path, ...request.postDataJSON() });
    if (path === "/api/instagram/fixture/send") {
      return route.fulfill({ status: 403, headers, json: { error: "workspace_access_denied" } });
    }
    assert.equal(path, "/api/whatsapp/send");
    return attempts.length === 1
      ? route.fulfill({ status: 409, headers, json: { error: "uncertain", message: "Delivery could not be confirmed." } })
      : route.fulfill({ headers, json: { ok: true, messageId: "qa-existing-receipt", replayed: true } });
  });

  await page.goto(new URL("/tests/fixtures/delivery-review.html", server.resolvedUrls.local[0]).href);
  await page.locator("summary").getByText(/^Delivery review/).click();
  const item = name => page.getByText(name, { exact: true }).locator("..");
  await item(whatsapp.message).getByRole("button", { name: "Review", exact: true }).click();
  const reply = page.getByRole("textbox", { name: "Manual reply", exact: true });
  const send = page.getByRole("button", { name: "Send manual reply · Pause AI", exact: true });
  await reply.fill("One manual reply.");
  await send.click();
  await page.getByRole("alert").getByText("Delivery could not be confirmed.").waitFor();
  await send.click();
  await page.getByRole("status").getByText(/accepted the manual reply/).waitFor();
  assert.match(attempts[0].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(attempts[0].reviewEventId, whatsapp.id);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(await send.isDisabled(), true);

  includeWhatsApp = false;
  await page.clock.fastForward(30001);
  await item(whatsapp.message).waitFor({ state: "detached" });
  assert.equal(await page.getByText("Review message " + whatsapp.id, { exact: true }).count(), 0);
  await item(instagram.message).getByRole("button", { name: "Review", exact: true }).click();
  await reply.fill("A private reply left after denial.");
  waitOnQueue = true;
  await page.clock.fastForward(30001);
  await started.promise;
  await send.click();
  await page.getByRole("alert").waitFor();
  assert.equal(attempts[2].reviewEventId, instagram.id);
  assert.notEqual(attempts[2].requestId, attempts[0].requestId);
  assert.equal(await reply.count(), 0);
  assert.equal(await page.getByText(instagram.message).count(), 0);
  release.resolve();
  await page.clock.runFor(50);
  assert.equal(await page.getByText(instagram.message).count(), 0);
});
