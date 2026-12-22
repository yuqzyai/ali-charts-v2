// Ali Charts: the Liquidity layers' history for the page (/ali-hl/hist/<COIN>.json?hours=48&wallets=all|profitable), read from the
// MarketLens aggregator's minutes (hist-ml, every wallet: BTC) or else the Hyperliquid recorder's (hist, the followed wallets). Shared by
// tools/ali/server.mjs and the dev server (vite.config.mts).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dayOf = t => new Date(t).toISOString().slice(0, 10);
function linesOf(dir, from) {
  let files = []; try { files = fs.readdirSync(dir); } catch { return []; }
  const first = dayOf(from), out = [];
  for (const f of files.sort()) {
    if (!/^\d{4}-\d\d-\d\d\.jsonl(?:\.gz)?$/.test(f) || f.slice(0, 10) < first) continue;
    let raw;
    try {
      const file = path.join(dir, f), st = fs.lstatSync(file);
      if (!st.isFile() || st.size > 64 * 1024 * 1024) continue;
      raw = fs.readFileSync(file);
      if (f.endsWith('.gz')) raw = zlib.gunzipSync(raw, {maxOutputLength: 64 * 1024 * 1024});
    } catch { continue; }
    for (const l of raw.toString('utf8').split('\n')) { if (!l) continue; try { const j = JSON.parse(l); if (j.t >= from) out.push(j); } catch { /* a torn last line */ } }
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * The Liquidity layers' history as MarketLens draws it (2026-11-22): a grid of time columns `dt` long
 * (the chart's timeframe), each holding per price bucket what rested in it during the column: the most at any recorded minute, so a level
 * the price swept still shows in the column it was swept in and is gone from the next. Sources, best first: the MarketLens aggregator's
 * minutes (hist-ml, every wallet: BTC), MarketLens's own 15-minute grid (hist-mlg, ~22 h back at each fetch: before and between the
 * recording), else the Hyperliquid recorder's minutes (hist, followed wallets). A recorded state holds until the next one, at most 5 min
 * (a grid column its 15 min), so a recorder that was off leaves empty columns rather than stale levels.
 * { coin, source, dt, rows: [{ t, d, mid, step, sl: [[bucket, usd]], tp: [...], liq: [...] }] } (rows only for columns holding something).
 */
export function liquidityHistory(dir, coin, hours = 48, wallets = 'all', dtMs = 0) {
  if (!Number.isFinite(hours) || !Number.isFinite(dtMs)) return null;
  const from = Date.now() - Math.max(1, Math.min(24 * 30, hours)) * 3600_000;
  const own = linesOf(path.join(dir, 'hist-ml', coin), from).map(r => ({ t: r.t, d: 60_000, mid: r.mid, step: r.step, sl: r.sl, tp: r.tp, liq: r.liq.map(e => [e[0], e[1] + e[2]]) }));
  // MarketLens's grid: a line per kind and column, joined by column.
  const byT = new Map();
  for (const l of linesOf(path.join(dir, 'hist-mlg', coin), from - 900_000)) {
    let r = byT.get(l.t); if (!r) { r = { t: l.t, d: l.d, mid: l.mid, step: l.step, sl: [], tp: [], liq: [], grid: true }; byT.set(l.t, r); }
    r[l.k] = l.e.map(e => [e[0], e[1] + e[2]]);
  }
  let source = own.length ? 'MarketLens L4 (every Hyperliquid wallet)' : byT.size ? 'MarketLens grid (every Hyperliquid wallet)' : '';
  let mins = own;
  if (!own.length && !byT.size) {
    source = 'Hyperliquid recorder (followed wallets)';
    mins = linesOf(path.join(dir, 'hist', coin), from).map(r => {
      const o = { t: r.t, d: 60_000, mid: r.mid, step: r.step, sl: [], tp: [], liq: [] };
      for (const e of r.b) { const usd = wallets === 'profitable' ? e[3] : e[2]; if (usd > 0) o[['liq', 'sl', 'tp'][e[1]]].push([e[0], usd]); }
      return o;
    });
  }
  // The grid's columns where the own minutes do not reach (none within the column), for the kinds it holds.
  const ownTimes = own.map(r => r.t);
  const covered = (t, d) => { let lo = 0, hi = ownTimes.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ownTimes[m] < t) lo = m + 1; else hi = m; } return lo < ownTimes.length && ownTimes[lo] < t + d; };
  const states = [...mins, ...[...byT.values()].filter(r => !covered(r.t, r.d))].sort((a, b) => a.t - b.t);
  if (!states.length) return null;
  // Columns: `dt` (the chart's timeframe, at least a minute), widened so that at most 1500 columns are sent.
  const span = Date.now() - from;
  let dt = Math.max(60_000, dtMs || 60_000); while (span / dt > 1500) dt *= 2;
  const cols = new Map();
  for (let i = 0; i < states.length; i++) {
    const s = states[i], next = states[i + 1]?.t ?? Date.now();
    const hold = Math.min(next - s.t, Math.max(s.d, s.grid ? s.d : 5 * 60_000)); // until the next state, 5 min at most (a grid column: its own)
    for (let c = Math.floor(s.t / dt) * dt; c < s.t + Math.max(hold, 1); c += dt) {
      let col = cols.get(c); if (!col) { col = { t: c, d: dt, mid: s.mid, step: s.step, sl: new Map(), tp: new Map(), liq: new Map() }; cols.set(c, col); }
      // A column mixing steps (a $50 minute beside the $10 grid) takes the coarser.
      if (s.step > col.step) { for (const k of ['sl', 'tp', 'liq']) { const m = new Map(); for (const [b, u] of col[k]) { const nb = Math.round(b * col.step / s.step); m.set(nb, Math.max(m.get(nb) ?? 0, u)); } col[k] = m; } col.step = s.step; }
      col.mid = s.mid;
      const f = s.step / col.step;
      for (const k of ['sl', 'tp', 'liq']) for (const e of s[k]) { const b = Math.round(e[0] * f); if (e[1] > (col[k].get(b) ?? 0)) col[k].set(b, e[1]); }
    }
  }
  const rows = [...cols.values()].sort((a, b) => a.t - b.t).map(c => ({ t: c.t, d: c.d, mid: c.mid, step: c.step, sl: [...c.sl], tp: [...c.tp], liq: [...c.liq] }));
  return { coin, source, dt, rows };
}
