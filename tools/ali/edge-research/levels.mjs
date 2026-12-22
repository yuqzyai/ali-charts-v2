// BSL/SSL take-out study, extended (Jan–Nov 2026, 15m/1h/4h/1D, many new inputs). Levels: the app's OI-based liquidation estimate clusters
// (same as level-edge-backtest/bt.mjs). Each instrument on its own data only (no cross-asset inputs, Ali 2026-11-21). Rows cached to cache/<SYM>.levels.json; the fit/selection is levels-fit.mjs.
import fs from 'node:fs'; import { loadBase, ROOT, M5 } from './data.mjs'; import { build } from './panel.mjs';
const STEP = 0.00035, MAINT = 0.004, TIERS = [[5, 0.1], [10, 0.25], [25, 0.3], [50, 0.22], [100, 0.13]];
export const HZ = [{ id: '15m', bars: 3 }, { id: '1h', bars: 12 }, { id: '4h', bars: 48 }, { id: '1d', bars: 288 }];
const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));
export function rows(sym) {
  const cache = `${ROOT}/cache/${sym}.levels.json`; if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const d = loadBase(sym), B = d.bars, n = B.length, out = [], P = build(sym);
  const pIdx = new Map(P.t.map((t, i) => [t, i]));
  const ev = fs.existsSync(`${ROOT}/cache/${sym}.events.json`) ? JSON.parse(fs.readFileSync(`${ROOT}/cache/${sym}.events.json`, 'utf8')) : { abs: [], zones: [] };
  const marks = ev.abs.filter(a => a[4] >= 10), zones = ev.zones.filter(z => z[4] === 2 && z[5] === 3 && z[6] === 3);
  const lo = Math.min(...B.map(b => b[3])) * 0.5, R = Math.ceil(Math.log(Math.max(...B.map(b => b[2])) * 2 / lo) / STEP);
  const rowOf = p => Math.floor(Math.log(p / lo) / STEP);
  const L = new Float64Array(R), S = new Float64Array(R); const met = t => d.met[t]?.[0];
  let prevOi = NaN, fi = 0, maxL = 0, minS = R - 1, mi = 0, zi = 0;
  const cV = new Float64Array(n + 1), cB = new Float64Array(n + 1), r2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { cV[i + 1] = cV[i] + B[i][5]; cB[i + 1] = cB[i] + B[i][6]; r2[i + 1] = r2[i] + (i ? Math.log(B[i][4] / B[i - 1][4]) ** 2 : 0); }
  const sd5 = (i, k) => Math.sqrt((r2[i + 1] - r2[Math.max(1, i - k + 1)]) / Math.max(1, Math.min(k, i)));
  const cvd = (i, k) => { const a = Math.max(0, i - k + 1), v = cV[i + 1] - cV[a]; return v > 0 ? (2 * (cB[i + 1] - cB[a]) - v) / v : 0; };
  const start = Date.UTC(2026, 0, 1), recentM = [], recentZ = [];
  for (let i = 0; i < n; i++) {
    const [t, , h, l, c, v, tb] = B[i], typ = (h + l + c) / 3, now = met(t);
    if (now !== undefined) { if (Number.isFinite(prevOi)) { const dd = now - prevOi;
        if (dd > 0) { const usd = dd * typ, bs = v > 0 ? clamp(tb / v, 0.2, 0.8) : 0.5;
          for (const [lev, w] of TIERS) { const rl = rowOf(typ * (1 - 1 / lev + MAINT)), rs = rowOf(typ * (1 + 1 / lev - MAINT)); if (rl >= 0 && rl < R) { L[rl] += usd * bs * w; maxL = Math.max(maxL, rl); } if (rs >= 0 && rs < R) { S[rs] += usd * (1 - bs) * w; minS = Math.min(minS, rs); } } }
        else if (dd < 0 && prevOi > 0) { const keep = Math.max(0, 1 + dd / prevOi); for (let r = 0; r < R; r++) { L[r] *= keep; S[r] *= keep; } } }
      prevOi = now; }
    for (let r = Math.max(0, rowOf(l)); r <= maxL; r++) L[r] = 0;
    for (let r = Math.min(R - 1, rowOf(h)); r >= minS; r--) S[r] = 0;
    // events known by this bar's close (t + 5 min), kept for 4 h
    const end = t + M5; while (mi < marks.length && marks[mi][0] < end) recentM.push(marks[mi++]); while (zi < zones.length && zones[zi][0] + M5 <= end) recentZ.push(zones[zi++]);
    while (recentM.length && recentM[0][0] < end - 4 * 3_600_000) recentM.shift(); while (recentZ.length && recentZ[0][0] < end - 4 * 3_600_000) recentZ.shift();
    if (t < start || (t / M5) % 12 !== 11 || i + 288 >= n || i < 2100) continue;
    const s5 = sd5(i, 288); if (!(s5 > 0)) continue;
    let sw = 0; for (let k = 0; k < 168; k++) sw += Math.log(B[i - 12 * k][4] / B[i - 12 * (k + 1)][4]) ** 2; const s1d = Math.sqrt(sw / 168 * 24);
    const pi = pIdx.get(t), pf = k => pi !== undefined ? P.F[k][pi] : null;
    const pr = rowOf(c), band = Math.ceil(4 * s5 * Math.sqrt(288) / STEP), lv = [];
    for (const dir of [1, -1]) {
      const A = dir > 0 ? S : L, r0 = dir > 0 ? pr + 1 : pr - band, r1 = dir > 0 ? pr + band : pr - 1;
      const tot = r => (r >= r0 && r <= r1 ? A[r] : 0), taken = new Set(), dens = [];
      for (let r = r0; r <= r1; r++) { const x = tot(r - 1) + tot(r) + tot(r + 1); if (x > 0) dens.push([x, r]); }
      dens.sort((a, b) => b[0] - a[0]);
      for (const [, k] of dens) { if (taken.has(k) || !(tot(k) > 0)) continue; const peak = tot(k); let a0 = k, a1 = k;
        while (a0 > r0 && !taken.has(a0 - 1) && tot(a0 - 1) >= peak / 3 && k - a0 < 4) a0--;
        while (a1 < r1 && !taken.has(a1 + 1) && tot(a1 + 1) >= peak / 3 && a1 - k < 4) a1++;
        let u = 0; for (let j = a0; j <= a1; j++) { taken.add(j); u += A[j]; } lv.push({ dir, a0, a1, usd: u }); }
    }
    if (!lv.length) continue;
    const mx = Math.max(...lv.map(x => x.usd)), keep = lv.filter(x => x.usd >= mx * 0.05).sort((a, b) => b.usd - a.usd).slice(0, 40);
    const sideSum = { 1: 0, '-1': 0 }; for (const x of keep) sideSum[x.dir] += x.usd;
    const oi4 = met(t - 47 * M5) ?? met(t - 48 * M5), oiH = met(t - 11 * M5) ?? met(t - 12 * M5);
    const oi4h = now && oi4 ? (now / oi4 - 1) * 100 : 0, oi1h = now && oiH ? (now / oiH - 1) * 100 : 0;
    while (fi + 1 < d.fund.length && d.fund[fi + 1][0] <= end) fi++; const fund = d.fund[fi] && d.fund[fi][0] <= end ? d.fund[fi][1] * 1e4 : 0;
    const vol4h = cV[i + 1] - cV[i - 47];
    const s1h = s5 * Math.sqrt(12);
    for (const x of keep) {
      const edgePx = x.dir > 0 ? lo * Math.exp(x.a0 * STEP) : lo * Math.exp((x.a1 + 1) * STEP), dist = Math.abs(Math.log(edgePx / c));
      if (dist < STEP) continue;
      let path = 0; const A = x.dir > 0 ? S : L; if (x.dir > 0) for (let r = pr + 1; r < x.a0; r++) path += A[r]; else for (let r = x.a1 + 1; r < pr; r++) path += A[r];
      let oth = 0; const O = x.dir > 0 ? L : S; const bw = Math.ceil(dist * 2 / STEP); for (let r = 1; r <= bw; r++) oth += x.dir > 0 ? (pr - r >= 0 ? O[pr - r] : 0) : (pr + r < R ? O[pr + r] : 0);
      // absorption marks (k ≥ 10) in the last 4 h: at the level (within 0.15 σ1h) defending it, and between the price and the level defending against the way
      let absAt = 0, absWay = 0, absPush = 0;
      for (const m of recentM) { const lp = Math.log(m[2] / c) * x.dir, defend = m[1] === x.dir;   // aggressor on the level's side absorbed: a defended level
        if (Math.abs(Math.log(m[2] / edgePx)) < 0.15 * s1h) { if (defend) absAt += m[3]; }
        else if (lp > 0 && lp < dist) { if (defend) absWay += m[3]; }
        else if (lp <= 0 && lp > -dist && !defend) absPush += m[3]; }   // behind the price, the other side's sellers/buyers absorbed: support for the move toward
      let stkToward = 0, stkWay = 0;
      for (const z of recentZ) { const mid = (z[2] + z[3]) / 2, lp = Math.log(mid / c) * x.dir; if (z[1] === x.dir && lp <= 0) stkToward++; if (z[1] === -x.dir && lp > 0 && lp < dist) stkWay++; }
      const f = { path: Math.log1p(path / x.usd), liqShare: x.usd / sideSum[x.dir], oi4h, oi1h, liqLog: Math.log(x.usd / Math.max(1, vol4h / 4)),
        cvd1h: x.dir * cvd(i, 12), cvd4h: x.dir * cvd(i, 48), oiCvd: oi4h * x.dir * cvd(i, 48), fund: -x.dir * fund,
        absAt: Math.log1p(absAt / 1e5), absWay: Math.log1p(absWay / 1e5), absPush: Math.log1p(absPush / 1e5), stkToward, stkWay,
        big1: pf('big1_1h') === null ? null : x.dir * pf('big1_1h'), big4: pf('big1_4h') === null ? null : x.dir * pf('big1_4h'),
        liqOther: Math.log((oth + 1) / (x.usd + 1)), imb1: pf('imb1') === null ? null : -x.dir * pf('imb1'), rv: pf('rv'), seas: pf('seas'),
        ret1h: x.dir * (pf('ret_1h') ?? 0), ret4h: x.dir * (pf('ret_4h') ?? 0), ny: (new Date(end).getUTCHours() >= 13 && new Date(end).getUTCHours() < 21) ? 1 : 0,
        tt: pf('ttPos') === null ? null : -x.dir * pf('ttPos') };
      const hit = {}, z = {};
      for (const H of HZ) { let y = 0; for (let j = i + 1; j <= i + H.bars; j++) if (x.dir > 0 ? B[j][2] >= edgePx : B[j][3] <= edgePx) { y = 1; break; } hit[H.id] = y; z[H.id] = +(dist / (s5 * Math.sqrt(H.bars))).toFixed(4); }
      // after a take within 4 h: the next 1 h return in the reversal direction (σ units), for the sweep-reversal hypothesis
      let rev = null; if (hit['4h']) { let j = i + 1; while (!(x.dir > 0 ? B[j][2] >= edgePx : B[j][3] <= edgePx)) j++; if (j + 12 < n) rev = -x.dir * Math.log(B[j + 12][4] / edgePx) / s1h; }
      out.push({ t, dir: x.dir, dist: +dist.toFixed(6), z, zw: +(dist / s1d).toFixed(4), f: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === null || !Number.isFinite(v) ? null : +(+v).toPrecision(4)])), hit, rev: rev === null ? null : +rev.toFixed(4) });
    }
  }
  fs.writeFileSync(cache, JSON.stringify(out)); return out;
}
if (process.argv[1].endsWith('levels.mjs')) for (const s of process.argv.slice(2)) console.error(s, rows(s).length, 'level-samples');
