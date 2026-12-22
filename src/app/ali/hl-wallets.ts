import type { LayerFrame } from './layers.ts';
import { amount } from './layers.ts';
import { currentCoin } from '../coin.ts';
import { price as fmtPrice } from '../format.ts';
import { prefs, setPrefs, HLW_PRESETS, HLW_DEFAULTS, type HlwPrefs } from './prefs.ts';
import { dialog, h, row, section, note, checkRow, checkbox, segmented, numberBox, presetPicker, type PresetChoice } from './ui.ts';
import { fillRound, strokeRound, R, plateFill, plateEdge, plateText, plateInk } from '../round.ts';

/**
 * Hyperliquid Wallets (Ali's request after phase 4, like LMF Plus but from free data): the liquidation prices, stop-losses and take-profits
 * of the Hyperliquid wallets the recorder follows (tools/ali/hl-recorder.mjs, run on this machine; it polls Hyperliquid's public info API
 * within its rate limit and writes /ali-hl/<COIN>.json). Gold is trade.xyz's xyz:GOLD market on Hyperliquid, so its prices sit a few
 * dollars off the chart's venues: the levels are moved by the difference of the two mids (Basis, on by default).
 */
export interface HlwLevel { px: number; k: 'liq' | 'sl' | 'tp'; side: 'L' | 'S'; ntl: number; p: 0 | 1; w: string; lev: number; entry: number }
export interface HlwData { coin: string; hl: string; updated: number; mid: number; wallets: { followed: number; profitable: number; holders: number; profHolders: number }; longNtl: number; shortNtl: number; levels: HlwLevel[] }
export type HlwStatus = 'off' | 'loading' | 'ok' | 'offline' | 'unlisted';

/** Symbols the recorder follows (tools/ali/hl-recorder.mjs MARKETS). */
export const HL_MARKETS: Record<string, string> = { XAU: 'xyz:GOLD', XAG: 'xyz:SILVER', NAS100: 'xyz:XYZ100', SPX: 'xyz:SP500', EURUSD: 'xyz:EUR', WTI: 'xyz:CL', BTC: 'BTC', ETH: 'ETH', SOL: 'SOL', HYPE: 'HYPE' };

export class HlwFeed {
  data: HlwData | null = null;
  status: HlwStatus = 'off';
  #timer = 0;
  #coin = '';
  constructor(private readonly changed: () => void) {}
  /** Polls while the layer is on (every 20 s, as often as the recorder writes). */
  sync(on: boolean): void {
    const coin = currentCoin().coin;
    if (!on) { window.clearInterval(this.#timer); this.#timer = 0; this.status = 'off'; return; }
    if (this.#timer && coin === this.#coin) return;
    window.clearInterval(this.#timer); this.#coin = coin; this.data = null;
    if (!HL_MARKETS[coin]) { this.status = 'unlisted'; this.changed(); return; }
    this.status = 'loading';
    const load = async (): Promise<void> => {
      try {
        const r = await fetch(`./ali-hl/${coin}.json`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json() as HlwData;
        if (!Array.isArray(d.levels)) throw new Error('shape');
        this.data = d; this.status = Date.now() - d.updated > 180_000 ? 'offline' : 'ok';
      } catch { this.status = 'offline'; }
      this.changed();
    };
    void load(); this.#timer = window.setInterval(() => void load(), 20_000);
  }
}

const COL = { liq: [255, 176, 46], sl: [255, 84, 112], tp: [63, 210, 138] } as const;
const NAME = { liq: 'Liq', sl: 'SL', tp: 'TP' } as const;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const rgba = (c: readonly number[], a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

export interface HlwBucket { px: number; k: 'liq' | 'sl' | 'tp'; ntl: number; n: number; long: number; short: number }
/** Levels grouped by price (a bucket of 0.05 % of the price) and kind, filtered as the settings say, largest first. */
export function hlwBuckets(d: HlwData, p: HlwPrefs, shift: number): HlwBucket[] {
  const ref = d.mid > 0 ? d.mid : d.levels[0]?.px ?? 1, step = Math.max(1e-9, ref * 0.0005), m = new Map<string, HlwBucket>();
  for (const l of d.levels) {
    if (!p[l.k] || (p.wallets === 'profitable' && !l.p) || !(l.px > 0)) continue;
    if (l.k === 'liq' && (l.px < ref * 0.3 || l.px > ref * 3)) continue; // a liquidation far beyond any move (cross margin, tiny position)
    const kb = Math.round(l.px / step), key = `${l.k}:${kb}`;
    const b = m.get(key) ?? { px: kb * step + shift, k: l.k, ntl: 0, n: 0, long: 0, short: 0 };
    b.ntl += l.ntl; b.n++; if (l.side === 'L') b.long += l.ntl; else b.short += l.ntl; m.set(key, b);
  }
  return [...m.values()].filter(b => b.ntl >= p.minUsd).sort((a, b) => b.ntl - a.ntl).slice(0, p.top);
}

/** The levels as lines from the right edge, longer for more money, with their kind and size; and a status chip. */
export function paintHlWallets(f: LayerFrame, feed: HlwFeed, chartPrice: number): void {
  const p = prefs().hlw, { ctx, view: v, pw, ph } = f;
  ctx.save();
  const chip = (text: string, warn = false): void => {
    ctx.font = `600 ${f.phone ? 10 : 11}px ${MONO}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width + 12, x = pw - 8, y = ph - 46;
    ctx.fillStyle = plateFill(0.85); fillRound(ctx, x - tw, y - 10, tw, 20, 10);
    ctx.strokeStyle = warn ? 'rgba(240,182,74,0.6)' : plateEdge(); ctx.lineWidth = 1; strokeRound(ctx, x - tw + 0.5, y - 9.5, tw - 1, 19, 9.5);
    ctx.fillStyle = warn ? plateInk([240, 182, 74]) : plateText(); ctx.fillText(text, x - 6, y);
  };
  const d = feed.data;
  if (feed.status === 'unlisted') { chip('HL wallets: not listed on Hyperliquid', true); ctx.restore(); return; }
  if (!d) { chip(feed.status === 'loading' ? 'HL wallets: loading…' : 'HL wallets: recorder not running', true); ctx.restore(); return; }
  const shift = p.basis && d.mid > 0 && chartPrice > 0 && Math.abs(chartPrice / d.mid - 1) < 0.02 ? chartPrice - d.mid : 0;
  const list = hlwBuckets(d, p, shift), max = Math.max(1, ...list.map(b => b.ntl));
  const fs = f.phone ? 9.5 : 10.5;
  ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  const used: number[] = [];
  for (const b of [...list].reverse()) {
    const y = Math.round(v.yOf(b.px, ph)) + 0.5; if (y < 0 || y > ph) continue;
    const share = Math.sqrt(b.ntl / max), len = Math.max(24, share * pw * (f.phone ? 0.5 : 0.36)), c = COL[b.k];
    ctx.strokeStyle = rgba(c, 0.35 + 0.55 * share); ctx.lineWidth = 1 + Math.round(share * 2);
    ctx.setLineDash(b.k === 'liq' ? [] : [5, 3]);
    ctx.beginPath(); ctx.moveTo(pw - len, y); ctx.lineTo(pw, y); ctx.stroke();
    ctx.setLineDash([]);
    if (p.labels && share > 0.18 && !used.some(u => Math.abs(u - y) < 13)) {
      used.push(y);
      const side = b.long && b.short ? '' : b.long ? (b.k === 'liq' ? ' longs' : ' L') : (b.k === 'liq' ? ' shorts' : ' S');
      const text = `${NAME[b.k]}${side} $${amount(b.ntl)}${b.n > 1 ? ` ·${b.n}` : ''}`;
      ctx.font = `600 ${fs}px ${MONO}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width + 8, x = pw - len - 4;
      ctx.fillStyle = plateFill(0.78); fillRound(ctx, x - tw, y - 8, tw, 16, R.label);
      ctx.fillStyle = plateInk(c, 0.95); ctx.fillText(text, x - 4, y);
    }
  }
  const age = Math.max(0, Math.round((Date.now() - d.updated) / 60_000));
  chip(`HL wallets · ${p.wallets === 'profitable' ? 'profitable' : 'all'} · ${p.wallets === 'profitable' ? d.wallets.profHolders : d.wallets.holders} holding ${d.hl.replace('xyz:', '')} · ${age ? `${age} min ago` : 'now'}`, feed.status !== 'ok');
  ctx.restore();
}

const CHOICES: readonly PresetChoice<'clean' | 'balanced' | 'everything'>[] = [
  { id: 'clean', name: 'Clean', text: 'Only the biggest liquidation clusters (from $250k). The least noise.' },
  { id: 'balanced', name: 'Balanced', text: 'Liquidations, stop-losses and take-profits from $50k, the 30 largest.' },
  { id: 'everything', name: 'Everything', text: 'Every level the followed wallets have, labels off.' },
];

export function hlwSettings(d: { invalidate: () => void; feed: HlwFeed; chartPrice: () => number }): void {
  const before = prefs().hlw;
  const set = (patch: Partial<HlwPrefs>): void => { setPrefs({ hlw: { ...prefs().hlw, ...patch } }); d.invalidate(); };
  dialog({
    title: 'Hyperliquid Wallets', onCancel: () => set(before),
    defaults: [{ label: 'Reset to defaults', run: () => set({ ...HLW_DEFAULTS, on: prefs().hlw.on }) }],
    tabs: [
      { id: 'look', label: 'Levels', build: body => {
        body.append(section('Wallets'),
          segmented([['profitable', 'Profitable wallets'], ['all', 'All wallets']] as const, prefs().hlw.wallets, v => set({ wallets: v })),
          note('Profitable: wallets with a positive month and all-time PnL on Hyperliquid\'s public leaderboard. All: every wallet the recorder has seen trade this market, plus the profitable ones.'),
          section('Style'),
          presetPicker(CHOICES, prefs().hlw.preset, v => set(v === 'custom' ? { preset: v } : { preset: v, ...HLW_PRESETS[v] }), box => {
            const l = prefs().hlw;
            box.append(
              checkRow('Liquidation prices', l.liq, on => set({ liq: on })),
              checkRow('Stop-losses', l.sl, on => set({ sl: on })),
              checkRow('Take-profits', l.tp, on => set({ tp: on })),
              row('Smallest level', numberBox(l.minUsd / 1000, { min: 0, max: 100000, step: 10, width: 86, suffix: 'k $' }, v => set({ minUsd: v * 1000 }))),
              row('Most levels', numberBox(l.top, { min: 3, max: 300, step: 1, width: 70 }, v => set({ top: v }))),
              checkRow('Labels', l.labels, on => set({ labels: on })));
          }, 'Choose kinds, sizes and labels yourself.'),
          section('Price'),
          checkbox('Move levels by the Hyperliquid / chart price difference (basis)', prefs().hlw.basis, on => set({ basis: on })));
      } },
      { id: 'about', label: 'Data', build: body => {
        const data = d.feed.data;
        const kv = (k: string, val: string): HTMLElement => h('div', 'ai-kv', h('span', 'muted', k), h('span', '', val));
        if (data) {
          const shift = data.mid > 0 && d.chartPrice() > 0 ? d.chartPrice() - data.mid : 0;
          body.append(section('Now'), kv('Hyperliquid market', data.hl), kv('Wallets followed', `${data.wallets.followed} (${data.wallets.profitable} profitable)`),
            kv('Holding this market', `${data.wallets.holders} (${data.wallets.profHolders} profitable)`), kv('Longs / shorts', `$${amount(data.longNtl)} / $${amount(data.shortNtl)}`),
            kv('Hyperliquid mid', fmtPrice(data.mid)), kv('Basis (chart − HL)', `${shift >= 0 ? '+' : ''}${shift.toFixed(2)}`), kv('Updated', new Date(data.updated).toLocaleTimeString()));
        } else body.append(note(d.feed.status === 'unlisted' ? 'Hyperliquid does not list this symbol.' : 'No data: the recorder is not running on this machine.'));
        body.append(section('Where this comes from'),
          note('Hyperliquid\'s free public info API, no key: clearinghouseState (positions, liquidation prices) and frontendOpenOrders (stop-loss and take-profit triggers), polled by a recorder on this machine within Hyperliquid\'s 1200-weight-a-minute limit (it uses about half). Gold is the xyz:GOLD market.'),
          note('Hyperliquid has no list of every position, so these are the wallets the recorder follows: the leaderboard\'s profitable ones and those it saw trade. Stops and targets are refreshed about every 10 minutes, positions every 3. Levels are what traders set, not a promise that price goes there.'),
          note('Start it: node tools/ali/hl-recorder.mjs (in the app folder).'));
      } },
    ],
  });
}
