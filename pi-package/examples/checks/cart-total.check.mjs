// Held-out check for the cart-total task. Runs in the agent's working copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { cartTotal } = await import(pathToFileURL(join(process.cwd(), 'src/cart.mjs')).href);
const shirt = { name: 'shirt', price: 20, quantity: 1, category: 'clothing' };
const bread = { name: 'bread', price: 3.5, quantity: 2, category: 'food' };
const lamp = { name: 'lamp', price: 19.99, quantity: 1, category: 'standard' };

test('no code: tax per category', () => {
  assert.deepEqual(cartTotal([shirt, bread]), { subtotal: 2700, discount: 0, tax: 80, total: 2780 });
});

test('tax is charged on the discounted price', () => {
  // SAVE10 on 2000 + 700: discount 270. The shirt carries 200 of it and is taxed on 1800 at 4% = 72.
  assert.deepEqual(cartTotal([shirt, bread], 'SAVE10'), { subtotal: 2700, discount: 270, tax: 72, total: 2502 });
});

test('per-item tax rounds half up', () => {
  // 1999 at 8.25% = 164.9175, which rounds to 165 (the original code rounds down to 164).
  assert.equal(cartTotal([lamp]).tax, 165);
});

test('negative quantity is rejected', () => {
  assert.throws(() => cartTotal([{ ...shirt, quantity: -1 }]), RangeError);
});
