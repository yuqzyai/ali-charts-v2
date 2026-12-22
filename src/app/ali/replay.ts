import type { Store, CandleRow } from '../store.ts';
import type { HeatPane } from '../panes/heat-pane.ts';
import { TIMEFRAMES } from '../hub.ts';
import { isPhone } from '../device.ts';
import { pageNow, pauseReplay, replaying, replayView, seekReplay, stopReplay } from '../replay/clock.ts';
import { btn, h, ib, popover } from './ui.ts';
import { icon } from './icons.ts';
import { toast } from '../toast.ts';

/**
 * Bar replay as TradingView's (2026-11-21, Ali: "replay is buggy and not like TradingView"). Replay in the toolbar arms a scissors cursor
 * with a cut line that follows the candle under it and greys what would be hidden; a click (a tap) starts the replay with that candle as
 * the last one shown. A floating toolbar then plays (so many bars a second), pauses, steps one bar forward or back, picks another bar, and
 * jumps back to real time. Steps are whole candles of the chart's timeframe (a weekend gap is one step, not hundreds of empty ones); a
 * timeframe changed mid-replay keeps the moment and shows the bar under way as it was then.
 *
 * It drives the original replay clock (replay/clock.ts), paused, with the moment set by hand (`seekReplay`): everything that reads `pageNow`
 * (candles, footprint, volume profile, CVD, VWAP, studies, Order Flow Analysis) reads nothing after it.
 */
export interface ReplayHostDeps {
  store: Store; heat: HeatPane;
  /** The original replay's start and end (main.ts `toolbar.goTo`): the clock started at a moment and the map placed there, then back to live. */
  start(t: number): void; live(): void;
  /** The "Select date" window (replay-dialog.ts). */
  openDate(): void;
  /** Called after each step (the shell reads Order Flow Analysis again and the legend). */
  stepped(): void;
}

export const REPLAY_RATES = [0.5, 1, 2, 3, 5, 10] as const;
const RATE_KEY = 'ali-replay-rate', POS_KEY = 'ali-replay-pos';
const when = (t: number): string => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const whenShort = (t: number): string => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const rateText = (r: number): string => `${r}×`;

/** The candle starting at or before `t` (binary search; candles are sorted by start). */
function indexAt(c: readonly CandleRow[], t: number): number {
  let lo = 0, hi = c.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m]![0] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
/** Where a candle ends: its start plus the timeframe, or the next one's start where that is sooner (a calendar month). */
const endOf = (c: readonly CandleRow[], i: number, tf: number): number => Math.min(c[i]![0] + tf, c[i + 1]?.[0] ?? Infinity);

/** The replay's next moment one candle on: the end of the first candle not yet closed at `at` (null: none, the replay is at the live edge). */
export function nextStop(c: readonly CandleRow[], tf: number, at: number): number | null {
  let i = Math.max(0, indexAt(c, at));
  while (i < c.length && endOf(c, i, tf) <= at) i++;
  return i < c.length ? endOf(c, i, tf) : null;
}
/** One candle back: the start of the newest candle shown at `at` (the one under way, else the last closed), so it is hidden again. */
export function prevStop(c: readonly CandleRow[], tf: number, at: number): number | null {
  const i = indexAt(c, at - 1);
  return i >= 1 ? c[i]![0] : null;
}

export class AliReplay {
  readonly bar = h('div', 'ai-rp-bar');
  #mode: 'off' | 'select' | 'on' = 'off';
  #playing = false; #timer = 0;
  #rate: number = (() => { const v = Number(localStorage.getItem(RATE_KEY)); return (REPLAY_RATES as readonly number[]).includes(v) ? v : 1; })();
  #play = ib('play', 'Play (Shift+↓)', () => this.toggle(), 'ai-rp-btn ai-rp-play');
  #rateBtn = btn('ai-rp-btn ai-rp-rate', 'Speed: candles a second', e => this.#rateMenu(e.currentTarget as HTMLElement));
  #time = h('span', 'ai-rp-time');
  // The selection's marks over the chart.
  #cut = h('div', 'ai-rp-cut'); #shade = h('div', 'ai-rp-shade'); #tag = h('div', 'ai-rp-tag'); #hint = h('div', 'ai-rp-hint');
  #down: { x: number; y: number } | null = null;
  #lastStep = 0;

  constructor(private d: ReplayHostDeps) {
    const grip = h('span', 'ai-rp-grip'); grip.title = 'Drag to move';
    const sel = btn('ai-rp-btn ai-rp-sel', 'Select bar', e => this.#selectMenu(e.currentTarget as HTMLElement), icon('scissors'), h('span', 'ai-rp-lbl', 'Select bar'), icon('chevron'));
    const back = ib('stepBack', 'Back one candle (Shift+←)', () => this.step(-1), 'ai-rp-btn');
    const fwd = ib('stepFwd', 'Forward one candle (Shift+→)', () => this.step(1), 'ai-rp-btn');
    const real = btn('ai-rp-btn ai-rp-real', 'Jump to real time', () => this.exit(), icon('realtime'), h('span', 'ai-rp-lbl', 'Real time'));
    const x = ib('close', 'Close the replay', () => this.exit(), 'ai-rp-btn ai-rp-x');
    this.bar.append(grip, sel, h('i', 'ai-rp-sep'), back, this.#play, fwd, this.#rateBtn, h('i', 'ai-rp-sep'), this.#time, h('i', 'ai-rp-sep'), real, x);
    this.bar.hidden = true;
    for (const el of [this.#cut, this.#shade, this.#tag, this.#hint]) { el.hidden = true; d.heat.root.append(el); }
    d.heat.root.append(this.bar);
    this.#bindDrag(grip);
    this.#bindSelect();
    window.addEventListener('keydown', e => this.#key(e), true);
    // A timeframe changed mid-replay keeps its moment; the map is placed there again once that timeframe's candles are in.
    d.store.subscribe((s, changed) => {
      if (this.#mode !== 'on') return;
      if (changed.has('timeframe')) { this.pause(); this.#placeSoon = true; }
      if (changed.has('candles') && this.#placeSoon && s.candles.length) { this.#placeSoon = false; d.heat.fitAt(pageNow()); this.#sync(); d.stepped(); }
      if (changed.has('marketId') && !replaying()) this.#off();
    });
    window.addEventListener('resize', () => this.#placeBar());
  }
  #placeSoon = false;

  get mode(): 'off' | 'select' | 'on' { return this.#mode; }
  get playing(): boolean { return this.#playing; }

  // ---- selecting the start ----------------------------------------------------------------------------------------------------

  /** The toolbar's Replay: the scissors cursor, a cut line under the pointer; a click starts there. Again: leave the selection. */
  arm(): void {
    if (this.#mode === 'select') { this.#cancelSelect(); return; }
    // Picking another bar during a replay shows the chart whole again, where it is, so any candle can be picked (as TradingView's).
    if (replaying()) { this.pause(); stopReplay(); this.d.store.set({ replay: null }); this.d.heat.invalidate(); }
    this.#mode = 'select';
    document.documentElement.classList.add('ai-rp-selecting');
    this.#hint.replaceChildren(icon('scissors'), h('span', '', isPhone() ? 'Tap a candle: the replay starts after it' : 'Click a candle to start the replay there'), btn('ai-rp-hint-x', 'Cancel', () => this.#cancelSelect(), 'Cancel'));
    this.#hint.hidden = false;
    this.bar.hidden = false; this.bar.classList.add('selecting'); this.#sync(); this.#placeBar();
    // On a phone the cut starts mid-chart, so it shows before the first tap.
    if (isPhone()) { const r = this.#plot(); this.#showCut(r.x + r.w * 0.6); }
  }
  #cancelSelect(): void {
    this.#mode = 'off'; this.#hideCut(); this.#hint.hidden = true;
    document.documentElement.classList.remove('ai-rp-selecting');
    this.bar.hidden = true; this.bar.classList.remove('selecting');
  }
  /** The plot in the map's own coordinates (the pane's root). */
  #plot(): { x: number; y: number; w: number; h: number } {
    const heat = this.d.heat, root = heat.root.getBoundingClientRect(), o = heat.overlay.getBoundingClientRect();
    return { x: o.left - root.left + heat.plotLeft, y: o.top - root.top, w: heat.plotW, h: heat.plotH };
  }
  /** The candle under `x` (pane coordinates), and where the cut after it falls. */
  #candleAt(x: number): { start: number; end: number; cx: number } | null {
    const r = this.#plot(), heat = this.d.heat, c = this.d.store.state.candles, tf = TIMEFRAMES[this.d.store.state.timeframe] ?? 60_000;
    if (!c.length || x < r.x || x > r.x + r.w) return null;
    const t = heat.view.tOf(x - r.x, r.w);
    let i = indexAt(c, t); if (i < 0) i = 0;
    const end = endOf(c, i, tf);
    return { start: c[i]![0], end, cx: r.x + heat.view.xOf(end, r.w) };
  }
  #showCut(x: number): void {
    const at = this.#candleAt(x), r = this.#plot();
    if (!at) { this.#hideCut(); return; }
    const cx = Math.round(Math.min(r.x + r.w, at.cx));
    Object.assign(this.#cut.style, { left: `${cx}px`, top: `${r.y}px`, height: `${r.h}px` });
    Object.assign(this.#shade.style, { left: `${cx}px`, top: `${r.y}px`, height: `${r.h}px`, width: `${Math.max(0, r.x + r.w - cx)}px` });
    this.#tag.textContent = when(at.start);
    this.#tag.style.top = `${r.y + r.h + 2}px`;
    this.#cut.hidden = this.#shade.hidden = this.#tag.hidden = false;
    const w = this.#tag.offsetWidth; this.#tag.style.left = `${Math.max(r.x, Math.min(r.x + r.w - w, cx - w / 2))}px`;
  }
  #hideCut(): void { this.#cut.hidden = this.#shade.hidden = this.#tag.hidden = true; }
  #bindSelect(): void {
    const root = this.d.heat.root, local = (e: PointerEvent): { x: number; y: number } => { const b = root.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    root.addEventListener('pointermove', e => { if (this.#mode === 'select' && !(e.target as HTMLElement).closest('.ai-rp-bar, .ai-rp-hint')) this.#showCut(local(e).x); }, { passive: true });
    root.addEventListener('pointerleave', () => { if (this.#mode === 'select' && !isPhone()) this.#hideCut(); });
    // A press that does not move is the pick; a drag pans the chart as usual (the cut follows the finger).
    root.addEventListener('pointerdown', e => { if (this.#mode === 'select' && !(e.target as HTMLElement).closest('.ai-rp-bar, .ai-rp-hint')) this.#down = local(e); }, true);
    root.addEventListener('pointerup', e => {
      if (this.#mode !== 'select' || !this.#down) return;
      const q = local(e), moved = Math.hypot(q.x - this.#down.x, q.y - this.#down.y); this.#down = null;
      const r = this.#plot(); if (moved > 6 || q.y < r.y || q.y > r.y + r.h) return;
      const at = this.#candleAt(q.x); if (!at) return;
      e.stopPropagation(); e.preventDefault();
      this.startAt(at.end);
    }, true);
    // The click that ends a pick must not reach the chart (a drawing selected, a menu).
    root.addEventListener('click', e => { if (this.#mode === 'on' && performance.now() - this.#startedAt < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  #startedAt = 0;

  // ---- the replay -------------------------------------------------------------------------------------------------------------

  /** Start (or move) the replay at `t`: the candles that closed by then are shown, the rest hidden. */
  startAt(t: number): void {
    const real = Date.now(), tf = TIMEFRAMES[this.d.store.state.timeframe] ?? 60_000;
    if (t >= real - Math.min(tf, 60_000)) { toast('That candle is the live one: pick an earlier one to replay.'); return; }
    const first = this.d.store.state.candles[0]?.[0];
    if (first !== undefined && t <= first) t = first + tf;
    this.#hideCut(); this.#hint.hidden = true; document.documentElement.classList.remove('ai-rp-selecting');
    this.pause();
    if (!replaying()) this.d.start(t);
    pauseReplay(); seekReplay(t);
    this.d.heat.placeAt(t);
    this.#mode = 'on'; this.#startedAt = performance.now();
    this.bar.hidden = false; this.bar.classList.remove('selecting');
    this.d.store.set({ replay: replayView() });
    this.#sync(); this.#placeBar(); this.d.stepped();
  }
  /** One candle forward (1) or back (−1). False when there is none (the live edge, or the first candle). */
  step(dir: 1 | -1): boolean {
    if (this.#mode !== 'on' || !replaying()) return false;
    const s = this.d.store.state, tf = TIMEFRAMES[s.timeframe] ?? 60_000, at = pageNow();
    const to = dir > 0 ? nextStop(s.candles, tf, at) : prevStop(s.candles, tf, at);
    if (to === null || to <= (s.candles[0]?.[0] ?? 0)) { if (dir < 0) toast('This is the first candle held.'); return false; }
    if (to >= Date.now() - 1_000) { this.pause(); toast('The replay reached real time.', { action: { label: 'Go live', run: () => this.exit() } }); return false; }
    seekReplay(to);
    // Following the replay's edge, the chart moves on with it and fits its prices to the candles in view (TradingView's autoscale); panned
    // away by hand, it stays where it was put.
    if (s.followLive) this.d.heat.placeAt(to); else this.d.heat.invalidate();
    this.#sync();
    const now = performance.now();
    // The order-flow reading and the legend at most every 250 ms while playing fast.
    if (now - this.#lastStep > 250 || !this.#playing) { this.#lastStep = now; this.d.stepped(); }
    return true;
  }
  toggle(): void { if (this.#playing) this.pause(); else this.play(); }
  play(): void {
    if (this.#mode !== 'on' || this.#playing) return;
    this.#playing = true; this.#arm(); this.#sync();
  }
  pause(): void {
    if (!this.#playing) return;
    this.#playing = false; window.clearInterval(this.#timer); this.#timer = 0; this.#sync(); this.d.stepped();
  }
  #arm(): void { window.clearInterval(this.#timer); this.#timer = window.setInterval(() => { if (!this.step(1)) this.pause(); }, 1000 / this.#rate); }
  setRate(r: number): void { this.#rate = r; try { localStorage.setItem(RATE_KEY, String(r)); } catch { /* full */ } if (this.#playing) this.#arm(); this.#sync(); }
  /** Jump to real time: the replay ends and the chart is live again. */
  exit(): void {
    if (this.#mode === 'select') { this.#cancelSelect(); return; }
    this.#off();
    if (replaying()) this.d.live();
  }
  #off(): void {
    this.pause(); this.#mode = 'off'; this.bar.hidden = true; this.#hideCut(); this.#hint.hidden = true;
    document.documentElement.classList.remove('ai-rp-selecting');
    this.d.stepped();
  }

  #sync(): void {
    const on = this.#mode === 'on';
    this.bar.classList.toggle('playing', this.#playing);
    this.#play.replaceChildren(icon(this.#playing ? 'pause' : 'play'));
    this.#play.title = this.#play.ariaLabel = this.#playing ? 'Pause (Shift+↓)' : 'Play (Shift+↓)';
    this.#rateBtn.textContent = rateText(this.#rate);
    for (const b of this.bar.querySelectorAll<HTMLButtonElement>('.ai-rp-btn:not(.ai-rp-sel):not(.ai-rp-x)')) b.disabled = !on;
    // The moment shown: the newest candle's start (what TradingView's replay toolbar names), else the moment itself.
    const c = this.d.heat.shownCandles(), last = c[c.length - 1];
    this.#time.textContent = on ? (isPhone() ? whenShort : when)(last ? last[0] : pageNow()) : isPhone() ? 'Pick' : 'Pick a candle';
  }

  #rateMenu(anchor: HTMLElement): void {
    popover(anchor, (card, close) => {
      card.append(h('div', 'ai-sym-head', 'Candles a second'), ...REPLAY_RATES.map(r => btn(`ai-menu-row${r === this.#rate ? ' on' : ''}`, rateText(r), () => { close(); this.setRate(r); }, h('span', '', rateText(r)), h('small', '', r < 1 ? `one every ${1 / r} s` : r === 1 ? 'one a second' : `${r} a second`))));
    }, 'above', 'ai-rp-menu');
  }
  #selectMenu(anchor: HTMLElement): void {
    popover(anchor, (card, close) => {
      const row = (label: string, sub: string, run: () => void): HTMLElement => btn('ai-menu-row', label, () => { close(); run(); }, h('span', '', label), h('small', '', sub));
      const c = this.d.store.state.candles, tf = TIMEFRAMES[this.d.store.state.timeframe] ?? 60_000;
      card.append(
        row('Select bar', 'click a candle on the chart', () => this.arm()),
        row('Select date…', 'type a day and time', () => this.d.openDate()),
        row('First available bar', c.length ? when(c[0]![0]) : 'loading', () => { if (c.length > 1) this.startAt(endOf(c, 0, tf)); }),
        row('Random bar', 'somewhere in what is held', () => { const n = c.length; if (n > 30) { const i = 10 + Math.floor(Math.random() * (n - 30)); this.startAt(endOf(c, i, tf)); } }));
    }, 'above', 'ai-rp-menu');
  }

  #key(e: KeyboardEvent): void {
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
    if (this.#mode === 'select' && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.#cancelSelect(); return; }
    if (this.#mode !== 'on' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); this.pause(); this.step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); this.pause(); this.step(-1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); this.toggle(); }
  }

  // ---- the toolbar's place ------------------------------------------------------------------------------------------------------

  #placeBar(): void {
    if (this.bar.hidden) return;
    const r = this.#plot(), w = this.bar.offsetWidth, hh = this.bar.offsetHeight;
    if (isPhone()) { this.bar.style.left = `${Math.max(6, r.x + (r.w - w) / 2)}px`; this.bar.style.top = `${r.y + r.h - hh - 10}px`; return; }
    let p: { fx: number; fy: number } | null = null;
    try { p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { fx: number; fy: number } | null; } catch { p = null; }
    const fx = p?.fx ?? 0.5, fy = p?.fy ?? 1;
    const x = r.x + Math.max(0, Math.min(r.w - w, fx * (r.w - w))), y = r.y + 8 + Math.max(0, Math.min(r.h - hh - 18, fy * (r.h - hh - 18)));
    this.bar.style.left = `${Math.round(x)}px`; this.bar.style.top = `${Math.round(y)}px`;
  }
  #bindDrag(grip: HTMLElement): void {
    grip.addEventListener('pointerdown', e => {
      if (isPhone()) return;
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, l0 = this.bar.offsetLeft, t0 = this.bar.offsetTop;
      const move = (m: PointerEvent): void => {
        const r = this.#plot(), w = this.bar.offsetWidth, hh = this.bar.offsetHeight;
        const x = Math.max(r.x, Math.min(r.x + r.w - w, l0 + m.clientX - x0)), y = Math.max(r.y + 8, Math.min(r.y + r.h - hh - 10, t0 + m.clientY - y0));
        this.bar.style.left = `${x}px`; this.bar.style.top = `${y}px`;
        try { localStorage.setItem(POS_KEY, JSON.stringify({ fx: (x - r.x) / Math.max(1, r.w - w), fy: (y - r.y - 8) / Math.max(1, r.h - hh - 18) })); } catch { /* full */ }
      };
      const up = (): void => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); };
      grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    });
  }
}
