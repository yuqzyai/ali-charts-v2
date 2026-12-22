import test from 'node:test';
import assert from 'node:assert/strict';
import { runScript } from '../src/app/script/lang/engine.ts';
import { STUDIES, studySource, studyDefaults, newStudy, presetOf, studyOf, migrateStudies } from '../src/app/ali/studies.ts';
import type { BarInputs } from '../src/app/script/inputs.ts';

const N = 300;
function bars(): BarInputs {
  const time = new Float64Array(N), open = new Float64Array(N), high = new Float64Array(N), low = new Float64Array(N), close = new Float64Array(N), volume = new Float64Array(N);
  let p = 100;
  for (let i = 0; i < N; i++) { time[i] = i * 60_000; open[i] = p; p += Math.sin(i / 9) * 0.9 + ((i * 7919) % 11 - 5) * 0.08; close[i] = p; high[i] = Math.max(open[i]!, p) + 0.3; low[i] = Math.min(open[i]!, p) - 0.3; volume[i] = 10 + (i % 13); }
  return { tf: 60_000, time, open, high, low, close, volume, sources: {}, forming: false };
}

test('every study runs and ends on finite values', () => {
  const b = bars();
  for (const d of STUDIES) {
    const r = runScript('t', studySource(d), studyDefaults(d), b);
    assert.ok(r.ok, `${d.id}: ${r.ok ? '' : JSON.stringify(r.error)}`);
    if (!r.ok) continue;
    const shown = r.plots.filter(p => p.style.visible !== false && p.title !== 'Smoothing');
    assert.ok(shown.length > 0, d.id);
    for (const p of shown) for (const f of Object.values(p.fields)) assert.ok(Number.isFinite(f[N - 1]), `${d.id} ${p.title}`);
  }
});

test('SMA, EMA and RSI match their textbook values', () => {
  const b = bars(), c = b.close;
  const last = (id: string, values: Record<string, number | string> = {}): number => {
    const d = STUDIES.find(s => s.id === id)!, r = runScript('t', studySource(d), { ...studyDefaults(d), ...values }, b);
    assert.ok(r.ok); return r.ok ? r.plots.find(p => p.kind === 'line')!.fields.value![N - 1]! : NaN;
  };
  let sma = 0; for (let k = 0; k < 9; k++) sma += c[N - 1 - k]!; sma /= 9;
  let ema = c[0]!; for (let i = 1; i < N; i++) ema = (2 / 10) * c[i]! + (8 / 10) * ema;
  let up = 0, dn = 0; for (let i = 1; i < N; i++) { const d = c[i]! - c[i - 1]!, u = Math.max(d, 0), w = Math.max(-d, 0); if (i <= 14) { up += u / 14; dn += w / 14; } else { up = (up * 13 + u) / 14; dn = (dn * 13 + w) / 14; } }
  assert.ok(Math.abs(last('sma') - sma) < 1e-9);
  assert.ok(Math.abs(last('ema') - ema) < 1e-6);
  assert.ok(Math.abs(last('rsi') - (100 - 100 / (1 + up / dn))) < 1e-6);
});

test('copies, presets and the old fixed studies', () => {
  const ema = STUDIES.find(s => s.id === 'ema')!;
  const a = newStudy(ema, []), b = newStudy(ema, [a], { len: 21 });
  assert.notEqual(a.id, b.id);
  assert.equal(studyOf(b)?.id, 'ema');
  assert.equal(b.name, 'EMA 21');
  assert.equal(presetOf(ema, b), 'swing');
  assert.equal(presetOf(ema, { ...b, options: { ...b.options, len: 33 } }), 'custom');
  const old = [{ id: 'ali-ema', name: 'EMA 20 / 50', source: '', options: {}, on: true, api: 1, height: 100, place: 'map' as const }, { id: 'ali-rsi', name: 'RSI', source: '', options: {}, on: false, api: 1, height: 100, place: 'pane' as const }];
  const moved = migrateStudies(old)!;
  assert.deepEqual(moved.map(r => r.name), ['EMA 20', 'EMA 50']);
});
