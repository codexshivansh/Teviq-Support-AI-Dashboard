let checkoutLoader;

export function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutLoader) {
    checkoutLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      const timeout = window.setTimeout(fail, 15000);
      function fail() {
        window.clearTimeout(timeout);
        script.onload = null;
        script.onerror = null;
        checkoutLoader = null;
        script.remove();
        reject(new Error('Razorpay Checkout could not load. Please check your connection and retry.'));
      }
      script.onload = () => {
        if (!window.Razorpay) return fail();
        window.clearTimeout(timeout);
        resolve();
      };
      script.onerror = fail;
      document.head.appendChild(script);
    });
  }
  return checkoutLoader;
}

export function createCheckoutSession(options, onFinish) {
  let finished = false;
  function finish() {
    if (finished) return false;
    finished = true;
    onFinish();
    return true;
  }
  const checkout = new window.Razorpay({
    ...options,
    handler(result) {
      if (finish()) options.handler(result);
    },
    modal: {
      ...options.modal,
      ondismiss() {
        if (finish()) options.modal.ondismiss();
      }
    }
  });
  function close() {
    try { checkout.close?.(); } catch {
      // Razorpay may already have closed its dialog.
    }
  }
  function dispose() {
    if (finish()) close();
  }
  return {
    open() {
      try { checkout.open(); } catch (error) {
        dispose();
        throw error;
      }
    },
    finish,
    close,
    dispose
  };
}
