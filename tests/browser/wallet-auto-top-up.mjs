import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server;
let browser;
let url;
const checkoutUrl = 'https://rzp.io/rzp/FixtureOnly';
const quote = {
  netPaise:50000,taxPaise:9000,totalPaise:59000,taxBps:1800,taxPolicyVersion:'qa-v1',
  consentVersion:'wallet-auto-topup-v1',registrationAmountPaise:100,mandateDurationDays:90
};

const operatorHeaders = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization,content-type',
  'access-control-allow-methods':'GET,OPTIONS' };

test('billing activity displays the recorded trigger for a renewal hold', { timeout:20000 }, async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const subscriptionId = '2a2d8baa-2ed1-4e75-881f-2ee4506394d7';
  await page.route('https://wallet-api.test/api/admin/billing/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status:204, headers:operatorHeaders });
    assert.equal(route.request().method(), 'GET');
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/issues')) return route.fulfill({ headers:operatorHeaders, json:{ scanned:1, issues:[{
      subscriptionId, brandId:'renewal-review-fixture', providerStatus:'cancelled',
      reason:'manual_payment_review', severity:'critical', reviewHolds:['renewal_charge'], trialEndsAt:'2026-12-01T00:00:00Z'
    }] } });
    if (path.endsWith(`/issues/${subscriptionId}/actions`)) return route.fulfill({ headers:operatorHeaders, json:{
      actions:[], renewalChargeReviews:[{
        id:'renewal-event', source:'scheduled_downgrade', reason:'invoice_requires_review',
        observed_provider_subscription_id:'sub_ReviewFixture', reported_invoice_id:'inv_ReviewFixture',
        reported_payment_id:'pay_ReviewFixture', recorded_at:'2026-12-19T00:00:00Z'
      }], renewalChargeReviewsTruncated:false
    } });
    return route.fulfill({ headers:operatorHeaders, json:{ issues:[], reviews:[] } });
  });
  await page.goto(`${url}?manual-refund`);
  await page.getByRole('button', { name:'View activity', exact:true }).click();
  const evidence = page.getByRole('region', { name:'Renewal charge review evidence', exact:true });
  await evidence.getByText('Scheduled downgrade · Invoice evidence requires review', { exact:true }).waitFor();
  await evidence.getByText('Reported invoice inv_ReviewFixture', { exact:true }).waitFor();
  await evidence.getByText('Reported payment pay_ReviewFixture', { exact:true }).waitFor();
  await page.getByText('Payment needs manual review', { exact:false }).waitFor();
});

test('a slow subscription scan leaves completed review sections usable and can be retried', { timeout:20000 }, async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.clock.install();
  const firstScan = Promise.withResolvers();
  const release = Promise.withResolvers();
  const lateScan = Promise.withResolvers();
  const walletDenial = Promise.withResolvers();
  let denyWallet = false;
  let billingReads = 0;
  await page.route('https://wallet-api.test/api/admin/billing/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status:204, headers:operatorHeaders });
    assert.equal(route.request().method(), 'GET');
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint.endsWith('/issues')) {
      billingReads++;
      if (billingReads === 1) {
        firstScan.resolve();
        await release.promise;
        try {
          return await route.fulfill({ headers:operatorHeaders, json:{ scanned:99, issues:[] } });
        } finally {
          lateScan.resolve();
        }
      }
      return route.fulfill({ headers:operatorHeaders, json:{ scanned:2, issues:[] } });
    }
    if (endpoint.endsWith('/wallet-recharge-issues') && denyWallet) {
      await walletDenial.promise;
      return route.fulfill({ status:403, headers:operatorHeaders, json:{ error:'platform_owner_required' } });
    }
    return route.fulfill({ headers:operatorHeaders, json:{ issues:[], reviews:[] } });
  });
  try {
    await page.goto(`${url}?manual-refund`);
    await firstScan.promise;
    await page.getByText('No plan upgrades need review.', { exact:true }).waitFor();
    await page.getByText('No wallet recharge exceptions found.', { exact:true }).waitFor();
    assert.equal(await page.getByRole('button', { name:'Checking…', exact:true }).isDisabled(), true);
    await page.clock.fastForward(15001);
    await page.getByRole('alert').filter({ hasText:'The request timed out.' }).waitFor();
    await page.getByText('No plan upgrades need review.', { exact:true }).waitFor();
    await page.getByRole('button', { name:'Refresh', exact:true }).click();
    await page.getByText('0 subscription issues across 2 scanned subscriptions.', { exact:true }).waitFor();
  } finally {
    release.resolve();
  }
  await lateScan.promise;
  assert.equal(await page.getByText('0 subscription issues across 99 scanned subscriptions.').count(), 0);
  assert.equal(billingReads, 2);

  denyWallet = true;
  await page.getByRole('button', { name:'Refresh', exact:true }).click();
  try {
    await page.getByText('0 subscription issues across 2 scanned subscriptions.', { exact:true }).waitFor();
  } finally {
    walletDenial.resolve();
  }
  await page.getByRole('alert').getByText('Billing review access is unavailable for this session.').waitFor();
  assert.equal(await page.getByText('0 subscription issues across 2 scanned subscriptions.').count(), 0);
  assert.equal(await page.getByLabel('Recharge ID or Razorpay payment ID').count(), 0);
  denyWallet = false;
  await page.getByRole('button', { name:'Check billing review access again', exact:true }).click();
  await page.getByText('No wallet recharge exceptions found.', { exact:true }).waitFor();
});

test('billing review clears hidden data and checks Platform access before loading current details', { timeout:20000 }, async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.clock.install();
  await page.addInitScript(() => {
    let state = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => state });
    window.setReviewVisibility = value => {
      state = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const settled = Promise.withResolvers();
  let access = 'allowed';
  let billingReads = 0;
  let capture = 7;
  await page.route('https://wallet-api.test/api/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status:204, headers:operatorHeaders });
    assert.equal(request.method(), 'GET');
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/platform-team/me')) {
      if (access === 'pending') {
        started.resolve();
        await release.promise;
        try {
          return await route.fulfill({ headers:operatorHeaders, json:{ role:'platform_owner' } });
        } finally {
          settled.resolve();
        }
      }
      return access === 'allowed'
        ? route.fulfill({ headers:operatorHeaders, json:{ role:'platform_owner' } })
        : route.fulfill({ headers:operatorHeaders, status:403, json:{ error:'platform_access_denied' } });
    }
    if (path.endsWith('/platform-team/groq-billing-evidence')) {
      return route.fulfill({ headers:operatorHeaders, json:{ totalInvoices:0, currencies:[], invoices:[] } });
    }
    if (path.endsWith('/admin/billing/issues')) {
      billingReads++;
      return route.fulfill({ headers:operatorHeaders, json:{ scanned:capture, issues:[] } });
    }
    return route.fulfill({ headers:operatorHeaders, json:{ issues:[], reviews:[] } });
  });

  await page.goto(`${url}?platform-billing`);
  const heading = page.getByRole('heading', { name:'Billing review queue' });
  await page.getByText('0 subscription issues across 7 scanned subscriptions.', { exact:true }).waitFor();
  const reference = page.getByLabel('Recharge ID or Razorpay payment ID');
  await reference.fill('pay_OldBillingReference');
  await page.evaluate(() => window.setReviewVisibility('hidden'));
  await heading.waitFor({ state:'detached' });
  access = 'pending';
  await page.evaluate(() => window.setReviewVisibility('visible'));
  try {
    await started.promise;
    assert.equal(await heading.count(), 0);
    assert.equal(billingReads, 1);
    await page.clock.fastForward(10001);
    await page.getByRole('alert').getByText('Platform access could not be verified.').waitFor();
  } finally {
    release.resolve();
  }
  await settled.promise;
  const retry = page.getByRole('button', { name:'Check access again', exact:true });
  access = 'denied';
  await retry.click();
  await page.getByRole('alert').getByText('Platform team access is unavailable for this session.').waitFor();
  assert.equal(await heading.count(), 0);
  assert.equal(billingReads, 1);
  access = 'allowed';
  capture = 3;
  await retry.click();
  await page.getByText('0 subscription issues across 3 scanned subscriptions.', { exact:true }).waitFor();
  assert.equal(await reference.inputValue(), '');
  assert.equal(billingReads, 2);

  access = 'denied';
  await page.evaluate(() => {
    window.setReviewVisibility('hidden');
    window.setReviewVisibility('visible');
  });
  await page.getByRole('alert').getByText('Platform team access is unavailable for this session.').waitFor();
  assert.equal(await heading.count(), 0);
  assert.equal(billingReads, 2);
});

test('an operator can find a paid manual recharge outside the review queue and reconcile a full refund', async t => {
  const page = await browser.newPage({ viewport:{ width:390,height:844 } });
  t.after(() => page.close());
  const id = '2a2d8baa-2ed1-4e75-881f-2ee4506394d7';
  const payment = 'pay_ManualFixture';
  let attempts = 0;
  await page.route('https://wallet-api.test/api/admin/billing/**', async route => {
    const request = route.request();
    const headers = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization,content-type',
      'access-control-allow-methods':'GET,POST,OPTIONS' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status:204,headers });
    assert.equal(request.headers().authorization,'Bearer qa-only-browser-fixture');
    const endpoint = new URL(request.url());
    const send = (json,status=200) => route.fulfill({ status,headers,json });
    if (endpoint.pathname.endsWith('/lookup')) {
      if (endpoint.searchParams.get('reference') !== payment) return send({},404);
      return send({ recharge:{ rechargeId:id, brandId:'wallet-qa', providerPaymentId:payment,
        providerOrderId:'order_ManualFixture', status:'paid', totalPaise:'11800', currency:'INR',
        createdAt:'2026-12-17T00:00:00Z', reviewRequired:false } });
    }
    if (endpoint.pathname.endsWith(`/${id}/refunds`)) return send({ refunds:[],truncated:false });
    if (endpoint.pathname.endsWith(`/${id}/reverse-full-refund`)) {
      assert.deepEqual(request.postDataJSON(),{});
      attempts++;
      return attempts === 1 ? send({ error:'incomplete_processed_refunds' },409) : send({ status:'reversed' });
    }
    return send({ issues:[],reviews:[],scanned:0,truncated:false });
  });
  await page.goto(`${url}?manual-refund`);
  const input = page.getByLabel('Recharge ID or Razorpay payment ID');
  await input.fill('pay_NoMatch');
  await page.getByRole('button',{name:'Find manual recharge'}).click();
  await page.getByText('No matching recharge is available in the test workspace.').waitFor();
  await input.fill(payment);
  await page.getByRole('button',{name:'Find manual recharge'}).click();
  await page.getByRole('button',{name:'View verified refunds'}).click();
  await page.getByRole('button',{name:'Reconcile full refund'}).click();
  await page.getByText('Prepaid spending is on hold.',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Reconcile full refund'}).click();
  await page.getByText('Full refund reconciled. Wallet credit was reversed.').waitFor();
  assert.equal(attempts,2);
});

test('a refund before wallet credit unlocks the next manual recharge', async t => {
  const page = await browser.newPage({ viewport:{ width:390,height:844 } });
  t.after(() => page.close());
  const id = '86ad871e-00c3-41f9-99a2-57a425f162f7';
  const refundedAt = '2026-12-17T00:00:00Z';
  let completed = false;
  await page.route('https://wallet-api.test/api/**', async route => {
    const request = route.request();
    const headers = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization,content-type',
      'access-control-allow-methods':'GET,OPTIONS' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status:204,headers });
    assert.equal(request.headers().authorization,'Bearer qa-only-browser-fixture');
    const endpoint = new URL(request.url());
    const send = (json,status=200) => route.fulfill({ status,headers,json });
    if (endpoint.pathname.endsWith('/summary')) return send({ wallet:{
      mode:'active',balance:{availableSubpaise:'0',reservedSubpaise:'0'},manualRechargeAvailable:true,
      prepaidUsageEligible:true,prepaidSpendHold:false,spendingCaps:{dailyCapSubpaise:null,cycleCapSubpaise:null,businessTimezone:'Asia/Kolkata'},
      usageAlerts:[],transactions:[],recharges:[{id,status:completed?'refunded':'order_created'}]
    } });
    if (endpoint.pathname.endsWith(`/recharges/${id}`)) {
      completed=true;
      return send({ recharge:{ id,status:'refunded',refundedAt,refundedBeforeCredit:true } });
    }
    return send({},503);
  });
  await page.goto(`${url}?owner-recharge`);
  await page.getByRole('button',{ name:'Check payment status' }).click();
  await page.getByText('Razorpay refunded this recharge before wallet credit was added.').waitFor();
  await page.getByRole('button',{ name:'Get total' }).waitFor();
  await page.reload();
  await page.getByText('Razorpay refunded your last recharge before wallet credit was added.').waitFor();
  assert.equal(await page.getByRole('button',{ name:'Check payment status' }).count(),0);
});

before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://wallet-api.test'),
      'import.meta.env.VITE_BILLING_TEST_ENABLED': JSON.stringify('true'),
      'import.meta.env.VITE_TEST_DASHBOARD_URL': 'window.location.origin'
    }
  });
  await server.listen();
  url = new URL('/tests/fixtures/wallet-auto-top-up.html', server.resolvedUrls.local[0]).href;
  browser = await chromium.launch({ executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

async function fixture(t, options = {}) {
  const page = await browser.newPage({ viewport: options.mobile ? { width:390,height:844 } : undefined });
  t.after(() => page.close());
  const state = { consent:null, creates:0, validations:0, statusReads:0, expireAt:new Date(Date.now()+3600000).toISOString() };
  if (options.lateCapture || options.expiredOpenedCheckout || options.enrollmentPaused) {
    state.consent = {
      consentId:'1f42988e-5044-4843-95fe-b74fcbe6df2b', status:'late_revocation_pending',
      thresholdPaise:10000, netPaise:50000, taxPaise:9000, totalPaise:59000, cycleCapPaise:200000,
      checkoutExpiresAt:state.expireAt, verifiedExpiresAt:null, checkoutKind:'standard_checkout'
    };
  }
  if (options.expiredOpenedCheckout) {
    Object.assign(state.consent, {status:'disabled', registrationCheckout:'unconfirmed',
      checkoutExpiresAt:new Date(Date.now()-3600000).toISOString()});
  }
  if (options.enrollmentPaused) {
    Object.assign(state.consent, {status:'awaiting_authorization', checkoutPaused:true});
  }
  const priorMandates = ['1f42988e-5044-4843-95fe-b74fcbe6df2b','2f42988e-5044-4843-95fe-b74fcbe6df2b'];
  const showPriorMandate = id => {
    state.consent = {
      consentId:id,status:'disabled',mandateCancellation:'pending',verifiedExpiresAt:state.expireAt,
      thresholdPaise:10000,netPaise:50000,totalPaise:59000,cycleCapPaise:200000
    };
  };
  if (options.priorMandates || options.expiredPriorMandate) showPriorMandate(priorMandates[0]);
  if (options.expiredPriorMandate) state.consent.verifiedExpiresAt = new Date(Date.now()-3600000).toISOString();
  await page.route('https://wallet-api.test/api/wallet-auto-top-up/**', async route => {
    const req = route.request();
    const headers = {
      'access-control-allow-origin':'*', 'access-control-allow-headers':'authorization,content-type',
      'access-control-allow-methods':'GET,POST,OPTIONS'
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status:204,headers });
    assert.equal(req.headers().authorization,'Bearer qa-only-browser-fixture');
    const endpoint = new URL(req.url());
    assert.ok(endpoint.pathname.startsWith('/api/wallet-auto-top-up/wallet-qa/'));
    const send = (json,status=200) => route.fulfill({ status,headers,json });
    if (endpoint.pathname.endsWith('/current')) {
      const attempt = ++state.statusReads;
      await options.beforeStatusRead?.(attempt);
      if (options.initialStatusFailure && attempt === 1) {
        return send({error:'wallet_mandate_verification_unavailable'},503);
      }
      if (options.disabled) return route.fulfill({status:503,headers,body:'Service Unavailable'});
      let setupBlock;
      if (options.expiredOpenedCheckout && state.consent.registrationCheckout !== 'closed') {
        setupBlock = 'earlier_standard_checkout_unresolved';
      } else if ((options.priorMandates || options.createRevocationRace) && state.consent?.mandateCancellation === 'pending') {
        setupBlock = 'earlier_mandate_revocation_unconfirmed';
      }
      return send({
        canRegister:!options.grace && !options.enrollmentPaused && !setupBlock, setupBlock,
        consent:state.consent, pendingDebit:null, lastRecharge:null,
        ...(options.enrollmentPaused ? {enrollmentPaused:true} : {}),
        ...(options.uncreditedRefund ? {lastUncreditedRefund:{totalPaise:59000, confirmedAt:state.expireAt}} : {})
      });
    }
    if (endpoint.pathname.endsWith('/quote')) {
      assert.equal(endpoint.searchParams.get('netPaise'),'50000');
      return send({ quote });
    }
    if (endpoint.pathname.endsWith('/registrations')) {
      state.creates++;
      if (options.createRevocationRace) {
        showPriorMandate(priorMandates[0]);
        return send({error:'wallet_mandate_earlier_mandate_revocation_unconfirmed'},409);
      }
      const payload = req.postDataJSON();
      assert.equal(payload.expectedTotalPaise,59000);
      assert.equal(payload.registrationAmountPaise,100);
      assert.equal(payload.cycleCapPaise,200000);
      assert.equal(payload.thresholdPaise,10000);
      assert.equal(payload.contact,'9000090000');
      assert.equal(payload.consentVersion,quote.consentVersion);
      state.consent = {
        consentId:payload.consentId,status:'awaiting_authorization',thresholdPaise:10000,
        netPaise:50000,taxPaise:9000,totalPaise:59000,cycleCapPaise:200000,checkoutExpiresAt:state.expireAt,verifiedExpiresAt:null
      };
      if (options.lostResponse) return route.abort();
      return send({ ...state.consent, checkoutUrl });
    }
    if (endpoint.pathname.endsWith('/refresh')) {
      assert.ok(endpoint.pathname.endsWith(`/${state.consent.consentId}/refresh`));
      state.validations++;
      if (options.priorMandates) {
        const confirmed={...state.consent,mandateCancellation:'confirmed'};
        if (state.consent.consentId === priorMandates[0]) showPriorMandate(priorMandates[1]);
        else state.consent=confirmed;
        return send(confirmed);
      }
      if (state.validations > 1) {
        if (options.lateCapture || options.expiredOpenedCheckout) {
          Object.assign(state.consent, {status:'disabled', registrationCheckout:'closed', lateMandateClosed:true});
        } else {
          state.consent.status = 'authorized';
          state.consent.verifiedExpiresAt = new Date(Date.now()+90*86400000).toISOString();
        }
      }
      return send({ ...state.consent, ...(state.consent.status==='awaiting_authorization' && !options.enrollmentPaused ? {checkoutUrl} : {}) });
    }
    if (endpoint.pathname.endsWith('/disable')) {
      state.consent.status = 'disabled';
      return send({ status: 'disabled' });
    }
    throw Error('Unexpected fixture route');
  });
  await page.goto(url);
  return { page, state };
}

async function prepareMandate(page) {
  await page.getByRole('button',{name:'Set up Auto Top-up'}).click();
  await page.getByRole('button',{name:'Review mandate'}).click();
  await page.getByRole('heading',{name:'Review your UPI mandate'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Create Razorpay authorization link'}).isDisabled(),true);
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Test Owner');
  await page.getByRole('textbox',{name:'Email',exact:true}).fill('owner@example.test');
  await page.getByRole('textbox',{name:'Indian mobile number'}).fill('9000090000');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Create Razorpay authorization link'}).click();
}

test('owner consents to exact terms, resumes the same mandate after reload then disables it', async t => {
  const {page,state}=await fixture(t,{mobile:true});
  await prepareMandate(page);
  assert.equal(await page.getByRole('link',{name:'Open Razorpay in a new tab'}).getAttribute('href'),checkoutUrl);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
  await page.reload();
  await page.getByRole('button',{name:'Check authorization'}).click();
  await page.getByRole('link',{name:'Open Razorpay in a new tab'}).waitFor();
  await page.getByRole('button',{name:'Check authorization'}).click();
  await page.getByText('The UPI mandate is verified.').waitFor();
  assert.equal(await page.getByRole('link',{name:'Open Razorpay in a new tab'}).count(),0);
  assert.equal(state.creates,1);
  await page.getByRole('button',{name:'Turn off Auto Top-up'}).click();
  await page.getByRole('button',{name:'Confirm turn off'}).click();
  await page.getByText('Auto Top-up is off.',{exact:true}).waitFor();
});

test('an ambiguous creation result resumes the existing link without another create request', async t => {
  const {page,state}=await fixture(t,{lostResponse:true});
  await prepareMandate(page);
  await page.getByRole('button',{name:'Check setup status'}).click();
  await page.getByRole('button',{name:'Check authorization'}).click();
  await page.getByRole('link',{name:'Open Razorpay in a new tab'}).waitFor();
  assert.equal(state.creates,1);
});

test('grace and a disabled staging flag never offer a new mandate', async t => {
  const {page:grace}=await fixture(t,{grace:true});
  await grace.getByText('Setup is available with a verified paid subscription.').waitFor();
  assert.equal(await grace.getByRole('button',{name:'Set up Auto Top-up'}).count(),0);
  const {page:off}=await fixture(t,{disabled:true});
  await off.waitForLoadState('networkidle');
  assert.equal(await off.getByRole('region',{name:'Auto Top-up'}).count(),0);
});

test('a late direct checkout stays disabled until provider closure and then allows a new setup', async t => {
  const {page,state}=await fixture(t,{lateCapture:true});
  const check=page.getByRole('button',{name:'Check mandate closure'});
  const setup=page.getByRole('button',{name:'Set up Auto Top-up'});
  await check.waitFor();
  assert.equal(await setup.count(),0);
  assert.equal(await page.getByRole('button',{name:'Turn off Auto Top-up'}).count(),0);
  await check.click();
  await check.waitFor();
  assert.equal(await setup.count(),0);
  await page.reload();
  await check.click();
  await page.getByText('Razorpay confirmed the previous mandate is closed. You can start a new setup.').waitFor();
  await setup.waitFor();
  assert.equal(state.validations,2);
  assert.equal(state.creates,0);
});

test('an expired exposed checkout still blocks setup until Razorpay confirms closure', async t => {
  const {page,state} = await fixture(t,{expiredOpenedCheckout:true,mobile:true});
  const closure = page.getByRole('button',{name:'Check checkout closure'});
  const setup = page.getByRole('button',{name:'Set up Auto Top-up'});
  await closure.waitFor();
  assert.equal(await setup.count(),0);
  await closure.click();
  await closure.waitFor();
  assert.equal(await setup.count(),0);
  await page.reload();
  await closure.click();
  await setup.waitFor();
  assert.equal(state.validations,2);
  assert.equal(state.creates,0);
});

test('a replacement waits for each unresolved mandate and checks the next one without a reload', async t => {
  const {page,state} = await fixture(t,{priorMandates:true,mobile:true});
  const check=page.getByRole('button',{name:'Check mandate cancellation'});
  const setup=page.getByRole('button',{name:'Set up Auto Top-up'});
  await page.getByText('You can set up Auto Top-up again once Razorpay confirms cancellation or the previous mandate expires.').waitFor();
  assert.equal(await setup.count(),0);
  await check.click();
  await check.waitFor();
  assert.equal(await setup.count(),0);
  await check.click();
  await setup.waitFor();
  assert.equal(state.validations,2);
  assert.equal(state.creates,0);
});

test('a replacement rejected during submission returns to the pending mandate', async t => {
  const {page,state} = await fixture(t,{createRevocationRace:true});
  await prepareMandate(page);
  await page.getByRole('button',{name:'Check mandate cancellation'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Set up Auto Top-up'}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'Review your UPI mandate'}).count(),0);
  assert.equal(state.creates,1);
});

test('a previously verified expiry permits setup and is shown in the mandate summary', async t => {
  const {page,state} = await fixture(t,{expiredPriorMandate:true});
  await page.getByText('The previous mandate has expired.').waitFor();
  await page.getByRole('button',{name:'Set up Auto Top-up'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Check mandate cancellation'}).count(),0);
  assert.equal(state.validations,0);
});

test('a fully refunded recharge shows as closed before wallet credit', async t => {
  const {page} = await fixture(t,{uncreditedRefund:true});
  await page.getByText(/Razorpay confirmed the ₹590\.00 refund/).waitFor();
  assert.equal(await page.getByText(/Pending recharge|Last captured recharge/).count(),0);
});

test('an operator can find a credited recharge by receipt and verify a missed full refund', async t => {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  t.after(() => page.close());
  const id='1f42988e-5044-4843-95fe-b74fcbe6df2b';
  const endpoint=`https://wallet-api.test/api/admin/billing/wallet-auto-topup-reviews/${id}`;
  let attempts=0;
  await page.route('https://wallet-api.test/api/admin/billing/wallet-auto-topup-reviews/**',async route => {
    const req=route.request();
    const headers={
      'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type',
      'access-control-allow-methods':'GET,POST,OPTIONS'
    };
    if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
    assert.equal(req.headers().authorization,'Bearer qa-only-browser-fixture');
    if (req.method()==='GET') {
      assert.equal(req.url(),endpoint);
      return route.fulfill({headers,json:{
        reservation:{id,brand_id:'wallet-qa',provider_order_id:'order_Staging',provider_payment_id:'pay_Staging',
          completed_at:'2026-12-17T07:00:00Z',currency:'INR',total_paise:59000},
        adjustments:[],disputes:[],reversal:null,truncated:false
      }});
    }
    assert.equal(req.method(),'POST');
    assert.equal(req.url(),endpoint+'/reverse-full-refund');
    attempts++;
    return route.fulfill(attempts===1
      ? {status:409,headers,json:{error:'insufficient_available_credit'}}
      : {headers,json:{status:'reversed'}});
  });
  await page.goto(url+'?operator-refund');
  const reference=page.getByRole('textbox',{name:'Razorpay order receipt or reservation ID'});
  await reference.fill('wa_invalid');
  await page.getByRole('button',{name:'Find recharge'}).click();
  await page.getByRole('alert').getByText('Enter a valid Razorpay order receipt or reservation ID.').waitFor();
  await reference.fill('wa_'+id.replaceAll('-',''));
  await page.getByRole('button',{name:'Find recharge'}).click();
  await page.getByText('Recharge was credited to the wallet.').waitFor();
  const reverse=page.getByRole('button',{name:'Verify full refund and reverse wallet credit'});
  assert.equal(attempts,0);
  await reverse.click();
  await page.getByRole('alert').getByText(/Available wallet credit is below/).waitFor();
  await reverse.click();
  await page.getByRole('status').getByText('Full refund reconciled. Wallet credit was reversed.').waitFor();
  assert.equal(await reverse.count(),0);
  assert.equal(attempts,2);
});

test('billing blocks an unverified business until eligibility is confirmed', async t => {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  t.after(() => page.close());
  await page.route('https://wallet-api.test/api/subscriptions/**', route => route.fulfill({
    headers:{'access-control-allow-origin':'*'},json:{payments:[],renewal:null}
  }));
  const billingUrl=new URL('/tests/fixtures/billing-preview.html',url);
  billingUrl.searchParams.set('eligibility','verification_required');
  await page.goto(billingUrl.href);
  await page.getByText(/Verify this business before starting a free trial/).waitFor();
  assert.equal(await page.getByRole('radio').count(),0);
  await page.getByRole('button',{name:'Check trial eligibility'}).click();
  await page.getByRole('radio').first().waitFor();
  assert.equal(await page.getByText(/Verify this business before starting a free trial/).count(),0);
  billingUrl.searchParams.set('eligibility','used');
  await page.goto(billingUrl.href);
  await page.getByText(/This business has already used its free trial/).waitFor();
  assert.equal(await page.getByRole('radio').count(),0);
});

test('billing shows verified retention after expiry and clears it on paid reactivation', async t => {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  t.after(() => page.close());
  await page.route('https://wallet-api.test/api/**', route => route.fulfill({
    headers:{'access-control-allow-origin':'*'},json:{payments:[],renewal:null}
  }));
  const billingUrl=new URL('/tests/fixtures/billing-preview.html?retention=retained',url);
  await page.goto(billingUrl.href);
  const retention=page.getByRole('region',{name:'Workspace data retention'});
  await retention.getByText(/90-day retention window through/).waitFor();
  await page.getByRole('button',{name:'Refresh status',exact:true}).click();
  await retention.waitFor({state:'detached'});
  billingUrl.searchParams.set('retention','needs_review');
  await page.goto(billingUrl.href);
  await retention.getByText(/confirm your workspace’s retention dates/).waitFor();
  assert.equal(await retention.getByText(/90-day retention window through/).count(),0);
});

test('a checkout pause keeps authorization checks and consent cancellation available', async t => {
  const {page, state} = await fixture(t,{enrollmentPaused:true});
  await page.getByText(/Checkout is paused/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Set up Auto Top-up'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Authorize in Razorpay'}).count(),0);
  assert.equal(await page.getByRole('link',{name:'Open Razorpay in a new tab'}).count(),0);
  const check = page.getByRole('button',{name:'Check authorization'});
  await check.click();
  await check.waitFor();
  assert.equal(state.validations,1);
  await page.getByRole('button',{name:'Turn off Auto Top-up'}).click();
  await page.getByRole('button',{name:'Confirm turn off'}).click();
  await page.getByText('Auto Top-up is off.',{exact:true}).waitFor();
  await page.getByText('New Auto Top-up setup is paused.',{exact:true}).waitFor();
  assert.equal(state.creates,0);
});


test('shows loading during the initial status read and recovery after a failed response', async t => {
  let releaseInitial;
  let releaseRetry;
  const initial = new Promise(resolve => { releaseInitial = resolve; });
  const retry = new Promise(resolve => { releaseRetry = resolve; });
  t.after(() => { releaseInitial(); releaseRetry(); });
  const {page,state} = await fixture(t,{
    initialStatusFailure:true,
    beforeStatusRead: attempt => attempt === 1 ? initial : retry
  });
  const panel = page.getByRole('region',{name:'Auto Top-up',exact:true});
  const waiting = panel.getByRole('status').getByText('Checking Auto Top-up status…');
  const setup = panel.getByRole('button',{name:'Set up Auto Top-up'});
  await waiting.waitFor();
  assert.equal(await setup.count(),0);
  releaseInitial();
  await panel.getByRole('alert').getByText('Auto Top-up status could not be loaded.').waitFor();
  await panel.getByRole('button',{name:'Retry status check'}).click();
  await waiting.waitFor();
  assert.equal(await setup.count(),0);
  releaseRetry();
  await setup.waitFor();
  assert.equal(await waiting.count(),0);
  assert.equal(state.statusReads,2);
  assert.equal(state.creates,0);
});


test('an operator sees an unresolved Auto Top-up checkout and the warning clears on refresh', async t => {
  const page = await browser.newPage({viewport:{width:390,height:844}});
  t.after(() => page.close());
  let scans = 0;
  await page.route('https://wallet-api.test/api/admin/billing/**', async route => {
    const request = route.request();
    const headers = {'access-control-allow-origin':'*','access-control-allow-headers':'authorization'};
    if (request.method() === 'OPTIONS') return route.fulfill({status:204,headers});
    assert.equal(request.method(),'GET');
    assert.equal(request.headers().authorization,'Bearer qa-only-browser-fixture');
    const issuesRequest = new URL(request.url()).pathname.endsWith('/billing/issues');
    const reviews = issuesRequest && ++scans === 1 ? [{
      brandId:'wallet-qa',providerOrderId:'order_ExpiredCheckout',
      checkoutExpiredAt:'2026-12-17T00:00:00Z',mandateExpiresAt:'2027-03-17T00:00:00Z'
    }] : [];
    return route.fulfill({headers,json:{issues:[],reviews:[],scanned:0,truncated:false,
      ...(issuesRequest && {walletMandateClosures:{reviews,truncated:false}})}});
  });
  await page.goto(url+'?manual-refund');
  const closure = page.getByRole('region',{name:'Auto Top-up checkout closure'});
  await closure.getByText('Razorpay order order_ExpiredCheckout').waitFor();
  assert.equal(await page.getByText('No current billing exceptions in this scan.').count(),0);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByText('No current billing exceptions in this scan.').waitFor();
  assert.equal(await closure.count(),0);
  assert.equal(scans,2);
});
