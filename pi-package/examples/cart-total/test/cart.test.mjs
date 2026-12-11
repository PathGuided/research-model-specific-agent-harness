import test from 'node:test';
import assert from 'node:assert/strict';
import { cartTotal } from '../src/cart.mjs';

test('adds tax per category', () => {
  const r = cartTotal([{ name: 'shirt', price: 20, quantity: 1, category: 'clothing' }, { name: 'bread', price: 3.5, quantity: 2, category: 'food' }]);
  assert.deepEqual(r, { subtotal: 2700, discount: 0, tax: 80, total: 2780 });
});
