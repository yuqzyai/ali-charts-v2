// Statistics shared by the studies: splits, day-block bootstrap, rank IC, BH-FDR, logistic regression, Brier/AUC.
export const DAY = 86_400_000;
/** Train Jan–Jul, select Aug–Sep, final hold-out Oct 1 – Nov 20 2026 (touched once, after every choice). A 1-day embargo before each boundary. */
export const SPLITS = { train: [Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 31)], val: [Date.UTC(2026, 7, 1), Date.UTC(2026, 8, 29)], hold: [Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 21)] };
export const splitOf = (t, horizonMs = 0) => { for (const [k, [a, b]] of Object.entries(SPLITS)) if (t >= a && t + horizonMs < b + (k === 'hold' ? 0 : DAY)) return k; return null; };
let seed = 12345; export const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
export function ranks(x) { const o = x.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Float64Array(x.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; const m = (i + j) / 2; for (let k = i; k <= j; k++) r[o[k][1]] = m; i = j + 1; } return r; }
/** Rank IC of x vs y with a block bootstrap over blocks of `blockMs` (rank-transformed once; per-block sufficient sums resampled). */
export function icBoot(x, y, t, blockMs = DAY, B = 1000) {
  const n = x.length; if (n < 50) return null;
  const rx = ranks(x), ry = ranks(y), blocks = new Map();
  for (let i = 0; i < n; i++) { const k = Math.floor(t[i] / blockMs); let b = blocks.get(k); if (!b) blocks.set(k, b = [0, 0, 0, 0, 0, 0]); const a = rx[i], c = ry[i]; b[0]++; b[1] += a; b[2] += c; b[3] += a * a; b[4] += c * c; b[5] += a * c; }
  const bl = [...blocks.values()], corr = s => { const [m, a, c, aa, cc, ac] = s; const v = (aa - a * a / m) * (cc - c * c / m); return v > 0 ? (ac - a * c / m) / Math.sqrt(v) : 0; };
  const tot = bl.reduce((s, b) => s.map((v, i) => v + b[i]), [0, 0, 0, 0, 0, 0]), ic = corr(tot), bs = [];
  for (let r = 0; r < B; r++) { const s = [0, 0, 0, 0, 0, 0]; for (let j = 0; j < bl.length; j++) { const b = bl[Math.floor(rnd() * bl.length)]; for (let i = 0; i < 6; i++) s[i] += b[i]; } bs.push(corr(s)); }
  bs.sort((a, b) => a - b); const below = bs.filter(v => v <= 0).length / B, p = Math.min(1, 2 * Math.min(below, 1 - below) + 1 / B);
  return { n, blocks: bl.length, ic, lo: bs[Math.floor(B * 0.05)], hi: bs[Math.floor(B * 0.95)], p };
}
/** Mean of per-event values with a block bootstrap (90 % CI) and a two-sided p for mean ≠ 0. */
export function meanBoot(v, t, blockMs = DAY, B = 1000) {
  const blocks = new Map(); for (let i = 0; i < v.length; i++) { const k = Math.floor(t[i] / blockMs); let b = blocks.get(k); if (!b) blocks.set(k, b = [0, 0]); b[0]++; b[1] += v[i]; }
  const bl = [...blocks.values()]; if (bl.length < 5) return null; const tot = bl.reduce((s, b) => [s[0] + b[0], s[1] + b[1]], [0, 0]), bs = [];
  for (let r = 0; r < B; r++) { let a = 0, c = 0; for (let j = 0; j < bl.length; j++) { const b = bl[Math.floor(rnd() * bl.length)]; a += b[0]; c += b[1]; } bs.push(c / a); }
  bs.sort((a, b) => a - b); const below = bs.filter(x => x <= 0).length / B;
  return { n: v.length, mean: tot[1] / tot[0], lo: bs[Math.floor(B * 0.05)], hi: bs[Math.floor(B * 0.95)], p: Math.min(1, 2 * Math.min(below, 1 - below) + 1 / B) };
}
/** Difference of two groups' means (a − b), block bootstrap (the same blocks resampled for both). */
export function diffBoot(a, ta, b, tb, blockMs = DAY, B = 1000) {
  const blocks = new Map(); const add = (v, t, j) => { for (let i = 0; i < v.length; i++) { const k = Math.floor(t[i] / blockMs); let x = blocks.get(k); if (!x) blocks.set(k, x = [0, 0, 0, 0]); x[j * 2]++; x[j * 2 + 1] += v[i]; } };
  add(a, ta, 0); add(b, tb, 1); const bl = [...blocks.values()]; if (bl.length < 5) return null;
  const d = s => (s[0] ? s[1] / s[0] : 0) - (s[2] ? s[3] / s[2] : 0), tot = bl.reduce((s, x) => s.map((v, i) => v + x[i]), [0, 0, 0, 0]), bs = [];
  for (let r = 0; r < B; r++) { const s = [0, 0, 0, 0]; for (let j = 0; j < bl.length; j++) { const x = bl[Math.floor(rnd() * bl.length)]; for (let i = 0; i < 4; i++) s[i] += x[i]; } bs.push(d(s)); }
  bs.sort((x, y) => x - y); const below = bs.filter(x => x <= 0).length / B;
  return { na: a.length, nb: b.length, a: tot[1] / tot[0], b: tot[3] / tot[2], diff: d(tot), lo: bs[Math.floor(B * 0.05)], hi: bs[Math.floor(B * 0.95)], p: Math.min(1, 2 * Math.min(below, 1 - below) + 1 / B) };
}
/** Benjamini–Hochberg: the q-value of every p. */
export function bh(ps) { const m = ps.length, o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m); let run = 1; for (let k = m - 1; k >= 0; k--) { run = Math.min(run, o[k][0] * m / (k + 1)); q[o[k][1]] = run; } return q; }
/** OLS (ridge-light) weights for y ~ X (X rows include the intercept). */
export function ols(X, y, lam = 1e-6) { const k = X[0].length, A = Array.from({ length: k }, () => new Array(k).fill(0)), b = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) { const x = X[i]; for (let a = 0; a < k; a++) { b[a] += x[a] * y[i]; for (let c = a; c < k; c++) A[a][c] += x[a] * x[c]; } }
  for (let a = 0; a < k; a++) { for (let c = 0; c < a; c++) A[a][c] = A[c][a]; A[a][a] += lam * X.length; } return solve(A, b); }
export function fitLogit(X, y, lam = 1e-3, off = null) {
  const n = X.length, k = X[0].length; let w = new Array(k).fill(0);
  for (let it = 0; it < 30; it++) {
    const g = new Array(k).fill(0), H = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let i = 0; i < n; i++) { const xi = X[i]; let s = off ? off[i] : 0; for (let a = 0; a < k; a++) s += w[a] * xi[a]; const p = 1 / (1 + Math.exp(-s)), r = p * (1 - p) + 1e-9, e = y[i] - p;
      for (let a = 0; a < k; a++) { g[a] += e * xi[a]; const ra = r * xi[a]; for (let b = a; b < k; b++) H[a][b] += ra * xi[b]; } }
    for (let a = 0; a < k; a++) { for (let b = 0; b < a; b++) H[a][b] = H[b][a]; H[a][a] += lam * n * (a ? 1 : 0) + 1e-9; g[a] -= lam * n * (a ? w[a] : 0); }
    const dw = solve(H, g); let m = 0; for (let a = 0; a < k; a++) { w[a] += dw[a]; m = Math.max(m, Math.abs(dw[a])); } if (m < 1e-7) break;
  }
  return w;
}
export function solve(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; if (Math.abs(M[c][c]) < 1e-12) M[c][c] = 1e-12;
    for (let r = 0; r < n; r++) if (r !== c) { const q = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= q * M[c][j]; } }
  return M.map((r, i) => r[n] / r[i]); }
export const sig = x => 1 / (1 + Math.exp(-x));
export const dot = (w, x) => { let s = 0; for (let a = 0; a < w.length; a++) s += w[a] * x[a]; return s; };
export function auc(ps, ys) { const o = ps.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]); let rk = 0, pos = 0, sum = 0; for (let i = 0; i < o.length; i++) { rk++; if (o[i][1]) { pos++; sum += rk; } } const neg = o.length - pos; return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : NaN; }
/** Brier skill of model vs base with a block-bootstrap 90 % CI (per-block sums of squared errors). */
export function brierBoot(pm, pb, y, t, blockMs = DAY, B = 1000) {
  const blocks = new Map(); for (let i = 0; i < y.length; i++) { const k = Math.floor(t[i] / blockMs); let x = blocks.get(k); if (!x) blocks.set(k, x = [0, 0, 0]); x[0]++; x[1] += (pm[i] - y[i]) ** 2; x[2] += (pb[i] - y[i]) ** 2; }
  const bl = [...blocks.values()], sk = s => 1 - s[1] / s[2], tot = bl.reduce((s, x) => s.map((v, i) => v + x[i]), [0, 0, 0]), bs = [];
  for (let r = 0; r < B; r++) { const s = [0, 0, 0]; for (let j = 0; j < bl.length; j++) { const x = bl[Math.floor(rnd() * bl.length)]; for (let i = 0; i < 3; i++) s[i] += x[i]; } bs.push(sk(s)); }
  bs.sort((a, b) => a - b); const below = bs.filter(v => v <= 0).length / B;
  return { n: y.length, skill: sk(tot), lo: bs[Math.floor(B * 0.05)], hi: bs[Math.floor(B * 0.95)], p: Math.min(1, 2 * Math.min(below, 1 - below) + 1 / B), brierM: tot[1] / tot[0], brierB: tot[2] / tot[0], aucB: auc(pb, y), aucM: auc(pm, y), rate: y.reduce((a, c) => a + c, 0) / y.length };
}
/** Calibration table: predicted vs seen in deciles of the prediction. */
export function calib(p, y, bins = 10) { const o = p.map((v, i) => [v, y[i]]).sort((a, b) => a[0] - b[0]), out = []; for (let b = 0; b < bins; b++) { const s = o.slice(Math.floor(b * o.length / bins), Math.floor((b + 1) * o.length / bins)); if (!s.length) continue; out.push([+(s.reduce((a, x) => a + x[0], 0) / s.length).toFixed(3), +(s.reduce((a, x) => a + x[1], 0) / s.length).toFixed(3), s.length]); } return out; }
