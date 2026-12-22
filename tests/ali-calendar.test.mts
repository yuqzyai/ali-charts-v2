import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateCandles, WEEK_MS, MONTH_MS } from '../src/shared/series.ts';

test('calendar charts keep Monday and month starts while fixed history spans align with the wire format', () => {
  const start = Date.UTC(2025, 1, 5);
  const rows = [{ start, open: 2, high: 3, low: 1, close: 2 }];
  for (const [interval, expected] of [[WEEK_MS, Date.UTC(2025, 1, 3)], [MONTH_MS, Date.UTC(2025, 1, 1)]] as const) {
    assert.equal(aggregateCandles(rows, interval)[0]?.[0], expected);
    assert.equal(aggregateCandles(rows, interval, false, 'epoch')[0]?.[0], Math.floor(start / interval) * interval);
  }
});
