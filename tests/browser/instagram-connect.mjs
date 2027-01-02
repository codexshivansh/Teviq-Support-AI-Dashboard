import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
let server, browser, url;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  url = new URL('/tests/fixtures/instagram-connect.html', server.resolvedUrls.local[0]).href;
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); await server?.close(); });
async function open(t, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  t.after(() => page.close());
  await page.addInitScript(() => {
    window.fakePopup = { closed: false, close() { this.closed = true; }, focus() {}, location: { replace() {} } };
    window.open = () => { window.fakePopup.closed = false; return window.fakePopup; };
  });
  await page.goto(url);
  await page.getByRole('dialog').waitFor();
  return page;
}
test('desktop and mobile dialog remain within the viewport and Escape closes', async t => {
  for (const width of [320, 390, 768, 1440]) {
    const page = await open(t, width);
    const bounds = await page.getByRole('dialog').boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.screenshot({ path: `/tmp/teviq-instagram-popup-${width}.png` });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
  }
});
test('approval polls authenticated status and confirms matching account', async t => {
  const page = await open(t);
  await page.getByLabel('Instagram username').fill('@HelloTeviq');
  await page.getByRole('button', { name: 'Continue with Instagram' }).click();
  await page.getByText('Waiting for Instagram approval…').waitFor();
  assert.deepEqual(await page.evaluate(() => window.qaRequest), { brandId: 'qa-workspace', expectedUsername: 'helloteviq' });
  await page.evaluate(() => { window.qaStatus = { connected: true, connection: { username: 'helloteviq' } }; });
  await page.getByText('Connected to @helloteviq', { exact: true }).waitFor();
});
test('blocked popup offers same-tab continuation', async t => {
  const page = await open(t);
  await page.evaluate(() => { window.open = () => null; });
  await page.getByLabel('Instagram username').fill('helloteviq');
  await page.getByRole('button', { name: 'Continue with Instagram' }).click();
  await page.getByRole('button', { name: 'Continue in this tab' }).waitFor();
});
test('cancelled popup and failed start are recoverable', async t => {
  const page = await open(t);
  await page.getByLabel('Instagram username').fill('helloteviq');
  await page.evaluate(() => { window.qaFail = true; });
  await page.getByRole('button', { name: 'Continue with Instagram' }).click();
  await page.getByText('Connection temporarily unavailable. Try again.').waitFor();
  await page.evaluate(() => { window.qaFail = false; window.fakePopup.closed = false; });
  await page.getByRole('button', { name: 'Continue with Instagram' }).click();
  await page.getByText('Waiting for Instagram approval…').waitFor();
  await page.evaluate(() => { window.fakePopup.closed = true; });
  await page.getByText('The Instagram window closed before a connection was confirmed. You can try again.').waitFor();
});
