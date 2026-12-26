import { useEffect, useState } from 'react';
import { startWorkspaceAccessCheck } from '../lib/workspaceAccessCheck';
import { api } from '../services/api';

const markets = [
  { market: 'india', label: 'India', currency: 'INR', locale: 'en-IN' },
  { market: 'international', label: 'Supported international markets', currency: 'USD', locale: 'en-US' }
];
const includedChannels = ['widget', 'whatsapp', 'instagram'];
const positiveAmount = value => Number.isSafeInteger(value) && value > 0;
const validVersion = value => typeof value === 'string' && /^[a-z0-9-]{1,80}$/.test(value);

function readOffers(data) {
  const { offers } = data || {};
  if (data?.preview !== 'regional-credit-preview-v1' || data.checkoutAvailable !== false ||
      !Array.isArray(offers) || offers.length !== markets.length) return null;

  const validated = markets.map(region => {
    const offer = offers.find(candidate => candidate?.market === region.market);
    if (!offer || offer.currency !== region.currency || !validVersion(offer.version) ||
        offer.interval !== 'month' || !positiveAmount(offer.amountMinor) ||
        offer.monthlyCredits !== 1000 || !Array.isArray(offer.channels) ||
        offer.channels.length !== includedChannels.length ||
        !includedChannels.every(channel => offer.channels.includes(channel)) ||
        !validVersion(offer.recharge?.version) || offer.recharge.priceQuantity !== 1000 ||
        !positiveAmount(offer.recharge.amountMinor)) return null;
    const trial = offer.trial;
    if (!trial) return { ...region, offer, trial: null };
    const isIndiaV2 = region.market === 'india' && offer.version === 'credit-subscription-inr-v2';
    const isUsdV1 = region.market === 'international' && offer.version === 'credit-subscription-usd-v1';
    if ((!isIndiaV2 && !isUsdV1) || trial.requiresAutopay !== true || trial.authorizationWindowHours !== 6 ||
        trial.maximumAccessHours !== 72 || trial.minimumAccessHours !== (isIndiaV2 ? 66 : 72) ||
        trial.firstChargeAfterSetupHours !== (isIndiaV2 ? 72 : 78)) return null;
    return { ...region, offer, trial };
  });

  return validated.every(Boolean) ? validated : null;
}

function formatPrice(amountMinor, { currency, locale }) {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: amountMinor % 100 === 0 ? 0 : 2
  }).format(amountMinor / 100);
}

export function RegionalCreditPricingPreview() {
  const [result, setResult] = useState(undefined);

  useEffect(() => {
    const request = startWorkspaceAccessCheck(() => setResult(null), 10000);
    api.regionalCreditPricingPreview(request.signal).then(data => {
      if (!request.signal.aborted) setResult(readOffers(data));
    }).catch(() => {
      if (!request.signal.aborted) setResult(null);
    }).finally(request.finish);
    return () => request.abort();
  }, []);

  return <section aria-labelledby="regional-credit-pricing-title" className="space-y-4 rounded-2xl border border-line bg-panel p-5">
    <h2 id="regional-credit-pricing-title" className="text-lg font-semibold">Regional credit pricing preview</h2>
    {result === undefined && <p role="status" className="text-muted">Loading regional pricing…</p>}
    {result === null && <p role="status" className="text-muted">Regional pricing is currently unavailable.</p>}
    {result && <>
      <div className="grid gap-3 sm:grid-cols-2">
        {result.map(region => <article key={region.market} className="space-y-2 rounded-xl border border-line p-4">
          <h3 className="font-semibold">{region.label}</h3>
          <p className="text-xl font-semibold">{formatPrice(region.offer.amountMinor, region)} <span className="text-sm font-normal">per month</span></p>
          <p className="text-sm">1,000 monthly credits included</p>
          <p className="text-sm">{formatPrice(region.offer.recharge.amountMinor, region)} per additional 1,000 credits</p>
          {region.trial && <p className="text-sm text-muted">Authorize AutoPay within 6 hours. Trial access lasts {region.trial.minimumAccessHours === region.trial.maximumAccessHours
            ? region.trial.maximumAccessHours : `${region.trial.minimumAccessHours}–${region.trial.maximumAccessHours}`} hours after verified authorization.
            The first debit is scheduled {region.trial.firstChargeAfterSetupHours} hours after setup.</p>}
        </article>)}
      </div>
      <p className="text-sm text-muted">Website, WhatsApp and Instagram are included. Applicable taxes and external messaging charges may apply.</p>
      <p className="text-sm font-medium">Regional checkout and recharge are unavailable in this preview.</p>
    </>}
  </section>;
}
