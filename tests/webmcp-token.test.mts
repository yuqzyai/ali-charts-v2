import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('private fork ships no third-party origin trial', () => {
  assert.doesNotMatch(fs.readFileSync('src/app/index.html','utf8'), /http-equiv=.origin-trial/i);
});
