import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';
test('lowercases and joins words with hyphens', () => assert.equal(slugify('Hello World'), 'hello-world'));
test('drops punctuation and collapses separators', () => assert.equal(slugify('  Rust: the  Good Parts! '), 'rust-the-good-parts'));
test('rejects non-strings', () => assert.throws(() => slugify(null), TypeError));
