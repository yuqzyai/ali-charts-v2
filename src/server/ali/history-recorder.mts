/**
 * Ali Charts: the Mac records the markets the shared history service does not (XAU, NAS100, EURUSD by default), with the page's own engine
 * (shared/engine.ts) on the same exchange feeds, and writes what it records as hlm-history hour files (the layout the page reads,
 * app/browser/history-import.ts `decodeHour`): ~/charting/history/v1/<coin>/latest.json and m1/<hour>.bin. tools/ali/server.mjs serves
 * them at /ali-history/v1/<coin>/..., and a page served by the Mac reads them when it opens, so every device (a phone too) shows the day
 * the Mac recorded instead of only what it saw itself.
 *
 * Before it started, and over any stretch it missed (the Mac asleep, a feed down), it backfills from the venues' free public trade history
 * (shared/recovery.ts: Binance aggTrades by time, OKX history-trades, Bitget fills-history, Coinbase trades; Bybit and Hyperliquid give their
 * latest page only): the trades rebuild the footprint, the taker flow (CVD), the large orders and the volume profile of those minutes, and
 * they are written into the hour files like the live ones. The book (heatmap) has no free history anywhere: it exists from when the Mac
 * started recording.
 *
 * Env: ALI_HISTORY_DIR (~/charting/history), ALI_HISTORY_COINS (XAU,NAS100,EURUSD), ALI_HISTORY_DAYS (7: older hour files are deleted),
 * ALI_BACKFILL_HOURS (24: how far back trades are read again).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Engine, type OiReading, type OiStore } from '../../shared/engine.ts';
import { browserVenues } from '../../shared/venues.ts';
import { EXTRA_COINS, instrumentIdFor, type Coin } from '../../shared/coins.ts';
import { SIZE_EDGES, type FootprintMinuteRow, type FootprintStore } from '../../shared/footprint.ts';
import type { Column, ColumnStore } from '../../shared/recorder.ts';
import type { FlowMinuteRow, FlowStore } from '../../shared/flow.ts';
import type { Print, PrintStore } from '../../shared/prints.ts';
import type { Liquidation, LiquidationStore } from '../../shared/liquidations.ts';
import type { CoverageRow, CoverageStore } from '../../shared/coverage.ts';
import type { AbsorptionGroup, AbsorptionMinute, AbsorptionStore } from '../../shared/absorption.ts';
import { oneSidedReading } from '../../shared/oi-sides.ts';
import type { RecoveryReport } from '../../shared/engine.ts';

export const HOUR_MS = 3_600_000;
const MAGIC = 0x484c4d43; // 'HLMC'

/** A little-endian record writer. */
class Rec {
  #buf = Buffer.alloc(256); #at = 0;
  #room(n: number): void { if (this.#at + n > this.#buf.length) { const b = Buffer.alloc(Math.max(this.#buf.length * 2, this.#at + n)); this.#buf.copy(b, 0, 0, this.#at); this.#buf = b; } }
  u8(v: number): this { this.#room(1); this.#buf.writeUInt8(v, this.#at); this.#at += 1; return this; }
  u32(v: number): this { this.#room(4); this.#buf.writeUInt32LE(v >>> 0, this.#at); this.#at += 4; return this; }
  i32(v: number): this { this.#room(4); this.#buf.writeInt32LE(v | 0, this.#at); this.#at += 4; return this; }
  i64(v: number): this { this.#room(8); this.#buf.writeBigInt64LE(BigInt(Math.round(v)), this.#at); this.#at += 8; return this; }
  f64(v: number): this { this.#room(8); this.#buf.writeDoubleLE(v, this.#at); this.#at += 8; return this; }
  f32(v: number): this { this.#room(4); this.#buf.writeFloatLE(v, this.#at); this.#at += 4; return this; }
  f32s(a: ArrayLike<number>, n = a.length): this { for (let i = 0; i < n; i++) this.f32(a[i] ?? 0); return this; }
  str(s: string): this { const b = Buffer.from(s, 'utf8').subarray(0, 255); this.u8(b.length); this.#room(b.length); b.copy(this.#buf, this.#at); this.#at += b.length; return this; }
  bytes(): Buffer { return Buffer.from(this.#buf.subarray(0, this.#at)); }
}

/** Encoders, one per record kind of the hour file (the inverse of history-import.ts `record` and `other`). */
export const encode = {
  column(inst: string, step: number, c: Column): Buffer {
    const r = new Rec().u8(1).str(inst).i64(c.t).u32(c.n).f64(step).u32(c.bins.length);
    for (const b of c.bins) r.i32(b);
    r.f32s(c.bid, c.bins.length).f32s(c.ask, c.bins.length);
    const lt = c.lt && (c.ltN ?? 0) > 0 && c.lt.length >= 32 ? c.lt : null;
    r.u32(lt ? c.ltN! : 0);
    if (lt) r.f32s(lt, 32);
    return r.bytes();
  },
  flow(row: FlowMinuteRow): Buffer {
    return new Rec().u8(2).str(row.inst).i64(row.t).f32s(row.buy, 60).f32s(row.sell, 60).f32s(row.px ?? new Float32Array(60), 60).bytes();
  },
  liquidation(l: Liquidation): Buffer {
    return new Rec().u8(3).str(l.id).i64(l.t).u8(l.side === 'long' ? 1 : 0).f64(l.price).f64(l.usd).f64(l.reported).u8(l.kind === 'bankruptcy' ? 1 : 0).bytes();
  },
  oi(raw: OiReading): Buffer {
    const o = oneSidedReading(raw);
    return new Rec().u8(10).str(o.venue).i64(o.t).i64(o.at ?? o.t).f64(o.base).u8(o.quote !== undefined ? 1 : 0).f64(o.quote ?? 0).bytes();
  },
  print(p: Print): Buffer {
    const span = p.lo !== undefined && p.hi !== undefined && (p.n ?? 0) > 0;
    return new Rec().u8(5).str(p.id).i64(p.t).u8(p.side === 'buy' ? 1 : 0).f64(p.price).f64(p.usd).u8(span ? 1 : 0).f64(span ? p.lo! : 0).f64(span ? p.hi! : 0).u32(span ? p.n! : 0).bytes();
  },
  coverage(c: CoverageRow, from: number, to: number, first: boolean, last: boolean): Buffer {
    const r = new Rec().u8(6).str(c.inst).i64(from).i64(to).u8(c.kind === 'recovered' ? 1 : 0);
    for (const seam of [first ? c.first : undefined, last ? c.last : undefined]) {
      if (seam) r.u8(1).str(seam.id).i64(seam.t); else r.u8(0).u8(0).i64(0);
    }
    return r.bytes();
  },
  footprint(f: FootprintMinuteRow): Buffer {
    // Kind 7 (f64, the list of large orders written out) when the minute has its list; kind 11 (f32, no list) when it has none, which the
    // page rebuilds from the large trades of the same file.
    const list = f.stats?.big;
    const f64 = !f.stats || list !== undefined;
    const r = new Rec().u8(f64 ? 7 : 11).str(f.inst).i64(f.t).f64(f.step).u32(f.bins.length);
    for (const [bin, buy, sell, buyN, sellN] of f.bins) { r.i32(bin); if (f64) r.f64(buy).f64(sell); else r.f32(buy).f32(sell); r.u32(buyN ?? 0).u32(sellN ?? 0); }
    const s = f.stats;
    if (!s) return r.u8(0).bytes();
    r.u8(1).u32(s.buyN).u32(s.sellN);
    for (let i = 0; i < SIZE_EDGES.length; i++) r.f64(s.buy[i] ?? 0);
    for (let i = 0; i < SIZE_EDGES.length; i++) r.f64(s.sell[i] ?? 0);
    if (f64) { r.u32(list?.length ?? 0); for (const v of list ?? []) r.f64(v); }
    return r.bytes();
  },
  absorption(g: AbsorptionGroup): Buffer {
    const r = new Rec().u8(8).str(g.id).i64(g.t0).u8(g.side === 'buy' ? 1 : 0).f64(g.price).u32(g.steps.length);
    for (const [credit, usd, fills, first, last] of g.steps) r.f64(credit).f64(usd).u32(fills).i64(first).i64(last);
    return r.bytes();
  },
  absorptionMinute(m: AbsorptionMinute): Buffer {
    return new Rec().u8(9).str(m.id).i64(m.t).u32(m.n).f64(m.mean).f64(m.m2).f64(m.floor).bytes();
  },
};

/** One hour file being written: its records by key (a minute saved again replaces its earlier copy), after what was on disk before a restart. */
interface Hour { prefix: Buffer; records: Map<string, Buffer>; dirty: boolean }

/** Writes one coin's recordings as hour files and its latest.json. */
export class HourWriter {
  readonly #dir: string; readonly #coin: string; readonly #keepMs: number;
  readonly #hours = new Map<number, Hour>();
  readonly steps: Record<string, number> = {};
  readonly #trades = new Set<string>();
  constructor(root: string, coin: string, keepDays: number, private readonly now: () => number = Date.now) {
    this.#coin = coin; this.#dir = path.join(root, 'v1', coin.toLowerCase()); this.#keepMs = keepDays * 24 * HOUR_MS;
    fs.mkdirSync(path.join(this.#dir, 'm1'), { recursive: true });
    try { const l = JSON.parse(fs.readFileSync(path.join(this.#dir, 'latest.json'), 'utf8')) as { steps?: Record<string, number>; trades?: string[] }; Object.assign(this.steps, l.steps ?? {}); for (const t of l.trades ?? []) this.#trades.add(t); } catch { /* a first run */ }
  }
  #hour(t: number): Hour {
    const h = Math.floor(t / HOUR_MS) * HOUR_MS;
    let hour = this.#hours.get(h);
    if (!hour) {
      // What a run before this one wrote of the same hour stays at its head (its records whole: a cut tail is left out).
      let prefix = Buffer.alloc(0);
      try {
        const old = fs.readFileSync(this.#file(h));
        if (old.length >= 16 && old.readUInt32BE(0) === MAGIC && Number(old.readBigInt64LE(8)) === h) {
          let at = 16; while (at + 4 <= old.length) { const n = old.readUInt32LE(at); if (n < 31 || at + 4 + n > old.length) break; at += 4 + n; }
          prefix = Buffer.from(old.subarray(16, at));
        }
      } catch { /* none */ }
      this.#hours.set(h, hour = { prefix, records: new Map(), dirty: true });
    }
    return hour;
  }
  put(t: number, key: string, rec: Buffer): void {
    if (rec.length < 31) return; // never a record boundary the reader trusts
    const hour = this.#hour(t);
    hour.records.delete(key); hour.records.set(key, rec); hour.dirty = true;
  }
  trade(inst: string): void { this.#trades.add(inst); }
  #file(h: number): string { return path.join(this.#dir, 'm1', `${String(h).padStart(13, '0')}.bin`); }
  /** Writes every changed hour (whole, through a temporary file) and latest.json; lets go of hours that are over. */
  flush(): void {
    const now = this.now(), open = Math.floor(now / HOUR_MS) * HOUR_MS;
    for (const [h, hour] of this.#hours) {
      if (hour.dirty) {
        const head = Buffer.alloc(16); head.writeUInt32BE(MAGIC, 0); head.writeUInt16LE(1, 4); head.writeBigInt64LE(BigInt(h), 8);
        const parts: Buffer[] = [head, hour.prefix];
        for (const rec of hour.records.values()) { const len = Buffer.alloc(4); len.writeUInt32LE(rec.length, 0); parts.push(len, rec); }
        const file = this.#file(h), tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, Buffer.concat(parts)); fs.renameSync(tmp, file);
        hour.dirty = false;
      }
      // Two minutes after its end nothing more comes for an hour: it is written for good.
      if (h + HOUR_MS + 120_000 < now) this.#hours.delete(h);
    }
    const names = fs.readdirSync(path.join(this.#dir, 'm1')).map(n => /^(\d{13})\.bin$/.exec(n)).filter(m => m !== null).map(m => Number(m[1])).sort((a, b) => a - b);
    for (const h of names) if (h + HOUR_MS < now - this.#keepMs) { try { fs.unlinkSync(this.#file(h)); } catch { /* gone */ } }
    const kept = names.filter(h => h + HOUR_MS >= now - this.#keepMs), done = kept.filter(h => h < open);
    const latest = { v: 1, coin: this.#coin.toLowerCase(), first: done[0] ?? null, last: done.at(-1) ?? null, open: kept.includes(open) ? open : null, steps: this.steps, trades: [...this.#trades].sort(), recorder: 'ali-charts-mac' };
    const lf = path.join(this.#dir, 'latest.json');
    fs.writeFileSync(`${lf}.tmp`, JSON.stringify(latest)); fs.renameSync(`${lf}.tmp`, lf);
  }
}

/** The engine's stores, writing into `w`; reading back gives nothing (the engine runs on what it sees; the files are for the pages). */
export function storesFor(w: HourWriter): { columns: ColumnStore; footprint: FootprintStore; prints: PrintStore; flow: FlowStore; absorption: AbsorptionStore; coverage: CoverageStore; liquidations: LiquidationStore; oi: OiStore } {
  const close = (): void => {};
  return {
    columns: { load: () => [], prune: () => {}, save: (inst, column, step) => { w.steps[inst] = step; w.put(column.t, `1|${inst}|${column.t}`, encode.column(inst, step, column)); } },
    flow: { load: () => [], close, save: rows => { for (const r of rows) { w.trade(r.inst); w.put(r.t, `2|${r.inst}|${r.t}`, encode.flow(r)); } } },
    liquidations: { load: () => [], close, save: rows => { for (const l of rows) w.put(l.t, `3|${l.id}|${l.t}|${l.side}|${l.price}|${l.usd}`, encode.liquidation(l)); } },
    oi: { load: () => [], close, save: rows => { for (const o of rows) w.put(o.t, `10|${o.venue}|${o.t}`, encode.oi(o)); } },
    prints: { load: () => [], close, save: rows => { for (const p of rows) w.put(p.t, `5|${p.id}|${p.t}|${p.side}|${p.price}|${p.usd}`, encode.print(p)); } },
    footprint: { load: () => [], close, save: rows => { for (const f of rows) w.put(f.t, `7|${f.inst}|${f.t}`, encode.footprint(f)); } },
    coverage: { load: () => [], close, save: rows => {
      for (const c of rows) {
        if (c.metric !== 'trades' || !(c.to > c.from)) continue;
        // A stretch is written into every hour it spans, cut at the hours' edges.
        for (let h = Math.floor(c.from / HOUR_MS) * HOUR_MS; h < c.to; h += HOUR_MS) {
          const from = Math.max(c.from, h), to = Math.min(c.to, h + HOUR_MS);
          if (to > from) w.put(from, `6|${c.inst}|${c.from}|${h}`, encode.coverage(c, from, to, from === c.from, to === c.to));
        }
      }
    } },
    absorption: {
      load: () => ({ groups: [], minutes: [] }), close,
      save: (groups, minutes) => {
        for (const g of groups) w.put(g.t0, `8|${g.id}|${g.t0}|${g.side}|${g.price}`, encode.absorption(g));
        for (const m of minutes) w.put(m.t, `9|${m.id}|${m.t}`, encode.absorptionMinute(m));
      },
      query: () => [], minutes: () => [], eachHour: async () => {},
    },
  };
}

function main(): void {
  const root = process.env.ALI_HISTORY_DIR ?? path.join(os.homedir(), 'charting', 'history');
  const days = Math.max(1, Number(process.env.ALI_HISTORY_DAYS ?? 7));
  const backfillHours = Math.min(7 * 24, Math.max(0, Number(process.env.ALI_BACKFILL_HOURS ?? 24)));
  const wanted = (process.env.ALI_HISTORY_COINS ?? 'XAU,NAS100,EURUSD').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const log = (...a: unknown[]): void => console.log(new Date().toISOString(), ...a);
  const runs: { coin: Coin; engine: Engine; writer: HourWriter }[] = [];
  for (const name of wanted) {
    const coin = EXTRA_COINS.find(c => c.coin === name);
    if (!coin) { log(`${name}: not a built-in market, skipped`); continue; }
    const writer = new HourWriter(root, coin.coin, days);
    const venues = browserVenues(coin).filter(v => v.listed);
    // A day and more in memory, so the backfilled minutes are held (and written) like the live ones; a budget per action well above a
    // page's (the venues' own pacing still applies, shared/recovery.ts).
    const engine = new Engine({ coin, tier: coin.tier, venues, retentionMs: (backfillHours + 2) * HOUR_MS, recoveryBudget: { pages: 80, rows: 80_000, ms: 90_000, inflight: 2 }, ...storesFor(writer) });
    engine.onStatus = list => { const live = list.filter(v => v.state === 'live').length; log(`${coin.coin}: ${live}/${list.length} venues live${list.filter(v => v.state !== 'live').map(v => ` · ${v.id} ${v.state}`).join('')}`); };
    engine.select(venues.map(v => v.id));
    engine.start();
    runs.push({ coin, engine, writer });
    log(`${coin.coin}: recording ${venues.map(v => v.id).join(', ')} into ${root}/v1/${coin.coin.toLowerCase()}`);
  }
  // Backfill: once the feeds are live, the past hours newest first, action after action while one still fills something; then again every
  // ten minutes for what was missed meanwhile.
  const backfill = async (run: (typeof runs)[number]): Promise<void> => {
    const ids = browserVenues(run.coin).filter(v => v.listed).map(v => instrumentIdFor(v.id, run.coin)).filter((id): id is string => id !== null);
    for (let round = 0; round < 200; round++) {
      const now = Date.now(), windows: { from: number; to: number }[] = [];
      for (let h = 0; h < backfillHours; h++) windows.push({ from: now - (h + 1) * HOUR_MS, to: now - h * HOUR_MS });
      let report: RecoveryReport;
      try { report = await run.engine.recover({ ids, windows }); } catch (e) { log(`${run.coin.coin}: backfill failed`, e); return; }
      const filled = report.instruments.reduce((a, i) => a + i.recoveredMs, 0), gaps = report.instruments.reduce((a, i) => a + (i.recoverable ? i.gapMs : 0), 0);
      log(`${run.coin.coin}: backfill ${report.pages} pages, ${report.rows} trades, ${Math.round(filled / 60_000)} of ${Math.round(gaps / 60_000)} gap minutes filled (${report.stoppedBy}${report.failed.length ? `, resting ${report.failed.join(' ')}` : ''}) · ${report.instruments.filter(i => i.recoverable && i.gapMs > i.recoveredMs).map(i => `${i.id} ${Math.round((i.gapMs - i.recoveredMs) / 60_000)}m left`).join(', ')}`);
      if (report.stoppedBy === 'done' || filled === 0) return;
      await new Promise(r => setTimeout(r, 2_000));
    }
  };
  if (backfillHours > 0) for (const run of runs) {
    const again = (): void => { void backfill(run).finally(() => setTimeout(again, 10 * 60_000).unref()); };
    setTimeout(again, 45_000).unref();
  }
  const flushAll = (): void => { for (const r of runs) { try { r.writer.flush(); } catch (e) { log(`${r.coin.coin}: flush failed`, e); } } };
  setInterval(flushAll, 15_000);
  const stop = (): void => { log('stopping'); for (const r of runs) { try { r.engine.flush(); r.engine.stop(); } catch { /* going */ } } flushAll(); process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) main();
