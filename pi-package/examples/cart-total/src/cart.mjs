import { toCents } from './money.mjs';
import { taxFor } from './tax.mjs';
import { discountFor } from './discounts.mjs';

// items: [{ name, price (dollars), quantity, category }]
export function cartTotal(items, code) {
  let subtotal = 0;
  for (const item of items) subtotal += toCents(item.price) * item.quantity;
  const discount = discountFor(subtotal, code);
  let tax = 0;
  for (const item of items) tax += taxFor(toCents(item.price) * item.quantity, item.category);
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}
