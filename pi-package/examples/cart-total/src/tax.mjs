// Tax rates in basis points (1 bp = 0.01%).
export const RATES = { standard: 825, food: 0, clothing: 400 };

export function taxFor(cents, category) {
  const rate = RATES[category];
  if (rate === undefined) throw new Error(`unknown tax category: ${category}`);
  return Math.floor((cents * rate) / 10000);
}
