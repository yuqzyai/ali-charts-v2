// BSL/SSL edge backtest. node bt.mjs  → report.json + stdout. Levels: the app's OI-based liquidation estimate (same model as
// estimateLiquidations, run incrementally on 5m bars since May 1). Target: the level's near edge touched within H. Baseline: distance/vol only.
import fs from 'node:fs'; import { load } from './load.mjs';
const M5 = 300_000, STEP = 0.00035, MAINT = 0.004, TIERS = [[5, 0.1], [10, 0.25], [25, 0.3], [50, 0.22], [100, 0.13]];
const HS = [{ id: '1h', bars: 12 }, { id: '4h', bars: 48 }, { id: '1d', bars: 288 }];
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
export const FLOW = ['liqVol', 'liqLog', 'liqShare', 'path', 'rank', 'cvd1h', 'cvd4h', 'cvd1d', 'oi1h', 'oi4h', 'oiCvd', 'tt', 'fund', 'abs'];
export const BOOK = ['bookWay', 'bookChg', 'bookImb'];
function rows(sym) {
  const d = load(sym), B = d.bars, n = B.length, out = [];
  const lo = Math.min(...B.map(b => b[3])) * 0.5, R = Math.ceil(Math.log(Math.max(...B.map(b => b[2])) * 2 / lo) / STEP);
  const rowOf = p => Math.floor(Math.log(p / lo) / STEP), pxOf = r => lo * Math.exp((r + 0.5) * STEP);
  const L = new Float64Array(R), S = new Float64Array(R);
  const oiAt = t => d.oi[t], ttAt = t => d.tt[t];
  let prevOi = NaN, fi = 0, maxL = 0, minS = R - 1;
  // prefix sums of quote volume and taker-buy quote
  const cV = new Float64Array(n + 1), cB = new Float64Array(n + 1), cA = new Float64Array(n + 1), r2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { cV[i + 1] = cV[i] + B[i][5]; cB[i + 1] = cB[i] + B[i][6]; r2[i + 1] = r2[i] + (i ? Math.log(B[i][4] / B[i - 1][4]) ** 2 : 0); }
  const sd5 = (i, k) => Math.sqrt((r2[i + 1] - r2[Math.max(1, i - k + 1)]) / Math.max(1, Math.min(k, i)));
  const cvd = (i, k) => { const a = Math.max(0, i - k + 1), v = cV[i + 1] - cV[a]; return v > 0 ? (2 * (cB[i + 1] - cB[a]) - v) / v : 0; };
  // absorption bars: a heavy one-sided bar whose body stayed small (the flow was absorbed); signed by who was absorbed (sellers absorbed: +)
  const absS = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { const b = B[i], v = b[5], dl = 2 * b[6] - v, s = i > 20 ? sd5(i - 1, 288) : 0; let a = 0;
    if (v > 0 && s > 0 && Math.abs(dl) / v > 0.12 && Math.abs(Math.log(b[4] / b[1])) < 0.3 * s) a = -dl; absS[i + 1] = absS[i] + a; }
  const start = Date.UTC(2026, 5, 1);
  for (let i = 0; i < n; i++) {
    const [t, o, h, l, c, v, tb] = B[i], typ = (h + l + c) / 3, now = oiAt(t);
    if (now !== undefined) {
      if (Number.isFinite(prevOi)) { const dd = now - prevOi;
        if (dd > 0) { const usd = dd * typ, bs = v > 0 ? clamp(tb / v, 0.2, 0.8) : 0.5;
          for (const [lev, w] of TIERS) { const rl = rowOf(typ * (1 - 1 / lev + MAINT)), rs = rowOf(typ * (1 + 1 / lev - MAINT)); if (rl >= 0 && rl < R) { L[rl] += usd * bs * w; maxL = Math.max(maxL, rl); } if (rs >= 0 && rs < R) { S[rs] += usd * (1 - bs) * w; minS = Math.min(minS, rs); } } }
        else if (dd < 0 && prevOi > 0) { const keep = Math.max(0, 1 + dd / prevOi); for (let r = 0; r < R; r++) { L[r] *= keep; S[r] *= keep; } } }
      prevOi = now;
    }
    for (let r = Math.max(0, rowOf(l)); r <= maxL; r++) L[r] = 0;
    for (let r = Math.min(R - 1, rowOf(h)); r >= minS; r--) S[r] = 0;
    if (t < start || (t / M5) % 12 !== 11 || i + 288 >= n || i < 2100) continue;     // hourly samples, at the hour's last bar close
    const s5 = sd5(i, 288); if (!(s5 > 0)) continue;
    // the week's volatility from hourly closes (as the app reads it from its 1h klines): σ1h over 168 hours, × √24 for a day
    let sw = 0; for (let k = 0; k < 168; k++) sw += Math.log(B[i - 12 * k][4] / B[i - 12 * (k + 1)][4]) ** 2; const s1d = Math.sqrt(sw / 168 * 24);
    const pr = rowOf(c), band = Math.ceil(4 * s5 * Math.sqrt(288) / STEP);
    // clusters on each side, as the app (peak, rows ≥ peak/3 up to 4 rows each way)
    const lv = [];
    for (const dir of [1, -1]) {
      const A = dir > 0 ? S : L, r0 = dir > 0 ? pr + 1 : pr - band, r1 = dir > 0 ? pr + band : pr - 1;
      const tot = r => (r >= r0 && r <= r1 ? A[r] : 0), taken = new Set();
      const dens = []; for (let r = r0; r <= r1; r++) { const x = tot(r - 1) + tot(r) + tot(r + 1); if (x > 0) dens.push([x, r]); }
      dens.sort((a, b) => b[0] - a[0]);
      for (const [, k] of dens) { if (taken.has(k) || !(tot(k) > 0)) continue; const peak = tot(k); let a0 = k, a1 = k;
        while (a0 > r0 && !taken.has(a0 - 1) && tot(a0 - 1) >= peak / 3 && k - a0 < 4) a0--;
        while (a1 < r1 && !taken.has(a1 + 1) && tot(a1 + 1) >= peak / 3 && a1 - k < 4) a1++;
        let u = 0; for (let j = a0; j <= a1; j++) { taken.add(j); u += A[j]; }
        lv.push({ dir, a0, a1, usd: u, edgeRow: dir > 0 ? a0 : a1 }); }
    }
    if (!lv.length) continue;
    const mx = Math.max(...lv.map(x => x.usd)), keep = lv.filter(x => x.usd >= mx * 0.05).sort((a, b) => b.usd - a.usd).slice(0, 40);
    const med = keep.map(x => x.usd).sort((a, b) => a - b)[Math.floor(keep.length / 2)];
    const sideSum = { 1: 0, '-1': 0 }; for (const x of keep) sideSum[x.dir] += x.usd;
    const rankOf = new Map(); for (const dir of [1, -1]) keep.filter(x => x.dir === dir).forEach((x, k) => rankOf.set(x, k + 1));
    const oiH = oiAt(t - 11 * M5) ?? oiAt(t - 12 * M5), oi4 = oiAt(t - 47 * M5) ?? oiAt(t - 48 * M5);
    const oi1h = now && oiH ? (now / oiH - 1) * 100 : 0, oi4h = now && oi4 ? (now / oi4 - 1) * 100 : 0;
    while (fi + 1 < d.fund.length && d.fund[fi + 1][0] <= t) fi++;
    const fund = d.fund[fi] && d.fund[fi][0] <= t ? d.fund[fi][1] : 0, tt = ttAt(t) ?? ttAt(t - M5);
    const bk = d.book[t] ?? d.book[t - M5], bkH = d.book[t - 12 * M5] ?? d.book[t - 13 * M5];
    const cum = (dir, pct) => { const P = d.PCTS, side = P.map((p, k) => [p, k]).filter(([p]) => dir > 0 ? p > 0 : p < 0).map(([p, k]) => [Math.abs(p), bk[k]]).sort((a, b) => a[0] - b[0]);
      const q = clamp(pct, 0.2, 5); let k = 0; while (k < side.length - 1 && side[k + 1][0] < q) k++; const [p0, v0] = side[k], [p1, v1] = side[Math.min(k + 1, side.length - 1)];
      return p1 > p0 ? v0 + (v1 - v0) * (q - p0) / (p1 - p0) : v0; };
    const abs4 = cV[i + 1] - cV[i - 47] > 0 ? (absS[i + 1] - absS[i - 47]) / (cV[i + 1] - cV[i - 47]) : 0;
    for (const x of keep) {
      const edgePx = x.dir > 0 ? lo * Math.exp(x.a0 * STEP) : lo * Math.exp((x.a1 + 1) * STEP), dist = Math.abs(Math.log(edgePx / c));
      if (dist < STEP) continue;
      let path = 0; const A = x.dir > 0 ? S : L; if (x.dir > 0) for (let r = pr + 1; r < x.a0; r++) path += A[r]; else for (let r = x.a1 + 1; r < pr; r++) path += A[r];
      const vol1h = (cV[i + 1] - cV[i - 287]) / 24, f = { liqVol: Math.log(x.usd / Math.max(1, vol1h)), liqLog: Math.log(x.usd / med), liqShare: x.usd / sideSum[x.dir], path: Math.log1p(path / x.usd), rank: 1 / rankOf.get(x),
        cvd1h: x.dir * cvd(i, 12), cvd4h: x.dir * cvd(i, 48), cvd1d: x.dir * cvd(i, 288), oi1h, oi4h, oiCvd: oi4h * x.dir * cvd(i, 48),
        tt: tt ? -x.dir * Math.log(tt) : 0, fund: -x.dir * fund * 1e4, abs: x.dir * abs4,
        bookWay: bk ? Math.log(cum(-x.dir, dist * 100) / cum(x.dir, dist * 100)) : NaN,
        bookChg: bk && bkH ? Math.log(cum(x.dir, 1) / (x.dir > 0 ? bkH[7] : bkH[4])) : NaN,
        bookImb: bk ? x.dir * Math.log(bk[5] / bk[6]) : NaN };
      const hit = {}, z = {};
      for (const H of HS) { let y = 0; for (let j = i + 1; j <= i + H.bars; j++) if (x.dir > 0 ? B[j][2] >= edgePx : B[j][3] <= edgePx) { y = 1; break; }
        hit[H.id] = y; z[H.id] = dist / (s5 * Math.sqrt(H.bars)); }
      out.push({ sym, t, dir: x.dir, usd: x.usd, dist, z, zw: dist / s1d, atrZ: dist / s5, f, hit });
    }
  }
  return out;
}
// ---- logistic regression (IRLS, small ridge) ----
function fit(X, y, lam = 1e-3, off = null) {
  const n = X.length, k = X[0].length; let w = new Array(k).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = new Array(k).fill(0), Hm = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let i = 0; i < n; i++) { const xi = X[i]; let s = off ? off[i] : 0; for (let a = 0; a < k; a++) s += w[a] * xi[a]; const p = 1 / (1 + Math.exp(-s)), r = p * (1 - p) + 1e-9, e = y[i] - p;
      for (let a = 0; a < k; a++) { g[a] += e * xi[a]; const ra = r * xi[a]; for (let b = a; b < k; b++) Hm[a][b] += ra * xi[b]; } }
    for (let a = 0; a < k; a++) { for (let b = 0; b < a; b++) Hm[a][b] = Hm[b][a]; Hm[a][a] += lam * n * (a ? 1 : 0) + 1e-9; g[a] -= lam * n * (a ? w[a] : 0); }
    const dw = solve(Hm, g); let m = 0; for (let a = 0; a < k; a++) { w[a] += dw[a]; m = Math.max(m, Math.abs(dw[a])); } if (m < 1e-7) break;
  }
  return w;
}
function solve(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const q = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= q * M[c][j]; } }
  return M.map((r, i) => r[n] / r[i]); }
const pr = (w, x) => { let s = 0; for (let a = 0; a < w.length; a++) s += w[a] * x[a]; return 1 / (1 + Math.exp(-s)); };
const baseX = (r, H) => { const z = Math.max(1e-3, r.z[H]); return [1, Math.log(z), z, Math.log(Math.max(1e-3, r.zw)), r.sym === 'XAUUSDT' ? 1 : 0]; };
function design(rs, H, feats, stats) { return rs.map(r => [...baseX(r, H), ...feats.map(f => { const v = r.f[f]; return Number.isFinite(v) ? clamp((v - stats[f].m) / stats[f].s, -4, 4) : 0; })]); }
function statsOf(rs, feats) { const o = {}; for (const f of feats) { const xs = rs.map(r => r.f[f]).filter(Number.isFinite); const m = xs.reduce((a, b) => a + b, 0) / xs.length; o[f] = { m, s: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1 }; } return o; }
const ll = (p, y) => -(y ? Math.log(Math.max(1e-9, p)) : Math.log(Math.max(1e-9, 1 - p)));
function metrics(ps, ys) { const n = ys.length; let b = 0, l = 0; for (let i = 0; i < n; i++) { b += (ps[i] - ys[i]) ** 2; l += ll(ps[i], ys[i]); } return { n, brier: b / n, ll: l / n, auc: auc(ps, ys), rate: ys.reduce((a, c) => a + c, 0) / n }; }
function auc(ps, ys) { const o = ps.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]); let rk = 0, pos = 0, sum = 0; for (let i = 0; i < o.length; i++) { rk++; if (o[i][1]) { pos++; sum += rk; } } const neg = o.length - pos; return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : NaN; }
export { rows, fit, design, statsOf, metrics, pr, baseX, HS };
