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
