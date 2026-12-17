import { createRoot } from 'react-dom/client';
import { WalletAutoTopupPanel } from '../../src/components/WalletAutoTopupPanel';
import { WalletAutoTopupRefundReview } from '../../src/components/WalletAutoTopupRefundReview';
import { setAuthTokenGetter } from '../../src/services/api';
import '../../src/styles.css';

setAuthTokenGetter(async () => 'qa-only-browser-fixture');
createRoot(document.getElementById('root')).render(
  <main className="mx-auto max-w-5xl px-4 py-5">
    {new URL(window.location.href).searchParams.has('operator-refund')
      ? <WalletAutoTopupRefundReview />
      : <WalletAutoTopupPanel brandId="wallet-qa" />}
  </main>
);
