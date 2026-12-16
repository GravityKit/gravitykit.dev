import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPathFragments } from './ignore-files.mjs';

test('globs become the plain text the parser looks for', () => {
  assert.deepEqual(toPathFragments(['**/tests/**', '**/*.min.js', '/lib/'], '/site/repos/GravityView'), ['/tests/', '.min.js', '/lib/']);
});

test('a folder name in the checkout path does not hide every file', () => {
  assert.deepEqual(toPathFragments(['**/tmp/**', '**/tests/**'], '/tmp/site/repos/GravityView'), ['/tests/']);
});
