export function formatSpendingCap(subpaise) {
  if (subpaise === null) return '';
  const value = BigInt(subpaise);
  const fraction = (value % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${value / 1000000n}${fraction ? `.${fraction}` : ''}`;
}
export function parseSpendingCap(text) {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) throw new Error('Enter a non-negative amount with up to six decimal places.');
  const [whole, fraction = ''] = value.split('.');
  const subpaise = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  if (subpaise > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('This spending limit is too large.');
  return Number(subpaise);
}
