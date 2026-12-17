import React from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../../src/services/api';
import { PaidUpgradePanel } from '../../src/components/PaidUpgradePanel';
import '../../src/styles.css';

const startedAt = Date.now();
const scenario = new URLSearchParams(location.search).get('scenario');
let quote = {
  id: 'qa-quote', currentPlan: 'Starter', targetPlan: 'Standard', targetPlanId: 'standard-test-v1', addedFeatures: ['whatsapp'],
  subtotalPaise: 82000, taxPaise: 14760, totalPaise: 96760, nextMonthlyPaise: 249900, currency: 'INR',
  includedTokenIncrement: '1080000', renewalAt: new Date(startedAt + 86_400_000).toISOString(),
  expiresAt: new Date(startedAt + 600_000).toISOString(), consentVersion: 'qa-autopay', paymentConsentVersion: 'qa-payment'
};
let verifiedAuthorization = sessionStorage.getItem('qa-autoPay') === 'verified';
let upgrade = JSON.parse(sessionStorage.getItem('qa-upgrade') || 'null');
function stage(value, extras) {
  upgrade = { ...upgrade, quote, stage: value, ...extras };
  sessionStorage.setItem('qa-upgrade', JSON.stringify(upgrade));
  return upgrade;
}

let initialStatus = true;
api.paidUpgradeStatus = async () => {
  if (initialStatus) {
    initialStatus = false;
    if (scenario === 'initial-status-error') throw new Error('Simulated status error');
  }
  return { available: true, upgrade };
};
api.paidUpgradeQuote = async () => {
  await new Promise(resolve => setTimeout(resolve, 1400));
  quote = { ...quote, id: crypto.randomUUID(), expiresAt: new Date(Date.now() + 600_000).toISOString() };
  return { quote, usage: { used: '1000', reserved: '500', available: '998500', projectedAvailable: '2078500' } };
};
api.paidUpgradeAction = async (_brand, _quoteId, operation, accepted) => {
  if (operation === 'confirm' && accepted.consentVersion === quote.consentVersion) {
    return { upgrade: stage('authorize'), authorization: { keyId: 'rzp_test_QA', providerSubscriptionId: 'sub_QA' } };
  }
  if (operation === 'payment' && accepted.consentVersion === quote.paymentConsentVersion &&
      accepted.totalPaise === quote.totalPaise && verifiedAuthorization) {
    return { upgrade: stage('checkout', { paymentExpiresAt: new Date(Date.now() + 960_000).toISOString() }),
      checkoutUrl: 'https://example.invalid/qa-no-payment' };
  }
  if (operation === 'cancel') return { upgrade: stage('closed') };
  if (operation === 'refresh' && scenario === 'slow-authorization') {
    // Return the old response after the client timeout, even if it aborted.
    const old = upgrade;
    await new Promise(resolve => setTimeout(resolve, 28_000));
    return { upgrade: old };
  }
  if (operation === 'refresh' && upgrade?.stage === 'checkout') return { upgrade: stage('applying') };
  if (operation === 'refresh' && upgrade?.stage === 'applying') return { upgrade: stage('applied', { applied: true }) };
  return { upgrade: verifiedAuthorization ? stage('payment') : upgrade };
};

window.Razorpay = class {
  constructor(options) { this.options = options; }
  open() {
    window.setTimeout(() => {
      verifiedAuthorization = true;
      sessionStorage.setItem('qa-autoPay', 'verified');
      this.options.handler();
      if (scenario === 'slow-authorization') setTimeout(() => stage('payment'), 22_000);
    }, 900);
  }
};
createRoot(document.getElementById('root')).render(<div className="mx-auto max-w-3xl space-y-4 p-6">
  <p>LOCAL QA FIXTURE · Simulated Razorpay. No external payment.</p>
  <PaidUpgradePanel brandId="qa" targetPlan={{ id: 'standard-test-v1', name: 'Standard' }} onApplied={() => {}} />
</div>);
