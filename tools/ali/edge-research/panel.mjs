// One symbol's 5-minute research panel: candidate signals (all known at the bar's close) and forward targets. Cached as cache/<SYM>.panel.json.
import fs from 'node:fs'; import { loadBase, ROOT, M5 } from './data.mjs';
export const WS = { '15m': 3, '1h': 12, '4h': 48, '1d': 288 }, HS = { '15m': 3, '1h': 12, '4h': 48, '1d': 288 };
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
const STEP = 0.00035, MAINT = 0.004, TIERS = [[5, 0.1], [10, 0.25], [25, 0.3], [50, 0.22], [100, 0.13]];
function align(base, ts) { const m = new Map(base.bars.map((b, i) => [b[0], i])); return ts.map(t => m.get(t) ?? -1); }
export function build(sym) {
  const cache = `${ROOT}/cache/${sym}.panel.json`; if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const d = loadBase(sym), B = d.bars, n = B.length, t = B.map(b => b[0]), c = B.map(b => b[4]), F = {}, T = {};
  const bf = fs.existsSync(`${ROOT}/cache/${sym}.bar.json`) ? JSON.parse(fs.readFileSync(`${ROOT}/cache/${sym}.bar.json`, 'utf8')) : null;
  const bi = bf ? (() => { const m = new Map(bf.t.map((x, i) => [x, i])); return t.map(x => m.get(x) ?? -1); })() : null;
  const col = (name, f) => { const a = new Float32Array(n).fill(NaN); for (let i = 0; i < n; i++) { const v = f(i); a[i] = Number.isFinite(v) ? v : NaN; } F[name] = a; };
  // prefix sums
  const P = k => { const a = new Float64Array(n + 1); for (let i = 0; i < n; i++) a[i + 1] = a[i] + k(i); return a; };
  const cV = P(i => B[i][5]), cD = P(i => 2 * B[i][6] - B[i][5]), r2 = P(i => i ? Math.log(c[i] / c[i - 1]) ** 2 : 0), cR = P(i => B[i][2] - B[i][3]);
  const sum = (a, i, w) => a[i + 1] - a[Math.max(0, i - w + 1)];
  const sd5 = new Float64Array(n); for (let i = 0; i < n; i++) sd5[i] = Math.sqrt(sum(r2, i, 288) / Math.min(288, Math.max(1, i)));
  const sd30 = new Float64Array(n); for (let i = 0; i < n; i++) sd30[i] = Math.sqrt(sum(r2, i, 8640) / Math.min(8640, Math.max(1, i)));
  F.sd5 = Float32Array.from(sd5);
  // hour-of-week expected volatility (trailing 8 weeks of the same hour-of-week, known at the close): seasonal vol for baselines
  const how = i => Math.floor(((t[i] / 3_600_000) + 72) % 168);  // Thursday-based epoch shift irrelevant: just a 168-hour cycle
  const howSum = new Map(), howQ = []; const seas = new Float32Array(n).fill(NaN);
  for (let i = 1; i < n; i++) { const h = how(i), r = Math.log(c[i] / c[i - 1]) ** 2; let q = howSum.get(h); if (!q) howSum.set(h, q = []); if (q.length >= 8 * 12) q.shift();
    const m = q.length ? q.reduce((a, x) => a + x, 0) / q.length : NaN; seas[i] = Number.isFinite(m) && sd30[i] > 0 ? Math.sqrt(m) / sd30[i] : NaN; q.push(r); }
  F.seas = seas;   // this hour-of-week's usual 5m vol over the 30-day 5m vol (at bar i, from the 8 previous weeks)
  col('rv', i => sd30[i] > 0 ? sd5[i] / sd30[i] : NaN);
  col('hour', i => new Date(t[i] + M5).getUTCHours());
  for (const [w, W] of Object.entries(WS)) {
    col(`ret_${w}`, i => i >= W ? Math.log(c[i] / c[i - W]) / (sd5[i] * Math.sqrt(W)) : NaN);
    col(`cvd_${w}`, i => { const v = sum(cV, i, W); return v > 0 ? sum(cD, i, W) / v : NaN; });
    // the app's divergence and kline absorption (order-flow.ts klParts) on the window
    col(`div_${w}`, i => { if (i < W + 60) return NaN; const v = sum(cV, i, W), cv = v > 0 ? clamp(sum(cD, i, W) / v * 4) : 0, bm = sum(cR, i, 60) / 60, ps = clamp((c[i] - B[i - W + 1][1]) / (bm * Math.sqrt(W / 4)));
      return Math.abs(ps) > 0.25 && Math.abs(cv) > 0.2 && Math.sign(ps) !== Math.sign(cv) ? -Math.sign(ps) * Math.min(1, (Math.abs(ps) + Math.abs(cv)) / 2) : 0; });
    col(`kabs_${w}`, i => { if (i < W) return NaN; const vs = []; for (let j = i - W + 1; j <= i; j++) vs.push(B[j][5]); vs.sort((a, b) => a - b); const heavy = vs[Math.floor(vs.length * 0.75)]; let a = 0;
      for (let j = i - W + 1; j <= i; j++) { const k = B[j], dl = 2 * k[6] - k[5]; if (k[5] < heavy || !(k[5] > 0) || Math.abs(dl) / k[5] < 0.12) continue; const mv = k[4] - k[1], rg = Math.max(1e-9, k[2] - k[3]); if (Math.sign(mv) !== Math.sign(dl) || Math.abs(mv) < rg * 0.2) a += dl < 0 ? 0.3 : -0.3; } return clamp(a); });
  }
  // metrics
  const met = i => d.met[t[i]] ?? d.met[t[i] - M5];
  const metAt = (i, k) => { const m = met(i); return m ? m[k] : NaN; };
  for (const [w, W] of Object.entries(WS)) {
    col(`oi_${w}`, i => i >= W ? (metAt(i, 0) / metAt(i - W, 0) - 1) * 100 : NaN);
    col(`oiXret_${w}`, i => i >= W ? (metAt(i, 0) / metAt(i - W, 0) - 1) * 100 * Math.sign(c[i] - c[i - W]) : NaN);
    col(`ttPosChg_${w}`, i => i >= W ? Math.log(metAt(i, 3) / metAt(i - W, 3)) : NaN);
    col(`globChg_${w}`, i => i >= W ? Math.log(metAt(i, 4) / metAt(i - W, 4)) : NaN);
  }
  col('ttAcct', i => Math.log(metAt(i, 2))); col('ttPos', i => Math.log(metAt(i, 3))); col('glob', i => Math.log(metAt(i, 4)));
  // cascade proxy: 1h OI fall (%) times the 1h move (σ units): liquidation-driven moves
  col('casc_1h', i => i >= 12 ? Math.max(0, -(metAt(i, 0) / metAt(i - 12, 0) - 1) * 100) * Math.log(c[i] / c[i - 12]) / (sd5[i] * Math.sqrt(12)) : NaN);
  col('casc_15m', i => i >= 3 ? Math.max(0, -(metAt(i, 0) / metAt(i - 3, 0) - 1) * 100) * Math.log(c[i] / c[i - 3]) / (sd5[i] * Math.sqrt(3)) : NaN);
  let fi = 0; const fundArr = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) { while (fi + 1 < d.fund.length && d.fund[fi + 1][0] <= t[i] + M5) fi++; if (d.fund[fi] && d.fund[fi][0] <= t[i] + M5) fundArr[i] = d.fund[fi][1] * 1e4; }
  F.fund = fundArr;
  // book
  const bk = i => d.book[t[i]] ?? d.book[t[i] - M5];
  col('imb02', i => { const b = bk(i); return b ? Math.log(b[5] / b[6]) : NaN; });
  col('imb1', i => { const b = bk(i); return b ? Math.log(b[4] / b[7]) : NaN; });
  col('imb5', i => { const b = bk(i); return b ? Math.log(b[0] / b[11]) : NaN; });
  col('imb1Chg_1h', i => { const b = bk(i), a = i >= 12 ? bk(i - 12) : null; return b && a ? Math.log(b[4] / b[7]) - Math.log(a[4] / a[7]) : NaN; });
  col('depth1Chg_1h', i => { const b = bk(i), a = i >= 12 ? bk(i - 12) : null; return b && a ? Math.log((b[4] + b[7]) / (a[4] + a[7])) : NaN; });
  // aggTrades-derived
  if (bf) {
    const pre = k => P(i => bi[i] >= 0 ? bf[k][bi[i]] : 0), has = P(i => bi[i] >= 0 ? 1 : 0);
    const S = {}; for (const k of Object.keys(bf)) if (k !== 't') S[k] = pre(k);
    for (const [w, W] of Object.entries(WS)) {
      const ok = i => sum(has, i, W) >= W * 0.9, v = i => sum(cV, i, W);
      col(`big1_${w}`, i => ok(i) ? sum(S.big1, i, W) / v(i) : NaN); col(`big2_${w}`, i => ok(i) ? sum(S.big2, i, W) / v(i) : NaN);
      col(`trap_${w}`, i => ok(i) ? sum(S.trap, i, W) / W : NaN);
      for (const k of [3, 5, 10, 20]) col(`abs${k}_${w}`, i => ok(i) ? sum(S[`absNet_${k}_30`], i, W) / v(i) : NaN);
      for (const s of ['2_3_3', '4_3_3', '2_3_2', '2_2.5_3', '2_4_3', '2_3_4', '4_3_2']) col(`stk${s}_${w}`, i => ok(i) ? sum(S[`stk_${s}`], i, W) : NaN);
    }
  }
  // the app's liquidation estimate (as bt.mjs), its pools within 1 and 2 daily σ above (short liqs) vs below (long liqs)
  { const lo = Math.min(...B.map(b => b[3])) * 0.5, R = Math.ceil(Math.log(Math.max(...B.map(b => b[2])) * 2 / lo) / STEP), rowOf = p => Math.floor(Math.log(p / lo) / STEP);
    const L = new Float64Array(R), S = new Float64Array(R); let prev = NaN, maxL = 0, minS = R - 1; const li1 = new Float32Array(n).fill(NaN), li2 = new Float32Array(n).fill(NaN), lnear = new Float32Array(n).fill(NaN);
    for (let i = 0; i < n; i++) { const [, , h, l, cc, v, tb] = B[i], typ = (h + l + cc) / 3, now = metAt(i, 0);
      if (Number.isFinite(now)) { if (Number.isFinite(prev)) { const dd = now - prev; if (dd > 0) { const usd = dd * typ, bs = v > 0 ? clamp(tb / v, 0.2, 0.8) : 0.5;
        for (const [lev, w] of TIERS) { const rl = rowOf(typ * (1 - 1 / lev + MAINT)), rs = rowOf(typ * (1 + 1 / lev - MAINT)); if (rl >= 0 && rl < R) { L[rl] += usd * bs * w; maxL = Math.max(maxL, rl); } if (rs >= 0 && rs < R) { S[rs] += usd * (1 - bs) * w; minS = Math.min(minS, rs); } } }
        else if (dd < 0 && prev > 0) { const keep = Math.max(0, 1 + dd / prev); for (let r = 0; r < R; r++) { L[r] *= keep; S[r] *= keep; } } } prev = now; }
      for (let r = Math.max(0, rowOf(l)); r <= maxL; r++) L[r] = 0; for (let r = Math.min(R - 1, rowOf(h)); r >= minS; r--) S[r] = 0;
      if (i % 3 !== 2 || i < 2100) continue;
      const pr = rowOf(cc), sdd = sd5[i] * Math.sqrt(288) / STEP, b1 = Math.ceil(sdd), b2 = Math.ceil(2 * sdd); let a1 = 0, a2 = 0, u1 = 0, u2 = 0, na = 0, nb = 0;
      for (let r = 1; r <= b2; r++) { const sa = pr + r < R ? S[pr + r] : 0, lb = pr - r >= 0 ? L[pr - r] : 0; a2 += sa; u2 += lb; if (r <= b1) { a1 += sa; u1 += lb; } na += sa / r; nb += lb / r; }
      const v1 = Math.log((a1 + 1) / (u1 + 1)), v2 = Math.log((a2 + 1) / (u2 + 1)), v3 = Math.log((na + 1) / (nb + 1));
      for (let k = 0; k < 3 && i - k >= 0; k++) { li1[i - k] = NaN; } li1[i] = v1; li2[i] = v2; lnear[i] = v3; }
    // carry each 15-min value forward to the next two bars (no look-ahead: only later bars)
    for (const a of [li1, li2, lnear]) for (let i = 1; i < n; i++) if (!Number.isFinite(a[i]) && Number.isFinite(a[i - 1]) && i % 3 !== 2) a[i] = a[i - 1];
    F.liqImb1 = li1; F.liqImb2 = li2; F.liqNear = lnear; }
  // targets: forward log return over H bars in σ units (and raw), and the bar's own time
  for (const [h, H] of Object.entries(HS)) { const a = new Float32Array(n).fill(NaN), r = new Float32Array(n).fill(NaN);
    for (let i = 0; i + H < n; i++) { if (t[i + H] - t[i] !== H * M5) continue; const x = Math.log(c[i + H] / c[i]); r[i] = x; a[i] = sd5[i] > 0 ? x / (sd5[i] * Math.sqrt(H)) : NaN; }
    T[`fwd_${h}`] = a; T[`raw_${h}`] = r; }
  const out = { sym, t, c, F: Object.fromEntries(Object.entries(F).map(([k, v]) => [k, Array.from(v, x => Number.isFinite(x) ? +x.toPrecision(5) : null)])), T: Object.fromEntries(Object.entries(T).map(([k, v]) => [k, Array.from(v, x => Number.isFinite(x) ? +x.toPrecision(5) : null)])) };
  fs.writeFileSync(cache, JSON.stringify(out)); return out;
}
if (process.argv[1].endsWith('panel.mjs')) for (const s of process.argv.slice(2)) { const p = build(s); console.error(s, p.t.length, 'bars', Object.keys(p.F).length, 'features'); }
