import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createServer } from "vite";

test("Platform Owner keyboard removal refreshes revoked grants without losing focus", { timeout: 15000 }, async t => {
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
  const target = "user_fixture_RemovableStaff";
  const peer = "user_fixture_IndependentStaff";
  const grantId = "62048d89-6ba8-401f-ae43-38e81faf7684";
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const grants = [
    { scopeId: grantId, brandId: "first-assigned-workspace", memberId: target, expiresAt },
    { scopeId: "82048d89-6ba8-401f-ae43-38e81faf7684", brandId: "second-assigned-workspace", memberId: target, expiresAt },
    { scopeId: "92048d89-6ba8-401f-ae43-38e81faf7684", brandId: "independent-workspace", memberId: peer, expiresAt }
  ];
  const finishFirstRequest = Promise.withResolvers();
  t.after(() => finishFirstRequest.resolve());
  const removals = [];
  let removed = false;
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split("/api/platform-team")[1];
    if (path === "/members/" + target && request.method() === "PATCH") {
      removals.push(request.postDataJSON());
      if (removals.length === 1) {
        await finishFirstRequest.promise;
        return route.fulfill({ status: 403, json: { error: "platform_reverification_required" } });
      }
      removed = true;
      return route.fulfill({ status: 204 });
    }
    const targetRow = { userId: target, role: "technical_admin", status: removed ? "removed" : "active" };
    const data = {
      "/me": { role: "platform_owner" },
      "/owner-transfers": { transfers: [] },
      "/workspaces": { workspaces: [] },
      "/members": { members: [
        { userId: "user_fixtureCurrentOwner", role: "platform_owner", status: "active" },
        { userId: peer, role: "support_staff", status: "active" },
        ...(removed && url.searchParams.get("status") === "active" ? [] : [targetRow])
      ] },
      "/member-counts": { active: removed ? 2 : 3, suspended: 0, removed: removed ? 1 : 0 },
      "/workspace-scopes": { grants: removed ? grants.filter(grant => grant.memberId !== target) : grants }
    }[path] ?? { events: [], invitations: [] };
    return route.fulfill({ json: data });
  });
  await page.goto(new URL("/tests/fixtures/platform-workspace-scope.html", server.resolvedUrls.local[0]).href);
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
  const focused = locator => locator.evaluate(element => element === document.activeElement);
  const row = page.getByRole("listitem").filter({ has: page.getByText(target, { exact: true }) });
  const scopeRow = workspace => page.getByRole("listitem").filter({ hasText: workspace });
  const firstGrant = scopeRow("first-assigned-workspace");
  const secondGrant = scopeRow("second-assigned-workspace");
  const independentGrant = scopeRow("independent-workspace");
  await button("Select for revocation", firstGrant).click();
  const grantInput = page.getByLabel("Grant ID", { exact: true });
  assert.equal(await grantInput.inputValue(), grantId);
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("active");
  await button("Apply filters").press("Enter");
  await button("Clear filters").waitFor();
  const remove = button("Remove", row);
  const confirmation = page.getByRole("group", { name: "Remove staff access?", exact: true });
  const keep = button("Keep staff member", confirmation);
  const confirm = button("Confirm removal", confirmation);
  await remove.press("Enter");
  assert.equal(await focused(keep), true);
  await page.keyboard.press("Escape");
  await confirmation.waitFor({ state: "detached" });
  assert.equal(await focused(remove), true);
  assert.deepEqual(removals, []);

  await remove.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(await focused(confirm), true);
  await page.keyboard.press("Enter");
  await confirm.and(page.locator('[aria-disabled="true"]')).waitFor();
  await page.keyboard.press("Enter");
  finishFirstRequest.resolve();
  await page.getByRole("alert").filter({ hasText: "Sign in again and complete multi-factor verification" }).waitFor();
  assert.equal(await focused(confirm), true);
  assert.deepEqual(removals, [{ status: "removed" }]);
  await firstGrant.waitFor();

  await page.keyboard.press("Enter");
  await page.getByRole("status").filter({ hasText: "Staff access removed and workspace grants revoked." }).waitFor();
  await row.waitFor({ state: "detached" });
  await firstGrant.waitFor({ state: "detached" });
  await secondGrant.waitFor({ state: "detached" });
  await independentGrant.waitFor();
  assert.equal(await grantInput.inputValue(), "");
  assert.equal(await focused(page.getByRole("heading", { name: "Staff access", exact: true })), true);
  assert.deepEqual(removals, [{ status: "removed" }, { status: "removed" }]);
});

async function checkRevokedSetup(t, { role, setupDetails, visibleText, finance, fundedUsage, purchasedCredit,
  regionalReview, regionalGateEnabled = Boolean(regionalReview) }) {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: {
      "import.meta.env.VITE_API_BASE_URL": '""',
      "import.meta.env.VITE_REGIONAL_FUNDED_USAGE_REVIEW_TEST_ENABLED": JSON.stringify(String(regionalGateEnabled))
    }
  });
  t.after(() => server.close());
  const fixturePath = "/tests/fixtures/platform-workspace-scope.html";
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage(fundedUsage || purchasedCredit || regionalReview ? { viewport: { width: 320, height: 740 } } : {});
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    let visibility = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    window.setTestVisibility = state => {
      visibility = state;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  let allowed = true;
  let financeAllowed = true;
  let financeReads = 0;
  let walletAllowed = true;
  let walletReads = 0;
  let usageAllowed = true;
  let usageReads = 0;
  let regionalDenial = null;
  const regionalCursors = [];
  let setupReads = 0;
  let includeWorkspace = true;
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    assert.equal(request.headers().authorization, "Bearer qa-browser-token");
    const path = new URL(request.url()).pathname;
    let response;
    if (path.endsWith("/me")) response = { json: { role } };
    if (path.endsWith("/owner-transfers")) response = { json: { transfers: [] } };
    if (role === "cofounder_admin" && path.endsWith("/invitation-permissions")) response = { json: { permissions: [] } };
    if (role === "cofounder_admin" && path.endsWith("/scope-qa/wallet-refund-access")) {
      response = { status: 403, json: { error: "platform_access_denied" } };
    }
    if (role === "platform_owner") {
      const ownerData = {
        "/api/platform-team/members": { members: [] },
        "/api/platform-team/member-counts": { active: 0, suspended: 0, removed: 0 },
        "/api/platform-team/workspace-scopes": { grants: [] },
        "/api/platform-team/invitations": { invitations: [] },
        "/api/platform-team/audit": { events: [] }
      }[path];
      if (ownerData) response = { json: ownerData };
    }
    if (path.endsWith("/workspaces")) response = { json: { workspaces: includeWorkspace ? [{ brandId: "scope-qa", name: "Scope QA", expiresAt }] : [] } };
    if (path.endsWith("/scope-qa/setup")) {
      setupReads += 1;
      response = allowed
        ? { json: { name: "Scope QA", scopeExpiresAt: expiresAt, websiteInstallationConfirmed: true, ...setupDetails } }
        : { status: 403, json: { error: "workspace_access_denied" } };
    }
    if (path.endsWith("/scope-qa/subscription-finance")) {
      financeReads += 1;
      response = allowed && financeAllowed
        ? { json: finance }
        : { status: 403, json: { error: "platform_access_denied" } };
    }
    if (path.endsWith("/scope-qa/wallet-ledger")) {
      assert.ok(purchasedCredit, "Unexpected wallet ledger request");
      walletReads += 1;
      response = allowed && walletAllowed ? {
        json: {
          brandId: "scope-qa", currency: "INR", scopeExpiresAt: expiresAt, purchasedCredit,
          availableSubpaise: "0", reservedSubpaise: "0", depositsSubpaise: "0",
          usageSubpaise: "0", refundsSubpaise: "0", correctionsSubpaise: "0"
        }
      } : { status: 403, json: { error: "platform_access_denied" } };
    }
    if (path.endsWith("/scope-qa/funded-usage-review")) {
      assert.ok(fundedUsage, "Unexpected funded usage request");
      usageReads += 1;
      response = allowed && usageAllowed
        ? { json: new URL(request.url()).searchParams.has("after") ? fundedUsage.second : fundedUsage.first }
        : { status: 403, json: { error: "platform_access_denied" } };
    }
    if (path.endsWith("/scope-qa/regional-funded-usage-review")) {
      assert.ok(regionalReview, "Unexpected regional funded usage request");
      const after = new URL(request.url()).searchParams.get("after");
      regionalCursors.push(after);
      response = regionalDenial ?? { json: after === null ? regionalReview.first : regionalReview.second };
    }
    assert.ok(response, path);
    await route.fulfill({ ...response, headers: cors });
  });
  await page.goto(new URL(fixturePath, server.resolvedUrls.local[0]).href);
  await page.getByRole("button", { name: "View setup status" }).click();
  const status = page.getByText("Installation confirmed", { exact: true });
  await status.waitFor();
  const detail = page.getByText(visibleText, { exact: true });
  await detail.waitFor();
  if (role === "operations_manager") {
    await page.getByRole("region", { name: "Support activity" }).getByText("4", { exact: true }).waitFor();
  }
  const ledger = page.getByRole("region", { name: "Subscription ledger", exact: true });
  const wallet = page.getByRole("region", { name: "Prepaid wallet ledger", exact: true });
  const usage = page.getByRole("region", { name: "Funded usage review", exact: true });
  if (finance) {
    assert.equal(financeReads, 0);
    await page.getByRole("button", { name: "View subscription ledger", exact: true }).click();
    await ledger.getByText("-₹150.00", { exact: true }).waitFor();
    financeAllowed = false;
    await ledger.getByRole("button", { name: "Refresh ledger totals", exact: true }).click();
    await ledger.getByRole("alert").getByText("Subscription ledger access is unavailable for this workspace.").waitFor();
    assert.equal(await ledger.getByText("-₹150.00", { exact: true }).count(), 0);
    await status.waitFor();
    financeAllowed = true;
    await ledger.getByRole("button", { name: "Refresh ledger totals", exact: true }).click();
    await ledger.getByText("-₹150.00", { exact: true }).waitFor();
    assert.equal(financeReads, 3);
  } else if (role !== "platform_owner") {
    assert.equal(await page.getByRole("button", { name: "View subscription ledger", exact: true }).count(), 0);
  }
  if (purchasedCredit) {
    assert.equal(walletReads, 0);
    await page.getByRole("button", { name: "View prepaid wallet ledger", exact: true }).click();
    const reconciliation = wallet.getByRole("region", { name: "Purchased credit reconciliation" });
    await reconciliation.getByText("496.349 credits", { exact: true }).waitFor();
    await reconciliation.getByText("Unreserved outside payment review", { exact: true }).waitFor();
    await reconciliation.getByRole("status").getByText(/cannot use purchased credits for new AI requests/).waitFor();
    assert.equal(await reconciliation.getByText("Available to spend", { exact: true }).count(), 0);
    await reconciliation.getByText("1.251 credits", { exact: true }).waitFor();
    await reconciliation.getByText("2.4 credits", { exact: true }).waitFor();
    assert.ok(await wallet.evaluate(node => node.scrollWidth <= node.clientWidth));
    walletAllowed = false;
    const refresh = wallet.getByRole("button", { name: "Refresh wallet ledger", exact: true });
    await refresh.click();
    await wallet.getByRole("alert").getByText("Prepaid wallet ledger access is unavailable for this workspace.").waitFor();
    assert.equal(await reconciliation.count(), 0);
    await status.waitFor();
    walletAllowed = true;
    await refresh.click();
    await reconciliation.getByText("496.349 credits", { exact: true }).waitFor();
    assert.equal(walletReads, 3);
  }
  if (fundedUsage) {
    assert.equal(usageReads, 0);
    await page.getByRole("button", { name: "View funded usage review", exact: true }).click();
    await usage.getByText("Website · Provider outcome unknown", { exact: true }).waitFor();
    await usage.getByText("3,880 tokens", { exact: true }).waitFor();
    await usage.getByText("No Groq receipt recorded.", { exact: true }).waitFor();
    await usage.getByText("₹9,00,71,99,254.740993", { exact: true }).waitFor();
    assert.ok(await usage.evaluate(node => node.scrollWidth <= node.clientWidth));
    await usage.getByRole("button", { name: "Next page" }).click();
    await usage.getByText("Groq receipt · HTTP 200 · 180 tokens reported", { exact: true }).waitFor();
    assert.equal(await usage.getByText("No Groq receipt recorded.", { exact: true }).count(), 0);
    usageAllowed = false;
    await usage.getByRole("button", { name: "Refresh usage review" }).click();
    await usage.getByRole("alert").getByText("Funded usage access is unavailable for this workspace.").waitFor();
    assert.equal(await usage.getByText("Groq receipt", { exact: false }).count(), 0);
    usageAllowed = true;
    await usage.getByRole("button", { name: "First page" }).click();
    await usage.getByText("No Groq receipt recorded.", { exact: true }).waitFor();
    assert.equal(usageReads, 4);
  } else if (role !== "platform_owner") {
    assert.equal(await page.getByRole("button", { name: "View funded usage review", exact: true }).count(), 0);
  }
  const regionalButton = page.getByRole("button", { name: "View regional funded usage review", exact: true });
  const regional = page.getByRole("region", { name: "Regional funded usage review", exact: true });
  assert.deepEqual(regionalCursors, []);
  if (regionalReview) {
    await regionalButton.click();
    const reservations = regional.getByRole("list", { name: "Regional reservations" });
    await reservations.getByText(/Provider outcome unknown/).waitFor();
    await regional.getByRole("region", { name: "USD hold totals" }).getByText("$0.00029925", { exact: true }).waitFor();
    await regional.getByRole("region", { name: "INR hold totals" }).getByText("₹0.015", { exact: true }).waitFor();
    assert.ok(await regional.evaluate(node => node.scrollWidth <= node.clientWidth));
    await regional.getByRole("button", { name: "Next page", exact: true }).click();
    await reservations.getByText(/Receipt exceeds the request limit/).waitFor();
    await reservations.getByText(/A payment adjustment affects 75 prepaid tokens/).waitFor();
    await reservations.getByText(/A payment adjustment blocks a return/).waitFor();
    assert.doesNotMatch(await regional.innerText(), /req_private|chatcmpl-private|Private reply/);
    assert.deepEqual(regionalCursors, [null, regionalReview.first.next]);

    const refresh = regional.getByRole("button", { name: "Refresh regional usage review", exact: true });
    regionalDenial = { status: 403, json: { error: "platform_reverification_required" } };
    await refresh.click();
    await regional.getByRole("alert").getByText("Sign in again and complete multi-factor verification to continue.").waitFor();
    assert.equal(await reservations.count(), 0);
    assert.equal(await regional.getByRole("region", { name: "USD hold totals" }).count(), 0);

    regionalDenial = { status: 404, json: { error: "not_found" } };
    await refresh.click();
    await regional.getByRole("alert").getByText("Regional usage review is unavailable.").waitFor();
    assert.equal(await reservations.count(), 0);

    regionalDenial = null;
    await regional.getByRole("button", { name: "First page", exact: true }).click();
    await reservations.getByText(/Provider outcome unknown/).waitFor();
  } else {
    assert.equal(await regionalButton.count(), 0);
  }
  allowed = false;
  await page.evaluate(() => window.setTestVisibility("hidden"));
  await status.waitFor({ state: "hidden" });
  assert.equal(await ledger.count(), 0);
  assert.equal(await wallet.count(), 0);
  assert.equal(await usage.count(), 0);
  assert.equal(await regional.count(), 0);
  assert.equal(setupReads, 1);
  await page.evaluate(() => window.setTestVisibility("visible"));
  const openSetup = page.getByRole("button", { name: "View setup status" });
  await openSetup.waitFor();
  assert.equal(await status.count(), 0);
  assert.equal(await detail.count(), 0);
  assert.equal(setupReads, 1);
  await openSetup.click();
  await page.getByRole("alert").filter({ hasText: "Platform team access is unavailable for this session." }).waitFor();
  assert.equal(setupReads, 2);
  assert.equal(await status.count(), 0);
  assert.equal(await detail.count(), 0);

  includeWorkspace = false;
  await page.evaluate(() => window.setTestVisibility("hidden"));
  await openSetup.waitFor({ state: "hidden" });
  await page.evaluate(() => window.setTestVisibility("visible"));
  await page.getByText("No workspace grants are active.", { exact: true }).waitFor();
  assert.equal(await openSetup.count(), 0);
  assert.equal(setupReads, 2);
}

test("returning to a platform workspace rechecks access and hides revoked setup data", { timeout: 15000 }, t =>
  checkRevokedSetup(t, {
    role: "technical_admin",
    setupDetails: { shopifyStatus: "error" },
    visibleText: "Needs attention"
  })
);

test("returning to a platform workspace clears revoked support activity", { timeout: 15000 }, t =>
  checkRevokedSetup(t, {
    role: "operations_manager",
    setupDetails: { supportActivity: { conversations: 4, humanReplies: 2, escalatedTurns: 1 } },
    visibleText: "Support activity in the last 7 days"
  })
);

test("restricted or revoked Platform access clears the subscription ledger", { timeout: 15000 }, t =>
  checkRevokedSetup(t, {
    role: "cofounder_admin",
    setupDetails: { subscriptionSupport: "current_verified_paid_period" },
    visibleText: "Installation confirmed",
    finance: {
      brandId: "scope-qa", currency: "INR", chargesPaise: "90000", refundsPaise: "105000", netPostedPaise: "-15000"
    }
  })
);

test("funded usage review hides previous evidence after scope denial", { timeout: 15000 }, t => {
  const first = {
    id: "612ff868-7467-4f6e-9ae0-000000000001", channel: "widget", status: "unknown",
    createdAt: "2026-12-19T08:15:20.123456+00:00", maximumTokens: 3880, includedTokensHeld: 2880,
    prepaidSubpaiseHeld: "9007199254740993", receipt: null
  };
  const second = {
    ...first, id: "612ff868-7467-4f6e-9ae0-000000000002", channel: "instagram", status: "reserved",
    receipt: { requestId: "rq_review_fixture", completionId: "chatcmpl-review_fixture", httpStatus: 200, recordedTokens: 180 }
  };
  return checkRevokedSetup(t, {
    role: "platform_owner",
    visibleText: "Installation confirmed",
    fundedUsage: { first: { reservations: [first], next: "fixture-cursor" }, second: { reservations: [second], next: null } }
  });
});

test("regional funded review is independently gated, scoped, exact and readable at 320px", { timeout: 15000 }, t => {
  const usd = { currency: "USD", includedTokensHeld: "0", prepaidTokensHeld: "75",
    prepaidSubminorHeld: "29925", adjustedPrepaidTokensHeld: "0" };
  const inr = { ...usd, currency: "INR", prepaidSubminorHeld: "1500000", adjustedPrepaidTokensHeld: "75" };
  const first = {
    ...usd, id: "612ff868-7467-4f6e-9ae0-000000000081", channel: "whatsapp", status: "unknown",
    createdAt: "2026-12-19T08:15:20.123456+00:00", maximumTokens: 75, fundingMode: "prepaid_grace",
    usagePriceVersion: "credit-recharge-usd-v1", recordedTokens: null, outcomeUnknown: true, overCeiling: false,
    adjustmentBlocksReturn: false
  };
  const second = {
    ...first, ...inr, id: "612ff868-7467-4f6e-9ae0-000000000082", channel: "instagram", status: "reserved",
    usagePriceVersion: "credit-recharge-inr-v2", recordedTokens: 100, outcomeUnknown: false, overCeiling: true,
    adjustmentBlocksReturn: true, requestId: "req_private", completionId: "chatcmpl-private", reply: "Private reply"
  };
  const totalsByCurrency = [{ ...usd, holdCount: "1" }, { ...inr, holdCount: "1" }];
  return checkRevokedSetup(t, {
    role: "platform_owner", visibleText: "Installation confirmed",
    regionalReview: {
      first: { items: [first], totalsByCurrency, next: "workspace-bound+cursor/=" },
      second: { items: [second], totalsByCurrency, next: null }
    }
  });
});

test("regional funded review gate does not expose the panel to platform staff", { timeout: 15000 }, t =>
  checkRevokedSetup(t, {
    role: "technical_admin", visibleText: "Installation confirmed", regionalGateEnabled: true
  })
);

test("purchased credit reconciliation renders precise units and clears revoked data", { timeout: 15000 }, t =>
  checkRevokedSetup(t, {
    role: "platform_owner",
    visibleText: "Installation confirmed",
    purchasedCredit: {
      purchasedUnits: "1500000", usedUnits: "1251", refundedUnits: "500000",
      availableUnits: "496349", heldUnits: "2400", reviewUnits: "500000", purchaseFundingUnderReview: true
    }
  })
);

test("assistant settings preserve concurrent edits and clear after permission denial", { timeout: 15000 }, async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const brandId = "assistant-qa";
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  let settings = { brandId, replyTone: "default", salesLanguage: "English", version: 0 };
  let allowed = true;
  let reads = 0;
  const changes = [];
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/api/platform-team")[1];
    if (path.endsWith("/assistant-settings")) {
      if (request.method() === "PATCH") changes.push(request.postDataJSON());
      if (!allowed) return route.fulfill({ status: 403, json: { error: "platform_access_denied" } });
      if (request.method() === "GET") {
        reads += 1;
        return route.fulfill({ json: settings });
      }
      const patch = changes.at(-1);
      if (patch.version !== settings.version) {
        return route.fulfill({ status: 409, json: { error: "assistant_settings_conflict" } });
      }
      settings = { ...settings, ...patch, version: settings.version + 1 };
      return route.fulfill({ json: settings });
    }
    const data = {
      "/me": { role: "technical_admin" },
      "/owner-transfers": { transfers: [] },
      "/workspaces": { workspaces: [{ brandId, name: "Assistant QA", expiresAt }] },
      [`/workspaces/${brandId}/setup`]: {
        brandId, name: "Assistant QA", scopeExpiresAt: expiresAt, websiteInstallationConfirmed: true
      }
    }[path];
    assert.ok(data, path);
    return route.fulfill({ json: data });
  });
  await page.goto(new URL("/tests/fixtures/platform-workspace-scope.html", server.resolvedUrls.local[0]).href);
  await page.getByRole("button", { name: "View setup status", exact: true }).click();
  const panel = page.getByRole("region", { name: "Assistant settings", exact: true });
  assert.equal(reads, 0);
  await panel.getByRole("button", { name: "Edit assistant settings", exact: true }).click();
  const tone = panel.getByLabel("AI support reply tone", { exact: true });
  const language = panel.getByLabel("Sales reply language", { exact: true });
  const save = panel.getByRole("button", { name: "Save assistant settings" });
  const reload = panel.getByRole("button", { name: "Reload assistant settings" });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  await tone.selectOption("formal");
  settings = { ...settings, version: 1, salesLanguage: "Hinglish" };
  await save.press("Enter");
  await panel.getByRole("alert").getByText("Someone changed these settings. Reload the latest values before saving.").waitFor();
  assert.deepEqual(changes, [{ version: 0, replyTone: "formal" }]);
  assert.equal(await tone.count(), 0);
  assert.ok(await focused(reload), "A keyboard save conflict should focus the recovery action");
  await reload.press("Enter");
  assert.ok(await focused(panel.getByRole("button", { name: "Close assistant settings" })));
  await language.waitFor();
  assert.equal(await language.inputValue(), "Hinglish");
  await tone.selectOption("friendly");
  await save.press("Enter");
  await panel.getByRole("status").getByText("Assistant settings saved.").waitFor();
  assert.deepEqual(changes.at(-1), { version: 1, replyTone: "friendly" });
  assert.ok(await focused(save), "A successful save should preserve keyboard focus");
  await save.press("Enter");
  assert.equal(changes.length, 2);
  allowed = false;
  await language.selectOption("Hindi");
  await save.press("Enter");
  await panel.getByRole("alert").getByText("Platform team access is unavailable for this session.").waitFor();
  assert.equal(await language.count(), 0);
  assert.equal(settings.salesLanguage, "Hinglish");
});

test("keyboard users can revoke access and grant access to another Platform Owner at mobile width", { timeout: 15000 }, async t => {
  const server = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
    define: { "import.meta.env.VITE_API_BASE_URL": '""' }
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  page.setDefaultTimeout(5000);
  const scopeId = "62048d89-6ba8-401f-ae43-38e81faf7684";
  const brandId = "workspace-" + "x".repeat(48);
  const memberId = "user_fixture_012345678901234567890";
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const peerOwner = "user_fixturePeerOwner";
  let revoked = false;
  let revocations = 0;
  let granted;
  let requestedGrant;
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/api/platform-team")[1];
    if (path === "/workspace-scopes/" + scopeId) {
      assert.equal(request.method(), "DELETE");
      revocations++;
      revoked = true;
      return route.fulfill({ status: 204 });
    }
    if (path === "/workspace-scopes" && request.method() === "POST") {
      requestedGrant = request.postDataJSON();
      granted = { scopeId, brandId, memberId: requestedGrant.memberId, expiresAt: requestedGrant.expiresAt };
      return route.fulfill({ status: 201, json: { scopeId } });
    }
    const data = {
      "/me": { role: "platform_owner" },
      "/owner-transfers": { transfers: [] },
      "/workspaces": { workspaces: [] },
      "/members": { members: [
        { userId: "user_fixtureCurrentOwner", role: "platform_owner", status: "active" },
        { userId: peerOwner, role: "platform_owner", status: "active" },
        { userId: memberId, role: "technical_admin", status: "active" }
      ] },
      "/workspace-scopes": { grants: granted ? [granted] : revoked ? [] : [{ scopeId, brandId, memberId, expiresAt }] }
    }[path] ?? { events: [], invitations: [], counts: {} };
    return route.fulfill({ json: data });
  });
  await page.goto(new URL("/tests/fixtures/platform-workspace-scope.html", server.resolvedUrls.local[0]).href);
  const choose = page.getByRole("button", { name: "Select for revocation", exact: true });
  const input = page.getByLabel("Grant ID", { exact: true });
  const revoke = page.getByRole("button", { name: "Revoke grant", exact: true });
  const heading = page.getByRole("heading", { name: "Workspace access grants", exact: true });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  await choose.focus();
  await page.keyboard.press("Enter");
  assert.equal(await input.inputValue(), scopeId);
  assert.ok(await focused(input), "Selection should focus the grant ID field");
  assert.equal(revocations, 0);
  await page.keyboard.press("Tab");
  assert.ok(await focused(revoke));
  await page.keyboard.press("Enter");
  await page.getByText("No current workspace grants.", { exact: true }).waitFor();
  assert.equal(revocations, 1);
  assert.ok(await focused(heading), "The grants heading should retain focus after the selected row disappears");
  const recipient = page.getByLabel("Team member", { exact: true });
  assert.equal(await recipient.locator('option[value="user_fixtureCurrentOwner"]').count(), 0);
  await recipient.selectOption(peerOwner);
  await page.getByLabel("Workspace ID", { exact: true }).fill(brandId);
  await page.getByLabel("Authorization reference", { exact: true }).fill("QA-approved peer scope");
  await page.getByRole("button", { name: "Grant workspace access", exact: true }).click();
  await page.getByText("Workspace access granted.", { exact: true }).waitFor();
  assert.equal(requestedGrant.memberId, peerOwner);
  assert.equal(requestedGrant.brandId, brandId);

  const layout = await page.evaluate(() => ({
    width: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    overflowing: [...document.querySelectorAll("main *, #root *")]
      .filter(node => node.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 12)
      .map(node => [node.tagName, node.getBoundingClientRect().right, node.className])
  }));
  assert.ok(layout.scrollWidth <= layout.width, JSON.stringify(layout));
});

test("a visible workspace directory keeps only currently verified grants", { timeout: 20000 }, async t => {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.install();
  const expire = new Date(Date.now() + 3600000).toISOString();
  const first = { brandId: "first", name: "First private workspace", expiresAt: expire };
  const second = { brandId: "second", name: "Second assigned workspace", expiresAt: expire };
  const stalled = Promise.withResolvers();
  const restore = Promise.withResolvers();
  t.after(() => restore.resolve());
  let reads = 0;
  let initialDirectory = true;
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    assert.equal(request.headers().authorization, "Bearer qa-browser-token");
    const url = new URL(request.url());
    let json;
    if (url.pathname.endsWith("/me")) json = { role: "technical_admin" };
    if (url.pathname.endsWith("/owner-transfers")) json = { transfers: [] };
    if (url.pathname.endsWith("/workspaces") && !url.searchParams.has("after")) {
      json = initialDirectory ? { workspaces: [first], next: "first" } : { workspaces: [second], next: null };
    }
    if (url.pathname.endsWith("/workspaces") && url.searchParams.get("after") === "first") {
      json = { workspaces: [second], next: null };
    }
    if (url.pathname.endsWith("/workspaces/revalidate")) {
      const { brandIds } = request.postDataJSON();
      if (++reads === 1) assert.deepEqual(brandIds, ["first", "second"]);
      else {
        assert.deepEqual(brandIds, ["second"]);
        stalled.resolve();
        await restore.promise;
      }
      json = { brandIds: ["second"], grants: [{ brandId: "second", expiresAt: expire }] };
    }
    assert.ok(json, url.pathname);
    await route.fulfill({ json, headers });
  });

  await page.goto(new URL("/tests/fixtures/platform-workspace-scope.html", server.resolvedUrls.local[0]).href);
  await page.getByRole("button", { name: "Load more workspaces" }).click();
  const oldName = page.getByText(first.name, { exact: true });
  const retainedName = page.getByText(second.name, { exact: true });
  await retainedName.waitFor();
  await page.clock.fastForward(30001);
  await oldName.waitFor({ state: "detached" });
  assert.equal(await retainedName.count(), 1);
  await page.clock.fastForward(30001);
  await stalled.promise;
  await page.clock.fastForward(8001);
  await page.getByRole("alert").getByText(/Platform access could not be verified/).waitFor();
  assert.equal(await retainedName.count(), 0);
  initialDirectory = false;
  restore.resolve();
  assert.equal(await retainedName.count(), 0);
  await page.getByRole("button", { name: "Check access again" }).click();
  await retainedName.waitFor();
  assert.equal(await oldName.count(), 0);
});

test("a visible workspace directory stops displaying a grant at the latest verified deadline", { timeout: 15000 }, async t => {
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
  const start = new Date("2026-12-19T22:00:00Z");
  await page.clock.install({ time: start });
  const expiresAfter = seconds => new Date(start.getTime() + seconds * 1000).toISOString();
  let refreshes = 0;
  await page.route("**/api/platform-team/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split("/api/platform-team")[1];
    if (path === "/workspaces/revalidate") {
      assert.deepEqual(request.postDataJSON(), { brandIds: ["timed"] });
      const expiresAt = expiresAfter(++refreshes === 1 ? 90 : 70);
      return route.fulfill({ json: { brandIds: ["timed"], grants: [{ brandId: "timed", expiresAt }] } });
    }
    const data = {
      "/me": { role: "technical_admin" },
      "/owner-transfers": { transfers: [] },
      "/workspaces": { workspaces: [{ brandId: "timed", name: "Time-limited workspace", expiresAt: expiresAfter(40) }] }
    }[path];
    assert.ok(data, path);
    return route.fulfill({ json: data });
  });
  await page.goto(new URL("/tests/fixtures/platform-workspace-scope.html", server.resolvedUrls.local[0]).href);
  const workspace = page.getByText("Time-limited workspace", { exact: true });
  await workspace.waitFor();
  const firstRefresh = page.waitForResponse("**/api/platform-team/workspaces/revalidate");
  await page.clock.fastForward(31000);
  await firstRefresh;
  const expiryLabel = async seconds => {
    const date = await page.evaluate(iso => new Date(iso).toLocaleString(), expiresAfter(seconds));
    await page.getByText("Access expires " + date, { exact: true }).waitFor();
  };
  await expiryLabel(90);
  await page.clock.fastForward(10000);
  assert.equal(await workspace.count(), 1);

  const secondRefresh = page.waitForResponse("**/api/platform-team/workspaces/revalidate");
  await page.clock.fastForward(20000);
  await secondRefresh;
  await expiryLabel(70);
  await page.clock.fastForward(10000);
  await workspace.waitFor({ state: "detached" });
  await page.getByText("No workspace grants are active.", { exact: true }).waitFor();
  assert.equal(refreshes, 2);
});
