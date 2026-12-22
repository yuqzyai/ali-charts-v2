import type { Store, AppState, CandleRow } from '../store.ts';
import type { ScriptRecord } from '../script/records.ts';
import type { HeatPane } from '../panes/heat-pane.ts';
import type { Toolbar } from '../toolbar.ts';
import type { Dock, DockTab } from '../dock.ts';
import { DrawBar } from '../draw/bar.ts';
import type { DrawController } from '../draw/controller.ts';
import type { ScriptPane } from '../panes/script-pane.ts';
import type { DrawKind } from '../draw/model.ts';
import { TIMEFRAMES } from '../hub.ts';
import { currentCoin, switchCoin, loadCatalogue } from '../coin.ts';
import { price as fmtPrice, usd } from '../format.ts';
import { isPhone, onLayoutMode } from '../device.ts';
import { toast } from '../toast.ts';
import { lazy } from '../lazy.ts';
import { collectItems, backupFile, readBackup, queueRestore } from '../backup.ts';
import { CHART_TYPES, chartTypeName, chartTypeGlyph } from '../chart-type.ts';
import { openMenu, type MenuItem } from '../menu.ts';
import { showGuide } from '../help.ts';
import { ICONS, icon, type IconName } from './icons.ts';
import { Tickers } from './tickers.ts';
import { INDICATORS, isOn, setIndicator, type Indicator } from './indicators.ts';
import { studyOf, studyTitle, isStudy, migrateStudies, refreshStudies, newStudy, canAddStudy } from './studies.ts';
import { openStudySettings } from './study-settings.ts';
import { openIndicatorsDialog } from './indicators-dialog.ts';
import { prefs, setPrefs, onPrefs, footprintCells } from './prefs.ts';
import { FP_CELLS } from './footprint-ali.ts';
import { STARTER_ID } from '../script/starter.ts';
import { h, btn, ib, popover, sheet as uiSheet } from './ui.ts';
import { DrawTools, activeTool, toolGlyph } from './draw-tools.ts';
import { openDrawingSettings } from './drawing-settings.ts';
import { openChartSettings } from './chart-settings.ts';
import { openReplayDialog } from './replay-dialog.ts';
import { AliReplay } from './replay.ts';
import { pageNow, replaying } from '../replay/clock.ts';
import { HlwFeed, paintHlWallets, hlwSettings } from './hl-wallets.ts';
import { LqAlerter } from './lq-alerts.ts';
import { aliNotify } from './notify.ts';
import { LqFeed, LqPill, paintKind, paintStatus, beginFrame, historyStart, wallAt, paintWallCard, lqNow, LQ_NAMES, type LqDeps } from './liquidity.ts';
import type { LqLayer } from './prefs.ts';
import { OrderFlowEngine, paintOrderFlowLevels, renderOfPanel, ofSettings, edgeText, biasCls } from './order-flow.ts';
import { openAlertsManager, openChartMenu, addPriceAlert, registerAlertWorker, type AlertsDeps } from './alerts-ui.ts';
import { paletteOf } from '../theme.ts';
import { footprintSettings, heatSettings, vpSettings, liqSettings, absSettings, type LayerDeps } from './layer-settings.ts';
import './ali.css';
import './ui.css';
import './polish.css';
import './round.css';

/**
 * Ali Charts' shell (Ali's fork, phase 2): the page's own panes, data and drawing engine under a new frame of its own. On a phone, a black
 * chart that fills the screen, the symbol and its day in a header, the indicators listed over the chart's corner, a floating drawing
 * pill, timeframe chips with a sheet of every timeframe, and a tab bar (Watchlist, Alerts, the symbol, Indicators, More). On a desktop,
 * a TradingView-like top bar (symbol, timeframes, chart type, Indicators, Layouts, Alert, Replay, Screenshot, Save), a drawing toolbar
 * down the left, and a watchlist panel with the order book on the right. The original's own top bar is kept (hidden): its settings
 * panels open from the shell's buttons.
 */
export interface ShellDeps {
  /** The page's alert chime and its log (sound/alerts.ts `drawing`), for the Liquidity alerts. */
  chime?: (text: string, key: string) => void;
  app: HTMLElement; main: HTMLElement; store: Store; heat: HeatPane; toolbar: Toolbar; dock: Dock; drawBar: DrawBar; draw: DrawController; script: ScriptPane;
  statusbar: HTMLElement; recenter(): void;
  /** Sets a pane's height under the map (the Scripts pane grows with each study in it, as TradingView gives each its own pane). */
  paneHeight(id: string, h: number): void;
}

const APP_NAME = 'Ali Charts';
const FAV_KEY = 'ali-tf-favs-v1', WATCH_KEY = 'ali-watchlist-v1', SAVE_KEY = 'ali-save-v1', SCRIPTS_KEY = 'ali-scripts-v1', LEGEND_KEY = 'ali-legend-open';
const DEFAULT_FAVS = ['1m', '5m', '15m', '1h', '4h'];
const DEFAULT_WATCH = ['XAU', 'NAS100', 'EURUSD', 'BTC', 'ETH', 'SOL'];
const TF_GROUPS: readonly (readonly string[])[] = [['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m'], ['1h', '2h', '4h', '6h', '8h', '12h'], ['1d', '3d', '1w', '1M', '3M', '6M', '1Y']];
const tfLabel = (tf: string): string => ({ '1d': '1D', '3d': '3D', '1w': '1W', '1M': '1M', '3M': '3M', '6M': '6M', '1Y': '1Y' } as Record<string, string>)[tf] ?? tf;

const NAMES: Record<string, string> = { XAU: 'Gold', NAS100: 'Nasdaq 100', EURUSD: 'Euro / Dollar', BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP', DOGE: 'Dogecoin', BNB: 'BNB' };
const QUOTES: Record<string, string> = { XAU: 'USD', NAS100: 'USD', EURUSD: '' };
const pairName = (coin: string): string => coin === 'EURUSD' ? 'EUR/USD' : `${coin}/${QUOTES[coin] ?? 'USDT'}`;
const GLYPHS: Record<string, string> = { XAU: 'Au', NAS100: 'NQ', EURUSD: '€', BTC: '₿', ETH: 'Ξ', SOL: 'S' };
const TINTS: Record<string, string> = { XAU: 'linear-gradient(135deg,#f6d77a,#b8862b)', NAS100: 'linear-gradient(135deg,#5aa0ff,#2b4fb8)', EURUSD: 'linear-gradient(135deg,#6fd3ff,#2a6fb0)', BTC: 'linear-gradient(135deg,#ffb84d,#f7931a)', ETH: 'linear-gradient(135deg,#a6b4ff,#627eea)', SOL: 'linear-gradient(135deg,#19fb9b,#8c40ff)' };

function readList(key: string, fallback: readonly string[]): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null'); if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v as string[]; } catch { /* the default */ }
  return [...fallback];
}
const writeList = (key: string, list: readonly string[]): void => { try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* full */ } };

function coinBadge(coin: string, size = 28): HTMLElement {
  const b = h('span', 'ai-coin', GLYPHS[coin] ?? coin.slice(0, 1));
  b.style.width = b.style.height = `${size}px`; b.style.fontSize = `${Math.round(size * 0.42)}px`;
  b.style.background = TINTS[coin] ?? 'linear-gradient(135deg,#4a4a52,#26262b)';
  return b;
}

const pct = (x: number): string => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;
const signed = (x: number, ref: number): string => `${x >= 0 ? '+' : '−'}${fmtPrice(Math.abs(x), ref < 10 ? 0.00001 : 0)}`;

// ---- overlays ------------------------------------------------------------------------------------------------------------------

/** One sheet or popover at a time from the shell (a dialog may still open a colour picker over itself: see ui.ts). */
class Overlay {
  #close: (() => void) | null = null;
  close(): void { const c = this.#close; this.#close = null; c?.(); }
  get isOpen(): boolean { return this.#close !== null; }
  sheet(title: string, build: (body: HTMLElement, close: () => void) => void, opts: { wide?: boolean; tall?: boolean } = {}): void {
    this.close();
    const c = uiSheet(title, (body, close) => build(body, () => { if (this.#close === c) this.#close = null; close(); }), opts);
    this.#close = c;
  }
  pop(anchor: HTMLElement, build: (body: HTMLElement, close: () => void) => void, place: 'above' | 'below' | 'right' = 'below', cls = ''): void {
    this.close();
    let c: () => void = () => {};
    c = popover(anchor, (body, close) => build(body, () => { if (this.#close === c) this.#close = null; close(); }), place, cls);
    this.#close = c;
  }
}

// ---- the shell -----------------------------------------------------------------------------------------------------------------

export class Shell {
  readonly tickers = new Tickers();
  readonly overlay = new Overlay();
  #favs = readList(FAV_KEY, DEFAULT_FAVS).filter(tf => tf in TIMEFRAMES);
  #watch = readList(WATCH_KEY, DEFAULT_WATCH);
  #coin = currentCoin().coin;
  // phone
  #head = h('header', 'ai-head');
  #headPrice = h('span', 'ai-head-price');
  #headDay = h('div', 'ai-head-day');
  #badge = h('button', 'ai-badge');
  #bookmark: HTMLButtonElement;
  #chips = h('div', 'ai-chips');
  #tabs = h('nav', 'ai-tabs');
  #pill = h('button', 'ai-pill');
  #drawPill = h('div', 'ai-drawpill');
  #penBtn: HTMLButtonElement;
  // desktop
  #top = h('header', 'ai-top');
  #topPrice = h('span', 'ai-top-price');
  #topChange = h('span', 'ai-top-change');
  #topTfs = h('div', 'ai-top-tfs');
  #chartTypeBtn: HTMLButtonElement;
  #left = h('aside', 'ai-left');
  #right = h('aside', 'ai-right');
  #watchPanel = h('section', 'ai-watch');
  #watchRows = h('div', 'ai-watch-rows');
  #watchInfo = h('div', 'ai-watch-info');
  #tools: DrawTools | null = null;
  #body = h('div', 'ai-body');
  // both
  #legend = h('div', 'ai-legend');
  #legendTitle = h('div', 'ai-legend-title');
  #legendRows = h('div', 'ai-legend-rows');
  #lastPrice = 0;
  #watchOpen = localStorage.getItem('ali-watch-open') !== '0';

  readonly hlw: HlwFeed;
  /** The Liquidity map (four layers, MarketLens-like): its feed and the chart's pill that chooses the layers. */
  readonly lq: LqFeed;
  readonly lqPill: LqPill;
  readonly lqAlerts: LqAlerter;
  readonly of: OrderFlowEngine;
  readonly replay: AliReplay;
  #ofTimer = 0;
  #ofPanel = h('div', 'ai-of-panel');
  /** On a desktop the Order flow panel is docked beside the chart (TradingView's right widget panel): the chart narrows instead of being covered. */
  #ofDock = h('section', 'ai-of-dock');
  constructor(private d: ShellDeps) {
    this.hlw = new HlwFeed(() => d.heat.invalidate());
    document.documentElement.classList.add('ali');
    document.title = `${this.#coin} · ${APP_NAME}`;
    this.#bookmark = ib('bookmark', 'Add to the watchlist', () => this.#toggleWatch(this.#coin));
    this.#penBtn = ib('pen', 'Drawing tools', e => this.#openToolPicker(e.currentTarget as HTMLElement), 'ai-dp-btn');
    this.#chartTypeBtn = btn('ai-tb-btn', 'Chart type', e => this.#openChartType(e.currentTarget as HTMLElement));
    this.#ensureScripts();
    this.#tools = new DrawTools({ store: d.store, draw: d.draw, drawBar: d.drawBar, invalidate: () => d.heat.invalidate(), host: d.heat.root });
    d.drawBar.onSettings = id => this.openDrawingSettings(id);
    // A double click on the selected drawing opens its settings, as TradingView's.
    d.heat.root.addEventListener('dblclick', () => { const sel = d.draw.selected; if (sel && !d.draw.tool && d.draw.get(sel)) this.openDrawingSettings(sel); });
    this.#buildPhone();
    this.#buildDesktop();
    this.applyChartBg();
    // A tap on a control on a phone gives a short tick where the browser allows it (Android; iOS Safari has no vibration: the press-in in
    // polish.css P6 is the cue there).
    document.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch' || !isPhone()) return; if ((e.target as HTMLElement | null)?.closest?.('button, [role="button"]') && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(6); }, { passive: true, capture: true });
    // The Liquidity map (2026-11-21): Order Book (the heatmap), Stop Losses, Take Profits, Liquidations, each with its own range.
    // Liquidity alerts sound the page's chime (under its Sounds switch) and go through the Ali alarms (toast, notification, log).
    this.lqAlerts = new LqAlerter((text, key, coin) => { d.chime?.(text, key); aliNotify(text, key, coin); });
    this.lq = new LqFeed(() => { d.heat.invalidate(); if (d.store.state.liqLevels.on && !replaying()) this.lqAlerts.check(currentCoin().coin, this.lq, this.hlw, d.store.state.mark.price); });
    const lqDeps: LqDeps = {
      book: {
        on: () => d.store.state.show.heatmap,
        set: on => d.store.set({ show: { ...d.store.state.show, heatmap: on } }),
        // The heatmap's threshold is the low handle; its contrast the high one (100 % = the neutral contrast, lower = brighter small levels).
        range: () => { const hz = d.store.state.heat, hi = Math.round(Math.max(2, Math.min(100, 100 - (hz.contrast - 50) * 2))); return { lo: Math.min(hz.threshold, hi - 1), hi }; },
        setRange: (lo, hi) => d.store.set({ heat: { ...d.store.state.heat, threshold: Math.round(Math.min(90, lo)), contrast: Math.round(Math.max(-100, Math.min(100, 50 + (100 - hi) / 2))) } }),
      },
      invalidate: () => d.heat.invalidate(),
      coverage: l => this.#lqCoverage(l),
    };
    this.lqPill = new LqPill(lqDeps);
    d.heat.root.append(this.lqPill.el);
    // Switching the map on or off while following the price frames the live edge again, at the room ahead the map wants (heat-pane `#marginFrac`).
    let lqWasOn = d.store.state.liqLevels.on;
    const lqSync = (): void => {
      // Order Flow's BSL/SSL count MarketLens L4's every-wallet stops and liquidations, so the feed runs for it too (the map stays hidden).
      const on = d.store.state.liqLevels.on; this.lq.sync(on || prefs().of.on, TIMEFRAMES[d.store.state.timeframe] ?? 60_000); this.lqPill.render(); this.lqPill.el.hidden = !on;
      if (on !== lqWasOn) { lqWasOn = on; if (d.store.state.followLive) d.heat.jumpToNow(); }
    };
    onPrefs(() => { this.applyChartBg(); this.#renderLegendTitle(); this.#renderLegend(); this.hlw.sync(prefs().hlw.on || prefs().of.on || d.store.state.liqLevels.on); this.#syncOf(); lqSync(); });
    d.store.subscribe((_s, changed) => { if (changed.has('liqLevels') || changed.has('show') || changed.has('heat') || changed.has('timeframe')) { lqSync(); this.hlw.sync(prefs().hlw.on || prefs().of.on || d.store.state.liqLevels.on); } });
    lqSync();
    d.heat.aliUnder.push((f, state) => {
      if (replaying()) return;
      const p = prefs().lq, price = state.candles[state.candles.length - 1]?.[4] ?? 0, stripe = p.liq && p.stripe && currentCoin().coin === 'BTC';
      beginFrame();
      for (const k of ['sl', 'tp', 'liq'] as const) {
        if (!p[k]) continue;
        const now = paintKind(f, k, this.lq, this.hlw, price, { phase: 'under', carry: !(k === 'liq' && stripe), profile: false, slot: 0, labels: false, candles: state.candles, ...(stripe ? { carryTo: Math.max(0, Math.min(f.pw, f.view.xOf(pageNow(), f.pw))) } : {}) });
        if (k === 'liq' && !stripe && now && now.levels.length) d.heat.lqInfo.realNow = true;
      }
      if (p.liq && this.lq.hist?.rows.some(r => r.liq.length)) d.heat.lqInfo.start = historyStart(this.lq);
    });
    d.heat.aliLayers.push((f, state) => {
      this.#placeLqPill();
      if (!state.liqLevels.on || replaying()) return;
      const p = prefs().lq, price = state.candles[state.candles.length - 1]?.[4] ?? 0, stripe = p.liq && p.stripe && currentCoin().coin === 'BTC';
      beginFrame();
      let slot = 0;
      const parts: string[] = []; let warn = false;
      for (const k of ['sl', 'tp', 'liq'] as const) {
        if (!p[k]) continue;
        // With the BTC stripe right of the live edge, no lane is drawn over it (its own lanes say what rests there).
        const now = paintKind(f, k, this.lq, this.hlw, price, { phase: 'over', carry: false, profile: !stripe, slot: stripe ? 0 : slot++, labels: p.labels });
        if (!now && k !== 'liq') { parts.push(`${LQ_NAMES[k]}: no data`); warn = true; }
      }
      const src = this.lq.ml ? 'MarketLens L4' : this.hlw.data ? 'HL recorder' : '';
      if (src) { const age = Math.round((Date.now() - (this.lq.ml?.updated ?? this.hlw.data?.updated ?? Date.now())) / 60_000); parts.unshift(`Liquidity · ${src} · ${age ? `${age} min ago` : 'live'}${this.lq.hist ? ` · history ${Math.max(1, Math.round((Date.now() - historyStart(this.lq)) / 3600_000))} h` : ' · no history yet'}`); }
      paintStatus(f, parts, warn);
      // The walls' make-up (BTC, MarketLens L4): hovering a large book level shows its orders, wallets and the largest wallet's share.
      const hv = state.hover;
      if (state.show.heatmap && hv?.source === 'heat' && hv.price !== null) { const w = wallAt(this.lq, hv.price, price); if (w) paintWallCard(f, w, f.view.xOf(hv.t, f.pw)); }
    });
    // Hyperliquid Wallets (after phase 4): polled while on, drawn over the candles.
    this.hlw.sync(prefs().hlw.on || prefs().of.on || d.store.state.liqLevels.on);
    d.heat.aliLayers.push((f, state) => { if (prefs().hlw.on && !replaying()) paintHlWallets(f, this.hlw, state.candles[state.candles.length - 1]?.[4] ?? 0); });
    // Order Flow Analysis: an engine run every 2 s while on, its levels on the chart, its panel over the chart's corner.
    this.of = new OrderFlowEngine({ state: () => d.heat.shownState(), book: (st, a, b) => d.heat.aliBook(st, a, b), flow: d.heat.aliFlow, flowIds: () => d.heat.aliFlowIds(), hl: this.hlw, liq: () => d.heat.aliLiqEstimate(), ml: () => this.lq.ml, symbol: () => currentCoin().markets.binance?.symbol ?? null, now: pageNow, replay: replaying });
    d.heat.aliLayers.push(f => { if (prefs().of.on) paintOrderFlowLevels(f, this.of.result); });
    this.#ofPanel.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('.ai-of-x')) { setPrefs({ of: { ...prefs().of, panel: false } }); return; }
      if (t.closest('.ai-of-foldbtn')) { setPrefs({ of: { ...prefs().of, folded: !prefs().of.folded } }); return; }
      if (t.closest('.ai-of-dockbtn')) { setPrefs({ of: { ...prefs().of, place: prefs().of.place === 'dock' ? 'float' : 'dock' } }); return; }
      if (this.#ofDragged) { this.#ofDragged = false; return; }
      if (isPhone()) this.#openOfSheet();
    });
    this.#bindOfDrag();
    // Bar replay as TradingView's (replay.ts): the toolbar's Replay arms the scissors; the original clock runs it, paused, a candle at a time.
    this.replay = new AliReplay({ store: d.store, heat: d.heat, start: t => d.toolbar.goTo?.replay(t), live: () => d.toolbar.goTo?.live(), openDate: () => this.openReplayDate(),
      stepped: () => { if (prefs().of.on) { this.of.run(); this.#renderOf(); } this.#renderLegendTitle(); this.#legendValuesNow(); d.heat.invalidate(); } });
    window.addEventListener('resize', () => this.#placeOf());
    this.#syncOf();
    if (prefs().notify) registerAlertWorker();
    d.heat.root.addEventListener('contextmenu', e => this.#chartMenu(e));
    // iPhone Safari sends no contextmenu: a long press (0.55 s, finger still) opens the same chart menu.
    { let timer = 0, x0 = 0, y0 = 0;
      const stop = (): void => { window.clearTimeout(timer); timer = 0; };
      d.heat.root.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'touch' || !e.isPrimary) return;
        stop(); x0 = e.clientX; y0 = e.clientY;
        timer = window.setTimeout(() => {
          timer = 0; if (d.draw.tool) return;
          const r = d.heat.overlay.getBoundingClientRect(), px = r.height > 0 ? d.heat.view.pOf(y0 - r.top, d.heat.plotH) : null;
          this.#chartMenu(new MouseEvent('contextmenu', { clientX: x0, clientY: y0, cancelable: true }), px !== null && px > 0 ? px : null);
        }, 550);
      });
      d.heat.root.addEventListener('pointermove', e => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > 9) stop(); });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) d.heat.root.addEventListener(t, stop); }
    // Alt+A: an alert at the price under the pointer (or the last price), as TradingView's.
    window.addEventListener('keydown', e => {
      if (!e.altKey || e.code !== 'KeyA' || (e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable]')) return;
      e.preventDefault();
      const hv = this.d.store.state.hover, p = hv?.source === 'heat' && hv.price ? hv.price : this.d.store.state.mark.price;
      if (p > 0) addPriceAlert(this.#alertsDeps(), p);
    });
    this.#mount();
    onLayoutMode(() => this.#mount());
    // A study switched on or off in the Scripts pane (or here) is a row of the legend too.
    const mapChanged = d.script.onMapChanged, rowsChanged = d.script.onRowsChanged;
    d.script.onMapChanged = () => { mapChanged(); this.#renderLegend(); };
    d.script.onRowsChanged = () => { rowsChanged(); this.#renderLegend(); this.#fitStudyPanes(); };
    d.store.subscribe((s, changed) => {
      if (changed.has('mark')) this.#price();
      if (changed.has('timeframe')) { this.#renderChips(); this.#renderTopTfs(); this.#renderPill(); }
      if (changed.has('hover') || changed.has('candles') || changed.has('timeframe') || changed.has('markets')) this.#renderLegendTitle();
      if (['show', 'vwap', 'tpo', 'keyLevels', 'liquidations', 'liqLevels', 'absorption', 'highlight', 'heat', 'footprint'].some(k => changed.has(k as keyof AppState))) this.#renderLegend();
      if (changed.has('chartType') || changed.has('show')) this.#renderChartType();
      if (changed.has('markets') || changed.has('disabledVenues')) this.#renderPill();
      if (changed.has('draw')) this.#syncDraw();
      if (changed.has('candles') || changed.has('timeframe')) this.#syncChartSkel();
      void s;
    });
    d.drawBar.onSync = () => this.#syncDraw();
    this.tickers.subscribe(() => { this.#price(); this.#renderWatch(); });
    this.tickers.start();
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.save(); }
    });
    // The legend's height: what the map places under its legend goes under this one.
    new ResizeObserver(() => { d.heat.htmlLegend = Math.round(this.#legend.offsetHeight + 8); d.heat.invalidate(); }).observe(this.#legend);
    this.#renderAll();
    // The page's splash (index.html) gives way to the shell, the original's frame never having shown.
    requestAnimationFrame(() => {
      // The skeleton fades into the chart instead of blinking out (it stays over the first paint for 180 ms).
      const sp = document.getElementById('ali-splash'); document.documentElement.classList.remove('ali-boot');
      if (sp) { sp.style.cssText += ';display:grid;pointer-events:none;transition:opacity .18s ease-out'; requestAnimationFrame(() => { sp.style.opacity = '0'; }); window.setTimeout(() => sp.remove(), 220); }
    });
  }

  /**
   * Another symbol: the page opens again on it (every socket, recorder and cache is the coin's own), behind a cover that names the symbol at
   * once, so the switch reads as one step rather than a blank reload.
   */
  #switchTo(coin: string): void {
    if (coin === this.#coin) return;
    const cover = h('div', 'ai-switching', coinBadge(coin, 44), h('strong', '', pairName(coin)), h('span', '', NAMES[coin] ?? ''), h('i', 'ai-spin'));
    document.body.append(cover);
    requestAnimationFrame(() => { cover.classList.add('shown'); window.setTimeout(() => switchCoin(coin), 60); });
  }

  #renderAll(): void { this.#syncChartSkel(); this.#price(); this.#renderChips(); this.#renderTopTfs(); this.#renderPill(); this.#renderLegend(); this.#renderLegendTitle(); this.#renderWatch(); this.#renderChartType(); this.#syncDraw(); }

  /**
   * The scripts list as the shell wants it: the older builds' five fixed studies become copies of the new ones (studies.ts), a study copy
   * from an older definition gets the current text, and the original's rolling VWAP starts off on a first visit. The study dialogs and the
   * legend's buttons replace the Scripts panel for study copies.
   */
  #ensureScripts(): void {
    const { script } = this.d;
    const first = !localStorage.getItem(SCRIPTS_KEY);
    let list = migrateStudies(script.records) ?? [...script.records];
    list = refreshStudies(list) ?? list;
    if (first) { list = list.map(r => r.id === STARTER_ID ? { ...r, on: false } : r); localStorage.setItem(SCRIPTS_KEY, String(Date.now())); }
    if (first || list.length !== script.records.length || list.some((r, i) => r !== script.records[i])) script.setRecords(list);
    script.openHook = id => openStudySettings(script, id);
    script.offHook = id => { if (!isStudy({ id })) return false; this.#removeStudy(id); return true; };
  }

  // ---- mounting --------------------------------------------------------------------------------------------------------------

  #mount(): void {
    const { app, main, dock, heat } = this.d, phone = isPhone();
    document.documentElement.dataset.ali = phone ? 'phone' : 'desktop';
    if (!this.#body.isConnected) { main.replaceWith(this.#body); }
    if (phone) {
      this.#body.replaceChildren(main);
      app.prepend(this.#head);
      this.#body.after(this.#chips, this.#tabs);
      this.#top.remove(); this.#left.remove(); this.#right.remove(); this.#watchPanel.remove();
      heat.root.append(this.#drawPill);
      if (dock.tab !== 'map') dock.select('map');
    } else {
      this.#body.replaceChildren(this.#left, main, this.#ofDock, this.#watchPanel, this.#right);
      app.prepend(this.#top);
      this.#head.remove(); this.#chips.remove(); this.#tabs.remove(); this.#drawPill.remove();
      this.#watchPanel.hidden = !this.#watchOpen;
      // A tab the original's dock kept from an earlier visit (its own Book, Tape or Plus pages) is not what this frame opens on.
      if (dock.tab !== 'map') dock.select('map');
    }
    heat.root.append(this.#legend);
    this.#renderAll();
    window.dispatchEvent(new Event('resize'));
  }

  // ---- phone -----------------------------------------------------------------------------------------------------------------

  #buildPhone(): void {
    const sym = btn('ai-head-sym', 'Symbol', () => this.openSymbols(), h('strong', '', this.#coin === 'XAU' ? 'XAU' : this.#coin));
    this.#badge.type = 'button';
    this.#badge.onclick = () => { const open = !this.#legend.classList.contains('folded'); this.#legend.classList.toggle('folded', open); localStorage.setItem(LEGEND_KEY, open ? '0' : '1'); this.#renderBadge(); };
    // A phone opens with the legend folded (the chart is small; its badge unfolds it), unless it was unfolded before (item 7).
    { const saved = localStorage.getItem(LEGEND_KEY); if (saved === '0' || (saved === null && isPhone())) this.#legend.classList.add('folded'); }
    const right = h('div', 'ai-head-icons', this.#bookmark, ib('grid', 'Views', e => this.#openViews(e.currentTarget as HTMLElement)), ib('fullscreen', 'Full screen', () => this.#fullscreen()));
    this.#head.append(h('div', 'ai-head-row', sym, this.#headPrice, this.#badge, h('span', 'ai-flex'), right), this.#headDay);
    // Tabs.
    const tab = (name: IconName, label: string, run: (e: MouseEvent) => void): HTMLButtonElement => btn('ai-tab', label, run, icon(name), h('span', '', label));
    this.#pill.type = 'button';
    this.#pill.onclick = () => { if (this.d.dock.tab !== 'map') { this.d.dock.select('map'); this.#renderPill(); } else this.openSymbols(); };
    this.#tabs.append(tab('watchlist', 'Watchlist', () => this.openSymbols()), tab('bell', 'Alerts', () => this.openAlerts()), this.#pill, tab('indicators', 'Indicators', () => this.openIndicators()), tab('more', 'More', () => this.openMore()));
    // The floating drawing pill and the two round keys under it.
    this.#drawPill.append(
      h('div', 'ai-dp-col', ib('redo', 'Redo', () => this.d.drawBar.redo(), 'ai-dp-btn'), ib('undo', 'Undo', () => this.d.drawBar.undo(), 'ai-dp-btn'), this.#penBtn),
      h('div', 'ai-dp-row', ib('target', 'Back to now', () => this.d.recenter(), 'ai-dp-round'), ib('book', 'Order book', () => this.#view('book'), 'ai-dp-round')));
  }

  #fullscreen(): void {
    const root = document.documentElement;
    if (document.fullscreenElement) { void document.exitFullscreen(); root.classList.remove('ai-zen'); return; }
    if (isPhone()) root.classList.toggle('ai-zen');
    void root.requestFullscreen?.().catch(() => {});
    window.setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  }

  #view(tab: DockTab): void {
    this.overlay.close();
    // A view whose pane is switched off showed an empty page (the phone's Order book): switch its pane on first.
    const needs: Partial<Record<DockTab, 'book' | 'cvd'>> = { book: 'book', flow: 'cvd' }, key = needs[tab], s = this.d.store.state;
    if (key && !s.show[key]) this.d.store.set({ show: { ...s.show, [key]: true } });
    requestAnimationFrame(() => { this.d.dock.select(tab); this.#renderPill(); });
  }

  #openViews(anchor: HTMLElement): void {
    const views: [DockTab, string, IconName][] = [['map', 'Chart', 'candles'], ['book', 'Order book', 'book'], ['candle', 'Tape', 'tape'], ['flow', 'Taker flow', 'flow'], ['liq', 'Liquidations', 'liq']];
    this.overlay.pop(anchor, (card, close) => {
      card.append(h('div', 'ai-pop-title', 'View'));
      for (const [tab, label, ic] of views) {
        const b = btn(`ai-menu-row${this.d.dock.tab === tab ? ' on' : ''}`, label, () => { close(); this.#view(tab); }, icon(ic), h('span', '', label));
        card.append(b);
      }
    }, 'below', 'menu');
  }

  #price(): void {
    const s = this.d.store.state, last = s.mark.price, tk = this.tickers.of(this.#coin);
    const text = last > 0 ? fmtPrice(last) : tk ? fmtPrice(tk.last) : '—';
    for (const n of [this.#headPrice, this.#topPrice]) {
      if (n.textContent !== text) n.textContent = text;
      if (last > 0 && this.#lastPrice > 0 && last !== this.#lastPrice) { n.classList.toggle('up', last > this.#lastPrice); n.classList.toggle('down', last < this.#lastPrice); }
    }
    if (last > 0) this.#lastPrice = last;
    const ref = last > 0 ? last : tk?.last ?? 0;
    if (tk && tk.open24h > 0) {
      const ch = ref - tk.open24h, p = ref / tk.open24h - 1, cls = ch >= 0 ? 'up' : 'down';
      this.#headDay.replaceChildren(h('span', 'muted', '24h'), h('span', cls, `${signed(ch, ref)} (${pct(p)})`), h('span', 'muted', 'Vol'), h('span', '', `$${usd(tk.volumeUsd)}`),
        btn('ai-day-more', 'Market details', e => this.#openDetails(e.currentTarget as HTMLElement), icon('more')));
      this.#topChange.className = `ai-top-change ${cls}`;
      this.#topChange.textContent = `${signed(ch, ref)} (${pct(p)})`;
    } else if (!this.#headDay.childElementCount) this.#headDay.append(h('span', 'muted', '24h —'));
    this.#renderBadge();
  }

  #openDetails(anchor: HTMLElement): void {
    const tk = this.tickers.of(this.#coin), s = this.d.store.state;
    const live = s.markets.filter(m => !s.disabledVenues.includes(m.venue ?? '')).map(m => m.venue ?? '').filter(Boolean);
    this.overlay.pop(anchor, card => {
      card.append(h('div', 'ai-pop-title', `${pairName(this.#coin)} · ${NAMES[this.#coin] ?? this.#coin}`));
      const row = (k: string, v: string): HTMLElement => h('div', 'ai-kv', h('span', 'muted', k), h('span', '', v));
      if (tk) card.append(row('24h high', fmtPrice(tk.high24h)), row('24h low', fmtPrice(tk.low24h)), row('24h volume', `$${usd(tk.volumeUsd)}`));
      card.append(row('Venues', [...new Set(live)].join(', ') || '—'), h('p', 'ai-note', 'Order book, footprint and liquidations are added up over these venues. Day figures: Bitget perpetual.'),
        btn('ai-wide-btn', 'Choose venues', () => { this.overlay.close(); this.d.toolbar.openVenues(); }, 'Choose venues…'));
    }, 'below', 'menu');
  }

  #renderBadge(): void {
    const s = this.d.store.state, n = INDICATORS.filter(i => isOn(i, s, this.d.script.records)).length + (s.show.script ? this.d.script.records.filter(r => r.on && isStudy(r)).length : 0);
    const folded = this.#legend.classList.contains('folded');
    this.#badge.replaceChildren(h('span', 'ai-badge-bars', h('i'), h('i'), h('i')), h('span', '', String(n)), h('span', `ai-badge-chev${folded ? ' down' : ''}`, icon('chevron')));
    this.#badge.setAttribute('aria-label', `${n} indicators`);
  }

  #renderChips(): void {
    const tf = this.d.store.state.timeframe;
    const chip = (x: string): HTMLButtonElement => { const b = btn(`ai-chip${x === tf ? ' on' : ''}`, tfLabel(x), () => this.d.store.set({ timeframe: x })); b.textContent = tfLabel(x); return b; };
    const extra = this.#favs.includes(tf) ? [] : [h('span', 'ai-chip-sep'), chip(tf)];
    this.#chips.replaceChildren(ib('stopwatch', 'Replay and go to a date', () => this.openReplay(), 'ai-chip-ico'), ...this.#favs.map(chip), ...extra, h('span', 'ai-flex'),
      ib('plus', 'Every timeframe', e => this.openTimeframes(e.currentTarget as HTMLElement), 'ai-chip-ico'));
  }

  #renderPill(): void {
    const s = this.d.store.state, venues = new Set(s.markets.filter(m => !s.disabledVenues.includes(m.venue ?? '')).map(m => m.venue)).size;
    const away = this.d.dock.tab !== 'map';
    this.#pill.replaceChildren(coinBadge(this.#coin, 30), h('span', 'ai-pill-text', h('strong', '', pairName(this.#coin)), h('small', '', away ? '‹ Back to chart' : `${tfLabel(s.timeframe)} · ${venues || '…'} venues`)));
  }

  /** The drawing pill and the left toolbar follow the tools' state. */
  #syncDraw(): void {
    const act = activeTool(this.d.draw);
    this.#penBtn.classList.toggle('on', act !== null);
    this.#penBtn.replaceChildren(act ? toolGlyph(act) : icon('pen'));
    this.#tools?.sync();
  }

  /** Chart Settings (item 8): symbol colours, status line, scales, canvas. */
  openChartSettings(tab?: string): void {
    openChartSettings({ store: this.d.store, invalidate: () => { this.d.heat.invalidate(); this.#renderLegend(); }, openAll: () => this.d.toolbar.openSheet() }, tab);
  }
  /** The chart's background: Chart Settings' colour, or the theme's. */
  applyChartBg(): void { const bg = prefs().chart.bg; this.d.heat.root.style.background = bg; }

  /** A drawing's settings dialog (its bar's gear, a double click, its menu). */
  openDrawingSettings(id: string, tab?: string): void {
    openDrawingSettings({ draw: this.d.draw, palette: () => paletteOf(this.d.store.state.theme) }, id, tab);
  }

  #openToolPicker(anchor: HTMLElement): void {
    void anchor;
    if (this.d.draw.tool) { this.d.draw.disarm(); this.#syncDraw(); return; }
    this.#tools?.openSheet({ list: () => this.d.drawBar.openList() });
  }

  #cycleMagnet(): void {
    const modes = ['off', 'weak', 'strong'] as const, s = this.d.store.state.draw, next = modes[(modes.indexOf(s.magnet) + 1) % modes.length]!;
    this.d.store.set({ draw: { ...s, magnet: next } }); this.d.drawBar.sync();
    toast(`Magnet: ${next}`, { ms: 1500 });
  }

  // ---- desktop ---------------------------------------------------------------------------------------------------------------

  #buildDesktop(): void {
    const logo = h('div', 'ai-logo', h('span', 'ai-logo-mark'), h('span', '', APP_NAME));
    const sym = btn('ai-tb-sym', 'Symbol search', () => this.openSymbols(), coinBadge(this.#coin, 22), h('strong', '', pairName(this.#coin)), icon('search'));
    const sep = (): HTMLElement => h('span', 'ai-tb-sep');
    const tb = (name: IconName, label: string, run: (e: MouseEvent) => void, text?: string): HTMLButtonElement => btn('ai-tb-btn', label, run, icon(name), ...(text ? [h('span', '', text)] : []));
    const saveBtn = btn('ai-tb-btn ai-save', 'Save layout (Ctrl+S)', () => this.save(), icon('save'), h('span', '', 'Save'));
    const saveMore = btn('ai-tb-btn ai-tb-caret', 'Save options', e => this.#openSaveMenu(e.currentTarget as HTMLElement), icon('chevron'));
    this.#top.append(logo, sep(), sym, h('span', 'ai-top-quote', this.#topPrice, this.#topChange), sep(), this.#topTfs, sep(), this.#chartTypeBtn,
      tb('indicators', 'Indicators', () => this.openIndicators(), 'Indicators'), tb('layouts', 'Layouts', e => this.d.toolbar.openLayoutsAt(e.currentTarget as HTMLElement)),
      sep(), tb('bell', 'Alerts', () => this.openAlerts(), 'Alert'), tb('replay', 'Bar replay and go to a date', () => this.openReplay(), 'Replay'),
      tb('camera', 'Screenshot', () => { void lazy(() => import('../screenshot/editor.ts')).then(m => m?.startScreenshot()); }),
      h('span', 'ai-flex'), h('span', 'ai-save-group', saveBtn, saveMore), tb('theme', 'Theme', e => this.d.toolbar.openThemesMenu(e.currentTarget as HTMLElement)),
      tb('settings', 'Chart settings', () => this.openChartSettings()), tb('fullscreen', 'Full screen', () => this.#fullscreen()));
    // Left: the drawing tools.
    this.#tools?.buildLeft(this.#left, { undo: () => this.d.drawBar.undo(), redo: () => this.d.drawBar.redo(), list: () => this.d.drawBar.openList() });
    this.#left.append(h('span', 'ai-flex'), btn('ai-lt', 'Back to now', () => this.d.recenter(), icon('target')));
    // Right: the panels' strip and the watchlist.
    const strip = (name: IconName, label: string, run: () => void, cls = ''): HTMLButtonElement => btn(`ai-rs ${cls}`, label, run, icon(name));
    this.#right.append(strip('watchlist', 'Watchlist', () => this.#setWatchOpen(!this.#watchOpen), 'ai-rs-watch'),
      strip('book', 'Order book', () => this.#togglePane('book'), 'ai-rs-book'), strip('flow', 'Taker flow', () => this.#togglePane('cvd'), 'ai-rs-cvd'),
      strip('orderflow', 'Order flow panel', () => this.#toggleOfPanel(), 'ai-rs-of'), strip('bell', 'Alerts', () => this.openAlerts()), h('span', 'ai-flex'),
      strip('info', 'About Ali Charts', () => this.openAbout()));
    // The watchlist's left edge resizes it (kept), a double click on it or the head's chevron folds it away (item 3).
    const grip = h('div', 'ai-watch-grip'); grip.title = 'Drag to resize · double-click to hide';
    grip.onpointerdown = e => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('on');
      const x0 = e.clientX, w0 = this.#watchPanel.getBoundingClientRect().width;
      grip.onpointermove = m => { const w = Math.max(200, Math.min(520, w0 + (x0 - m.clientX))); this.#watchPanel.style.width = `${w}px`; window.dispatchEvent(new Event('resize')); };
      grip.onpointerup = () => { grip.onpointermove = null; grip.onpointerup = null; grip.classList.remove('on'); setPrefs({ watchW: Math.round(this.#watchPanel.getBoundingClientRect().width) }); };
    };
    grip.ondblclick = () => this.#setWatchOpen(false);
    this.#watchPanel.style.width = `${prefs().watchW}px`;
    // The docked Order flow panel: its left edge resizes it, as the watchlist's does.
    const ofGrip = h('div', 'ai-watch-grip'); ofGrip.title = 'Drag to resize · double-click to hide';
    ofGrip.onpointerdown = e => {
      e.preventDefault(); ofGrip.setPointerCapture(e.pointerId); ofGrip.classList.add('on');
      const x0 = e.clientX, w0 = this.#ofDock.getBoundingClientRect().width;
      ofGrip.onpointermove = m => { this.#ofDock.style.width = `${Math.max(280, Math.min(560, w0 + (x0 - m.clientX)))}px`; window.dispatchEvent(new Event('resize')); };
      ofGrip.onpointerup = () => { ofGrip.onpointermove = null; ofGrip.onpointerup = null; ofGrip.classList.remove('on'); setPrefs({ ofW: Math.round(this.#ofDock.getBoundingClientRect().width) }); };
    };
    ofGrip.ondblclick = () => this.#toggleOfPanel(false);
    this.#ofDock.style.width = `${prefs().ofW}px`; this.#ofDock.hidden = true;
    this.#ofDock.append(ofGrip);
    this.#watchPanel.append(grip, h('div', 'ai-watch-head', h('strong', '', 'Watchlist'), h('span', 'ai-watch-head-btns', ib('plus', 'Add a symbol', () => this.openSymbols()), ib('chevron', 'Hide the watchlist', () => this.#setWatchOpen(false), 'ai-icon-btn ai-watch-fold'))),
      h('div', 'ai-watch-cols', h('span', '', 'Symbol'), h('span', '', 'Last'), h('span', '', 'Chg%')), this.#watchRows, this.#watchInfo);
  }

  #setWatchOpen(on: boolean): void {
    this.#watchOpen = on; localStorage.setItem('ali-watch-open', on ? '1' : '0'); this.#watchPanel.hidden = !on;
    this.#right.querySelector('.ai-rs-watch')?.classList.toggle('on', on);
    this.#renderWatch(); window.dispatchEvent(new Event('resize'));
  }

  #togglePane(key: 'book' | 'cvd'): void {
    const s = this.d.store.state; this.d.store.set({ show: { ...s.show, [key]: !s.show[key] } }); this.#renderWatch();
  }

  #renderTopTfs(): void {
    const tf = this.d.store.state.timeframe;
    const list = this.#favs.includes(tf) ? this.#favs : [...this.#favs, tf];
    this.#topTfs.replaceChildren(...list.map(x => { const b = btn(`ai-tf${x === tf ? ' on' : ''}`, tfLabel(x), () => this.d.store.set({ timeframe: x })); b.textContent = tfLabel(x); return b; }),
      btn('ai-tf ai-tf-more', 'Every timeframe', e => this.openTimeframes(e.currentTarget as HTMLElement), icon('chevron')));
  }

  #renderChartType(): void {
    const s = this.d.store.state;
    this.#chartTypeBtn.replaceChildren(chartTypeGlyph(s.chartType));
  }
  #openChartType(anchor: HTMLElement): void {
    const s = this.d.store.state, items: MenuItem[] = CHART_TYPES.map(id => ({ id, label: chartTypeName(id) }));
    openMenu(anchor, items, s.chartType, { onPreview: () => {}, onSelect: id => this.d.store.set({ chartType: id as AppState['chartType'], show: { ...this.d.store.state.show, candles: true } }) }, 'left');
  }

  #openSaveMenu(anchor: HTMLElement): void {
    this.overlay.pop(anchor, (card, close) => {
      card.append(h('div', 'ai-pop-title', 'Layout'), ...this.#saveRows(close));
    }, 'below', 'menu');
  }

  #saveRows(close: () => void): HTMLElement[] {
    const saved = this.#savedAt();
    const row = (ic: IconName, label: string, run: () => void, note = ''): HTMLElement => btn('ai-menu-row', label, () => { close(); run(); }, icon(ic), h('span', '', label), ...(note ? [h('small', '', note)] : []));
    return [row('save', 'Save', () => this.save(), saved ? `last ${new Date(saved).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}` : 'not saved yet'),
      row('revert', 'Revert to last save', () => this.revert()), row('download', 'Export to file…', () => this.exportFile()), row('upload', 'Import from file…', () => this.importFile()),
      row('layouts', 'Layouts…', () => this.d.toolbar.openLayoutsAt(this.#top))];
  }

  // ---- legend ----------------------------------------------------------------------------------------------------------------

  #renderLegendTitle(): void {
    if (isPhone()) { this.#legendTitle.replaceChildren(); return; }
    const s = this.d.store.state, tf = TIMEFRAMES[s.timeframe] ?? 60_000;
    const hov = s.hover?.t;
    const shown = this.d.heat.shownCandles(), c: CandleRow | undefined = hov !== undefined ? shown.find(r => hov >= r[0] && hov < r[0] + tf) : shown[shown.length - 1];
    const venues = new Set(s.markets.filter(m => !s.disabledVenues.includes(m.venue ?? '')).map(m => m.venue)).size;
    // What the status line shows is Chart Settings' (item 8): the title, the venues, each of O H L C, the change, the volume.
    const st = prefs().chart.status, kids: (Node | string)[] = [];
    this.#legend.classList.toggle('no-values', !st.values);
    this.#legendRows.hidden = !st.legend;
    // TradingView's header (item 7): badge, symbol, timeframe, the venues small, a live dot; then the values on the same line.
    if (st.title) kids.push(h('span', 'ai-hd-sym', coinBadge(this.#coin, 16), h('strong', '', pairName(this.#coin)), h('span', 'ai-hd-tf', tfLabel(s.timeframe)), st.venues ? h('span', 'ai-hd-ven', `${venues} venues`) : null, h('i', `ai-hd-dot${s.replay ? ' replay' : ''}`)));
    if (c) {
      const cls = c[4] >= c[1] ? 'up' : 'down', f = (x: number): string => fmtPrice(x);
      if (st.ohlc.o) kids.push(h('span', 'muted', 'O'), h('span', cls, f(c[1])));
      if (st.ohlc.h) kids.push(h('span', 'muted', 'H'), h('span', cls, f(c[2])));
      if (st.ohlc.l) kids.push(h('span', 'muted', 'L'), h('span', cls, f(c[3])));
      if (st.ohlc.c) kids.push(h('span', 'muted', 'C'), h('span', cls, f(c[4])));
      if (st.change) { const dec = fmtPrice(c[4]).split('.')[1]?.length ?? 0, dv = c[4] - c[1]; kids.push(h('span', cls, `${dv >= 0 ? '+' : '−'}${Math.abs(dv).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })} (${pct(c[1] > 0 ? c[4] / c[1] - 1 : 0)})`)); }
      if (st.volume) kids.push(h('span', 'muted', 'Vol'), h('span', '', usd(c[5])));
    }
    this.#legendTitle.replaceChildren(...kids);
    this.#legendValuesNow();
  }

  // ---- the legend (phase 4): every layer and study on the chart, with its values, eye, settings, remove and more -------------------

  /** The rows the legend lists: layers on the chart (and those hidden with the eye), then the studies drawn on the chart. */
  #legendEntries(): { key: string; name: string; hidden: boolean; layer?: Indicator; study?: ScriptRecord }[] {
    const s = this.d.store.state, records = this.d.script.records, hiddenLayers = prefs().hiddenLayers;
    const out: { key: string; name: string; hidden: boolean; layer?: Indicator; study?: ScriptRecord }[] = [];
    const stale = hiddenLayers.filter(id => { const ind = INDICATORS.find(i => i.id === id); return !ind || isOn(ind, s, records); });
    if (stale.length) queueMicrotask(() => setPrefs({ hiddenLayers: prefs().hiddenLayers.filter(id => !stale.includes(id)) }));
    for (const ind of INDICATORS) {
      if (!ind.onChart) continue;
      const on = isOn(ind, s, records), hidden = !on && hiddenLayers.includes(ind.id);
      if (on || hidden) out.push({ key: `l:${ind.id}`, name: ind.name, hidden, layer: ind });
    }
    if (s.show.script) for (const r of records) {
      const d = studyOf(r); if (!d || !r.on || r.place !== 'map') continue;
      out.push({ key: `s:${r.id}`, name: studyTitle(d, r), hidden: r.hidden === true, study: r });
    }
    return out;
  }

  /** The pane studies' count when the Scripts pane was last sized: a study added or removed sizes it again (about 130 px a study). */
  #paneRows = -1;
  #fitStudyPanes(): void {
    const n = this.d.script.records.filter(r => r.on && r.place === 'pane').length;
    // A phone has no room for the desktop's stack: the studies' pane sits under the chart, sized by how many studies it holds (polish.css).
    if (isPhone()) { document.documentElement.style.setProperty('--ali-study-panes', String(n)); return; }
    if (n === this.#paneRows) return;
    const first = this.#paneRows < 0; this.#paneRows = n;
    if (first || !n) return;
    requestAnimationFrame(() => this.d.paneHeight('script', Math.min(34 + n * 130, Math.round(this.d.main.clientHeight * 0.5))));
  }

  #legendKey = '';
  #legendValues = new Map<string, HTMLElement>();
  #renderLegend(): void {
    const entries = this.#legendEntries();
    const key = entries.map(e => `${e.key}:${e.name}:${e.hidden}`).join('|') + `|${isPhone()}|${footprintCells()}`;
    if (key !== this.#legendKey) {
      this.#legendKey = key; this.#legendValues.clear();
      this.#legendRows.replaceChildren(...entries.map(e => {
        const name = h('span', 'ai-lg-name', e.name), val = h('span', 'ai-lg-val');
        this.#legendValues.set(e.key, val);
        const hint = e.layer?.id === 'footprint' && !isPhone() ? h('span', 'ai-lg-hint', `cells: ${FP_CELLS[footprintCells()].short}`) : null;
        const tools = h('span', 'ai-lg-tools',
          ib(e.hidden ? 'eyeOff' : 'eye', e.hidden ? 'Show' : 'Hide', () => this.#legendEye(e), 'ai-lg-btn'),
          ...(e.study || e.layer?.settings || e.layer?.script ? [ib('settings', 'Settings', ev => this.#legendSettings(e, ev.currentTarget as HTMLElement), 'ai-lg-btn')] : []),
          ib('close', 'Remove', () => this.#legendRemove(e), 'ai-lg-btn'),
          ib('more', 'More', ev => this.#legendMenu(e, ev.currentTarget as HTMLElement), 'ai-lg-btn'));
        const row = h('div', `ai-lg-row${e.hidden ? ' hidden' : ''}`, name, val, hint, tools);
        // A phone has no hover: a tap on the name shows the row's buttons.
        name.onclick = () => { if (!isPhone()) { if (e.study || e.layer?.settings) this.#legendSettings(e, name); return; } for (const r of this.#legendRows.children) if (r !== row) r.classList.remove('sel'); row.classList.toggle('sel'); };
        name.ondblclick = () => { if (e.study || e.layer?.settings) this.#legendSettings(e, name); };
        return row;
      }));
    }
    if (!this.#legend.contains(this.#legendTitle)) this.#legend.append(this.#legendTitle, this.#legendRows);
    this.#legendValuesNow();
    this.#renderBadge();
    this.#fitStudyPanes();
  }
  /** The studies' values at the candle under the pointer (or the newest), beside their names. */
  #legendValuesNow(): void {
    if (!this.#legendValues.size) return;
    // In a replay the newest candle is the replay's (a study's value at the live candle would be the future).
    const s = this.d.store.state, lastShown = this.d.heat.shownCandles().at(-1)?.[0] ?? null, lines = this.d.script.mapLegend(s.hover?.t ?? (replaying() ? lastShown : null), Infinity);
    // The built-in layers' live values, as TradingView's legend gives them: the candle's volume, the VWAP, the order flow's lean.
    const hoverT = s.hover?.t ?? null, bar = (() => { const c = this.d.heat.shownCandles(); if (!c.length) return null; if (hoverT === null) return c[c.length - 1]!; let lo = 0, hi = c.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m]![0] <= hoverT) lo = m; else hi = m - 1; } return c[lo]!; })();
    for (const [k, el] of this.#legendValues) {
      if (k.startsWith('s:')) continue;
      const id = k.replace(/^l:/, '');
      const text = id === 'volume' && bar ? `$${usd(bar[5] * bar[4])}` : id === 'vwap' ? (v => v === null ? '' : fmtPrice(v))(this.d.heat.vwapValueAt(hoverT)) : id === 'orderFlow' && this.of.result ? `${this.of.result.bias} ${edgeText(this.of.result.edge)}` : id === 'absorption' && this.d.store.state.absorption.on ? (a => a.count ? `${a.buy} floor · ${a.sell} ceiling${a.largest ? ` · max $${usd(a.largest.usd)}` : ''}` : 'none in view')(this.d.heat.absorptionSummary()) : '';
      const extra: { text: string; title: string } | null = id === 'liquidations' ? liqLegend(this.d.heat.liquidationSummary()) : id === 'bubbles' ? (b => ({ text: b.count ? `max $${usd(b.largest)}` : '', title: 'Trade bubbles are sized against the largest trade in view, on their own scale (apart from the liquidation flames).' }))(this.d.heat.bubbleSummary()) : null;
      el.textContent = extra?.text ?? text;
      el.title = extra?.title ?? '';
      el.style.color = id === 'vwap' ? '#f0b64a' : id === 'orderFlow' && this.of.result ? ({ up: 'var(--ai-up)', down: 'var(--ai-down)', sup: '#7fb9a4', sdown: '#d9928a' } as Record<string, string>)[biasCls(this.of.result.bias)] ?? '' : '';
    }
    for (const [k, el] of this.#legendValues) {
      if (!k.startsWith('s:')) continue;
      const l = lines.find(x => x.id === k.slice(2));
      el.textContent = l && l.tone !== 'muted' ? l.text : '';
      el.style.color = l?.tone === 'error' ? 'var(--ai-down)' : l?.color || '';
    }
  }
  #legendEye(e: { layer?: Indicator; study?: ScriptRecord; hidden: boolean }): void {
    if (e.study) { this.d.script.toggleHidden(e.study.id); this.#renderLegend(); return; }
    if (!e.layer) return;
    const list = prefs().hiddenLayers;
    if (e.hidden) { setPrefs({ hiddenLayers: list.filter(x => x !== e.layer!.id) }); setIndicator(e.layer, this.d.store, this.d.script, true); }
    // Off first, then marked hidden: marked while still on, the legend took the mark for a stale one and dropped it, and the layer left the
    // legend as if removed (TradingView keeps a hidden indicator listed, greyed, with its eye to bring it back).
    else { setIndicator(e.layer, this.d.store, this.d.script, false); setPrefs({ hiddenLayers: [...prefs().hiddenLayers.filter(x => x !== e.layer!.id), e.layer.id] }); }
    this.#renderLegend();
  }
  #legendRemove(e: { layer?: Indicator; study?: ScriptRecord }): void {
    if (e.study) { this.#removeStudy(e.study.id); return; }
    if (!e.layer) return;
    setPrefs({ hiddenLayers: prefs().hiddenLayers.filter(x => x !== e.layer!.id) });
    setIndicator(e.layer, this.d.store, this.d.script, false);
    this.#renderLegend();
  }
  #removeStudy(id: string): void {
    const { script } = this.d, r = script.records.find(x => x.id === id);
    if (!r) return;
    script.setRecords(script.records.filter(x => x.id !== id));
    this.#renderLegend();
    toast(`${r.name} removed`);
  }
  #legendSettings(e: { layer?: Indicator; study?: ScriptRecord }, anchor: HTMLElement): void {
    if (e.study) { this.overlay.close(); openStudySettings(this.d.script, e.study.id); return; }
    if (e.layer) this.#settings(e.layer, anchor);
  }
  #legendMenu(e: { name: string; layer?: Indicator; study?: ScriptRecord; hidden: boolean }, anchor: HTMLElement): void {
    this.overlay.pop(anchor, (card, close) => {
      const item = (ic: IconName, label: string, run: () => void): HTMLElement => btn('ai-menu-row', label, () => { close(); run(); }, icon(ic), h('span', '', label));
      card.append(h('div', 'ai-pop-title', e.name));
      if (e.study || e.layer?.settings || e.layer?.script) card.append(item('settings', 'Settings…', () => this.#legendSettings(e, anchor)));
      card.append(item(e.hidden ? 'eye' : 'eyeOff', e.hidden ? 'Show' : 'Hide', () => this.#legendEye(e)));
      if (e.study) {
        const r = e.study, d = studyOf(r)!;
        card.append(item('copy', 'Duplicate', () => {
          const { script } = this.d;
          if (!canAddStudy(script.records)) { toast('Up to 20 scripts and studies at once: remove one first.'); return; }
          script.setRecords([...script.records, newStudy(d, script.records, r.options)]); this.#renderLegend();
        }));
        card.append(item('layouts', r.place === 'map' ? 'Move to a pane below' : 'Move onto the chart', () => {
          this.d.script.setRecords(this.d.script.records.map(x => x.id === r.id ? { ...x, place: x.place === 'map' ? 'pane' : 'map', height: x.place === 'map' ? 120 : x.height } : x)); this.#renderLegend();
        }));
      }
      card.append(item('trash', 'Remove', () => this.#legendRemove(e)), item('indicators', 'All indicators…', () => this.openIndicators()));
    }, isPhone() ? 'below' : 'right', 'menu');
  }

  #settings(ind: Indicator, anchor: HTMLElement): void {
    if (ind.script) { this.d.script.openScript(ind.script, anchor); return; }
    if (ind.id === 'heatmap') { this.openHeatSettings(); return; }
    if (ind.id === 'liqLevels') { this.overlay.close(); liqSettings(this.#layerDeps); return; }
    if (ind.id === 'footprint') { this.overlay.close(); footprintSettings(this.#layerDeps); return; }
    if (ind.id === 'traded') { this.overlay.close(); vpSettings(this.#layerDeps); return; }
    if (ind.id === 'absorption') { this.overlay.close(); absSettings({ ...this.#layerDeps, threshold: () => this.d.heat.absorptionThresholdText() }); return; }
    if (ind.id === 'orderFlow') { this.overlay.close(); ofSettings(() => { this.of.run(); this.#renderOf(); this.d.heat.invalidate(); }); return; }
    if (ind.id === 'hlWallets') { this.overlay.close(); hlwSettings({ invalidate: () => this.d.heat.invalidate(), feed: this.hlw, chartPrice: () => this.#lastClose() }); return; }
    if (ind.settings) this.d.toolbar.openFeatureSettings(ind.settings, anchor);
  }

  // ---- layer settings (phase 4: dialogs with presets, ali/layer-settings.ts) -----------------------------------------------------

  get #layerDeps(): LayerDeps { return { store: this.d.store, invalidate: () => this.d.heat.invalidate(), openVenues: () => this.d.toolbar.openVenues() }; }
  /** Switch an indicator on or off by its id. */
  setLayer(id: string, on: boolean): void { const ind = INDICATORS.find(i => i.id === id); if (ind) setIndicator(ind, this.d.store, this.d.script, on); }
  /** An indicator's settings by its id (the legend's gear, the indicators dialog's gear). */
  openSettingsOf(id: string): void { const ind = INDICATORS.find(i => i.id === id); if (ind) this.#settings(ind, this.#legend); }
  openHeatSettings(): void { this.overlay.close(); heatSettings(this.#layerDeps); }

  // ---- sheets ----------------------------------------------------------------------------------------------------------------

  openTimeframes(anchor: HTMLElement): void {
    let editing = false;
    const build = (card: HTMLElement, close: () => void): void => {
      const tf = this.d.store.state.timeframe;
      const pick = (x: string): void => {
        if (editing) { this.#favs = this.#favs.includes(x) ? this.#favs.filter(f => f !== x) : [...this.#favs, x].sort((a, b) => (TIMEFRAMES[a] ?? 0) - (TIMEFRAMES[b] ?? 0)); writeList(FAV_KEY, this.#favs); this.#renderChips(); this.#renderTopTfs(); card.replaceChildren(); build(card, close); return; }
        close(); this.d.store.set({ timeframe: x });
      };
      const item = (x: string, cls = 'ai-tfs-item'): HTMLButtonElement => { const b = btn(`${cls}${x === tf ? ' on' : ''}${this.#favs.includes(x) ? ' fav' : ''}`, tfLabel(x), () => pick(x)); b.textContent = tfLabel(x); return b; };
      const star = btn(`ai-tfs-star${editing ? ' on' : ''}`, editing ? 'Done' : 'Edit favourites', () => { editing = !editing; card.replaceChildren(); build(card, close); }, icon(editing ? 'star' : 'starLine'));
      card.append(h('div', 'ai-tfs-favs', star, ...this.#favs.map(x => item(x, 'ai-tfs-fav'))));
      if (editing) card.append(h('div', 'ai-tfs-hint', 'Tap a timeframe to add it to the chips or take it off.'));
      for (const group of TF_GROUPS) card.append(h('div', 'ai-tfs-grid', ...group.map(x => item(x))));
    };
    this.overlay.pop(anchor, build, isPhone() ? 'above' : 'below', 'tfs');
  }

  openIndicators(): void {
    this.overlay.close();
    openIndicatorsDialog({ store: this.d.store, script: this.d.script, changed: () => this.#renderLegend(), settings: e => this.#legendSettings(e, isPhone() ? this.#tabs : this.#top) });
  }

  openSymbols(): void {
    this.overlay.sheet('Symbols', (body, close) => {
      const search = h('input', 'ai-search'); search.placeholder = 'Search: XAU, NAS100, BTC…'; search.type = 'search';
      const list = h('div', 'ai-sym-list');
      let all: string[] = [];
      const row = (coin: string): HTMLElement => {
        const tk = this.tickers.of(coin), inList = this.#watch.includes(coin);
        const star = ib(inList ? 'star' : 'starLine', inList ? 'Take off the watchlist' : 'Add to the watchlist', e => { e.stopPropagation(); this.#toggleWatch(coin); render(); }, `ai-icon-btn ai-sym-star${inList ? ' on' : ''}`);
        const r = btn(`ai-sym${coin === this.#coin ? ' on' : ''}`, pairName(coin), () => { close(); this.#switchTo(coin); }, coinBadge(coin, 32),
          h('span', 'ai-sym-text', h('strong', '', pairName(coin)), h('small', '', NAMES[coin] ?? 'Perpetual')),
          h('span', 'ai-sym-px', h('strong', '', tk ? fmtPrice(tk.last) : '—'), h('small', tk ? (tk.change >= 0 ? 'up' : 'down') : 'muted', tk ? pct(tk.change) : '')), star);
        return r;
      };
      const render = (): void => {
        const q = search.value.trim().toUpperCase();
        const shown = q ? [...new Set([...this.#watch, ...all])].filter(c => c.includes(q) || (NAMES[c] ?? '').toUpperCase().includes(q)).slice(0, 60) : this.#watch;
        list.replaceChildren(h('div', 'ai-sym-head', q ? 'Results' : 'Watchlist'), ...shown.map(row));
        if (!q) list.append(h('div', 'ai-sym-head', 'All markets'), ...all.filter(c => !this.#watch.includes(c)).slice(0, 40).map(row));
      };
      search.oninput = render;
      body.append(search, list);
      render();
      void loadCatalogue().then(cat => { all = [...new Set([...DEFAULT_WATCH, ...cat.coins.map(c => c.coin)])]; render(); });
      const off = this.tickers.subscribe(() => { if (list.isConnected) render(); else off(); });
      if (!isPhone()) search.focus();
    }, { tall: true });
  }

  #toggleWatch(coin: string): void {
    this.#watch = this.#watch.includes(coin) ? this.#watch.filter(c => c !== coin) : [...this.#watch, coin];
    writeList(WATCH_KEY, this.#watch); this.#renderWatch();
  }

  #renderWatch(): void {
    const inList = this.#watch.includes(this.#coin);
    this.#bookmark.replaceChildren(icon(inList ? 'bookmarkOn' : 'bookmark'));
    this.#bookmark.classList.toggle('on', inList);
    const s = this.d.store.state;
    this.#right.querySelector('.ai-rs-watch')?.classList.toggle('on', this.#watchOpen);
    this.#right.querySelector('.ai-rs-book')?.classList.toggle('on', s.show.book);
    this.#right.querySelector('.ai-rs-cvd')?.classList.toggle('on', s.show.cvd);
    if (isPhone() || this.#watchPanel.hidden) return;
    this.#watchRows.replaceChildren(...this.#watch.map(coin => {
      const tk = this.tickers.of(coin);
      return btn(`ai-wr${coin === this.#coin ? ' on' : ''}`, pairName(coin), () => this.#switchTo(coin), h('span', 'ai-wr-sym', coinBadge(coin, 18), h('strong', '', coin)),
        h('span', 'ai-wr-px', tk ? fmtPrice(tk.last) : '—'), h('span', `ai-wr-ch ${tk ? (tk.change >= 0 ? 'up' : 'down') : 'muted'}`, tk ? pct(tk.change) : ''));
    }));
    const tk = this.tickers.of(this.#coin);
    this.#watchInfo.replaceChildren(h('div', 'ai-wi-title', coinBadge(this.#coin, 26), h('span', '', h('strong', '', pairName(this.#coin)), h('small', '', NAMES[this.#coin] ?? 'Perpetual'))),
      h('div', 'ai-wi-px', h('strong', '', this.#topPrice.textContent ?? ''), h('span', tk ? (tk.change >= 0 ? 'up' : 'down') : 'muted', tk ? pct(tk.change) : '')),
      ...(tk ? [h('div', 'ai-kv', h('span', 'muted', '24h high'), h('span', '', fmtPrice(tk.high24h))), h('div', 'ai-kv', h('span', 'muted', '24h low'), h('span', '', fmtPrice(tk.low24h))), h('div', 'ai-kv', h('span', 'muted', '24h volume'), h('span', '', `$${usd(tk.volumeUsd)}`))] : []));
  }

  #alertsDeps(): AlertsDeps {
    return {
      store: this.d.store, draw: this.d.draw, coin: () => pairName(this.#coin), invalidate: () => this.d.heat.invalidate(),
      openSound: () => { this.overlay.close(); this.d.toolbar.openFeatureSettings('sound', isPhone() ? this.#tabs : this.#top); },
      openDrawingSettings: id => this.openDrawingSettings(id), openChartSettings: () => this.openChartSettings(),
    };
  }
  /** Order Flow Analysis: runs and shows while on. */
  #syncOf(): void {
    const p = prefs().of, on = p.on;
    if (!on) { window.clearInterval(this.#ofTimer); this.#ofTimer = 0; this.#ofPanel.remove(); this.#syncOfDock(); return; }
    const floats = this.#ofFloats(), host = floats ? this.d.heat.root : this.#ofDock;
    this.#ofPanel.classList.toggle('floating', floats);
    this.#ofPanel.classList.toggle('folded', floats && !isPhone() && p.folded);
    if (!floats) { this.#ofPanel.style.left = this.#ofPanel.style.top = this.#ofPanel.style.maxHeight = ''; }
    if (p.panel && this.#ofPanel.parentElement !== host) host.append(this.#ofPanel);
    if (!p.panel) this.#ofPanel.remove(); else this.#renderOf();
    this.#syncOfDock();
    this.#placeOf();
    const tick = (): void => { this.of.run(); this.#renderOf(); this.d.heat.invalidate(); };
    if (!this.#ofTimer) { this.#ofTimer = window.setInterval(tick, 2000); window.setTimeout(tick, 300); }
  }
  /** Until the candles of the chart's timeframe arrive the chart shows a shimmering skeleton of candles, not an empty black pane. */
  #chartSkel: HTMLElement | null = null;
  #syncChartSkel(): void {
    const want = this.d.store.state.candles.length === 0;
    if (want && !this.#chartSkel) {
      const heights = [38, 52, 47, 60, 66, 58, 71, 64, 55, 62, 48, 41, 50, 57, 45, 39, 44, 53, 61, 49];
      this.#chartSkel = h('div', 'ai-chart-skel', h('div', 'ai-skel-bars', ...heights.map(v => { const i = h('i'); i.style.height = `${v}%`; return i; })), h('span', 'ai-skel-note', 'Loading candles…'));
      this.d.heat.root.append(this.#chartSkel);
    } else if (!want && this.#chartSkel) {
      const el = this.#chartSkel; this.#chartSkel = null; el.classList.add('gone'); window.setTimeout(() => el.remove(), 200);
    }
  }
  /** The dock shows while the panel is in it; the chart is told its width changed. */
  #syncOfDock(): void {
    const shown = !isPhone() && this.#ofPanel.parentElement === this.#ofDock;
    this.#right.querySelector('.ai-rs-of')?.classList.toggle('on', !isPhone() && this.#ofPanel.isConnected);
    (this.#right.querySelector('.ai-rs-of') as HTMLElement | null)?.toggleAttribute('hidden', !prefs().of.on);
    if (this.#ofDock.hidden === !shown) return;
    this.#ofDock.hidden = !shown; window.dispatchEvent(new Event('resize'));
  }
  #toggleOfPanel(on = !prefs().of.panel): void { setPrefs({ of: { ...prefs().of, panel: on } }); }
  /** Whether the panel floats over the chart: always on a phone (a small card), on a desktop unless docked. */
  #ofFloats(): boolean { return isPhone() || prefs().of.place !== 'dock'; }
  #ofDragged = false;
  /**
   * The floating panel is a block over the chart that is dragged by its head (on a phone by the whole card; a tap still opens the sheet):
   * anywhere inside the chart, kept there (desktop and phone apart), and brought back inside when the window shrinks.
   */
  #bindOfDrag(): void {
    const panel = this.#ofPanel;
    for (const t of ['touchstart', 'wheel'] as const) panel.addEventListener(t, e => e.stopPropagation(), { passive: true });
    panel.addEventListener('pointerdown', e => {
      e.stopPropagation();
      if (!panel.classList.contains('floating') || e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (!isPhone() && (!target.closest('.ai-of-head') || target.closest('button'))) return;
      const host = panel.parentElement; if (!host) return;
      const x0 = e.clientX, y0 = e.clientY, l0 = panel.offsetLeft, t0 = panel.offsetTop;
      let moving = false;
      const move = (m: PointerEvent): void => {
        const dx = m.clientX - x0, dy = m.clientY - y0;
        if (!moving && Math.hypot(dx, dy) < 5) return;
        if (!moving) { moving = true; panel.classList.add('dragging'); try { panel.setPointerCapture(e.pointerId); } catch { /* fine without */ } }
        const p = this.#clampOf(l0 + dx, t0 + dy); panel.style.left = `${p.x}px`; panel.style.top = `${p.y}px`;
      };
      const up = (): void => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        if (!moving) return;
        panel.classList.remove('dragging'); this.#ofDragged = true; window.setTimeout(() => { this.#ofDragged = false; }, 0);
        const pos = { x: panel.offsetLeft, y: panel.offsetTop };
        setPrefs({ of: { ...prefs().of, ...(isPhone() ? { posPhone: pos } : { pos }) } });
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  /** A floating panel's place kept inside the chart: its head always within reach. */
  #clampOf(x: number, y: number): { x: number; y: number } {
    const host = this.#ofPanel.parentElement, W = host?.clientWidth ?? 0, H = host?.clientHeight ?? 0, w = this.#ofPanel.offsetWidth, hh = Math.min(this.#ofPanel.offsetHeight, 60);
    return { x: Math.round(Math.max(4, Math.min(W - w - 4, x))), y: Math.round(Math.max(4, Math.min(H - hh - 4, y))) };
  }
  /** Places the floating panel: where it was left, else at the chart's top right beside the price axis (a phone: top left, as before). */
  #placeOf(): void {
    const panel = this.#ofPanel;
    if (!panel.classList.contains('floating') || !panel.isConnected || panel.classList.contains('dragging')) return;
    const host = panel.parentElement!, saved = isPhone() ? prefs().of.posPhone : prefs().of.pos;
    // A desktop's first place: the chart's left, under the legend, so the live candles and the levels' tags at the right stay clear.
    const lg = this.#legend.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const def = isPhone() ? { x: 8, y: 44 } : { x: Math.max(10, lg.left - hr.left), y: Math.max(44, Math.round(lg.bottom - hr.top) + 10) };
    const p = this.#clampOf((saved ?? def).x, (saved ?? def).y);
    panel.style.left = `${p.x}px`; panel.style.top = `${p.y}px`;
    // Never taller than the chart below it.
    panel.style.maxHeight = isPhone() ? '' : `${Math.max(120, host.clientHeight - p.y - 64)}px`;
  }
  #renderOf(): void {
    this.#legendValuesNow();
    if (!this.#ofPanel.isConnected) return;
    const compact = isPhone() || this.#ofPanel.classList.contains('folded');
    renderOfPanel(this.#ofPanel, this.of.result, compact);
    const head = this.#ofPanel.querySelector('.ai-of-head');
    if (!isPhone() && head) {
      const floats = this.#ofPanel.classList.contains('floating'), folded = this.#ofPanel.classList.contains('folded');
      if (floats) { const grip = h('span', 'ai-of-grip'); grip.title = 'Drag to move'; head.prepend(grip); }
      const fold = ib('chevron', folded ? 'Show the details' : 'Fold to the summary', () => {}, `ai-icon-btn ai-of-foldbtn${folded ? ' folded' : ''}`);
      const dock = ib('layouts', floats ? 'Dock beside the chart' : 'Float over the chart', () => {}, 'ai-icon-btn ai-of-dockbtn');
      head.append(h('span', 'ai-of-btns', ...(floats ? [fold] : []), dock, ib('close', 'Hide the panel (the levels stay)', () => {}, 'ai-of-x')));
    }
    if (this.#ofPanel.classList.contains('floating')) this.#placeOf();
  }
  #openOfSheet(): void {
    this.overlay.sheet('Order flow analysis', body => {
      const box = h('div', 'ai-of-panel in-sheet'); body.append(box);
      const draw = (): void => renderOfPanel(box, this.of.result, false); draw();
      const t = window.setInterval(() => { if (!box.isConnected) { window.clearInterval(t); return; } draw(); }, 2000);
    }, { tall: true });
  }
  /** Puts the Liquidity pill at the top right of the plot (left of the price axis and the columns beside it). */
  #placeLqPill(): void {
    const el = this.lqPill.el, root = this.d.heat.root, right = Math.max(8, root.clientWidth - (this.d.heat.plotLeft + this.d.heat.plotW) + 8);
    const v = `${Math.round(right)}px`; if (el.style.right !== v) el.style.right = v;
  }
  /** What a Liquidity layer stands on, for its row in the panel. */
  #lqCoverage(l: LqLayer): string {
    const price = this.#lastClose(), coin = currentCoin().coin;
    if (l === 'book') return 'Every venue\'s resting book';
    const now = lqNow(l, this.lq, this.hlw, price);
    const age = now ? Math.round((Date.now() - now.updated) / 60_000) : 0, fresh = now ? (age ? ` · ${age} min ago` : ' · live') : '';
    if (l === 'liq') {
      const parts = [coin === 'BTC' && prefs().lq.stripe ? 'HyperTracker stripe (every position)' : '', now ? `${now.source.split(' · ')[0]}: ${now.detail}${fresh}` : '', prefs().lq.estimate ? 'estimate before' : ''].filter(Boolean);
      return parts.join(' + ');
    }
    return now ? `${now.source} · ${now.detail}${fresh}` : 'No data: the recorder is not running';
  }
  #lastClose(): number { const c = this.d.store.state.candles; return c[c.length - 1]?.[4] ?? 0; }
  /** Bar replay (item 11): what is held, honest starts, then the original replay clock. */
  openReplay(): void { if (this.d.toolbar.goTo) this.replay.arm(); else toast('Replay is not ready yet: the chart is still loading.'); }
  /** The replay's "Select date" window: what is held, honest starts, a typed moment. */
  openReplayDate(): void { const host = this.d.toolbar.goTo; if (host) openReplayDialog({ ...host, replay: t => this.replay.startAt(t) }, this.d.store); }
  /** The alert manager (item 12). */
  openAlerts(): void { openAlertsManager(this.#alertsDeps()); }
  /** The chart's right-click menu: alerts at the price or on the drawing under the pointer. */
  #chartMenu(e: MouseEvent, touchPrice: number | null = null): void {
    const plot = this.d.heat.overlay.getBoundingClientRect();
    if (e.clientX < plot.left || e.clientY < plot.top || e.clientY > plot.bottom - 24) return;
    e.preventDefault();
    const hv = this.d.store.state.hover, price = touchPrice ?? (hv?.source === 'heat' ? hv.price : null);
    const hit = this.d.draw.hover?.id ?? null, drawing = hit ? this.d.draw.get(hit) : null;
    openChartMenu(this.#alertsDeps(), new DOMRect(e.clientX, e.clientY, 0, 0), price, drawing, {
      hline: p => { this.d.draw.addLevel(p, false); this.d.heat.invalidate(); },
      removeAll: () => { this.d.draw.removeAll(); this.d.heat.invalidate(); toast('Drawings removed (Ctrl+Z to undo)', { ms: 2200 }); },
    });
  }


  openMore(): void {
    this.overlay.sheet('More', (body, close) => {
      const row = (ic: IconName, label: string, run: () => void, note = ''): HTMLElement => btn('ai-menu-row', label, () => { close(); run(); }, icon(ic), h('span', '', label), ...(note ? [h('small', '', note)] : []));
      const sec = (title: string, ...rows: HTMLElement[]): HTMLElement => h('section', 'ai-more-sec', h('div', 'ai-sym-head', title), ...rows);
      body.append(
        sec('View', row('candles', 'Chart', () => this.#view('map')), row('book', 'Order book', () => this.#view('book')), row('tape', 'Tape', () => this.#view('candle')), row('flow', 'Taker flow', () => this.#view('flow')), row('liq', 'Liquidation levels', () => this.#view('liq'))),
        sec('Layout', ...this.#saveRows(close)),
        sec('App', row('venues', 'Venues…', () => this.d.toolbar.openVenues()), row('theme', 'Theme…', () => this.d.toolbar.openThemesMenu(this.#tabs)), row('settings', 'Chart settings…', () => this.openChartSettings()), row('settings', 'All settings…', () => this.d.toolbar.openSheet()), row('info', 'Guide', () => showGuide()), row('info', `About ${APP_NAME}`, () => this.openAbout())));
    }, { tall: true });
  }

  openAbout(): void {
    this.overlay.sheet(`About ${APP_NAME}`, body => {
      body.append(h('div', 'ai-about',
        h('div', 'ai-logo big', h('span', 'ai-logo-mark'), h('span', '', APP_NAME)),
        h('p', '', 'Order book heatmap, volume footprint, liquidations and drawing tools for gold, the Nasdaq 100, the euro and crypto, read live from the exchanges\' public feeds (OKX, Bitget, Hyperliquid, Deribit, Binance, Bybit).'),
        h('p', 'ai-note', 'Built on LiquidityMapperFast by Karl (MIT licence). The chart engine, the data plane and the heatmap are that project\'s; the frame, the theme, the indicators list, the timeframes and the gold, Nasdaq and euro markets are this fork\'s.'),
        h('pre', 'ai-license', 'MIT License\n\nCopyright (c) 2026 Karl\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.')));
    });
  }

  // ---- save, export, import ----------------------------------------------------------------------------------------------------

  #savedAt(): number { try { const v: unknown = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null'); return v && typeof v === 'object' && typeof (v as { savedAt?: unknown }).savedAt === 'number' ? (v as { savedAt: number }).savedAt : 0; } catch { return 0; } }
  /** Everything the page keeps (settings, indicators, drawings, layouts, scripts, themes) as one backup, kept in this browser. */
  save(): void {
    const now = Date.now(), text = backupFile(collectItems(localStorage), now);
    try { localStorage.setItem(SAVE_KEY, text); } catch { toast('Could not save: the browser\'s storage is full.'); return; }
    toast(`Saved · ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Export it to carry it to another device.`, { ms: 3500, action: { label: 'Export', run: () => this.exportFile() } });
  }
  revert(): void {
    const text = localStorage.getItem(SAVE_KEY);
    if (!text) { toast('Nothing saved yet: press Save first.'); return; }
    if (queueRestore(sessionStorage, text)) location.reload();
  }
  exportFile(): void {
    const now = Date.now(), text = localStorage.getItem(SAVE_KEY) ?? backupFile(collectItems(localStorage), now);
    const a = document.createElement('a'), d = new Date(now), pad = (n: number): string => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `ali-charts-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    document.body.append(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
  }
  importFile(): void {
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0]; if (!file) return;
      const text = await file.text(), read = readBackup(text);
      if ('error' in read) { toast(read.error === 'other' ? 'That file is a single part (layouts, themes or scripts): open it from its own panel.' : 'That file is not an Ali Charts save.'); return; }
      try { localStorage.setItem(SAVE_KEY, text); } catch { /* the restore below still runs */ }
      if (queueRestore(sessionStorage, text)) location.reload();
    };
    input.click();
  }
}

/**
 * The executed liquidations' legend value: the largest in view (the top of the flames' own size scale) and the honesty note (approved
 * 2026-11-21): Binance publishes only its largest liquidation per symbol each second, so its flames are a sample; Hyperliquid, Bybit, OKX and
 * Deribit report every one.
 */
function liqLegend(s: { count: number; largest: number; sampled: boolean; venues: string[] }): { text: string; title: string } {
  const title = 'Flames are sized against the largest liquidation in view, on their own scale (apart from the trade bubbles). Binance publishes only the largest liquidation per symbol each second, so its flames are a sample; Hyperliquid, Bybit, OKX and Deribit report every one.';
  if (!s.count) return { text: 'none in view', title };
  return { text: `${s.count} · max $${usd(s.largest)}${s.sampled ? ' · Binance sampled' : ''}`, title };
}
