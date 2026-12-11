// Held-out check for the slugify task. Runs in the agent's working copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { slugify } = await import(pathToFileURL(join(process.cwd(), 'src/slug.mjs')).href);

test('words', () => assert.equal(slugify('Hello World'), 'hello-world'));
test('punctuation and spaces', () => assert.equal(slugify('  Rust: the  Good Parts! '), 'rust-the-good-parts'));
test('digits stay', () => assert.equal(slugify('Top 10 Tips'), 'top-10-tips'));
test('no leading or trailing hyphens', () => assert.equal(slugify('--Draft--'), 'draft'));
test('non-strings throw TypeError', () => assert.throws(() => slugify(null), TypeError));
