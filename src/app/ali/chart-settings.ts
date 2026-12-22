import type { Store } from '../store.ts';
import { paletteOf } from '../theme.ts';
import type { CandleColors, CandlePart } from '../candle-colours.ts';
import { prefs, setPrefs, CHART_DEFAULTS, type ChartLook } from './prefs.ts';
import { btn, checkRow, checkbox, colorSwatch, dialog, h, lineStylePick, note, parseColor, row, section, widthPick } from './ui.ts';

/**
 * Chart Settings (phase 4, item 8), TradingView's tabs: Symbol (candle colours), Status line (what the top-left line shows), Scales (the
 * last price's label and line, the countdown), Canvas (background, grid, crosshair, watermark), and Trading and Alerts, which say where
 * their settings live. Changes show as they are made; Cancel puts back what was there.
 */
export interface ChartSettingsDeps { store: Store; invalidate(): void; openAll(): void }

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export function openChartSettings(d: ChartSettingsDeps, tab = 'symbol'): void {
  const before = { chart: clone(prefs().chart), candles: clone(d.store.state.candleColors) };
  const look = (): ChartLook => prefs().chart;
  const set = (patch: Partial<ChartLook>): void => { setPrefs({ chart: { ...look(), ...patch } }); d.invalidate(); };
  const setStatus = (patch: Partial<ChartLook['status']>): void => set({ status: { ...look().status, ...patch } });
  const pal = (): ReturnType<typeof paletteOf> => paletteOf(d.store.state.theme);

  const symbol = (body: HTMLElement): void => {
    const cc = d.store.state.candleColors, p = pal();
    const part = (side: 'up' | 'down', k: CandlePart): string => cc[side][k] ?? (side === 'up' ? p.candleUp : p.candleDown);
    const setPart = (side: 'up' | 'down', k: CandlePart, c: string): void => {
      const now = d.store.state.candleColors, hex = parseColor(c).hex;
      const next: CandleColors = { ...now, [side]: { ...now[side], [k]: hex } };
      d.store.set({ candleColors: next }); d.invalidate();
    };
    body.append(section('Candles'));
    for (const [k, label] of [['body', 'Body'], ['border', 'Borders'], ['wick', 'Wick']] as const) {
      body.append(row(label, colorSwatch(part('up', k), c => setPart('up', k, c), { opaque: true, label: `${label} up` }), colorSwatch(part('down', k), c => setPart('down', k, c), { opaque: true, label: `${label} down` })));
    }
    body.append(note('Left: rising candles. Right: falling candles. The price line and its label follow the candle under way.'),
      h('div', 'ai-row', btn('ai-dlg-btn', 'Theme colours', () => { d.store.set({ candleColors: { up: {}, down: {} } }); d.invalidate(); body.replaceChildren(); symbol(body); }, 'Use the theme\'s colours')));
  };

  const status = (body: HTMLElement): void => {
    const st = look().status;
    body.append(section('Symbol'),
      checkbox('Title (symbol and timeframe)', st.title, on => setStatus({ title: on })),
      checkbox('Venue count', st.venues, on => setStatus({ venues: on })),
      section('Values'),
      h('div', 'ai-ohlc-row', ...(['o', 'h', 'l', 'c'] as const).map(k => checkbox(k.toUpperCase(), st.ohlc[k], on => setStatus({ ohlc: { ...look().status.ohlc, [k]: on } })))),
      checkbox('Bar change (price and %)', st.change, on => setStatus({ change: on })),
      checkbox('Volume', st.volume, on => setStatus({ volume: on })),
      section('Indicators'),
      checkbox('Indicator titles (the legend)', st.legend, on => setStatus({ legend: on })),
      checkbox('Indicator values', st.values, on => setStatus({ values: on })));
  };

  const scales = (body: HTMLElement): void => {
    const l = look();
    body.append(section('Price scale'),
      checkbox('Last price label', l.lastLabel, on => set({ lastLabel: on })),
      checkbox('Countdown to bar close', l.countdown, on => set({ countdown: on })),
      checkbox('Last price line', l.priceLine, on => set({ priceLine: on })),
      note('The countdown sits under the last price label, so it shows only with the label.'));
  };

  const canvas = (body: HTMLElement): void => {
    const l = look(), p = pal();
    body.append(section('Chart'),
      row('Background', colorSwatch(l.bg || p.bg, c => set({ bg: c }), { opaque: true, label: 'Background' }), btn('ai-dlg-btn ghost', 'Theme', () => { set({ bg: '' }); body.replaceChildren(); canvas(body); }, 'Theme')),
      checkRow('Vert grid lines', l.gridV, on => set({ gridV: on })),
      checkRow('Horz grid lines', l.gridH, on => set({ gridH: on }), colorSwatch(l.gridColor || p.line, c => set({ gridColor: c }), { label: 'Grid colour' })),
      row('Crosshair', colorSwatch(l.crossColor || p.muted, c => set({ crossColor: c }), { label: 'Crosshair colour' }), widthPick(l.crossWidth, w => set({ crossWidth: w }))),
      row('Crosshair style', lineStylePick(l.crossStyle, s => set({ crossStyle: s }))),
      checkRow('Watermark (symbol and timeframe)', l.watermark, on => set({ watermark: on }), colorSwatch(l.watermarkColor, c => set({ watermarkColor: c }), { label: 'Watermark colour' })),
      note('The heatmap draws over the background; a darker background makes faint liquidity easier to see.'));
  };

  const elsewhere = (what: string) => (body: HTMLElement): void => {
    body.append(note(what), h('div', 'ai-row', btn('ai-dlg-btn', 'All settings…', () => d.openAll(), 'All settings…')));
  };

  dialog({
    title: 'Chart settings', tab,
    onCancel: () => { setPrefs({ chart: before.chart }); d.store.set({ candleColors: before.candles }); d.invalidate(); },
    defaults: [{ label: 'Reset chart settings', run: () => { setPrefs({ chart: clone(CHART_DEFAULTS) }); d.store.set({ candleColors: { up: {}, down: {} } }); d.invalidate(); } }],
    tabs: [
      { id: 'symbol', label: 'Symbol', build: symbol },
      { id: 'status', label: 'Status line', build: status },
      { id: 'scales', label: 'Scales', build: scales },
      { id: 'canvas', label: 'Canvas', build: canvas },
      { id: 'trading', label: 'Trading', build: elsewhere('Ali Charts does not place orders. Long and short positions are drawing tools (left toolbar → Projection).') },
      { id: 'alerts', label: 'Alerts', build: elsewhere('Alerts are set from the chart: right-click a price or a drawing, or open Alert in the top bar. Sounds and notifications are in All settings.') },
    ],
  });
}
