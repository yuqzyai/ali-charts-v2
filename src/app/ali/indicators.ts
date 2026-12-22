import type { AppState, Store } from '../store.ts';
import type { ScriptRecord } from '../script/records.ts';
import { STARTER_ID } from '../script/starter.ts';
import { prefs, setPrefs } from './prefs.ts';

/**
 * Ali's shell: every indicator the page can draw, in one list for the Indicators dialog and the chart's legend. Most are the original
 * page's own features (switched by the same settings they always were). The classic technical studies, which can be added more than once,
 * are in studies.ts.
 */
export type Category = 'Order flow' | 'Liquidity' | 'Volume' | 'Trend' | 'Oscillators' | 'Panels';
export const CATEGORIES: readonly Category[] = ['Order flow', 'Liquidity', 'Volume', 'Trend', 'Oscillators', 'Panels'];

export interface Indicator {
  id: string;
  name: string;
  category: Category;
  desc: string;
  /** Drawn on the candles (it gets a line in the chart's legend), or a panel of its own. */
  onChart: boolean;
  /** Desktop only (a column beside the chart). */
  desktopOnly?: boolean;
  /** The script that draws it (a classic study). */
  script?: string;
  /** Which of the toolbar's settings panels its ⋯ opens (`Toolbar.openFeatureSettings`). */
  settings?: string;
}

type Show = keyof AppState['show'];
const show = (s: AppState, key: Show): boolean => s.show[key];

export const INDICATORS: readonly Indicator[] = [
  { id: 'heatmap', name: 'Order Book Heatmap', category: 'Liquidity', onChart: true, settings: 'heat', desc: 'Resting limit orders of every venue added together: as level lines (bids violet, asks rose, walls white) or as a Bookmap-like heatmap, with contrast, threshold and wall persistence.' },
  { id: 'footprint', name: 'Volume Footprint', category: 'Order flow', onChart: true, settings: 'footprint', desc: 'Each candle split by price: sold × bought at every level, cells coloured by delta, imbalances in bold, the point of control boxed, delta and volume under each candle. Zoom in for the numbers.' },
  { id: 'traded', name: 'Volume Profile', category: 'Volume', onChart: true, settings: 'traded', desc: 'Traded volume by price over the visible range, bought and sold, with its point of control (amber) and value area (70 %).' },
  { id: 'profile', name: 'Liquidity Profile', category: 'Liquidity', onChart: true, desc: 'The book as it rests now, by price, at the right edge of the chart.' },
  { id: 'volume', name: 'Volume', category: 'Volume', onChart: true, desc: 'Each candle\'s volume as bars under the candles.' },
  { id: 'vwap', name: 'VWAP', category: 'Trend', onChart: true, settings: 'vwap', desc: 'Volume-weighted average price: session, rolling or anchored to a candle, with its bands.' },
  { id: 'liqLevels', name: 'Liquidity Map', category: 'Liquidity', onChart: true, settings: 'liqLevels', desc: 'Four layers like MarketLens, each alone or together with its own range: Order Book (the resting book), Stop Losses and Take Profits (Hyperliquid trigger orders: every BTC wallet from MarketLens L4, followed wallets elsewhere), Liquidations (open positions\' liquidation prices, the original LiquidityMapper stripe for BTC, optionally a model estimate before the recording). Executed liquidations are the separate Liquidations indicator.' },
  { id: 'hlWallets', name: 'Hyperliquid Wallets', category: 'Liquidity', onChart: true, settings: 'hlWallets', desc: 'Liquidation prices, stop-losses and take-profits of Hyperliquid wallets (gold is xyz:GOLD), profitable wallets or all followed, from Hyperliquid\'s free public data recorded on this machine.' },
  { id: 'orderFlow', name: 'Order Flow Analysis', category: 'Order flow', onChart: true, settings: 'orderFlow', desc: 'A live estimate of order-flow bias with its reasons (CVD, divergence, absorption, book imbalance, pulled orders), every buy- and sell-side cluster on the liquidity map (estimated liquidations, resting book across venues, Hyperliquid wallets) with its size, sources and chance of being reached, plus the likely next target. Estimates, not signals.' },
  { id: 'liquidations', name: 'Liquidations (executed)', category: 'Order flow', onChart: true, settings: 'liquidations', desc: 'Positions forced out, marked with a flame where they happened. Hyperliquid\'s feed is complete; Binance publishes only the largest liquidation per symbol each second, so its marks are a sample. Open liquidation levels are the Liquidity Map\'s Liquidations layer.' },
  { id: 'bubbles', name: 'Large Trades', category: 'Order flow', onChart: true, settings: 'trades', desc: 'Big market orders as bubbles at their price and time.' },
  { id: 'absorption', name: 'Absorption', category: 'Order flow', onChart: true, settings: 'absorption', desc: 'Where heavy market selling or buying met resting orders and the price did not move.' },
  { id: 'tpo', name: 'TPO (Market Profile)', category: 'Volume', onChart: true, settings: 'tpo', desc: 'Time at price: the letters of each period of the session, with its value area.' },
  { id: 'keyLevels', name: 'Key Levels', category: 'Trend', onChart: true, settings: 'keyLevels', desc: 'The previous day\'s, week\'s and month\'s highs, lows and opens.' },
  { id: 'highlight', name: 'Volume Anomalies', category: 'Volume', onChart: true, settings: 'highlights', desc: 'Candles whose volume stands far above their baseline, highlighted.' },
  { id: 'vwapBands', name: 'Rolling VWAP Bands', category: 'Trend', onChart: true, script: STARTER_ID, desc: 'The volume-weighted price over the last candles, with its deviation bands.' },
  { id: 'delta', name: 'Delta & CVD', category: 'Panels', onChart: false, desc: 'Taker buys minus sells per candle, and the cumulative delta, in a panel.' },
  { id: 'oi', name: 'Open Interest', category: 'Panels', onChart: false, desc: 'Open positions over time and how each candle changed them.' },
  { id: 'funding', name: 'Funding', category: 'Panels', onChart: false, desc: 'The perpetuals\' funding and premium.' },
  { id: 'depth', name: 'Book Depth', category: 'Panels', onChart: false, desc: 'Total bid and ask liquidity near the price, over time.' },
  { id: 'ls', name: 'Long / Short Ratio', category: 'Panels', onChart: false, desc: 'The share of accounts net long, as the venues publish it.' },
  { id: 'lt', name: 'Liquidity Tracker', category: 'Panels', onChart: false, desc: 'Liquidity added and pulled near the price.' },
  { id: 'stats', name: 'Bar Statistics', category: 'Panels', onChart: false, desc: 'A table of numbers per candle: volume, delta, CVD and more.' },
  { id: 'cvd', name: 'Taker Flow Column', category: 'Panels', onChart: false, desc: 'What each venue bought and sold at market, in a column left of the chart.' },
  { id: 'book', name: 'Order Book Column', category: 'Panels', onChart: false, desc: 'The ladder of every price level with each venue\'s size, right of the chart.' },
];

const SHOW_KEYS: readonly string[] = ['heatmap', 'footprint', 'traded', 'profile', 'volume', 'bubbles', 'delta', 'oi', 'funding', 'depth', 'ls', 'lt', 'stats', 'cvd', 'book'];

/** Whether an indicator is on (a script: on in the list, with Scripts running). */
export function isOn(ind: Indicator, s: AppState, scripts: readonly ScriptRecord[]): boolean {
  if (ind.script) return s.show.script && scripts.some(r => r.id === ind.script && r.on);
  if (SHOW_KEYS.includes(ind.id)) return show(s, ind.id as Show);
  switch (ind.id) {
    case 'vwap': return s.vwap.on;
    case 'tpo': return s.tpo.on;
    case 'keyLevels': return s.keyLevels.on;
    case 'liquidations': return s.liquidations.on;
    case 'liqLevels': return s.liqLevels.on;
    case 'absorption': return s.absorption.on;
    case 'highlight': return s.highlight.on;
    case 'hlWallets': return prefs().hlw.on;
    case 'orderFlow': return prefs().of.on;
  }
  return false;
}

/** The change that switches an indicator to `on` (scripts excepted: see `setScript`). */
export function patchFor(ind: Indicator, s: AppState, on: boolean): Partial<AppState> {
  if (SHOW_KEYS.includes(ind.id)) return { show: { ...s.show, [ind.id]: on } };
  switch (ind.id) {
    case 'vwap': return { vwap: { ...s.vwap, on } };
    case 'tpo': return { tpo: { ...s.tpo, on } };
    case 'keyLevels': return { keyLevels: { ...s.keyLevels, on } };
    case 'liquidations': return { liquidations: { ...s.liquidations, on } };
    case 'liqLevels': return { liqLevels: { ...s.liqLevels, on } };
    case 'absorption': return { absorption: { ...s.absorption, on } };
    case 'highlight': return { highlight: { ...s.highlight, on } };
  }
  return {};
}

export function setIndicator(ind: Indicator, store: Store, scripts: { records: readonly ScriptRecord[]; setRecords(list: ScriptRecord[]): boolean }, on: boolean): void {
  if (ind.script) {
    const list = scripts.records.map(r => r.id === ind.script ? { ...r, on } : r);
    scripts.setRecords(list);
    if (on && !store.state.show.script) store.set({ show: { ...store.state.show, script: true } });
    return;
  }
  if (ind.id === 'hlWallets' || ind.id === 'orderFlow') {
    if (ind.id === 'hlWallets') setPrefs({ hlw: { ...prefs().hlw, on } }); else setPrefs({ of: { ...prefs().of, on } });
    store.set({}); // the legend and the indicator list redraw from the store
    return;
  }
  store.set(patchFor(ind, store.state, on));
}
