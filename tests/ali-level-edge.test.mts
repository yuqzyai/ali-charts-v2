import test from 'node:test';
import assert from 'node:assert/strict';
import { levelEdge, edgePts, pctText, seasOf, LV_MIN_P4 } from '../src/app/ali/level-edge.ts';
import { LEVEL_SAMPLES, DISTANCE_ONLY_4H } from './fixtures/ali-level-edge-sample.mts';

const base = { gold: false, path: 0.64, liqShare: 0.048, oi4h: 0.4, seas: 1, mom1h: 0, mom4h: 0 };
const at = (z1h: number, over: Partial<Parameters<typeof levelEdge>[0]> = {}) => levelEdge({ z: { '1h': z1h, '4h': z1h / 2 }, zw: z1h / 4.9, ...base, ...over });
const sig = (x: number): number => 1 / (1 + Math.exp(-x));

test('a level hugging the price is "at price", however likely its touch (Ali, 2026-11-21: BSL 93 % a few dollars away)', () => {
  const e = at(0.1, { liqShare: 0.6, path: 0 });
  assert.equal(e.atPrice, true);
  assert.ok(e.fair['1h'] > 0.6, 'a touch is likely anyway');
  assert.equal(e.edge['1h'], 0);
});

test('the fair chance falls with distance, and rises with momentum toward the level and in a usually busy hour', () => {
  const ps = [0.4, 0.8, 1.5, 2.5].map(z => at(z).fair['1h']);
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i]! < ps[i - 1]!);
  assert.ok(at(1.2, { mom1h: 1, mom4h: 1 }).fair['4h'] > at(1.2).fair['4h']);
  assert.ok(at(1.2, { mom1h: -1, mom4h: -1 }).fair['4h'] < at(1.2).fair['4h']);
  assert.ok(at(1.2, { seas: 1.6 }).fair['1h'] > at(1.2, { seas: 0.7 }).fair['1h']);
});

test('the liquidation inputs never move the fair chance (the Skeptic found no edge in them)', () => {
  const big = at(1.2, { liqShare: 0.25, path: 2, oi4h: 2 }), small = at(1.2, { liqShare: 0.01, path: 0, oi4h: -2 });
  assert.equal(big.fair['4h'], small.fair['4h']);
  assert.ok(big.edge['4h'] > small.edge['4h'], 'they still show in the detail, as the (unproven) model');
});

test('on the untouched hold-out (Oct 1 – Nov 20 2026, BTC and gold, 4h) the fair chance beats distance alone and is calibrated', () => {
  let bf = 0, bd = 0, n = 0, pf = 0, seen = 0;
  for (const [gold, z1, z4, zw, path, share, oi, seas, m1, m4, hit] of LEVEL_SAMPLES) {
    const e = levelEdge({ z: { '1h': z1!, '4h': z4! }, zw: zw!, gold: gold === 1, path: path!, liqShare: share!, oi4h: oi!, seas: seas!, mom1h: m1!, mom4h: m4! });
    const d = sig([1, Math.log(z4!), z4!, Math.log(zw!), gold!].reduce((a, v, i) => a + v * DISTANCE_ONLY_4H[i]!, 0));
    bf += (e.fair['4h'] - hit!) ** 2; bd += (d - hit!) ** 2; pf += e.fair['4h']; seen += hit!; n++;
  }
  assert.ok(n > 2000);
  assert.ok(bf < bd, `Brier fair ${(bf / n).toFixed(4)} vs distance ${(bd / n).toFixed(4)}`);
  assert.ok(Math.abs(pf / n - seen / n) < 0.04, `mean fair ${(pf / n * 100).toFixed(1)} % vs seen ${(seen / n * 100).toFixed(1)} %`);
});

test('the session volatility reads the same hour-of-week over five weeks of 1h closes', () => {
  const H = 3_600_000, t0 = Date.UTC(2026, 9, 1), k1: number[][] = [];
  // the hour that starts at t0 + 1000h, and the same hour in the weeks before, move 2 %; every other hour 0.5 %
  let c = 100; for (let i = 0; i < 1000; i++) { const busy = (1000 - i) % 168 === 0 || (1000 - i) % 168 === 167; c *= Math.exp((busy ? 0.02 : 0.005) * (i % 2 ? 1 : -1)); k1.push([t0 + i * H, c, c, c, c]); }
  const s = seasOf(k1, t0 + 1000 * H);
  assert.ok(s !== null && s > 2, `seas ${s}`);
  assert.equal(seasOf(k1.slice(-100), t0 + 1000 * H), null);
});

test('chances and edges read as the chart writes them', () => {
  assert.equal(pctText(0.312), '31 %'); assert.equal(edgePts(8.4), '+8'); assert.equal(edgePts(-3), '−3'); assert.equal(edgePts(0), '0');
  assert.ok(LV_MIN_P4 > 0 && LV_MIN_P4 < 0.2);
});
