// A discount code takes a percentage off the subtotal before tax.
export const CODES = { SAVE10: 10, HALF: 50 };

export function discountFor(subtotalCents, code) {
  if (!code) return 0;
  const percent = CODES[code];
  if (percent === undefined) throw new Error(`unknown discount code: ${code}`);
  return Math.round((subtotalCents * percent) / 100);
}
