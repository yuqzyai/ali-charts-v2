// The app's order-flow bias (order-flow.ts: klParts + barScore, per timeframe window) rebuilt on rolling bars from Binance 5m klines, and
// tested: does it, or any of its four inputs, predict the next 1 and 4 bars of its timeframe, raw and after the trivial baseline (past
// returns)? Also: a train-fitted reweighting, judged on the selection period and the hold-out. Out: results/bias.json.
import fs from 'node:fs'; import { loadBase, ROOT, M5 } from './data.mjs'; import { splitOf, icBoot, ols, meanBoot, DAY, SPLITS } from './stats.mjs';
const TFS = [{ id: '5m', k: 1, nb: 12, L: 600 }, { id: '15m', k: 3, nb: 12, L: 700 }, { id: '1h', k: 12, nb: 12, L: 1000 }, { id: '4h', k: 48, nb: 12, L: 1000 }, { id: '1d', k: 288, nb: 7, L: 600 }];
const W = { trend: 0.35, cvd: 0.35, abs: 0.15, div: 0.15 }, FLOOR = { ps: 0.2, cvd: 0.03, abs: 0.1, div: 0.1 };
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const out = [];
for (const sym of (process.argv[2] ?? 'BTCUSDT,XAUUSDT').split(',')) {
  const d = loadBase(sym), B = d.bars, n = B.length, c = B.map(b => b[4]), t = B.map(b => b[0]);
  const r2 = [0]; for (let i = 1; i < n; i++) r2.push(r2[i - 1] + Math.log(c[i] / c[i - 1]) ** 2);
  const sd5 = i => Math.sqrt((r2[i] - r2[Math.max(0, i - 288)]) / Math.min(288, Math.max(1, i)));
  for (const tf of TFS) {
    const bar = (e) => { const s = e - tf.k + 1; if (s < 0) return null; let o = B[s][1], h = -Infinity, l = Infinity, v = 0, bq = 0; for (let j = s; j <= e; j++) { h = Math.max(h, B[j][2]); l = Math.min(l, B[j][3]); v += B[j][5]; bq += B[j][6]; } return [o, h, l, c[e], v, bq]; };
    const step = Math.max(1, Math.floor(tf.k / 2)), parts = [];
    for (let i = 61 * tf.k; i + 4 * tf.k < n; i += step) {
      if (t[i] - t[i - 61 * tf.k] !== 61 * tf.k * M5) continue;
      const bars = []; for (let j = tf.nb - 1; j >= 0; j--) bars.push(bar(i - j * tf.k));
      let rng = 0; for (let j = 0; j < 60; j++) { const b = bar(i - j * tf.k); rng += b[1] - b[2]; } const barMove = rng / 60;
      let delta = 0, gross = 0; for (const b of bars) { delta += (2 * b[5] - b[4]) * b[3]; gross += b[4] * b[3]; }
      const dp = c[i] - bars[0][0], reachT = barMove * Math.sqrt(Math.max(1, tf.nb) / 4), cvd = gross > 0 ? clamp(delta / gross * 4) : 0, ps = reachT > 0 ? clamp(dp / reachT) : 0;
      const div = Math.abs(ps) > 0.25 && Math.abs(cvd) > 0.2 && Math.sign(ps) !== Math.sign(cvd) ? -Math.sign(ps) * Math.min(1, (Math.abs(ps) + Math.abs(cvd)) / 2) : 0;
      const vols = bars.map(b => b[4]).sort((a, b) => a - b), heavy = vols[Math.floor(vols.length * 0.75)]; let abs = 0;
      for (const b of bars) { const dl = 2 * b[5] - b[4]; if (b[4] < heavy || !(b[4] > 0) || Math.abs(dl) / b[4] < 0.12) continue; const mv = b[3] - b[0], rg = Math.max(1e-9, b[1] - b[2]); if (Math.sign(mv) !== Math.sign(dl) || Math.abs(mv) < rg * 0.2) abs += dl < 0 ? 0.3 : -0.3; }
      const s = sd5(i), f1 = Math.log(c[i + tf.k] / c[i]), f4 = Math.log(c[i + 4 * tf.k] / c[i]);
      const p0 = Math.log(c[i] / c[i - tf.k]) / (s * Math.sqrt(tf.k)), p4 = Math.log(c[i] / c[i - 4 * tf.k]) / (s * Math.sqrt(4 * tf.k)), p12 = Math.log(c[i] / c[Math.max(0, i - 12 * tf.k)]) / (s * Math.sqrt(12 * tf.k));
      parts.push({ i, t: t[i], ps, cvd, abs: clamp(abs), div, y1: f1 / (s * Math.sqrt(tf.k)), y4: f4 / (s * Math.sqrt(4 * tf.k)), raw1: f1, raw4: f4, p0, p4, p12 });
    }
    // usual sizes: trailing mean |x| over the last L bars' worth of reads (as the app's typicalOf over its fetched klines)
    const span = tf.L * tf.k * M5; let a = 0; const acc = { ps: 0, cvd: 0, abs: 0, div: 0 }, q = [];
    for (const p of parts) { while (q.length && q[0].t < p.t - span) { const o = q.shift(); for (const k in acc) acc[k] -= Math.abs(o[k]); }
      const m = q.length || 1, sc = { ps: acc.ps / m, cvd: acc.cvd / m, abs: acc.abs / m, div: acc.div / m };
      const nz = k => clamp(p[k] / Math.max(FLOOR[k], sc[k]), -3, 3); p.n = { ps: nz('ps'), cvd: nz('cvd'), abs: nz('abs'), div: nz('div') };
      p.score = W.trend * p.n.ps + W.cvd * p.n.cvd + W.abs * p.n.abs + W.div * p.n.div; p.ok = q.length > 30;
      q.push(p); for (const k in acc) acc[k] += Math.abs(p[k]); }
    // rows for signals.mjs: the lean in multiples of the timeframe's usual lean as the app reads it (median |score| over the trailing
    // history, re-read every 30 min-equivalent; only earlier reads), and the next 1- and 4-bar raw returns
    { const rows = [], hist = []; let typ = null, lastT = -Infinity;
      for (const p of parts) { if (!p.ok) { hist.push(Math.abs(p.score)); continue; }
        if (p.t - lastT >= Math.max(30 * 60_000, tf.k * M5)) { const xs = hist.slice(-tf.L).sort((a, b) => a - b); typ = xs.length >= 20 ? Math.max(0.005, xs[xs.length >> 1]) : null; lastT = p.t; }
        if (typ) rows.push([p.t, +(p.score / typ).toFixed(4), +p.raw1.toPrecision(5), +p.raw4.toPrecision(5)]); hist.push(Math.abs(p.score)); }
      fs.writeFileSync(`${ROOT}/cache/${sym}.bias-${tf.id}.json`, JSON.stringify(rows)); }
    const ps_ = parts.filter(p => p.ok), split = s => ps_.filter(p => splitOf(p.t, 4 * tf.k * M5) === s), blk = Math.max(DAY, 8 * tf.k * M5);
    // trivial baseline: past returns at 1, 4, 12 bars (train fit), residual targets
    const tr = split('train'), X = p => [1, p.p0, p.p4, p.p12].map(v => clamp(v, -6, 6));
    const wb1 = ols(tr.map(X), tr.map(p => clamp(p.y1, -8, 8))), wb4 = ols(tr.map(X), tr.map(p => clamp(p.y4, -8, 8)));
    for (const p of ps_) { p.e1 = p.y1 - X(p).reduce((a, v, k) => a + v * wb1[k], 0); p.e4 = p.y4 - X(p).reduce((a, v, k) => a + v * wb4[k], 0); }
    // reweighting on train (OLS of the 4-bar target on the four normalised inputs)
    const Z = p => [1, p.n.ps, p.n.cvd, p.n.abs, p.n.div], wr = ols(tr.map(Z), tr.map(p => clamp(p.y4, -8, 8)));
    for (const p of ps_) p.refit = Z(p).reduce((a, v, k) => a + v * wr[k], 0);
    const r = { sym, tf: tf.id, n: ps_.length, refitW: wr.map(x => +x.toFixed(4)), tests: {} };
    for (const s of ['train', 'val', 'hold']) { const P = split(s), tt = P.map(p => p.t), o = {};
      for (const [name, g] of [['score', p => p.score], ['trend', p => p.n.ps], ['cvd', p => p.n.cvd], ['abs', p => p.n.abs], ['div', p => p.n.div], ['refit', p => p.refit]]) {
        o[name] = { y1: icBoot(P.map(g), P.map(p => p.y1), tt, blk, 400), y4: icBoot(P.map(g), P.map(p => p.y4), tt, blk, 400), e4: icBoot(P.map(g), P.map(p => p.e4), tt, blk, 400) }; }
      // the label: edge ≥ 10 % ↔ score ≥ 2 × its typical |score|; the 4-bar return when Bullish / Bearish (bps, signed by the label), after 10 bps round trip
      const typ = [...P.map(p => Math.abs(p.score))].sort((a, b) => a - b)[Math.floor(P.length / 2)] ?? 1;
      const lab = P.filter(p => Math.abs(p.score) >= 2 * typ);
      o.label = { typical: +typ.toFixed(3), share: +(lab.length / P.length).toFixed(3), net4bps: meanBoot(lab.map(p => Math.sign(p.score) * p.raw4 * 1e4 - 10), lab.map(p => p.t), blk, 400), hit4: +(lab.filter(p => Math.sign(p.score) === Math.sign(p.raw4)).length / Math.max(1, lab.length)).toFixed(3) };
      r.tests[s] = o; }
    out.push(r); console.error(sym, tf.id, ps_.length);
  }
}
fs.mkdirSync(`${ROOT}/results`, { recursive: true }); fs.writeFileSync(`${ROOT}/results/bias.json`, JSON.stringify(out));
const f = x => x ? `${x.ic.toFixed(3)}[${x.lo.toFixed(3)},${x.hi.toFixed(3)}]` : '-';
for (const r of out) for (const s of ['train', 'val', 'hold']) { const o = r.tests[s]; console.log(r.sym, r.tf, s, 'score y1', f(o.score.y1), 'y4', f(o.score.y4), 'e4', f(o.score.e4), '| trend', f(o.trend.e4), 'cvd', f(o.cvd.e4), 'abs', f(o.abs.e4), 'div', f(o.div.e4), 'refit', f(o.refit.y4), '| label share', o.label.share, 'hit', o.label.hit4, 'net', o.label.net4bps && o.label.net4bps.mean.toFixed(1)); }
