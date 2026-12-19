import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("Knowledge enforces read-only roles and hides content on denial or access timeout", { timeout: 15000 }, async t => {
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
  let writes = 0;
  let canWrite = false;
  let denied = false;
  let stall;
  await page.clock.install();
  const releaseDenied = Promise.withResolvers();
  await page.route("**/api/knowledge/fixture/**", async route => {
    const request = route.request();
    if (request.method() !== "GET") {
      writes++;
      return route.fulfill({ status: 403, json: {} });
    }
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/access")) {
      if (stall) {
        const current = stall;
        current.started.resolve();
        await current.release.promise;
        return route.fulfill({ json: { canWrite } });
      }
      if (!denied) return route.fulfill({ json: { canWrite } });
      await releaseDenied.promise;
      return route.fulfill({ status: 403, json: {} });
    }
    if (path.endsWith("/documents")) return route.fulfill({ json: { documents: [{
      documentId: "document", title: "Fixture document", filename: "fixture.txt", extension: "txt"
    }] } });
    if (path.endsWith("/documents/document")) return route.fulfill({ json: { content: "Full fixture document content." } });
    if (path.endsWith("/policies")) return route.fulfill({ json: { policies: [{
      id: "policy", title: "Fixture policy", content: "Full fixture policy content."
    }] } });
    return route.fulfill({ json: { faqs: [{
      id: "faq", question: "Fixture question?", answer: "Full fixture answer."
    }] } });
  });
  const fixture = new URL("/tests/fixtures/knowledge-role-view.html", server.resolvedUrls.local[0]);
  for (const role of ["viewer", "manager"]) {
    fixture.searchParams.set("role", role);
    await page.goto(fixture.href);
    await page.getByRole("button", { name: "View document" }).click();
    const content = page.locator("textarea");
    await content.waitFor();
    assert.equal(await content.inputValue(), "Full fixture document content.");
    assert.equal(await content.getAttribute("readonly"), "");
    assert.equal(await page.getByRole("button", { name: /Add text|Upload document|Save and update AI|Delete/ }).count(), 0);
    await page.getByRole("button", { name: "Policies", exact: true }).click();
    const policy = page.getByText("Full fixture policy content.", { exact: true });
    await policy.waitFor();
    assert.doesNotMatch(await policy.getAttribute("class"), /line-clamp/);
    assert.equal(await page.getByRole("button", { name: /Add Policy|Edit|Delete/ }).count(), 0);
    await page.getByRole("button", { name: "FAQs", exact: true }).click();
    await page.getByText("Full fixture answer.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Add FAQ|Edit|Delete/ }).count(), 0);
  }

  fixture.searchParams.set("role", "admin");
  canWrite = true;
  await page.goto(fixture.href);
  await page.getByRole("button", { name: "View / Edit" }).click();
  assert.equal(await page.locator("textarea").isEditable(), true);
  await page.getByRole("button", { name: "Save and update AI" }).waitFor();
  await page.locator("textarea").fill("Unpublished editor draft.");
  canWrite = false;
  await page.clock.fastForward(30001);
  await page.getByRole("button", { name: "View document" }).click();
  assert.equal(await page.locator("textarea").inputValue(), "Full fixture document content.");
  assert.equal(await page.locator("textarea").isEditable(), false);

  canWrite = true;
  await page.clock.fastForward(30001);
  await page.getByRole("button", { name: "View / Edit" }).click();
  await page.locator("textarea").fill("Unauthorized attempted edit.");
  await page.getByRole("button", { name: "Save and update AI" }).click();
  await page.getByText("Knowledge access changed. Check access again.", { exact: true }).waitFor();
  assert.equal(await page.locator("textarea").count(), 0);
  assert.equal(await page.getByText("Fixture document", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Check access again" }).click();
  await page.getByRole("button", { name: "View / Edit" }).click();
  denied = true;
  await page.evaluate(() => {
    window.setFixtureVisibility = status => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: status });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    window.setFixtureVisibility("hidden");
    window.setFixtureVisibility("visible");
  });
  try {
    await page.getByText("Checking Knowledge access", { exact: true }).waitFor();
    assert.equal(await page.locator("textarea").isVisible(), false);
  } finally {
    releaseDenied.resolve();
  }
  await page.getByText("You do not have access to this workspace’s Knowledge.", { exact: true }).waitFor();
  assert.equal(await page.locator("textarea").count(), 0);
  assert.equal(await page.getByText("Fixture document", { exact: true }).count(), 0);
  denied = false;
  await page.reload();
  await page.getByText("Fixture document", { exact: true }).waitFor();
  stall = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  try {
    await page.clock.fastForward(30001);
    await stall.started.promise;
    await page.clock.fastForward(10001);
    await page.getByText("Knowledge access could not be checked.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Fixture document", { exact: true }).count(), 0);
  } finally {
    stall.release.resolve();
    stall = null;
  }
  await page.getByRole("button", { name: "Check access again" }).click();
  await page.getByText("Fixture document", { exact: true }).waitFor();
  assert.equal(writes, 1);
});
