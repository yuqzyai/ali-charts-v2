import type { DrawController } from '../draw/controller.ts';
import { FIB_DEFAULT_LEVELS, FIBEXT_DEFAULT_LEVELS, POSITION_SHOWS, fibSpecs, positionFigures, positionShow, type Anchor, type DrawExt, type Drawing, type FibLevelSpec, type PositionLabels, type PositionShow } from '../draw/model.ts';
import { drawColorOf, positionDefaults } from '../draw/paint.ts';
import { toolName } from '../draw/bar.ts';
import type { Palette } from '../theme.ts';
import { btn, checkRow, checkbox, colorSwatch, cssColor, dialog, h, ib, lineStylePick, note, numberBox, parseColor, presetPicker, row, section, segmented, select, slider, widthPick, type LineStyle, type PresetChoice } from './ui.ts';

/**
 * A drawing's settings (phase 4, item 5), as TradingView's: Style (colour, width, line style, extends, fill, a Fibonacci's levels), Text,
 * Coordinates (each point's price and time, typed) and Visibility (the timeframes it shows on). Changes show as they are made; Cancel puts
 * the drawing back as it was.
 */
export interface DrawingSettingsDeps { draw: DrawController; palette(): Palette }

/** The account and the risk new positions take, kept from the last ones set (draw/paint.ts reads them). */
const POS_DEFAULTS_KEY = 'ali-pos-defaults-v1';
try { const v = JSON.parse(localStorage.getItem(POS_DEFAULTS_KEY) ?? 'null') as { account?: unknown; riskPct?: unknown } | null; if (v && typeof v.account === 'number' && v.account > 0) positionDefaults.account = v.account; if (v && typeof v.riskPct === 'number' && v.riskPct > 0 && v.riskPct <= 100) positionDefaults.riskPct = v.riskPct; } catch { /* the defaults */ }

const LINE_KINDS = new Set(['level', 'trend', 'vline', 'channel', 'zone', 'fib', 'fibext', 'range', 'note']);
const FILL_KINDS = new Set(['zone', 'channel', 'fib', 'fibext', 'range', 'measure', 'note']);

const pad = (n: number): string => String(n).padStart(2, '0');
/** A time as a datetime-local field writes it, in the page's zone. */
const localInput = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function openDrawingSettings(deps: DrawingSettingsDeps, id: string, tab = 'style'): void {
  const { draw } = deps, first = draw.get(id);
  if (!first) return;
  if (first.kind === 'position' && tab === 'style') tab = 'inputs';
  const original = JSON.parse(JSON.stringify(first)) as Drawing;
  const cur = (): Drawing => draw.get(id) ?? first;
  const set = (patch: Partial<Drawing>): void => draw.update(id, patch);
  const setExt = (patch: Partial<DrawExt>): void => set({ ext: { ...cur().ext, ...patch } });
  const kind = first.kind, isFib = kind === 'fib' || kind === 'fibext';
  let dlg: { rebuild: () => void } | null = null;

  const style = (body: HTMLElement): void => {
    const d = cur();
    if (d.locked) body.append(note('This drawing is locked: unlock it to change it.'), checkbox('Locked', true, on => { set({ locked: on }); dlg?.rebuild(); }));
    if (kind !== 'position' && kind !== 'measure') {
      const lineStyle: LineStyle = d.ext?.dotted ? 'dotted' : d.style.dashed ? 'dashed' : 'solid';
      body.append(row(isFib ? 'Trend line' : kind === 'note' ? 'Border' : 'Line',
        colorSwatch(drawColorOf(d, deps.palette()), c => setExt({ color: c }), { label: 'Line colour' }),
        LINE_KINDS.has(kind) ? widthPick(d.style.width, w => set({ style: { ...cur().style, width: w as 1 | 2 | 3 | 4 } })) : null,
        LINE_KINDS.has(kind) && kind !== 'note' ? lineStylePick(lineStyle, s => { set({ style: { ...cur().style, dashed: s === 'dashed' }, ext: { ...cur().ext, dotted: s === 'dotted' } }); }) : null));
    }
    if (kind === 'measure') body.append(row('Colour (up)', colorSwatch(d.ext?.color ?? '#2962ff', c => setExt({ color: c }), { label: 'Colour' })));
    if (FILL_KINDS.has(kind) && !isFib) {
      const base = parseColor(drawColorOf(d, deps.palette())).hex, a = kind === 'channel' ? 0.07 : kind === 'note' ? 0.2 : 0.13;
      body.append(checkRow('Background', d.ext?.fillOn !== false, on => setExt({ fillOn: on }), colorSwatch(d.ext?.fill ?? cssColor(base, a), c => setExt({ fill: c, fillOn: true }), { label: 'Background colour' })));
    }
    if (kind === 'level') body.append(checkbox('Horizontal ray (from its point to the right)', !d.extendLeft, on => set({ extendLeft: !on })), checkbox('Alert when the price reaches it', d.alert, on => set({ alert: on })));
    if (kind === 'trend' || kind === 'channel') body.append(checkbox('Extend left', d.extendLeft, on => set({ extendLeft: on })), checkbox('Extend right', d.extendRight, on => set({ extendRight: on })));
    if (kind === 'trend') body.append(checkbox('Price labels at the ends', d.ext?.priceLabels === true, on => setExt({ priceLabels: on })));
    if (kind === 'trend' || kind === 'zone' || kind === 'channel') body.append(checkbox(kind === 'zone' ? 'Alert when the price crosses its top or bottom' : 'Alert when the price crosses it', d.alert, on => set({ alert: on })));
    if (kind === 'zone') body.append(checkbox('Extend right', d.extendRight, on => set({ extendRight: on })));
    if (kind === 'note') body.append(checkbox('Leader line to its point', d.leader, on => set({ leader: on })));
    if (kind === 'range' || kind === 'measure') body.append(checkbox('Show the figures (change, %, time)', d.ext?.stats !== false, on => setExt({ stats: on })));
    if (kind === 'position') positionStyle(body);
    if (isFib) fibEditor(body);
  };

  // ---- a long / short position (Ali, 2026-11-21: TradingView's Inputs and Style, in the app's presets) ----
  const RISKS: readonly PresetChoice<'careful' | 'standard' | 'bold'>[] = [
    { id: 'careful', name: 'Careful · 0.5 %', text: 'Half a percent of the account lost if the stop is hit.' },
    { id: 'standard', name: 'Standard · 1 %', text: 'One percent per trade: the usual rule of thumb.' },
    { id: 'bold', name: 'Bold · 2 %', text: 'Two percent: larger swings in the account.' },
  ];
  const RISK_PCT = { careful: 0.5, standard: 1, bold: 2 } as const;
  const LABELS: readonly PresetChoice<Exclude<PositionLabels, 'custom'>>[] = [
    { id: 'detailed', name: 'Detailed', text: 'Price, percent, points and the amount on each side; the quantity in the middle.' },
    { id: 'compact', name: 'Compact', text: 'Price, percent and the amount: shorter pills.' },
    { id: 'minimal', name: 'Minimal', text: 'Only the side and the risk/reward on the entry.' },
  ];
  const remember = (patch: Partial<typeof positionDefaults>): void => { Object.assign(positionDefaults, patch); try { localStorage.setItem(POS_DEFAULTS_KEY, JSON.stringify(positionDefaults)); } catch { /* full */ } };
  const positionInputs = (body: HTMLElement): void => {
    const d = cur(), f = positionFigures(d), acc = d.ext?.account ?? positionDefaults.account, risk = d.ext?.riskPct ?? positionDefaults.riskPct;
    const preset = (Object.keys(RISK_PCT) as (keyof typeof RISK_PCT)[]).find(k => RISK_PCT[k] === risk) ?? 'custom';
    const sum = h('p', 'ai-note ai-pos-sum');
    const say = (): void => {
      const e = cur().ext, a = e?.account ?? positionDefaults.account, r = e?.riskPct ?? positionDefaults.riskPct, fx = positionFigures(cur()), r$ = a * r / 100, q = fx.risk > 0 ? r$ / fx.risk : 0;
      sum.textContent = a > 0 && q > 0 ? `Risks $${r$.toLocaleString('en-US', { maximumFractionDigits: 2 })} of $${a.toLocaleString('en-US')}: a quantity of ${q >= 100 ? Math.round(q).toLocaleString('en-US') : q.toPrecision(3)} between entry and stop; the target wins $${(q * fx.reward).toLocaleString('en-US', { maximumFractionDigits: 2 })} (${Number.isFinite(fx.ratio) ? fx.ratio.toFixed(2) : '–'} R).` : 'Set an account size to see the quantity and the amounts.';
    };
    const setRisk = (v: number): void => { setExt({ riskPct: v }); remember({ riskPct: v }); say(); };
    body.append(section('Account'),
      row('Account size', numberBox(acc, { min: 0, max: 1e11, step: 100, width: 120, suffix: '$' }, v => { setExt({ account: v > 0 ? v : undefined }); if (v > 0) remember({ account: v }); say(); })),
      section('Risk per trade'),
      presetPicker(RISKS, preset, v => { if (v !== 'custom') setRisk(RISK_PCT[v]); }, box => box.append(row('Risk', numberBox(cur().ext?.riskPct ?? positionDefaults.riskPct, { min: 0.01, max: 100, step: 0.25, width: 80, suffix: '%' }, v => setRisk(v)))), 'Any share of the account, to the hundredth of a percent.'),
      sum,
      section('Target'),
      row('Place the target at', segmented([['1', '1 R'], ['1.5', '1.5 R'], ['2', '2 R'], ['3', '3 R']] as const, (['1', '1.5', '2', '3'] as const).find(k => Math.abs(Number(k) - f.ratio) < 0.005) ?? ('' as '1'), v => {
        const x = cur(), [e, st, g] = x.points as [Anchor, Anchor, Anchor], k = Number(v), dir = st.p < e.p ? 1 : -1, p = e.p + dir * k * Math.abs(e.p - st.p);
        if (p > 0) { set({ points: [e, st, { ...g, p }] }); say(); }
      })),
      note('R is the distance from the entry to the stop. The account and the risk you set here are used for your next positions too.'),
      h('div', 'ai-row', btn('ai-dlg-btn', 'Flip long / short', () => { draw.flip(id); dlg?.rebuild(); }, 'Flip long / short')));
    say();
  };
  const positionStyle = (body: HTMLElement): void => {
    const d = cur(), labels = d.ext?.posLabels ?? 'detailed';
    body.append(section('Labels'), presetPicker(LABELS, labels, v => setExt({ posLabels: v, ...(v === 'custom' && !cur().ext?.posShow ? { posShow: { ...positionShow(cur().ext) } } : {}) }), box => {
      const sh = (): PositionShow => cur().ext?.posShow ?? { ...POSITION_SHOWS.detailed };
      const flag = (k: keyof PositionShow, label: string): HTMLElement => checkbox(label, sh()[k], on => setExt({ posLabels: 'custom', posShow: { ...sh(), [k]: on } }));
      box.append(flag('price', 'Prices'), flag('pct', 'Percent from the entry'), flag('pts', 'Points from the entry'), flag('usd', 'Amount won or lost'), flag('qty', 'Quantity'));
    }, 'Choose each figure the pills show.'),
    section('Colours'),
    row('Profit', colorSwatch(d.ext?.winColor ?? '#089981', c => setExt({ winColor: c }), { label: 'Profit colour', opaque: true }), h('span', 'ai-row-gap'), h('span', 'ai-row-label', 'Loss'), colorSwatch(d.ext?.lossColor ?? '#f23645', c => setExt({ lossColor: c }), { label: 'Loss colour', opaque: true })),
    row('Zone fill', slider(5, 50, Math.round((d.ext?.zoneAlpha ?? 0.2) * 100), v => `${v} %`, v => setExt({ zoneAlpha: v / 100 }))),
    note('The profit side and the loss side are filled lightly so the candles and the heatmap show through; the pills keep their colour.'));
  };

  const fibEditor = (body: HTMLElement): void => {
    const d = cur(), cfg: NonNullable<DrawExt['fib']> = d.ext?.fib ? JSON.parse(JSON.stringify(d.ext.fib)) as NonNullable<DrawExt['fib']> : { levels: fibSpecs(d).map(l => ({ ...l })), labels: 'both' as const, reverse: false };
    const write = (patch: Partial<NonNullable<DrawExt['fib']>>): void => { setExt({ fib: { ...cfg, ...patch, levels: (patch.levels ?? cfg.levels).map(l => ({ ...l })) } }); Object.assign(cfg, patch); };
    body.append(section('Levels'));
    const grid = h('div', 'ai-fib-grid');
    const render = (): void => {
      grid.replaceChildren(...cfg.levels.map((l, i) => {
        const upd = (p: Partial<FibLevelSpec>): void => { const levels = cfg.levels.map((x, j) => j === i ? { ...x, ...p } : x); write({ levels }); };
        const cell = h('div', `ai-fib-cell${l.on ? '' : ' off'}`);
        const cb = h('input', 'ai-check'); cb.type = 'checkbox'; cb.checked = l.on; cb.onchange = () => { upd({ on: cb.checked }); cell.classList.toggle('off', !cb.checked); };
        cell.append(cb, numberBox(l.r, { min: -10, max: 20, step: 0.001, width: 78 }, v => upd({ r: v })),
          colorSwatch(l.color ?? drawColorOf(d, deps.palette()), c => upd({ color: c }), { label: 'Level colour', opaque: true }),
          ib('trash', 'Remove level', () => { write({ levels: cfg.levels.filter((_, j) => j !== i) }); render(); }, 'ai-icon-btn ai-fib-x'));
        return cell;
      }));
    };
    render();
    const addBox = numberBox(1.272, { min: -10, max: 20, step: 0.001, width: 70 }, () => {});
    body.append(grid, h('div', 'ai-row', h('span', 'ai-row-label', 'Add level'), h('span', 'ai-row-ctl', addBox, btn('ai-dlg-btn', 'Add', () => {
      const v = Number((addBox.querySelector('input') as HTMLInputElement | null)?.value);
      if (!Number.isFinite(v) || cfg.levels.length >= 24) return;
      write({ levels: [...cfg.levels, { r: v, on: true, color: '#2962ff' }].sort((a, b) => a.r - b.r) }); render();
    }, 'Add'))));
    body.append(section('Options'),
      row('Labels', select([['both', 'Level and price'], ['percent', 'Percent'], ['price', 'Price'], ['none', 'None']] as const, cfg.labels, v => write({ labels: v }))),
      checkbox('Background between levels', d.ext?.fillOn !== false, on => setExt({ fillOn: on })),
      checkbox('Reverse', cfg.reverse, on => write({ reverse: on })),
      checkbox('Extend lines left', cfg.extendLeft === true, on => write({ extendLeft: on })),
      checkbox('Extend lines right', d.extendRight, on => set({ extendRight: on })));
  };

  const text = (body: HTMLElement): void => {
    const d = cur(), area = h('textarea', 'ai-textarea');
    area.value = d.text; area.maxLength = 500; area.rows = kind === 'note' ? 4 : 2; area.placeholder = kind === 'note' ? 'Note' : 'Label';
    area.oninput = () => set({ text: area.value });
    area.onkeydown = e => e.stopPropagation();
    body.append(area,
      row('Text', colorSwatch(d.ext?.textColor ?? (kind === 'note' ? deps.palette().text : drawColorOf(d, deps.palette())), c => setExt({ textColor: c }), { label: 'Text colour', opaque: true }),
        select([['10', '10'], ['11', '11'], ['12', '12'], ['14', '14'], ['16', '16'], ['20', '20'], ['24', '24'], ['28', '28']] as const, String(d.ext?.fontSize ?? (kind === 'note' ? 12 : 11)) as '11', v => setExt({ fontSize: Number(v) }))));
  };

  const coords = (body: HTMLElement): void => {
    const d = cur();
    const names = kind === 'position' ? ['Entry', 'Stop', 'Target'] : kind === 'fibext' ? ['Point 1', 'Point 2', 'Point 3'] : kind === 'channel' ? ['Point 1', 'Point 2', 'Parallel'] : ['Point 1', 'Point 2'];
    d.points.forEach((q, i) => {
      const dec = q.p >= 1000 ? 2 : q.p >= 10 ? 3 : 6, priceBox = numberBox(+q.p.toFixed(dec), { min: 0, step: q.p > 1000 ? 1 : q.p > 10 ? 0.01 : 0.0001, width: 110 }, v => { if (v > 0) set({ points: cur().points.map((x, j) => j === i ? { ...x, p: v } : x) }); });
      const time = h('input', 'ai-input'); time.type = 'datetime-local'; time.value = localInput(q.t);
      time.onchange = () => { const t = new Date(time.value).getTime(); if (Number.isFinite(t)) set({ points: cur().points.map((x, j) => j === i ? { ...x, t } : x) }); };
      time.onkeydown = e => e.stopPropagation();
      const showPrice = kind !== 'vline', showTime = true;
      body.append(row(d.points.length > 1 ? names[i] ?? `Point ${i + 1}` : 'Point', showPrice ? priceBox : null, showTime ? time : null));
    });
    body.append(note('Times are in your local zone. A position\'s stop and target share one end time.'));
  };

  const visibility = (body: HTMLElement): void => {
    const d = cur(), tfs = d.ext?.tfs ?? { m: true, h: true, d: true, w: true };
    const setTf = (k: keyof typeof tfs, on: boolean): void => setExt({ tfs: { ...(cur().ext?.tfs ?? tfs), [k]: on } });
    body.append(section('Show on timeframes'),
      checkbox('Minutes (1m – 30m)', tfs.m, on => setTf('m', on)),
      checkbox('Hours (1h – 12h)', tfs.h, on => setTf('h', on)),
      checkbox('Days', tfs.d, on => setTf('d', on)),
      checkbox('Weeks and months', tfs.w, on => setTf('w', on)),
      section('Drawing'),
      checkbox('Hidden', d.hidden, on => set({ hidden: on })),
      checkbox('Locked (cannot be moved or changed)', d.locked, on => { set({ locked: on }); }));
  };

  dlg = dialog({
    title: toolName(kind), tab,
    onCancel: () => { const now = draw.get(id); if (now && JSON.stringify(now) !== JSON.stringify(original)) { if (now.locked) set({ locked: false }); const { id: _i, kind: _k, created: _c, ...rest } = original; set({ ...rest, ext: original.ext ?? {} }); } },
    defaults: [{ label: 'Reset style', run: () => set({ ext: {}, style: { ...cur().style, dashed: false, width: 1 } }) },
      ...(isFib ? [{ label: 'Reset levels', run: () => setExt({ fib: { levels: (kind === 'fibext' ? FIBEXT_DEFAULT_LEVELS : FIB_DEFAULT_LEVELS).map(l => ({ ...l })), labels: 'both' as const, reverse: false } }) }] : [])],
    tabs: [
      ...(kind === 'position' ? [{ id: 'inputs', label: 'Inputs', build: positionInputs }] : []),
      { id: 'style', label: 'Style', build: style },
      ...(kind === 'position' ? [] : [{ id: 'text', label: 'Text', build: text }]),
      { id: 'coords', label: 'Coordinates', build: coords },
      { id: 'vis', label: 'Visibility', build: visibility },
    ],
  });
}
