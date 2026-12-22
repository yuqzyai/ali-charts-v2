import test from 'node:test';
import assert from 'node:assert/strict';
import { TIME_SPAN_MS, timeDragView } from '../src/app/panes/heat-zoom.ts';

const H = 3_600_000, v0 = { t0: 0, t1: 100 * H };

test('dragging the time strip right spreads the candles out, left squeezes more in, holding the live edge or else the right edge', () => {
  const inR = timeDragView(v0, 100, 1000, 2000);                   // live edge off the map: the right edge holds
  assert.equal(inR.t1, v0.t1); assert.ok(inR.t1 - inR.t0 < 100 * H);
  const out = timeDragView(v0, -100, 1000, 2000);
  assert.equal(out.t1, v0.t1); assert.ok(out.t1 - out.t0 > 100 * H);
  const live = timeDragView(v0, 200, 1000, 800);                   // live edge at 80 % across: it stays there
  assert.ok(Math.abs((80 * H - live.t0) / (live.t1 - live.t0) - 0.8) < 1e-9);
  assert.equal(timeDragView(v0, 0, 1000, 500).t0, 0);
  const tiny = timeDragView(v0, 1e6, 1000, 2000);                  // bounded
  assert.ok(Math.abs(tiny.t1 - tiny.t0 - TIME_SPAN_MS.min) < 1);
});
