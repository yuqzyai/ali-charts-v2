// Do absorption marks and stacked-imbalance zones act as support/resistance? For each level (known at its 5m bar's close, on its defended
// side of the price), on 1-minute bars over the next 24 h: is it touched, and once touched does price reject (move R = 0.5 σ1h away in the
// defended direction) before it breaks (R through)? A minute that does both counts as a break. Baseline: random levels on the same side at
// the same time, at random distances (0–1.5 σ1h); their hold rate as a function of distance (logistic on train) is what distance alone gives.
// Edge = the level's hold rate minus that. Out: results/sr-<SYM>.json.
import fs from 'node:fs'; import { ROOT, M5 } from './data.mjs'; import { build } from './panel.mjs'; import { splitOf, fitLogit, sig, meanBoot, rnd, DAY } from './stats.mjs';
const out = [];
for (const sym of (process.argv[2] ?? 'BTCUSDT,XAUUSDT').split(',')) {
  const P = build(sym), pIdx = new Map(P.t.map((t, i) => [t, i]));
  const m1 = []; for (const f of fs.readdirSync(`${ROOT}/agg`).filter(f => f.startsWith(`${sym}-aggTrades-`)).sort()) for (const r of JSON.parse(fs.readFileSync(`${ROOT}/agg/${f}`, 'utf8')).m1) m1.push([r[0], r[2], r[3], r[4]]);
  m1.sort((a, b) => a[0] - b[0]); const mT = m1.map(r => r[0]);
  const find = t => { let a = 0, b = mT.length; while (a < b) { const m = (a + b) >> 1; if (mT[m] < t) a = m + 1; else b = m; } return a; };
  const ev = JSON.parse(fs.readFileSync(`${ROOT}/cache/${sym}.events.json`, 'utf8'));
  const outcome = (tD, level, dir, R) => {
    let j = find(tD); const end = tD + DAY; let touched = false;
    for (; j < m1.length && m1[j][0] < end; j++) { const [, h, l] = m1[j];
      if (!touched) { if (dir > 0 ? l <= level : h >= level) touched = true; else continue; }
      const brk = dir > 0 ? l <= level * Math.exp(-R) : h >= level * Math.exp(R), rej = dir > 0 ? h >= level * Math.exp(R) : l <= level * Math.exp(-R);
      if (brk) return 0; if (rej) return 1; }
    return touched ? -1 : -2;
  };
  const kinds = [], seen = new Set(), marks = [];
  for (const a of ev.abs) { const tb = Math.floor(a[0] / M5) * M5, k = `${tb}|${a[2]}|${a[1]}`; if (seen.has(k)) continue; seen.add(k); marks.push({ tb, px: a[2], dir: -a[1], k: a[4], usd: a[3] }); }
  for (const K of [3, 5, 10, 20]) kinds.push({ name: `abs k>=${K}`, lv: marks.filter(m => m.k >= K) });
  for (const combo of ['2_3_3', '4_3_3', '2_3_2', '2_2.5_3', '2_4_3', '2_3_4', '4_3_2', '4_2.5_3', '4_3_4', '4_4_3']) {
    const [m, r, nn] = combo.split('_').map(Number), zs = ev.zones.filter(z => z[4] === m && z[5] === r && z[6] === nn);
    kinds.push({ name: `stacked ${combo}`, lv: zs.map(z => ({ tb: z[0], px: z[1] > 0 ? z[3] : z[2], dir: z[1], k: 0, usd: 0 })) });
  }
  const ctrl = []; for (let i = 0; i < P.t.length; i++) { if (P.F.sd5[i] === null) continue; for (const dir of [1, -1]) if (rnd() < 0.5) ctrl.push({ i, dir, u: rnd() * 1.5 }); }
  const rowsOf = (lv, isCtrl) => { const rs = [];
    for (const x of lv) {
      let i, level; const dir = x.dir;
      if (isCtrl) { i = x.i; const s = P.F.sd5[i] * Math.sqrt(12); level = P.c[i] * Math.exp(-dir * x.u * s); }
      else { i = pIdx.get(x.tb); if (i === undefined) continue; level = x.px; }
      const c = P.c[i], s1h = P.F.sd5[i] * Math.sqrt(12); if (!(s1h > 0)) continue;
      const d = dir * Math.log(c / level) / s1h; if (d < 0 || d > 1.5) continue;
      const tD = P.t[i] + M5, sp = splitOf(tD, DAY); if (!sp) continue;
      rs.push({ t: tD, d, sp, o: outcome(tD, level, dir, 0.5 * s1h), k: x.k }); }
    return rs; };
  const C = rowsOf(ctrl, true), feat = d => [1, d, d * d, Math.log(d + 0.02)];
  const fitOn = (rows, f) => fitLogit(rows.map(r => feat(r.d)), rows.map(f), 1e-4);
  const cTr = C.filter(r => r.sp === 'train'), wT = fitOn(cTr, r => r.o >= -1 ? 1 : 0), wH = fitOn(cTr.filter(r => r.o >= 0), r => r.o);
  const days = { train: 211, val: 59, hold: 51 };
  for (const kd of kinds) {
    let lv = kd.lv; if (lv.length > 150000) lv = lv.filter(() => rnd() < 150000 / kd.lv.length);
    const R = rowsOf(lv, false), res = { sym, kind: kd.name, n: R.length, sampled: lv.length / Math.max(1, kd.lv.length) };
    for (const s of ['train', 'val', 'hold']) { const r = R.filter(x => x.sp === s), to = r.filter(x => x.o >= 0), cc = C.filter(x => x.sp === s && x.o >= 0);
      res[s] = { levels: r.length, perDay: +(r.length / days[s] / res.sampled).toFixed(1),
        touch: meanBoot(r.map(x => (x.o >= -1 ? 1 : 0) - sig(feat(x.d).reduce((a, v, k) => a + v * wT[k], 0))), r.map(x => x.t), DAY, 400),
        hold: meanBoot(to.map(x => x.o - sig(feat(x.d).reduce((a, v, k) => a + v * wH[k], 0))), to.map(x => x.t), DAY, 400),
        holdRaw: to.length ? +(to.reduce((a, x) => a + x.o, 0) / to.length).toFixed(4) : null, ctrlHold: cc.length ? +(cc.reduce((a, x) => a + x.o, 0) / cc.length).toFixed(4) : null }; }
    out.push(res); const f = x => x ? `${(x.mean * 100).toFixed(2)}[${(x.lo * 100).toFixed(2)},${(x.hi * 100).toFixed(2)}]p${x.p.toFixed(3)}` : '-';
    console.log(sym, kd.name.padEnd(16), ['train', 'val', 'hold'].map(s => `${s} n${res[s].levels} hold ${res[s].holdRaw}/${res[s].ctrlHold} edge ${f(res[s].hold)} touch ${f(res[s].touch)}`).join(' | '));
  }
}
fs.writeFileSync(`${ROOT}/results/sr-${(process.argv[2] ?? 'all').replace(',', '_')}.json`, JSON.stringify(out));
