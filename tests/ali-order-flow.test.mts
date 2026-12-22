import test from 'node:test';
import assert from 'node:assert/strict';
import { originOf } from '../src/app/ali/of-origin.ts';

// [start, open, high, low, close, volume]
const C = [[0, 100, 110, 95, 105, 1], [1, 105, 108, 101, 102, 1], [2, 102, 104, 99, 100, 1], [3, 100, 103, 98, 101, 1]];

test('a level starts at the newest candle that reached it (its origin swing), never across candles that traded through it', () => {
  assert.deepEqual(originOf(C, 107, 'above'), { from: 1, mitigated: false });    // the 108 high is the swing it rests above
  assert.deepEqual(originOf(C, 109, 'above'), { from: 0, mitigated: false });
  assert.deepEqual(originOf(C, 120, 'above'), { from: 0, mitigated: false });    // never reached: from the first candle loaded
  assert.deepEqual(originOf(C, 97, 'below'), { from: 0, mitigated: false });
  assert.deepEqual(originOf(C, 102.5, 'above'), { from: 3, mitigated: true });
  assert.deepEqual(originOf(C, 99, 'below'), { from: 3, mitigated: true });   // the live candle traded through it: taken
});
