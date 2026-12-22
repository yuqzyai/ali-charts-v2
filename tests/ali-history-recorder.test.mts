import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeHour, HOUR_MS } from '../src/app/browser/history-import.ts';
import { HourWriter, storesFor } from '../src/server/ali/history-recorder.mts';
import { relayUrl } from '../src/app/ali/relay.ts';

const HOUR = 1_795_244_400_000;

test('the Mac recorder writes hour files the page reads back whole', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ali-hist-'));
  const now = HOUR + 30 * 60_000;
  const w = new HourWriter(dir, 'XAU', 7, () => now), s = storesFor(w);
  const t = HOUR + 60_000;
  s.columns.save('okx:XAU', { t, n: 12, bins: new Int32Array([10, 11, 12]), bid: new Float32Array([5, 6, 0]), ask: new Float32Array([0, 0, 7]) }, 0.5);
  // Saved again: the newer copy replaces the older one.
  s.columns.save('okx:XAU', { t, n: 12, bins: new Int32Array([10, 11, 12]), bid: new Float32Array([5, 6, 1]), ask: new Float32Array([0, 0, 7]) }, 0.5);
  s.flow.save([{ inst: 'okx:XAU', t, buy: new Float32Array(60).fill(2), sell: new Float32Array(60).fill(1), px: new Float32Array(60).fill(3500) }], 0);
  s.liquidations.save([{ t: t + 5, id: 'okx:XAU', side: 'long', price: 3500, usd: 10_000, reported: 3499, kind: 'fill' }], 0);
  s.oi.save([{ venue: 'hyperliquid', t, base: 100, quote: 350_000, at: t + 1 }], 0);
  s.prints.save([{ t: t + 9, id: 'okx:XAU', side: 'buy', price: 3500.5, usd: 60_000 }], 0);
  s.coverage.save([{ inst: 'okx:XAU', metric: 'trades', from: HOUR - 600_000, to: t + 30_000, kind: 'live' }], 0);
  s.footprint.save([{ inst: 'okx:XAU', t, step: 0.5, bins: [[7000, 100, 50, 2, 1]], stats: { buyN: 2, sellN: 1, buy: [100, 0, 0, 0, 0, 0, 0, 0], sell: [50, 0, 0, 0, 0, 0, 0, 0], big: [] } }], 0);
  s.absorption.save([{ id: 'okx:XAU', side: 'buy', price: 3500, t0: t, steps: [[2, 1000, 3, t, t + 1000]] }], [{ id: 'okx:XAU', t, n: 5, mean: 1, m2: 0.5, floor: 100 }], 0);
  w.flush();
  const file = fs.readFileSync(path.join(dir, 'v1', 'xau', 'm1', `${HOUR}.bin`));
  const d = decodeHour(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  assert.ok(d);
  assert.equal(d.hour, HOUR);
  assert.equal(d.columns.length, 1);
  assert.deepEqual([...d.columns[0]!.column.bid], [5, 6, 1]);
  assert.equal(d.rows.flow.length, 1);
  assert.equal(d.rows.liquidations[0]!.price, 3500);
  assert.equal(d.rows.oi[0]!.base, 50, 'Hyperliquid open interest is kept on one side');
  assert.equal(d.rows.prints[0]!.usd, 60_000);
  assert.deepEqual(d.rows.coverage.map(c => [c.from, c.to]), [[HOUR, t + 30_000]], 'a stretch is cut at the hour');
  assert.equal(d.rows.footprint[0]!.bins[0]![1], 100);
  assert.equal(d.rows.absorption.length, 1);
  assert.equal(d.rows.absorptionMinutes.length, 1);
  const latest = JSON.parse(fs.readFileSync(path.join(dir, 'v1', 'xau', 'latest.json'), 'utf8'));
  assert.equal(latest.open, HOUR);
  assert.equal(latest.steps['okx:XAU'], 0.5);
  assert.ok(HOUR % HOUR_MS === 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('exchange addresses go through the relay, anything else does not', () => {
  const o = 'https://mac.example.ts.net:8443';
  assert.equal(relayUrl('https://fapi.binance.com/fapi/v1/depth?symbol=XAUUSDT', o), `${o}/ali-relay/h/fapi.binance.com/fapi/v1/depth?symbol=XAUUSDT`);
  assert.equal(relayUrl('wss://stream.binance.com:9443/ws', o), 'wss://mac.example.ts.net:8443/ali-relay/w/stream.binance.com:9443/ws');
  assert.equal(relayUrl('https://cdn.paddle.com/x.js', o), null);
  assert.equal(relayUrl('https://mac.example.ts.net:8443/ali-hl/XAU.json', o), null);
  assert.equal(relayUrl('https://evilbinance.com/x', o), null);
});
