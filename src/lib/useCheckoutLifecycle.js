import { useLayoutEffect, useRef } from 'react';
import { createCheckoutSession } from './razorpayCheckout';

export function useCheckoutLifecycle(brandId) {
  const lifecycle = useRef(null);
  useLayoutEffect(() => {
    const scope = {
      active: true,
      checkout: null,
      prepare(options, onFinish) {
        scope.checkout?.dispose();
        const checkout = createCheckoutSession(options, () => {
          scope.checkout = null;
          onFinish?.();
        });
        scope.checkout = checkout;
        return checkout;
      }
    };
    lifecycle.current = scope;
    return () => {
      scope.active = false;
      scope.checkout?.dispose();
    };
  }, [brandId]);
  return lifecycle;
}
