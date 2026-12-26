import { useEffect, useRef, useState } from 'react';
import { loadCheckout } from '../lib/razorpayCheckout';
import { useCheckoutLifecycle } from '../lib/useCheckoutLifecycle';
import { verifiedInrMandateSetup } from '../lib/inrMandateSetup';
import { api } from '../services/api';

const displayTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'long', timeZone: 'Asia/Kolkata' });
const requestIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function requestIdFor(brandId, reviewId) {
  const key = `teviq:inr-mandate:${brandId}:${reviewId}`;
  const saved = sessionStorage.getItem(key);
  if (requestIdPattern.test(saved || '')) return saved;
  const id = crypto.randomUUID();
  sessionStorage.setItem(key, id);
  return id;
}

export function InrMandateCheckout({ brandId, reviewId, onOwnerAccessDenied }) {
  const scopeRef = useCheckoutLifecycle(brandId);
  const pending = useRef(null);
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => () => pending.current?.abort(), [brandId, reviewId]);

  async function act(openCheckout = false) {
    const scope = scopeRef.current;
    if (!scope?.active || scope.checkout || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    setBusy(true);
    setNotice('');
    try {
      const requestId = requestIdFor(brandId, reviewId);
      if (openCheckout) await loadCheckout();
      if (controller.signal.aborted || !scope.active) throw new Error('Mandate setup timed out');
      const verified = verifiedInrMandateSetup(await api.setupInrMandate(brandId, reviewId, requestId, controller.signal));
      if (!verified || controller.signal.aborted || !scope.active) throw new Error('Mandate setup could not be verified');
      setSetup(verified);
      if (!openCheckout) return;
      if (verified.subscriptionId !== setup?.subscriptionId ||
          verified.authorizationBefore !== setup.authorizationBefore || verified.firstDebitAt !== setup.firstDebitAt) {
        setNotice('The verified schedule changed. Review the displayed times before continuing.');
        return;
      }
      scope.prepare({
        key: verified.publicKeyId,
        subscription_id: verified.subscriptionId,
        name: 'Teviq',
        handler() {
          setSetup(null);
          setNotice('Razorpay returned an authorization result. Teviq must verify it before starting trial access.');
        },
        modal: {
          ondismiss() { setNotice('Checkout closed. Retry the same setup if authorization is still pending.'); }
        }
      }).open();
    } catch (error) {
      if (!scope.active) return;
      if ([401, 403].includes(error.status)) {
        setSetup(null);
        onOwnerAccessDenied();
      } else {
        setNotice('Setup could not be confirmed. Retry the same attempt or contact support before authorizing again.');
      }
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
      if (scope.active) setBusy(false);
    }
  }

  return <div className="space-y-3">
    {setup && <dl className="space-y-2 text-sm">
      <div><dt>Authorize before</dt><dd><time dateTime={setup.authorizationBefore}>{displayTime.format(Date.parse(setup.authorizationBefore))}</time></dd></div>
      <div><dt>Trial ends and first ₹999 debit is scheduled</dt><dd><time dateTime={setup.firstDebitAt}>{displayTime.format(Date.parse(setup.firstDebitAt))}</time></dd></div>
    </dl>}
    <button type="button" disabled={busy} onClick={() => act(Boolean(setup))} className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
      {busy ? 'Verifying mandate setup…' : setup ? 'Open Razorpay Test Mode Checkout' : 'Prepare Test Mode mandate'}
    </button>
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </div>;
}
