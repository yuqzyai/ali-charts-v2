import fs from 'node:fs'; import { rows, fit, design, statsOf, metrics, pr, HS, FLOW, BOOK } from './bt.mjs';
const all = [];
for (const sym of (process.argv[2] ?? 'BTCUSDT,XAUUSDT').split(',')) { const f = `${process.env.AC_LBT_DIR ?? 'research-data/lbt'}/rows-${sym}.json`; let r;
  if (fs.existsSync(f)) r = JSON.parse(fs.readFileSync(f, 'utf8')); else { r = rows(sym); fs.writeFileSync(f, JSON.stringify(r)); } console.error(sym, r.length, 'level-samples'); for (const x of r) all.push(x); }
const B_ = process.env.SPLIT === 'B', SEP = B_ ? Date.UTC(2026, 7, 1) : Date.UTC(2026, 8, 1), OCT = B_ ? Date.UTC(2026, 8, 1) : Date.UTC(2026, 9, 1);
// a level counts as "meaningful" when it is outside the noise band: at least one 5m ATR-ish (σ5m·3) away
const meaningful = r => r.f.rank >= 0.5;   // the two largest clusters a side: the ones a chart would show
const report = { generated: new Date().toISOString(), split: { train: 'Jun 1 – Aug 31', valid: 'Sep', test: 'Oct 1 – Nov 20' }, horizons: {} };
for (const H of HS) {
  const hz = H.id, inH = r => r.z[hz] >= 0.35 && r.z[hz] <= 3, A = all.filter(inH), tr = A.filter(r => r.t < SEP && r.t + H.bars * 300000 < SEP), va = A.filter(r => r.t >= SEP && r.t < OCT && r.t + H.bars * 300000 < OCT), te = A.filter(r => r.t >= OCT);
  const ys = rs => rs.map(r => r.hit[hz]);
  // The model = the baseline's own distance logit (fitted alone) + the inputs: an edge can only come from the inputs, never from distance.
  const evalSet = (feats, a, b) => { const st = statsOf(a, feats), wb = fit(design(a, hz, [], st), ys(a)), lg = (X, w) => X.map(x => { let s = 0; for (let k = 0; k < w.length; k++) s += w[k] * x[k]; return s; });
    const ob = lg(design(a, hz, [], st), wb), sel = X => X.map(x => [1, ...x.slice(5)]);
    if (!feats.length) { const ps = design(b, hz, [], st).map(x => pr(wb, x)); return { w: wb, st, ps, m: metrics(ps, ys(b)) }; }
    const wf = fit(sel(design(a, hz, feats, st)), ys(a), 1e-3, ob), obB = lg(design(b, hz, [], st), wb);
    const ps = sel(design(b, hz, feats, st)).map((x, i) => { let s = obB[i]; for (let k = 0; k < wf.length; k++) s += wf[k] * x[k]; return 1 / (1 + Math.exp(-s)); });
    return { w: wf, wb, st, ps, m: metrics(ps, ys(b)) }; };
  // forward selection on the validation month, core (flow) features first
  const pick = (cands, base, a, b) => { const sel = [...base]; let cur = evalSet(sel, a, b).m.ll;
    for (;;) { let best = null; for (const f of cands.filter(f => !sel.includes(f))) { const m = evalSet([...sel, f], a, b).m.ll; if (m < cur - 0.0003 && (!best || m < best.m)) best = { f, m }; }
      if (!best) break; sel.push(best.f); cur = best.m; } return sel; };
  const core = process.env.FIX ? process.env.FIX.split(',') : pick(FLOW, [], tr, va);
  const bookOk = r => Number.isFinite(r.f.bookWay) && Number.isFinite(r.f.bookChg);
  const withBook = process.env.FIXB ? [...core, ...process.env.FIXB.split(',')] : pick(BOOK, core, tr.filter(bookOk), va.filter(bookOk));
  const trva = A.filter(r => r.t < OCT && r.t + H.bars * 300000 < OCT);
  const out = { core, book: withBook.filter(f => !core.includes(f)) };
  for (const [name, set] of [['all', te], ['meaningful', te.filter(meaningful)]]) {
    const B = evalSet([], trva, set), C = evalSet(core, trva, set), K = evalSet(withBook, trva.filter(bookOk), set.filter(bookOk)), B2 = evalSet([], trva.filter(bookOk), set.filter(bookOk));
    const y = ys(set), edges = C.ps.map((p, i) => (p - B.ps[i]) * 100);
    const buckets = [[-Infinity, -10], [-10, -3], [-3, 3], [3, 10], [10, Infinity]].map(([a, b]) => { const ix = edges.map((e, i) => [e, i]).filter(([e]) => e >= a && e < b).map(x => x[1]);
      const mean = arr => ix.length ? ix.reduce((s, i) => s + arr[i], 0) / ix.length : NaN; return { edge: `${a}..${b}`, n: ix.length, base: mean(B.ps), model: mean(C.ps), seen: mean(y) }; });
    // day-block bootstrap of the Brier gain
    const days = [...new Set(set.map(r => Math.floor(r.t / 864e5)))], byDay = new Map(days.map(d => [d, []])); set.forEach((r, i) => byDay.get(Math.floor(r.t / 864e5)).push(i));
    const gains = []; for (let k = 0; k < 300; k++) { let a = 0, b = 0, n = 0; for (let j = 0; j < days.length; j++) for (const i of byDay.get(days[Math.floor(Math.random() * days.length)])) { a += (B.ps[i] - y[i]) ** 2; b += (C.ps[i] - y[i]) ** 2; n++; } gains.push((a - b) / a * 100); }
    gains.sort((a, b) => a - b);
    const perSym = {}; for (const s of ['BTCUSDT', 'XAUUSDT']) { const ix = set.map((r, i) => [r, i]).filter(([r]) => r.sym === s).map(x => x[1]);
      perSym[s] = { base: metrics(ix.map(i => B.ps[i]), ix.map(i => y[i])), core: metrics(ix.map(i => C.ps[i]), ix.map(i => y[i])) }; }
    out[name] = { base: B.m, core: C.m, coreBrierSkillPct: (1 - C.m.brier / B.m.brier) * 100, ci90: [gains[15], gains[284]], book: { base: B2.m, withBook: K.m, overCore: evalSet(core, trva.filter(bookOk), set.filter(bookOk)).m }, buckets, perSym };
  }
  const F = evalSet(core, trva, te); out.coef = { feats: core, w: F.w, stats: F.st };
  report.horizons[hz] = out;
  console.log(hz, JSON.stringify({ core, book: out.book, all: { base: out.all.base, core: out.all.core, bss: out.all.coreBrierSkillPct, ci90: out.all.ci90 } }));
}
fs.writeFileSync(`${process.env.AC_LBT_DIR ?? 'research-data/lbt'}/report${B_ ? '-B' : ''}${process.env.TAG ?? ''}.json`, JSON.stringify(report, null, 1));
