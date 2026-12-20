const KEY = 'teviq:purchase-plan';
const plans = new Set(['starter', 'standard', 'growth', 'teviq']);
export function rememberPurchase(search, storage) {
  const plan = new URLSearchParams(search).get('plan');
  if (plans.has(plan)) {
    try { storage.setItem(KEY, plan); } catch { /* Storage may be unavailable. */ }
    return plan;
  }
  try { const saved = storage.getItem(KEY); return plans.has(saved) ? saved : null; } catch { return null; }
}
