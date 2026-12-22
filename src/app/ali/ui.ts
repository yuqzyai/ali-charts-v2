import { isPhone } from '../device.ts';
import { icon, type IconName } from './icons.ts';

/**
 * Ali Charts' small UI kit (phase 4): element makers, the one-at-a-time overlay (sheets and popovers), TradingView-like dialogs with tabs
 * and a footer, and the controls every settings dialog is made of (rows, checkboxes, numbers, lists, colours, line styles, presets).
 * A dialog is a bottom sheet on a phone with the same tabs and controls, so the phone has every setting the desktop has.
 */

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string | null | false | undefined)[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const k of kids) if (k !== null && k !== false && k !== undefined) n.append(k);
  return n;
}
export function btn(cls: string, label: string, onclick: (e: MouseEvent) => void, ...kids: (Node | string)[]): HTMLButtonElement {
  const b = h('button', cls, ...kids); b.type = 'button'; b.setAttribute('aria-label', label); b.dataset.tip = label; b.onclick = onclick; return b;
}
export const ib = (name: IconName, label: string, onclick: (e: MouseEvent) => void, cls = 'ai-icon-btn'): HTMLButtonElement => btn(cls, label, onclick, icon(name));

// ---- layers: each overlay its own scrim, the newest on top (a colour picker over a dialog over the chart) ----------------------------

interface Layer { root: HTMLElement; close(): void; modal: boolean }
const stack: Layer[] = [];
let z = 1000;
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !stack.length) return;
  const top = stack[stack.length - 1]!;
  // A text field keeps its own Escape (a search clears) unless it is empty.
  const el = document.activeElement as HTMLInputElement | null;
  if (el && el.tagName === 'INPUT' && el.value && el.type === 'search') return;
  e.preventDefault(); e.stopPropagation(); top.close();
}, true);
const syncClass = (): void => { document.documentElement.classList.toggle('ai-overlay', stack.length > 0); };

function pushLayer(scrim: HTMLElement, onClose: () => void, modal: boolean): () => void {
  scrim.style.zIndex = String(++z);
  let closed = false;
  const layer: Layer = { root: scrim, modal, close: () => {
    if (closed) return; closed = true;
    const i = stack.indexOf(layer); if (i >= 0) stack.splice(i, 1);
    onClose(); syncClass();
  } };
  stack.push(layer); syncClass();
  return layer.close;
}
/** Closes every overlay (a symbol switch, a layout change). */
export function closeAll(): void { for (const l of [...stack].reverse()) l.close(); }

/** A card by an anchor: below it, above it (a phone's bottom bar) or to its right. Returns its close. */
export function popover(anchor: HTMLElement | DOMRect, build: (card: HTMLElement, close: () => void) => void, place: 'above' | 'below' | 'right' | 'left' = 'below', cls = ''): () => void {
  const scrim = h('div', 'ai-scrim clear'), card = h('div', `ai-pop ${cls}`);
  scrim.append(card);
  const close = pushLayer(scrim, () => scrim.remove(), false);
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) close(); });
  document.body.append(scrim);
  build(card, close);
  const r = anchor instanceof DOMRect ? anchor : anchor.getBoundingClientRect(), w = card.offsetWidth, ch = card.offsetHeight, vw = innerWidth, vh = innerHeight;
  let x = place === 'right' ? r.right + 8 : place === 'left' ? r.left - w - 8 : r.left, y = place === 'above' ? r.top - ch - 8 : place === 'below' ? r.bottom + 6 : r.top;
  if (isPhone() && place === 'above') x = (vw - w) / 2;
  x = Math.max(8, Math.min(vw - w - 8, x)); y = Math.max(8, Math.min(vh - ch - 8, y));
  card.style.left = `${x}px`; card.style.top = `${y}px`;
  requestAnimationFrame(() => scrim.classList.add('shown'));
  return close;
}

/** A bottom sheet (phone) or a centred panel (desktop) with a title. Returns its close. */
export function sheet(title: string, build: (body: HTMLElement, close: () => void) => void, opts: { wide?: boolean; tall?: boolean; cls?: string } = {}): () => void {
  const scrim = h('div', 'ai-scrim'), panel = h('div', `ai-sheet${opts.wide ? ' wide' : ''}${opts.tall ? ' tall' : ''}${opts.cls ? ` ${opts.cls}` : ''}`), body = h('div', 'ai-sheet-body');
  const close = pushLayer(scrim, () => { scrim.classList.remove('shown'); window.setTimeout(() => scrim.remove(), 160); }, true);
  const head = h('div', 'ai-sheet-head', h('div', 'ai-sheet-grab'), h('strong', '', title), ib('close', 'Close', () => close(), 'ai-icon-btn ai-sheet-x'));
  panel.append(head, body); scrim.append(panel);
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) close(); });
  document.body.append(scrim);
  build(body, close);
  requestAnimationFrame(() => scrim.classList.add('shown'));
  return close;
}

export interface DialogTab { id: string; label: string; build: (body: HTMLElement) => void }
export interface DialogOptions {
  title: string; tabs: DialogTab[]; tab?: string;
  /** Called with Ok (or the dialog closed on a phone, where every change applies as it is made). */
  onOk?: () => void;
  /** Called with Cancel or the close button: put back what the dialog changed. */
  onCancel?: () => void;
  /** The footer's Defaults menu. */
  defaults?: { label: string; run: () => void }[];
  wide?: boolean;
  /** Called when the tab changes. */
  onTab?: (id: string) => void;
}

/** A TradingView-like dialog: tabs along the top, controls in rows, Defaults / Cancel / Ok along the foot (a bottom sheet on a phone). */
export function dialog(o: DialogOptions): { close: () => void; rebuild: () => void } {
  const scrim = h('div', 'ai-scrim'), panel = h('div', `ai-dlg${o.wide ? ' wide' : ''}`), body = h('div', 'ai-dlg-body'), tabs = h('div', 'ai-dlg-tabs');
  let current = o.tab && o.tabs.some(t => t.id === o.tab) ? o.tab : o.tabs[0]!.id, done = false;
  const close = pushLayer(scrim, () => { if (!done) o.onCancel?.(); scrim.classList.remove('shown'); window.setTimeout(() => scrim.remove(), 140); }, true);
  const ok = (): void => { done = true; o.onOk?.(); close(); };
  const render = (): void => {
    tabs.replaceChildren(...o.tabs.map(t => { const b = btn(`ai-dlg-tab${t.id === current ? ' on' : ''}`, t.label, () => { current = t.id; o.onTab?.(t.id); render(); }); b.textContent = t.label; delete b.dataset.tip; return b; }));
    tabs.hidden = o.tabs.length < 2;
    body.replaceChildren(); o.tabs.find(t => t.id === current)!.build(body);
  };
  const foot = h('div', 'ai-dlg-foot');
  if (o.defaults?.length) {
    const d = btn('ai-dlg-btn ghost', 'Defaults', e => popover(e.currentTarget as HTMLElement, (card, closeMenu) => {
      for (const item of o.defaults!) card.append(btn('ai-menu-row', item.label, () => { closeMenu(); item.run(); render(); }, h('span', '', item.label)));
    }, 'above', 'menu'), h('span', '', 'Defaults'), icon('chevron'));
    foot.append(d);
  }
  foot.append(h('span', 'ai-flex'), btn('ai-dlg-btn', 'Cancel', () => close(), 'Cancel'), btn('ai-dlg-btn primary', 'Ok', ok, 'Ok'));
  panel.append(h('div', 'ai-dlg-head', h('div', 'ai-sheet-grab'), h('strong', '', o.title), ib('close', 'Close', () => close(), 'ai-icon-btn ai-sheet-x')), tabs, body, foot);
  scrim.append(panel);
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) close(); });
  document.body.append(scrim);
  render();
  requestAnimationFrame(() => scrim.classList.add('shown'));
  return { close: ok, rebuild: render };
}

// ---- controls -----------------------------------------------------------------------------------------------------------------------

/** A row: a label on the left, its controls on the right. */
export const row = (label: string, ...controls: (Node | null | false)[]): HTMLElement => h('div', 'ai-row', h('span', 'ai-row-label', label), h('span', 'ai-row-ctl', ...controls));
/** A section title inside a tab. */
export const section = (title: string): HTMLElement => h('div', 'ai-sec', title);
export const note = (text: string): HTMLElement => h('p', 'ai-note', text);

export function checkbox(label: string, on: boolean, set: (on: boolean) => void): HTMLElement {
  const box = h('input', 'ai-check'); box.type = 'checkbox'; box.checked = on;
  box.onchange = () => set(box.checked);
  return h('label', 'ai-checkrow', box, h('span', '', label));
}
/** A checkbox in front of a row's label (TradingView's "☑ Body  [colour] [colour]"). */
export function checkRow(label: string, on: boolean, set: (on: boolean) => void, ...controls: (Node | null | false)[]): HTMLElement {
  const box = h('input', 'ai-check'); box.type = 'checkbox'; box.checked = on;
  const ctl = h('span', 'ai-row-ctl', ...controls);
  const sync = (): void => { ctl.classList.toggle('off', !box.checked); };
  box.onchange = () => { set(box.checked); sync(); };
  sync();
  return h('div', 'ai-row', h('label', 'ai-row-label ai-checkrow', box, h('span', '', label)), ctl);
}

export function toggle(on: boolean, set: (on: boolean) => void, label = ''): HTMLButtonElement {
  const sw = h('button', `ai-switch${on ? ' on' : ''}`, h('i')); sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(on));
  if (label) sw.setAttribute('aria-label', label);
  sw.onclick = () => { const next = !sw.classList.contains('on'); sw.classList.toggle('on', next); sw.setAttribute('aria-checked', String(next)); set(next); };
  return sw;
}

export function numberBox(value: number, o: { min?: number; max?: number; step?: number; width?: number; suffix?: string }, set: (v: number) => void): HTMLElement {
  const input = h('input', 'ai-num'); input.type = 'number'; input.inputMode = 'decimal';
  if (o.min !== undefined) input.min = String(o.min); if (o.max !== undefined) input.max = String(o.max); input.step = String(o.step ?? 1);
  input.value = String(value);
  if (o.width) input.style.width = `${o.width}px`;
  const commit = (): void => {
    let v = Number(input.value); if (!Number.isFinite(v)) { input.value = String(value); return; }
    if (o.min !== undefined) v = Math.max(o.min, v); if (o.max !== undefined) v = Math.min(o.max, v);
    value = v; set(v);
  };
  input.oninput = () => { const v = Number(input.value); if (Number.isFinite(v) && (o.min === undefined || v >= o.min) && (o.max === undefined || v <= o.max)) { value = v; set(v); } };
  input.onchange = commit; input.onblur = () => { input.value = String(value); };
  return o.suffix ? h('span', 'ai-num-wrap', input, h('span', 'ai-num-suffix', o.suffix)) : input;
}

export function select<T extends string>(options: readonly (readonly [T, string])[], value: T, set: (v: T) => void): HTMLSelectElement {
  const s = h('select', 'ai-select');
  for (const [id, label] of options) { const o = h('option', '', label); o.value = id; o.selected = id === value; s.append(o); }
  s.onchange = () => set(s.value as T);
  return s;
}

export function segmented<T extends string>(options: readonly (readonly [T, string])[], value: T, set: (v: T) => void, cls = ''): HTMLElement {
  const box = h('div', `ai-seg ${cls}`);
  for (const [id, label] of options) {
    const b = btn(`ai-seg-btn${id === value ? ' on' : ''}`, label, () => { for (const x of box.children) x.classList.toggle('on', x === b); set(id); }); b.textContent = label;
    box.append(b);
  }
  return box;
}

export function slider(min: number, max: number, value: number, fmt: (v: number) => string, set: (v: number) => void, step = 1): HTMLElement {
  const input = h('input', 'ai-range'); input.type = 'range'; input.min = String(min); input.max = String(max); input.step = String(step); input.value = String(value);
  const out = h('span', 'ai-range-val', fmt(value));
  input.oninput = () => { const v = Number(input.value); out.textContent = fmt(v); set(v); };
  return h('span', 'ai-slider', input, out);
}

// ---- colours ------------------------------------------------------------------------------------------------------------------------

/** TradingView's palette layout: a row of greys, then ten hues in six tints. */
const GREYS = ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'];
const HUES = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
const TINTS = [0.75, 0.55, 0.3, 0, -0.25, -0.45];
function tint(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const out = c.map(x => Math.round(k >= 0 ? x + (255 - x) * k : x * (1 + k)));
  return `#${out.map(x => x.toString(16).padStart(2, '0')).join('')}`;
}
/** A colour as #rrggbb and an opacity 0..1, from any CSS colour text the page keeps (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba()). */
export function parseColor(c: string): { hex: string; a: number } {
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s); if (m) { const [r, g, b] = m[1]!.split(''); return { hex: `#${r}${r}${g}${g}${b}${b}`.toLowerCase(), a: 1 }; }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s); if (m) return { hex: `#${m[1]!.toLowerCase()}`, a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
  if (m) { const hx = [m[1], m[2], m[3]].map(x => Math.max(0, Math.min(255, Math.round(Number(x)))).toString(16).padStart(2, '0')).join(''); return { hex: `#${hx}`, a: m[4] !== undefined ? Math.max(0, Math.min(1, Number(m[4]))) : 1 }; }
  return { hex: '#ffffff', a: 1 };
}
export function cssColor(hex: string, a: number): string {
  if (a >= 0.999) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.round(a * 1000) / 1000})`;
}

/** A colour swatch that opens the palette (and an opacity slider unless `opaque`). */
export function colorSwatch(color: string, set: (c: string) => void, o: { opaque?: boolean; label?: string } = {}): HTMLButtonElement {
  let { hex, a } = parseColor(color);
  const chip = h('i', 'ai-swatch-chip');
  const paint = (): void => { chip.style.background = cssColor(hex, a); };
  const b = btn('ai-swatch', o.label ?? 'Colour', () => {
    popover(b, card => {
      const grid = h('div', 'ai-pal');
      const pick = (x: string): void => { hex = x; paint(); set(cssColor(hex, a)); mark(); custom.value = hex; hexIn.value = hex; };
      const cells: HTMLButtonElement[] = [];
      const add = (x: string): void => { const c = btn('ai-pal-cell', x, () => pick(x)); c.style.background = x; c.dataset.c = x; cells.push(c); grid.append(c); };
      for (const g of GREYS) add(g);
      for (const k of TINTS) for (const hue of HUES) add(k === 0 ? hue : tint(hue, k));
      const mark = (): void => { for (const c of cells) c.classList.toggle('on', c.dataset.c === hex); };
      const custom = h('input', 'ai-pal-custom'); custom.type = 'color'; custom.value = hex;
      custom.oninput = () => pick(custom.value);
      const hexIn = h('input', 'ai-pal-hex'); hexIn.value = hex; hexIn.maxLength = 7; hexIn.spellcheck = false;
      hexIn.onchange = () => { if (/^#[0-9a-f]{6}$/i.test(hexIn.value)) pick(hexIn.value.toLowerCase()); else hexIn.value = hex; };
      card.append(grid, h('div', 'ai-pal-row', custom, hexIn));
      if (!o.opaque) {
        const op = slider(0, 100, Math.round(a * 100), v => `${v}%`, v => { a = v / 100; paint(); set(cssColor(hex, a)); });
        card.append(h('div', 'ai-pal-row', h('span', 'muted', 'Opacity'), op));
      }
      mark();
    }, 'below', 'palette');
  }, chip);
  paint();
  return b;
}

/** Line style: solid, dashed, dotted. */
export type LineStyle = 'solid' | 'dashed' | 'dotted';
export const dashOf = (s: LineStyle, w = 1): number[] => s === 'dashed' ? [6 + w, 4 + w] : s === 'dotted' ? [Math.max(1, w), 2 + w] : [];
export function lineStylePick(value: LineStyle, set: (s: LineStyle) => void): HTMLElement {
  const glyph = (s: LineStyle): SVGSVGElement => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 28 10'); svg.setAttribute('width', '28'); svg.setAttribute('height', '10');
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line'); l.setAttribute('x1', '1'); l.setAttribute('x2', '27'); l.setAttribute('y1', '5'); l.setAttribute('y2', '5');
    l.setAttribute('stroke', 'currentColor'); l.setAttribute('stroke-width', '2'); if (s !== 'solid') l.setAttribute('stroke-dasharray', s === 'dashed' ? '6 4' : '2 3');
    svg.append(l); return svg;
  };
  const box = h('div', 'ai-seg ai-seg-mini');
  for (const s of ['solid', 'dashed', 'dotted'] as const) {
    const b = btn(`ai-seg-btn${s === value ? ' on' : ''}`, s, () => { for (const x of box.children) x.classList.toggle('on', x === b); set(s); }, glyph(s));
    box.append(b);
  }
  return box;
}
export function widthPick(value: number, set: (w: number) => void, widths: readonly number[] = [1, 2, 3, 4]): HTMLElement {
  const box = h('div', 'ai-seg ai-seg-mini');
  for (const w of widths) {
    const bar = h('i', 'ai-wbar'); bar.style.height = `${w}px`;
    const b = btn(`ai-seg-btn${w === value ? ' on' : ''}`, `${w}px`, () => { for (const x of box.children) x.classList.toggle('on', x === b); set(w); }, bar);
    box.append(b);
  }
  return box;
}

// ---- presets ------------------------------------------------------------------------------------------------------------------------

export interface PresetChoice<T extends string> { id: T; name: string; text: string }
/**
 * Named presets as cards, each with a one-line plain explanation, and Custom last (which shows the numbers under it: `custom` builds them
 * into the box while it is chosen).
 */
export function presetPicker<T extends string>(choices: readonly PresetChoice<T>[], value: T | 'custom', set: (v: T | 'custom') => void, custom: (box: HTMLElement) => void, customText = 'Set every value yourself.'): HTMLElement {
  const wrap = h('div', 'ai-presets'), list = h('div', 'ai-preset-list'), box = h('div', 'ai-preset-custom');
  const all: PresetChoice<T | 'custom'>[] = [...choices, { id: 'custom', name: 'Custom', text: customText }];
  const render = (): void => {
    list.replaceChildren(...all.map(c => {
      const b = btn(`ai-preset${c.id === value ? ' on' : ''}`, c.name, () => { value = c.id; set(c.id); render(); }, h('i', 'ai-preset-dot'), h('span', 'ai-preset-text', h('strong', '', c.name), h('small', '', c.text)));
      delete b.dataset.tip; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(c.id === value));
      return b;
    }));
    box.replaceChildren(); box.hidden = value !== 'custom';
    if (value === 'custom') custom(box);
  };
  wrap.append(list, box); render();
  return wrap;
}
