// Direction hit-rates vs a coin flip (Ali 2026-11-21): for each signal, instrument and horizon, when the signal fires, how often does the
// next-N-bar return go its way? Each instrument on its own data. Firing thresholds come from the train period only (quantiles of |x − train
// median|, or the app's lean multiples for the bias); the threshold is picked on validation (highest hit-rate whose day-block 95 % CI is
// above 50 % with ≥ 2 % coverage; ties → more coverage) and judged once on the hold-out. Passes if the hold-out CI excludes 50 % on the
// expected side, the sign holds in ≥ 70 % of months, and the neighbouring thresholds also stay above 50 %. Lag 0 = live reading (the
// feature is known at the bar's close, the return starts at the next bar); the 1-bar-delay hit-rate is reported as information.
// Out: results/signals.json.
import fs from 'node:fs'; import { build, HS } from './panel.mjs'; import { ROOT, M5 } from './data.mjs'; import { splitOf, meanBoot, DAY, ols, bh } from './stats.mjs';
const SYMS = ['BTCUSDT', 'XAUUSDT'];
const SCAN = ['cvd_15m', 'cvd_1h', 'casc_1h', 'imb1', 'imb5', 'imb1Chg_1h', 'big1_15m', 'abs3_15m', 'abs5_15m', 'abs10_15m'], QS = [0, 0.5, 0.75, 0.9, 0.95];
const HZS = { '15m': 3, '1h': 12 };
const out = [];
function evaluate(meta, t, x, fwd, H, levels, levelOf, resid) {
  const blk = Math.max(DAY, 2 * H * M5), sp = t.map(tt => splitOf(tt, H * M5));
  const tr = []; for (let i = 0; i < t.length; i++) if (sp[i] === 'train' && x[i] !== null && fwd[i] !== null && fwd[i] !== 0) tr.push(i);
  if (tr.length < 500) return null;
  const med = meta.center ?? (() => { const xs = tr.map(i => x[i]).sort((a, b) => a - b); return xs[xs.length >> 1]; })();
  const ths = levels(tr.map(i => Math.abs(x[i] - med)));
  // expected direction from train: the sign of the mean of sign(x−med)·sign(fwd)
  const sg = Math.sign(tr.reduce((a, i) => a + Math.sign(x[i] - med) * Math.sign(fwd[i]), 0)) || 1;
  const fire = (s, th, lag = 0) => { const ii = [], hit = [], tt = []; let n = 0;
    for (let i = lag; i < t.length; i++) { if (sp[i] !== s || fwd[i] === null || fwd[i] === 0) continue; const j = i - lag, v = x[j]; if (v === null || (lag && t[i] - t[j] !== lag * M5)) continue; n++;
      const d = v - med; if (Math.abs(d) < th || d === 0) continue; ii.push(i); hit.push(Math.sign(d) * sg === Math.sign(fwd[i]) ? 1 : 0); tt.push(t[i]); }
    return { n, ii, hit, tt }; };
  const stat = (f, B = 400) => { if (f.hit.length < 30) return null; const m = meanBoot(f.hit, f.tt, blk, B); return { fires: f.hit.length, coverage: +(f.hit.length / Math.max(1, f.n)).toFixed(4), hit: +m.mean.toFixed(4), lo: +m.lo.toFixed(4), hi: +m.hi.toFixed(4) }; };
  const rows = ths.map((th, k) => ({ th, label: levelOf(k, th), val: stat(fire('val', th)) }));
  const ok = rows.filter(r => r.val && r.val.lo > 0.5 && r.val.coverage >= 0.02).sort((a, b) => b.val.hit - a.val.hit || b.val.coverage - a.val.coverage);
  const res = { ...meta, sign: sg, center: +med.toPrecision(5), byThreshold: rows.map(r => ({ label: r.label, th: +r.th.toPrecision(5), val: r.val, hold: stat(fire('hold', r.th), 300) })) };
  if (!ok.length) { res.pass = false; res.why = 'no threshold above 50 % on validation'; return res; }
  const pick = ok[0], k = rows.indexOf(pick), hf = fire('hold', pick.th), hold = stat(hf, 1000), lag1 = stat(fire('hold', pick.th, 1), 300);
  // over the baseline: the same fires judged on the return left after the past-returns / volatility / seasonality baseline (train OLS)
  const rf = { n: hf.n, hit: [], tt: [] }; hf.ii.forEach((i, a) => { if (resid[i] === null || resid[i] === 0) return; rf.hit.push(Math.sign(x[i] - med) * sg === Math.sign(resid[i]) ? 1 : 0); rf.tt.push(hf.tt[a]); });
  const overBase = stat(rf, 600);
  const all = []; for (const s of ['train', 'val', 'hold']) { const f = fire(s, pick.th); for (let a = 0; a < f.hit.length; a++) all.push([f.tt[a], f.hit[a]]); }
  const months = []; for (let m = 0; m < 11; m++) { const a = Date.UTC(2026, m, 1), b = Date.UTC(2026, m + 1, 1), xs = all.filter(r => r[0] >= a && r[0] < b); if (xs.length >= 20) months.push([m + 1, xs.length, +(xs.reduce((s, r) => s + r[1], 0) / xs.length).toFixed(3)]); }
  const neigh = [rows[k - 1], rows[k + 1]].filter(Boolean).map(r => ({ label: r.label, hold: res.byThreshold[rows.indexOf(r)].hold }));
  const above = months.filter(m => m[2] > 0.5).length;
  res.picked = { label: pick.label, th: +pick.th.toPrecision(5), val: pick.val, hold, overBase, lag1, months, monthsAbove: `${above}/${months.length}`, neighbours: neigh };
  res.pass = !!hold && hold.lo > 0.5 && !!overBase && overBase.lo > 0.5 && above >= Math.ceil(0.7 * months.length) && neigh.every(nb => nb.hold && nb.hold.hit > 0.5);
  res.why = !hold ? 'too few hold-out fires' : hold.lo <= 0.5 ? 'hold-out CI includes 50 %' : !overBase || overBase.lo <= 0.5 ? 'nothing over the past-returns baseline' : above < Math.ceil(0.7 * months.length) ? 'months unstable' : !res.pass ? 'a neighbouring threshold falls to 50 %' : 'passes';
  return res;
}
const residOf = (p, H) => { const F = p.F, c = p.c, n = p.t.length, sd = F.sd5, y = new Array(n).fill(null);
  for (let i = 0; i + H < n; i++) if (p.t[i + H] - p.t[i] === H * M5 && sd[i] > 0) y[i] = Math.log(c[i + H] / c[i]) / (sd[i] * Math.sqrt(H));
  const cl = v => Math.max(-6, Math.min(6, v)), K = ['ret_15m', 'ret_1h', 'ret_4h', 'ret_1d', 'rv', 'seas'];
  const X = i => { if (K.some(k => F[k][i] === null) || !(i > 0) || !(sd[i] > 0)) return null; const r5 = Math.log(c[i] / c[i - 1]) / sd[i]; return [1, ...K.map(k => cl(F[k][i])), cl(r5), Math.min(6, Math.abs(F.ret_1h[i]))]; };
  const tr = []; for (let i = 0; i < n; i += Math.max(1, H >> 2)) if (y[i] !== null && splitOf(p.t[i], H * M5) === 'train' && X(i)) tr.push(i);
  const w = ols(tr.map(X), tr.map(i => Math.max(-8, Math.min(8, y[i]))));
  return y.map((v, i) => { if (v === null) return null; const xx = X(i); return xx ? v - xx.reduce((a, q, k) => a + q * w[k], 0) : null; }); };
for (const sym of SYMS) {
  const p = build(sym), rc = new Map(), RES = H => rc.get(H) ?? (rc.set(H, residOf(p, H)), rc.get(H)), pIdx = new Map(p.t.map((tt, i) => [tt, i]));
  for (const f of SCAN) for (const [h, H] of Object.entries(HZS)) {
    const r = evaluate({ sym, kind: 'scan', signal: f, horizon: h, center: f === 'casc_1h' ? 0 : undefined }, p.t, p.F[f], p.T[`raw_${h}`], H,
      xs => { const s = [...xs].sort((a, b) => a - b); return QS.map(q => q === 0 ? 0 : s[Math.floor(q * (s.length - 1))]); }, k => QS[k] === 0 ? 'any' : `top ${Math.round((1 - QS[k]) * 100)} %`, RES(H));
    if (r) { out.push(r); console.log(sym, f, h, r.pass ? 'PASS' : 'fail', r.why, r.picked ? `${r.picked.label} hold ${(r.picked.hold?.hit * 100).toFixed(1)}% [${(r.picked.hold?.lo * 100).toFixed(1)},${(r.picked.hold?.hi * 100).toFixed(1)}] cov ${(r.picked.hold?.coverage * 100).toFixed(1)}% months ${r.picked.monthsAbove} lag1 ${(r.picked.lag1?.hit * 100).toFixed(1)}%` : ''); }
  }
  // the app's order-flow bias per timeframe: the lean in multiples of its usual lean (1× = the app's "5 %", 2× = "10 %")
  for (const tf of ['5m', '15m', '1h', '4h']) { const file = `${ROOT}/cache/${sym}.bias-${tf}.json`; if (!fs.existsSync(file)) continue;
    const R = JSON.parse(fs.readFileSync(file, 'utf8')), k = { '5m': 1, '15m': 3, '1h': 12, '4h': 48 }[tf], MS = [1, 1.5, 2, 3];
    for (const [hn, col, bars] of [['1 bar', 2, 1], ['4 bars', 3, 4]]) {
      const r = evaluate({ sym, kind: 'bias', signal: `bias_${tf}`, horizon: hn, center: 0 }, R.map(x => x[0]), R.map(x => x[1]), R.map(x => x[col]), bars * k, () => MS, (j) => `lean ≥ ${MS[j] * 5} %`, (() => { const rr = RES(bars * k); return R.map(x => { const i = pIdx.get(x[0]); return i === undefined ? null : rr[i]; }); })());
      if (r) { out.push(r); console.log(sym, `bias_${tf}`, hn, r.sign < 0 ? '(against the lean)' : '(with the lean)', r.pass ? 'PASS' : 'fail', r.why, r.picked ? `${r.picked.label} hold ${(r.picked.hold?.hit * 100).toFixed(1)}% [${(r.picked.hold?.lo * 100).toFixed(1)},${(r.picked.hold?.hi * 100).toFixed(1)}] cov ${(r.picked.hold?.coverage * 100).toFixed(1)}% months ${r.picked.monthsAbove}` : ''); }
    } }
}
// multiple testing: BH over every signal × horizon tried (one-sided hold-out p from the bootstrap CI, normal approximation)
const Phi = z => 0.5 * (1 + Math.tanh(0.7978845608 * (z + 0.044715 * z ** 3)));
const ps = out.map(r => { const h = r.picked?.hold; if (!h) return 1; const se = (h.hi - h.lo) / 3.92 || 1; return 1 - Phi((h.hit - 0.5) / se); }), q = bh(ps);
out.forEach((r, i) => { r.pHold = +ps[i].toFixed(5); r.qHold = +q[i].toFixed(5); if (r.pass && q[i] > 0.10) { r.pass = false; r.why = `FDR q ${q[i].toFixed(3)} > 0.10`; } });
console.log('tests', out.length, 'pass', out.filter(r => r.pass).length);
for (const r of out.filter(r => r.picked && r.picked.hold && r.picked.hold.lo > 0.5)) { const pk = r.picked, f = x => x ? `${(x.hit * 100).toFixed(1)}% [${(x.lo * 100).toFixed(1)},${(x.hi * 100).toFixed(1)}]` : '-';
  console.log(r.pass ? 'PASS' : 'fail', r.sym, r.signal, r.horizon, r.sign < 0 ? 'against' : 'with', pk.label, 'hold', f(pk.hold), 'cov', (pk.hold.coverage * 100).toFixed(1) + '%', 'overBase', f(pk.overBase), 'q', r.qHold, 'months', pk.monthsAbove, 'neigh', pk.neighbours.map(nb => nb.label + ' ' + (nb.hold ? (nb.hold.hit * 100).toFixed(1) : '-')).join(' / '), '|', r.why); }
fs.writeFileSync(`${ROOT}/results/signals.json`, JSON.stringify(out));
