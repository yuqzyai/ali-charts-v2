import type { Store, AppState } from '../store.ts';
import { FOOTPRINT_LOOKS, FP_CELLS, FP_CELL_IDS, type FootprintLook } from './footprint-ali.ts';
import { prefs, setPrefs, footprintLook, footprintCells, vpLook, liqLook, VP_LOOKS, LIQ_LOOKS, LEVERAGES, ABS_DEFAULTS, type VpLook, type LiqLook, type AbsLook } from './prefs.ts';
import { dialog, h, row, section, note, checkRow, checkbox, colorSwatch, select, segmented, slider, numberBox, presetPicker, type PresetChoice } from './ui.ts';

/**
 * The layers' settings (phase 4): footprint, order book heatmap, volume profile and liquidation map, each as a dialog with named presets
 * (one plain line each) and Custom, which shows the numbers. Changes show on the chart as they are made; Cancel puts back what was there.
 */
export interface LayerDeps { store: Store; invalidate(): void; openVenues(): void }

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Snapshot of the prefs and some store fields, put back on Cancel. */
function snapshot(d: LayerDeps, keys: readonly (keyof AppState)[]): () => void {
  const p = clone(prefs()), s = Object.fromEntries(keys.map(k => [k, clone(d.store.state[k])])) as Partial<AppState>;
  return () => { setPrefs(p); if (keys.length) d.store.set(s); d.invalidate(); window.dispatchEvent(new Event('resize')); };
}

// ---- footprint ----------------------------------------------------------------------------------------------------------------------

const FP_CHOICES: readonly PresetChoice<'simple' | 'balanced' | 'detailed'>[] = [
  { id: 'simple', name: 'Simple', text: 'Rows coloured by delta and the point of control. No numbers: easiest to read.' },
  { id: 'balanced', name: 'Balanced', text: 'Sold × bought numbers once zoomed in, imbalances, the POC and a Δ / volume row.' },
  { id: 'detailed', name: 'Detailed', text: 'Every number, shaded by volume, imbalances from 2:1, the ladder outlined, totals.' },
];

export function footprintSettings(d: LayerDeps): void {
  const restore = snapshot(d, ['footprint', 'barStatOptions']);
  const setLook = (patch: Partial<FootprintLook>): void => { const p = prefs().footprint; setPrefs({ footprint: { ...p, custom: { ...p.custom, ...patch } } }); };
  dialog({
    title: 'Volume Footprint', onCancel: restore,
    defaults: [{ label: 'Reset to defaults', run: () => { setPrefs({ footprint: { preset: 'balanced', custom: { ...FOOTPRINT_LOOKS.balanced }, cells: 'bidask' } }); d.store.set({ footprint: { ...d.store.state.footprint, markets: 'all', nakedPoc: false, zones: false } }); } }],
    tabs: [
      { id: 'look', label: 'Look', build: body => {
        const cellsNote = note(FP_CELLS[footprintCells()].text);
        body.append(section('Cells show'),
          segmented(FP_CELL_IDS.map(id => [id, FP_CELLS[id].name] as const), footprintCells(), v => { setPrefs({ footprint: { ...prefs().footprint, cells: v } }); cellsNote.textContent = FP_CELLS[v].text; }, 'ai-fp-cells'),
          cellsNote, section('Style'));
        body.append(presetPicker(FP_CHOICES, prefs().footprint.preset, v => {
          const p = prefs().footprint;
          setPrefs({ footprint: { ...p, preset: v, custom: v === 'custom' && p.preset !== 'custom' ? { ...footprintLook() } : p.custom } });
        }, box => {
          const l = prefs().footprint.custom;
          box.append(
            checkRow('Numbers (sold × bought)', l.numbers, on => setLook({ numbers: on })),
            row('Cell shading', select([['delta', 'By delta'], ['volume', 'By volume']] as const, l.shade, v => setLook({ shade: v }))),
            checkRow('Imbalances', l.imbalance, on => setLook({ imbalance: on }), numberBox(l.ratio, { min: 1.5, max: 6, step: 0.5, width: 64, suffix: ': 1' }, v => setLook({ ratio: v }))),
            checkRow('Point of control box', l.poc, on => setLook({ poc: on })),
            checkRow('Δ / volume row under candles', l.summary, on => setLook({ summary: on })),
            checkRow('Ladder outline', l.outline, on => setLook({ outline: on })),
          );
        }, 'Choose each part yourself.'));
        body.append(note('Numbers show once a row is tall enough to read: zoom in on the price axis. Zoomed out, rows are coloured.'));
      } },
      { id: 'data', label: 'Data', build: body => {
        const fp = (): AppState['footprint'] => d.store.state.footprint;
        body.append(section('Venues'),
          segmented([['all', 'All venues'], ['chart', 'Chart venue only']] as const, fp().markets === 'chart' ? 'chart' : 'all', v => d.store.set({ footprint: { ...fp(), markets: v } })),
          note('All venues: every venue\'s trades added, each moved by its price difference to the chart\'s market so the rows line up.'),
          section('Marks'),
          checkbox('Naked POC lines (until price returns)', fp().nakedPoc, on => d.store.set({ footprint: { ...fp(), nakedPoc: on } })),
          checkbox('Stacked imbalance zones', fp().zones, on => d.store.set({ footprint: { ...fp(), zones: on } })));
      } },
    ],
  });
}

// ---- order book heatmap -------------------------------------------------------------------------------------------------------------

type HeatPreset = 'clean' | 'balanced' | 'full';
const HEAT_PRESETS: Record<HeatPreset, Pick<AppState['heat'], 'style' | 'contrast' | 'threshold' | 'persist' | 'auto'>> = {
  clean: { style: 'dashes', contrast: 50, threshold: 60, persist: true, auto: true },
  balanced: { style: 'dashes', contrast: 50, threshold: 35, persist: true, auto: true },
  full: { style: 'size', contrast: 50, threshold: 6, persist: true, auto: true },
};
const HEAT_CHOICES: readonly PresetChoice<HeatPreset>[] = [
  { id: 'clean', name: 'Clean', text: 'Only the biggest resting orders, as thin lines. The least noise.' },
  { id: 'balanced', name: 'Balanced', text: 'Walls and notable orders as lines, the largest in white.' },
  { id: 'full', name: 'Full book', text: 'The whole book as a colour ramp by size (Bookmap-like).' },
];
const heatPresetOf = (h: AppState['heat']): HeatPreset | 'custom' =>
  (Object.keys(HEAT_PRESETS) as HeatPreset[]).find(k => { const p = HEAT_PRESETS[k]; return p.style === h.style && p.contrast === h.contrast && p.threshold === h.threshold && p.persist === h.persist && p.auto === h.auto; }) ?? 'custom';

export function heatSettings(d: LayerDeps): void {
  const restore = snapshot(d, ['heat', 'show']);
  const heat = (): AppState['heat'] => d.store.state.heat;
  const setHeat = (patch: Partial<AppState['heat']>): void => { d.store.set({ heat: { ...heat(), ...patch } }); d.invalidate(); };
  let chosen = heatPresetOf(heat());
  dialog({
    title: 'Order Book Heatmap', onCancel: restore,
    defaults: [{ label: 'Reset to defaults', run: () => { chosen = 'balanced'; setHeat(HEAT_PRESETS.balanced); } }],
    tabs: [
      { id: 'look', label: 'Look', build: body => {
        body.append(presetPicker(HEAT_CHOICES, chosen, v => { chosen = v; if (v !== 'custom') setHeat(HEAT_PRESETS[v]); }, box => {
          box.append(
            row('Style', segmented([['dashes', 'Levels'], ['size', 'Heatmap'], ['sides', 'Bid / Ask']] as const, heat().style as 'dashes' | 'size' | 'sides', v => setHeat({ style: v }), 'ai-seg-inline')),
            row('Threshold', slider(0, 90, heat().threshold, v => `${v}%`, v => setHeat({ threshold: v }))),
            checkRow('Auto contrast', heat().auto, on => setHeat({ auto: on })),
            row('Contrast', slider(-100, 100, heat().contrast, v => v === 50 ? 'auto' : String(v), v => setHeat({ contrast: v }))),
            checkRow('Wall persistence', heat().persist, on => setHeat({ persist: on })),
            note('Threshold hides orders smaller than that share of the colour range. Persistence keeps a level drawn over short gaps in the book.'));
        }, 'Style, threshold, contrast and persistence by hand.'));
      } },
      { id: 'venues', label: 'Venues', build: body => {
        body.append(note('Every venue\'s book is added together, price by price. Choose which venues count:'),
          h('div', 'ai-set-actions', Object.assign(h('button', 'ai-wide-btn', 'Choose venues…'), { type: 'button', onclick: () => d.openVenues() })));
      } },
      { id: 'book', label: 'Book strip', build: body => {
        // The column of resting liquidity beside the price axis (item 6): on or off, and how wide.
        const relayout = (): void => { d.invalidate(); window.dispatchEvent(new Event('resize')); };
        body.append(checkbox('Show the book strip beside the price scale', d.store.state.show.profile, on => { d.store.set({ show: { ...d.store.state.show, profile: on } }); relayout(); }),
          row('Width', slider(60, 240, prefs().bookW, v => `${v} px`, v => { setPrefs({ bookW: v }); relayout(); }, 4)),
          note('Each row shows the resting bids and asks at that price across the chosen venues. Wider makes the bars easier to compare; narrower gives the chart more room. Phones keep a fixed width.'));
      } },
    ],
  });
}

// ---- volume profile -----------------------------------------------------------------------------------------------------------------

const VP_CHOICES: readonly PresetChoice<'simple' | 'balanced' | 'detailed'>[] = [
  { id: 'simple', name: 'Simple', text: 'A slim grey profile and the busiest price (POC). Nothing else.' },
  { id: 'balanced', name: 'Balanced', text: 'Bought and sold tones, the 70% value area shaded, POC, VAH and VAL.' },
  { id: 'detailed', name: 'Detailed', text: 'Finer rows and a wider profile, with every line and label.' },
];

export function vpSettings(d: LayerDeps): void {
  const restore = snapshot(d, ['traded']);
  const setShare = (va: number): void => { if (d.store.state.traded.share !== va) d.store.set({ traded: { ...d.store.state.traded, share: va } }); };
  const setLook = (patch: Partial<VpLook>): void => { const p = prefs().vp; setPrefs({ vp: { ...p, custom: { ...p.custom, ...patch } } }); if (patch.va !== undefined) setShare(patch.va); };
  dialog({
    title: 'Volume Profile', onCancel: restore,
    defaults: [{ label: 'Reset to defaults', run: () => { setPrefs({ vp: { preset: 'balanced', custom: { ...VP_LOOKS.balanced } } }); setShare(70); } }],
    tabs: [{ id: 'look', label: 'Look', build: body => {
      body.append(presetPicker(VP_CHOICES, prefs().vp.preset, v => {
        const p = prefs().vp, custom = v === 'custom' && p.preset !== 'custom' ? { ...vpLook() } : p.custom;
        setPrefs({ vp: { preset: v, custom } }); setShare(v === 'custom' ? custom.va : VP_LOOKS[v].va);
      }, box => {
        const l = prefs().vp.custom;
        box.append(
          row('Value area', numberBox(l.va, { min: 30, max: 95, step: 5, width: 64, suffix: '%' }, v => setLook({ va: v }))),
          row('Width', slider(6, 45, Math.round(l.width * 100), v => `${v}%`, v => setLook({ width: v / 100 }))),
          row('Row size', select([['coarse', 'Coarse'], ['normal', 'Normal'], ['fine', 'Fine']] as const, l.rows, v => setLook({ rows: v }))),
          checkRow('Bought / sold in two tones', l.split, on => setLook({ split: on })),
          checkRow('Shade the value area', l.vaShade, on => setLook({ vaShade: on })),
          checkRow('Point of control line', l.pocLine, on => setLook({ pocLine: on })),
          checkRow('VAH / VAL labels', l.labels, on => setLook({ labels: on })));
      }, 'Value area, width, rows and each line by hand.'));
      body.append(note('The profile covers the candles on screen: scroll or zoom and it follows.'));
    } }],
  });
}

// ---- liquidation map ----------------------------------------------------------------------------------------------------------------

const LIQ_CHOICES: readonly PresetChoice<'low' | 'balanced' | 'high'>[] = [
  { id: 'low', name: 'Low leverage', text: 'Most traders at 5–10x: levels sit farther from the price.' },
  { id: 'balanced', name: 'Balanced', text: 'A common mix from 5x to 100x, most at 10–25x.' },
  { id: 'high', name: 'High leverage', text: 'Much at 25–100x: levels cluster close to the price.' },
];

export function liqSettings(d: LayerDeps): void {
  const restore = snapshot(d, []);
  const setLook = (patch: Partial<LiqLook>): void => { const p = prefs().liq; setPrefs({ liq: { ...p, custom: { ...p.custom, ...patch } } }); };
  dialog({
    title: 'Liquidation Map (estimate)', onCancel: restore,
    defaults: [{ label: 'Reset to defaults', run: () => setPrefs({ liq: { preset: 'balanced', custom: clone(LIQ_LOOKS.balanced) } }) }],
    tabs: [
      { id: 'model', label: 'Model', build: body => {
        body.append(presetPicker(LIQ_CHOICES, prefs().liq.preset, v => {
          const p = prefs().liq;
          setPrefs({ liq: { preset: v, custom: v === 'custom' && p.preset !== 'custom' ? clone(liqLook()) : p.custom } });
        }, box => {
          const l = prefs().liq.custom, sum = (): number => prefs().liq.custom.tiers.reduce((a, b) => a + b, 0) || 1;
          box.append(note('Share of new positions opened at each leverage (weights; they are scaled to 100%).'));
          LEVERAGES.forEach((lev, i) => box.append(row(`${lev}x`, slider(0, 100, l.tiers[i] ?? 0, v => `${Math.round(v / (sum() - (prefs().liq.custom.tiers[i] ?? 0) + v || 1) * 100)}%`, v => { const t = [...prefs().liq.custom.tiers]; t[i] = v; setLook({ tiers: t }); }))));
        }, 'Set the share at each leverage yourself.'));
        body.append(note('An estimate, not real positions: each candle\'s new open interest (or a share of its volume where there is none) is taken as positions at its price, split long / short by taker buys, spread over these leverages. A level the price touches is gone.'));
      } },
      { id: 'style', label: 'Style', build: body => {
        const l = liqLook();
        body.append(row('Opacity', slider(20, 100, Math.round(l.opacity * 100), v => `${v}%`, v => setLook({ opacity: v / 100 }))),
          checkRow('What rests now, at the right edge', l.profile, on => setLook({ profile: on })),
          note('Brighter = more estimated liquidations. Right edge: amber shorts above the price, blue longs below.'),
          checkRow('Hyperliquid levels column (BTC)', prefs().liqColumn, on => setPrefs({ liqColumn: on })),
          note('Off by default: a column right of the price axis with Hyperliquid\'s own BTC liquidation levels and its "Liquidations" menu. It needs that feed to load and takes chart width.'));
      } },
    ],
  });
}

// ---- absorption ---------------------------------------------------------------------------------------------------------------------

/** How strict the Absorption indicator is: its presets set the store's detection (`absorption`); Custom shows the numbers. */
const ABS_CHOICES: readonly PresetChoice<'sensitive' | 'balanced' | 'strict' | 'whales'>[] = [
  { id: 'sensitive', name: 'Sensitive', text: 'More marks: anything 5× the usual size absorbed in the last 30 min.' },
  { id: 'balanced', name: 'Balanced', text: 'Clear absorption only: 10× the usual size over the last 30 min.' },
  { id: 'strict', name: 'Strict', text: 'Only the standouts: 20× the usual size over the last hour.' },
  { id: 'whales', name: 'Whales', text: 'A fixed floor: only $1M or more absorbed at one price.' },
];
const ABS_PRESETS = {
  sensitive: { mode: 'auto', k: 5, sdMinutes: 30 }, balanced: { mode: 'auto', k: 10, sdMinutes: 30 },
  strict: { mode: 'auto', k: 20, sdMinutes: 60 }, whales: { mode: 'fixed', fixedUsd: 1_000_000 },
} as const;

export function absSettings(d: LayerDeps & { threshold(): string }): void {
  const restore = snapshot(d, ['absorption']);
  const abs = (): AppState['absorption'] => d.store.state.absorption;
  const setAbs = (patch: Partial<AppState['absorption']>): void => { d.store.set({ absorption: { ...abs(), ...patch } }); d.invalidate(); };
  const setLook = (patch: Partial<AbsLook>): void => { setPrefs({ abs: { ...prefs().abs, ...patch } }); d.invalidate(); };
  dialog({
    title: 'Absorption', onCancel: restore,
    defaults: [{ label: 'Reset to defaults', run: () => { setPrefs({ abs: { ...ABS_DEFAULTS } }); setAbs({ ...ABS_PRESETS.balanced, fixedUsd: 250_000, volume: true }); } }],
    tabs: [
      { id: 'inputs', label: 'Inputs', build: body => {
        const now = h('p', 'ai-note'), say = (): void => { const t = d.threshold(); now.textContent = t ? `Judged now at: ${t}.` : 'The threshold shows once a few minutes of trades are in.'; };
        body.append(note('A mark is where heavy market selling (or buying) met resting orders at one price and the price did not give way: a floor or a ceiling defended.'),
          presetPicker(ABS_CHOICES, prefs().abs.preset, v => { setLook({ preset: v }); if (v !== 'custom') setAbs({ ...ABS_PRESETS[v] }); say(); }, box => {
            const a = abs();
            box.append(
              row('Threshold', segmented([['auto', 'Usual size × k'], ['fixed', 'Fixed size']] as const, a.mode, v => { setAbs({ mode: v }); say(); })),
              row('Sensitivity (k)', slider(1.5, 50, a.k, v => `${v}×`, v => { setAbs({ k: v }); say(); }, 0.5)),
              row('Lookback', numberBox(a.sdMinutes, { min: 1, max: 1440, step: 5, width: 72, suffix: 'min' }, v => { setAbs({ sdMinutes: Math.round(v) }); say(); })),
              row('Min size (fixed)', numberBox(a.fixedUsd, { min: 10_000, max: 1e9, step: 50_000, width: 110, suffix: '$' }, v => { setAbs({ fixedUsd: v }); say(); })),
              note('Usual size × k: a mark needs k times the usual absorbed size of the lookback (per venue). Fixed: one dollar floor for all.'));
          }, 'Sensitivity, lookback and the minimum size by hand.'), now);
        say();
      } },
      { id: 'style', label: 'Style', build: body => {
        const l = prefs().abs;
        body.append(
          row('Floor held (bids absorbed sells)', colorSwatch(l.buy, c => setLook({ buy: c }), { label: 'Floor colour', opaque: true })),
          row('Ceiling held (offers absorbed buys)', colorSwatch(l.sell, c => setLook({ sell: c }), { label: 'Ceiling colour', opaque: true })),
          row('Marker size', slider(60, 180, Math.round(l.size * 100), v => `${v}%`, v => setLook({ size: v / 100 }), 10)),
          checkRow('Size labels ($)', l.labels && abs().volume, on => { setLook({ labels: on }); setAbs({ volume: on }); }),
          note('Rings sit under the price where a floor held and above it where a ceiling held; bigger rings absorbed more. Hover one for its details.'));
      } },
    ],
  });
}
