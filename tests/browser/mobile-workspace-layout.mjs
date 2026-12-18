import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("short mobile navigation can reach team activity and switch workspace in both themes", async t => {
  const fixtureModules = {
    AuthContext: 'export const useTeviqAuth = () => ({ isDemoSession: false, user: null });',
    workspaceTeam: 'export const workspaceTeamAvailable = () => true;',
    billingTest: 'export const billingTestAvailable = () => true;'
  };
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    plugins: [{
      name: "workspace-layout-fixture",
      enforce: "pre",
      resolveId(source) {
        const name = source.split("/").at(-1);
        return Object.hasOwn(fixtureModules, name) ? "\0workspace-layout:" + name : null;
      },
      load(id) {
        return id.startsWith("\0workspace-layout:") ? fixtureModules[id.split(":")[1]] : null;
      }
    }]
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 560 } });
  await page.goto(new URL("/tests/fixtures/mobile-workspace-layout.html", server.resolvedUrls.local[0]).href);
  const header = page.locator("main > header");
  await header.getByRole("button", { name: "Open navigation" }).click();
  const activity = page.getByRole("button", { name: "Team activity", exact: true });
  await activity.scrollIntoViewIfNeeded();
  const box = await activity.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 560);
  await activity.click();
  await page.getByRole("heading", { name: "Activity destination" }).waitFor();
  await header.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("combobox", { name: "Select workspace brand" }).selectOption("agent-qa");
  await header.getByText("Agent workspace", { exact: true }).waitFor();
  await header.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
});
