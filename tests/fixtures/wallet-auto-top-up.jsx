import { createRoot } from 'react-dom/client';
import { WalletAutoTopupPanel } from '../../src/components/WalletAutoTopupPanel';
import { WalletAutoTopupRefundReview } from '../../src/components/WalletAutoTopupRefundReview';
import { WalletUsagePanel } from '../../src/components/WalletUsagePanel';
import { AdminBillingReview } from '../../src/pages/AdminBillingReview';
import { PlatformTeam } from '../../src/pages/PlatformTeam';
import { setAuthTokenGetter } from '../../src/services/api';
import '../../src/styles.css';

setAuthTokenGetter(async () => 'qa-only-browser-fixture');
const mode = new URL(window.location.href).searchParams;
let review = <WalletAutoTopupPanel brandId="wallet-qa" />;
if (mode.has('operator-refund')) review = <WalletAutoTopupRefundReview />;
if (mode.has('manual-refund')) review = <AdminBillingReview isTeviqAdmin />;
if (mode.has('platform-billing')) review = <PlatformTeam billingReview={<AdminBillingReview isTeviqAdmin />} />;
if (mode.has('owner-recharge')) review = <WalletUsagePanel brandId="wallet-qa" />;
createRoot(document.getElementById('root')).render(
  <main className="mx-auto max-w-5xl px-4 py-5">
    {review}
  </main>
);
