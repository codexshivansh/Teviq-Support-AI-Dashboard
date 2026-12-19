export function formatWalletCredit(subpaise) {
  const value = BigInt(subpaise || '0');
  const absolute = value < 0n ? -value : value;
  const rupees = (absolute / 1000000n).toLocaleString('en-IN');
  const decimals = (absolute % 1000000n).toString().padStart(6, '0');
  return `${value < 0n ? '−' : ''}₹${rupees}.${decimals}`;
}
