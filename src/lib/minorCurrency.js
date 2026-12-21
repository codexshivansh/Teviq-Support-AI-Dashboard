const formatters = Object.fromEntries(["INR", "USD"].map(currency => [
  currency,
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency })
]));

export function decimalAmount(minor) {
  const padded = minor.padStart(3, "0");
  return padded.slice(0, -2) + "." + padded.slice(-2);
}

export function formatMinorCurrency(minor, currency) {
  const [whole, fractional] = decimalAmount(minor).split(".");
  return formatters[currency].formatToParts(BigInt(whole))
    .map(part => part.type === "fraction" ? fractional : part.value).join("");
}

export function parseMinorCurrency(decimal) {
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(decimal)) throw new Error("invalid_amount");
  const [whole, fraction = ""] = decimal.split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))).toString();
}

export function formatSubminorCurrency(subminor, currency) {
  const digits = subminor.toString().padStart(9, "0");
  const whole = digits.slice(0, -8);
  const fraction = digits.slice(-8).replace(/0+$/, "").padEnd(2, "0");
  return formatters[currency].formatToParts(BigInt(whole))
    .map(part => part.type === "fraction" ? fraction : part.value).join("");
}
