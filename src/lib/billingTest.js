export function billingTestAvailable() {
  if (import.meta.env.MODE === 'production' ||
      import.meta.env.VITE_BILLING_TEST_ENABLED !== 'true' ||
      typeof window === 'undefined' || !import.meta.env.VITE_TEST_DASHBOARD_URL) return false;
  try {
    return window.location.origin === new URL(import.meta.env.VITE_TEST_DASHBOARD_URL).origin;
  } catch { return false; }
}
