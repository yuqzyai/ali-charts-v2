// Skeptic for the BSL/SSL take probability: what the shipped model's shown edge buckets actually did on the hold-out against the distance
// baseline (B0) and the fair one (B1: + hour-of-week vol, vol regime, momentum toward the level); which part of B1 carries it; per month and
// per coin; and B1's parts as an app-feasible model (`B1app`: the same from 1h/5m klines only). Out: results/levels-skeptic.json.
import fs from 'node:fs'; import { rows, HZ } from './levels.mjs'; import { ROOT } from './data.mjs'; import { splitOf, fitLogit, sig, dot, brierBoot, calib, DAY } from './stats.mjs';
const all = []; for (const sym of ['BTCUSDT', 'XAUUSDT']) for (const r of rows(sym)) { r.gold = sym === 'XAUUSDT' ? 1 : 0; r.sym = sym; all.push(r); }
const out = {};
for (const H of HZ.filter(h => h.id !== '1d')) {
  const h = H.id, R = all.filter(r => r.z[h] >= 0.35 && r.z[h] <= 3 && r.f.seas !== null && r.f.rv !== null), sp = s => R.filter(r => splitOf(r.t, H.bars * 300_000) === s);
  const fit = [...sp('train'), ...sp('val')], ho = sp('hold'), y = r => r.hit[h], c4 = x => Math.max(-4, Math.min(4, x));
  const B0 = r => { const z = Math.max(1e-3, r.z[h]); return [1, Math.log(z), z, Math.log(Math.max(1e-3, r.zw)), r.gold]; };
  const parts = { seas: r => [Math.log(Math.max(0.2, r.f.seas))], rv: r => [Math.log(Math.max(0.2, r.f.rv))], mom: r => [c4(r.f.ret1h), c4(r.f.ret4h)] };
  const mk = fs_ => r => [...B0(r), ...fs_.flatMap(f => parts[f](r))];
  const M = g => { const w = fitLogit(fit.map(g), fit.map(y), 1e-4); return r => sig(dot(w, g(r))); };
  const p0 = M(B0), o = { n: ho.length };
  for (const [name, fs_] of [['B0+seas', ['seas']], ['B0+rv', ['rv']], ['B0+mom', ['mom']], ['B1', ['seas', 'rv', 'mom']], ['B0+rv+mom', ['rv', 'mom']]]) { const p = M(mk(fs_)); o[name] = brierBoot(ho.map(p), ho.map(p0), ho.map(y), ho.map(r => r.t), DAY, 400);
    o[name].perCoin = Object.fromEntries(['BTCUSDT', 'XAUUSDT'].map(s => { const q = ho.filter(r => r.sym === s); const b = brierBoot(q.map(p), q.map(p0), q.map(y), q.map(r => r.t), DAY, 200); return [s, [+b.skill.toFixed(4), +b.lo.toFixed(4), +b.hi.toFixed(4)]]; }));
    // walk-forward per month (Feb–Nov): fit on everything before the month, judge the month
    o[name].months = []; for (let m = 1; m < 11; m++) { const a = Date.UTC(2026, m, 1), b = Date.UTC(2026, m + 1, 1), tr = R.filter(r => r.t + H.bars * 3e5 < a), te = R.filter(r => r.t >= a && r.t < b); if (tr.length < 500 || te.length < 200) continue;
      const g = mk(fs_), wb = fitLogit(tr.map(B0), tr.map(y), 1e-4), wm = fitLogit(tr.map(g), tr.map(y), 1e-4); let sb = 0, sm = 0; for (const r of te) { sb += (sig(dot(wb, B0(r))) - y(r)) ** 2; sm += (sig(dot(wm, g(r))) - y(r)) ** 2; } o[name].months.push(+(1 - sm / sb).toFixed(4)); }
  }
  // the shipped model (path, liqShare, oi4h over B0, fitted on Jan–Sep): its shown edge buckets on the hold-out
  const st = ['path', 'liqShare', 'oi4h'].map(k => { const xs = fit.map(r => r.f[k]).filter(Number.isFinite), m = xs.reduce((a, b) => a + b, 0) / xs.length; return [m, Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1]; });
  const Z = r => [1, ...['path', 'liqShare', 'oi4h'].map((k, i) => Number.isFinite(r.f[k]) ? c4((r.f[k] - st[i][0]) / st[i][1]) : 0)];
  const wb = fitLogit(fit.map(B0), fit.map(y), 1e-4), off = fit.map(r => dot(wb, B0(r))), wa = fitLogit(fit.map(Z), fit.map(y), 1e-3, off), p1 = M(mk(['seas', 'rv', 'mom']));
  o.shippedBuckets = [[-100, -3], [-3, 3], [3, 4], [4, 10], [10, 100]].map(([a, b]) => { const s = ho.filter(r => { const e = (sig(dot(wb, B0(r)) + dot(wa, Z(r))) - sig(dot(wb, B0(r)))) * 100; return e >= a && e < b; });
    const mean = f => s.length ? +(s.reduce((x, r) => x + f(r), 0) / s.length).toFixed(4) : null; return { range: [a, b], n: s.length, seen: mean(y), B0: mean(r => sig(dot(wb, B0(r)))), B1: mean(p1), model: mean(r => sig(dot(wb, B0(r)) + dot(wa, Z(r)))) }; });
  o.calibB1 = calib(ho.map(p1), ho.map(y)); o.calibB0 = calib(ho.map(p0), ho.map(y));
  out[h] = o; const f = b => `${(b.skill * 100).toFixed(2)}%[${(b.lo * 100).toFixed(2)},${(b.hi * 100).toFixed(2)}] auc ${b.aucB.toFixed(3)}→${b.aucM.toFixed(3)}`;
  console.log(h, 'n', ho.length); for (const k of ['B0+seas', 'B0+rv', 'B0+mom', 'B0+rv+mom', 'B1']) console.log('  ', k.padEnd(10), f(o[k]), 'coins', JSON.stringify(o[k].perCoin), 'wf months', JSON.stringify(o[k].months));
  console.log('   shipped buckets', JSON.stringify(o.shippedBuckets));
}
fs.writeFileSync(`${ROOT}/results/levels-skeptic.json`, JSON.stringify(out));
