// The Skeptic (the other coin is reported for information only: each instrument stands on its own data, Ali 2026-11-21): tries to kill every scan survivor (results/scan.json, `confirmed`). Checks: per-month sign stability, the other coin,
// neighbouring parameters, an extra 1- and 3-bar lag (timestamp leakage), a stronger baseline (adds the last bar's return, |returns|, the
// 15m taker CVD), non-overlapping samples, and costs (a decile long/short rule net of 10 bps taker and 4 bps maker round trips).
// Also a combined model of the survivors. Out: results/skeptic.json.
import fs from 'node:fs'; import { build, HS } from './panel.mjs'; import { ROOT, M5 } from './data.mjs'; import { splitOf, icBoot, ols, meanBoot, DAY } from './stats.mjs';
const scan = JSON.parse(fs.readFileSync(`${ROOT}/results/scan.json`, 'utf8')), surv = scan.results.filter(r => r.confirmed);
const panels = {}, P = s => panels[s] ??= build(s);
const BASE = ['ret_15m', 'ret_1h', 'ret_4h', 'ret_1d', 'rv', 'seas'];
const resid = (p, h, strong) => { const H = HS[h], y = p.T[`fwd_${h}`], n = p.t.length, F = p.F;
  const r5 = i => i > 0 && p.c[i - 1] ? Math.log(p.c[i] / p.c[i - 1]) / (F.sd5[i] || 1) : null;
  const X = i => { const b = [1, ...BASE.map(k => Math.max(-6, Math.min(6, F[k][i])))]; if (strong) { const a = r5(i) ?? 0; b.push(Math.max(-6, Math.min(6, a)), Math.min(6, Math.abs(F.ret_1h[i])), F.cvd_15m[i] ?? 0); } return b; };
  const ok = i => y[i] !== null && BASE.every(k => F[k][i] !== null) && (!strong || F.cvd_15m[i] !== null);
  const tr = []; for (let i = 0; i < n; i += Math.max(1, H >> 2)) if (ok(i) && splitOf(p.t[i], H * M5) === 'train') tr.push(i);
  const w = ols(tr.map(X), tr.map(i => Math.max(-8, Math.min(8, y[i])))), e = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) if (ok(i)) e[i] = y[i] - X(i).reduce((a, v, k) => a + v * w[k], 0); return e; };
const resCache = {}, R = (s, h, strong) => resCache[`${s}${h}${strong}`] ??= resid(P(s), h, strong);
const ic = (s, f, h, { split = 'hold', lag = 0, strong = false, step = null, from = null, to = null } = {}) => {
  const p = P(s), e = R(s, h, strong), H = HS[h], x = p.F[f]; if (!x) return null; const ii = [];
  for (let i = lag; i < p.t.length; i += step ?? Math.max(1, H >> 2)) { if (!Number.isFinite(e[i]) || x[i - lag] === null) continue; if (from !== null ? !(p.t[i] >= from && p.t[i] + H * M5 < to) : splitOf(p.t[i], H * M5) !== split) continue; ii.push(i); }
  return icBoot(ii.map(i => x[i - lag]), ii.map(i => e[i]), ii.map(i => p.t[i]), Math.max(DAY, 2 * H * M5), 400); };
const out = { survivors: [] }, fmt = x => x ? `${x.ic.toFixed(3)}[${x.lo.toFixed(3)},${x.hi.toFixed(3)}]` : '-';
for (const r of surv) {
  const o = { sym: r.sym, f: r.f, h: r.h, hold: r.hold.ic, checks: {} }, sign = Math.sign(r.val.ic);
  // months Jan..Nov
  const months = []; for (let m = 0; m < 11; m++) { const a = Date.UTC(2026, m, 1), b = Date.UTC(2026, m + 1, 1), x = ic(r.sym, r.f, r.h, { from: a, to: b }); if (x) months.push(+x.ic.toFixed(3)); }
  o.checks.months = { ics: months, sameSign: months.filter(v => Math.sign(v) === sign).length, of: months.length };
  const other = r.sym === 'BTCUSDT' ? 'XAUUSDT' : 'BTCUSDT'; o.checks.otherCoin = Object.fromEntries(['train', 'val', 'hold'].map(s => [s, ic(other, r.f, r.h, { split: s })?.ic ?? null]));
  o.checks.lag1 = ic(r.sym, r.f, r.h, { lag: 1 }); o.checks.lag3 = ic(r.sym, r.f, r.h, { lag: 3 });
  o.checks.strongBase = ic(r.sym, r.f, r.h, { strong: true }); o.checks.nonOverlap = ic(r.sym, r.f, r.h, { step: HS[r.h] });
  const fam = r.f.replace(/_(15m|1h|4h|1d)$/, ''), nb = scan.results.filter(x => x.sym === r.sym && x.h === r.h && x.f !== r.f && (x.f.startsWith(fam.replace(/\d+$/, '')) )).map(x => [x.f, x.hold?.ic ?? null, x.val?.ic ?? null]);
  o.checks.neighbours = nb;
  // costs: decile rule on hold, signed by the val sign; raw forward return in bps
  const p = P(r.sym), H = HS[r.h], x = p.F[r.f], raw = p.T[`raw_${r.h}`], ii = [];
  for (let i = 0; i < p.t.length; i += H) if (x[i] !== null && raw[i] !== null && splitOf(p.t[i], H * M5) === 'hold') ii.push(i);
  const tv = []; for (let i = 0; i < p.t.length; i += H) if (x[i] !== null && splitOf(p.t[i], H * M5) === 'val') tv.push(x[i]); tv.sort((a, b) => a - b);
  const lo = tv[Math.floor(tv.length * 0.1)], hi = tv[Math.floor(tv.length * 0.9)], tr = ii.filter(i => x[i] <= lo || x[i] >= hi), g = i => sign * (x[i] >= hi ? 1 : -1) * raw[i] * 1e4;
  o.checks.costs = { trades: tr.length, gross: meanBoot(tr.map(g), tr.map(i => p.t[i]), DAY, 400), netTaker: meanBoot(tr.map(i => g(i) - 10), tr.map(i => p.t[i]), DAY, 400), netMaker: meanBoot(tr.map(i => g(i) - 4), tr.map(i => p.t[i]), DAY, 400) };
  const c = o.checks;
  o.verdict = { stableMonths: c.months.sameSign >= Math.ceil(c.months.of * 0.64), otherCoin: Math.sign(c.otherCoin.hold ?? 0) === sign && Math.sign(c.otherCoin.val ?? 0) === sign, lagSurvives: c.lag1 && Math.sign(c.lag1.ic) === sign && c.lag1.lo * sign > -0.002 * 0 + (sign > 0 ? -1 : -1) * 0 && (sign > 0 ? c.lag1.lo > 0 : c.lag1.hi < 0),
    strongBase: c.strongBase && (sign > 0 ? c.strongBase.lo > 0 : c.strongBase.hi < 0), nonOverlap: c.nonOverlap && Math.sign(c.nonOverlap.ic) === sign, payAfterCosts: c.costs.netTaker && c.costs.netTaker.lo > 0 };
  out.survivors.push(o);
  console.log(`${r.sym} ${r.f} ${r.h} hold ${r.hold.ic} | months ${c.months.sameSign}/${c.months.of} ${JSON.stringify(c.months.ics)} | other ${JSON.stringify(c.otherCoin)} | lag1 ${fmt(c.lag1)} lag3 ${fmt(c.lag3)} | strong ${fmt(c.strongBase)} | nonOv ${fmt(c.nonOverlap)} | gross ${c.costs.gross?.mean.toFixed(2)}bps net ${c.costs.netTaker?.mean.toFixed(2)} [${c.costs.netTaker?.lo.toFixed(2)},${c.costs.netTaker?.hi.toFixed(2)}] maker ${c.costs.netMaker?.mean.toFixed(2)} n${c.costs.trades}`);
  console.log('   verdict', JSON.stringify(o.verdict));
}
// combined: the BTC 15m survivors in one OLS on the residual (train), judged on hold
{ const s = 'BTCUSDT', h = '15m', fs_ = [...new Set(surv.filter(r => r.sym === s && r.h === h).map(r => r.f))], p = P(s), e = R(s, h, false), raw = p.T.raw_15m;
  const ok = i => Number.isFinite(e[i]) && fs_.every(f => p.F[f][i] !== null), X = i => [1, ...fs_.map(f => p.F[f][i])], idx = k => { const a = []; for (let i = 0; i < p.t.length; i += 3) if (ok(i) && splitOf(p.t[i], 3 * M5) === k) a.push(i); return a; };
  const tr = idx('train'), w = ols(tr.map(X), tr.map(i => Math.max(-8, Math.min(8, e[i])))), pred = i => X(i).reduce((a, v, k) => a + v * w[k], 0);
  out.combined = { feats: fs_, w }; for (const k of ['val', 'hold']) { const ii = idx(k); out.combined[k] = icBoot(ii.map(pred), ii.map(i => e[i]), ii.map(i => p.t[i]), DAY, 400);
    const ps = ii.map(pred).sort((a, b) => a - b), lo = ps[Math.floor(ps.length * 0.1)], hi = ps[Math.floor(ps.length * 0.9)], tt = ii.filter((i, j) => j % 1 === 0 && (pred(i) <= lo || pred(i) >= hi) && raw[i] !== null && i % 3 === 0);
    out.combined[`${k}Costs`] = { n: tt.length, hit: tt.filter(i => Math.sign(pred(i)) === Math.sign(raw[i])).length / tt.length, gross: meanBoot(tt.map(i => Math.sign(pred(i)) * raw[i] * 1e4), tt.map(i => p.t[i]), DAY, 400), netTaker: meanBoot(tt.map(i => Math.sign(pred(i)) * raw[i] * 1e4 - 10), tt.map(i => p.t[i]), DAY, 400) }; }
  console.log('combined', JSON.stringify(out.combined)); }
fs.writeFileSync(`${ROOT}/results/skeptic.json`, JSON.stringify(out));
