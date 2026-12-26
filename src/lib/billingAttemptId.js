const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function getBillingAttemptId(key) {
  const saved = sessionStorage.getItem(key);
  if (uuid.test(saved || '')) return saved;
  const id = crypto.randomUUID();
  sessionStorage.setItem(key, id);
  return id;
}
