import type { DrawController } from '../draw/controller.ts';
import type { DrawBar } from '../draw/bar.ts';
import { FIB_DEFAULT_LEVELS, FIBEXT_DEFAULT_LEVELS, type DrawKind, type Drawing } from '../draw/model.ts';
import type { Store } from '../store.ts';
import { toast } from '../toast.ts';
import { btn, h, popover, sheet } from './ui.ts';
import { icon } from './icons.ts';

/**
 * Ali's drawing tools (phase 4, item 5), as TradingView keeps them: the left toolbar's groups (each button shows the group's last tool, its
 * corner opens the rest), stars for favourites (a small floating bar of them over the chart), and the drawings' own switches: magnet, lock
 * all, hide all, delete all. On a phone the same tools in a sheet.
 */
export interface ToolDef { id: string; name: string; kind: DrawKind; group: GroupId; preset?: Partial<Drawing>; quick?: 'long' | 'short'; glyph: string; hint: string }
export type GroupId = 'lines' | 'fib' | 'shapes' | 'projection';

const G = {
  trend: '<path d="M5 18L19 6"/><circle cx="5" cy="18" r="1.8"/><circle cx="19" cy="6" r="1.8"/>',
  ray: '<path d="M5 18L20 5"/><circle cx="5" cy="18" r="1.8"/><path d="M20 5l-4.5 1M20 5l-1 4.5"/>',
  hline: '<path d="M2 12h20"/><circle cx="12" cy="12" r="1.8"/>',
  hray: '<circle cx="6" cy="12" r="1.8"/><path d="M8 12h14"/>',
  vline: '<path d="M12 2v20"/><circle cx="12" cy="12" r="1.8"/>',
  channel: '<path d="M3 15L16 5M8 20L21 10"/><circle cx="3" cy="15" r="1.4"/><circle cx="16" cy="5" r="1.4"/>',
  fib: '<path d="M3 5h18M3 9.5h18M3 14h18M3 19h18"/><path d="M5 19L19 5" stroke-dasharray="2 2"/>',
  fibext: '<path d="M10 5h11M10 9h11M10 13h11"/><path d="M3 20l4-9 3 4 4-10" stroke-dasharray="2 2"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1"/><circle cx="4" cy="6" r="1.6"/><circle cx="20" cy="18" r="1.6"/>',
  text: '<path d="M6 6h12M12 6v13M9.5 19h5"/>',
  note: '<path d="M4 5h16v10h-9l-4 4v-4H4z"/>',
  long: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 13h16"/><path d="M9 9.5l3-3 3 3"/>',
  short: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 11h16"/><path d="M9 14.5l3 3 3-3"/>',
  position: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16" stroke-dasharray="2 2"/>',
  range: '<path d="M12 5v14M8.5 8.5L12 5l3.5 3.5M8.5 15.5L12 19l3.5-3.5M5 5h14M5 19h14"/>',
  measure: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="2.5 2"/><path d="M12 7v10M7 12h10"/>',
} as const;

export const TOOLS: readonly ToolDef[] = [
  { id: 'trend', name: 'Trend line', kind: 'trend', group: 'lines', glyph: G.trend, hint: 'Click two points.' },
  { id: 'ray', name: 'Ray', kind: 'trend', group: 'lines', preset: { extendRight: true }, glyph: G.ray, hint: 'Click two points: it runs on past the second.' },
  { id: 'hline', name: 'Horizontal line', kind: 'level', group: 'lines', preset: { extendLeft: true }, glyph: G.hline, hint: 'Click a price.' },
  { id: 'hray', name: 'Horizontal ray', kind: 'level', group: 'lines', preset: { extendLeft: false }, glyph: G.hray, hint: 'Click a point: it runs to the right.' },
  { id: 'vline', name: 'Vertical line', kind: 'vline', group: 'lines', glyph: G.vline, hint: 'Click a time.' },
  { id: 'channel', name: 'Parallel channel', kind: 'channel', group: 'lines', glyph: G.channel, hint: 'Click two points, then the parallel\'s.' },
  { id: 'fib', name: 'Fib retracement', kind: 'fib', group: 'fib', preset: { ext: { fib: { levels: FIB_DEFAULT_LEVELS.map(l => ({ ...l })), labels: 'both', reverse: false } } }, glyph: G.fib, hint: 'Click the swing\'s start and end.' },
  { id: 'fibext', name: 'Trend-based fib extension', kind: 'fibext', group: 'fib', preset: { ext: { fib: { levels: FIBEXT_DEFAULT_LEVELS.map(l => ({ ...l })), labels: 'both', reverse: false } } }, glyph: G.fibext, hint: 'Click the move\'s start, its end, then where the next leg starts.' },
  { id: 'rect', name: 'Rectangle', kind: 'zone', group: 'shapes', glyph: G.rect, hint: 'Click two corners.' },
  { id: 'text', name: 'Text', kind: 'note', group: 'shapes', preset: { leader: false }, glyph: G.text, hint: 'Click where the text goes, then type it in its settings.' },
  { id: 'note', name: 'Callout', kind: 'note', group: 'shapes', preset: { leader: true }, glyph: G.note, hint: 'Click the point it is about.' },
  { id: 'long', name: 'Long position', kind: 'position', group: 'projection', quick: 'long', glyph: G.long, hint: 'Click the entry: stop and target are placed for you; drag them.' },
  { id: 'short', name: 'Short position', kind: 'position', group: 'projection', quick: 'short', glyph: G.short, hint: 'Click the entry: stop and target are placed for you; drag them.' },
  { id: 'range', name: 'Price range', kind: 'range', group: 'projection', glyph: G.range, hint: 'Click two prices.' },
  { id: 'measure', name: 'Date and price range', kind: 'measure', group: 'projection', glyph: G.measure, hint: 'Click two points (or hold Shift and drag on the chart).' },
];
const GROUPS: readonly { id: GroupId; name: string }[] = [
  { id: 'lines', name: 'Lines' }, { id: 'fib', name: 'Fibonacci' }, { id: 'shapes', name: 'Shapes and text' }, { id: 'projection', name: 'Projection and measure' },
];

const SVG = 'http://www.w3.org/2000/svg';
export function toolGlyph(t: Pick<ToolDef, 'glyph'>): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'draw-glyph');
  svg.innerHTML = t.glyph;
  return svg;
}

const FAV_KEY = 'ali-draw-favs-v1', LAST_KEY = 'ali-draw-last-v1', BAR_KEY = 'ali-draw-favbar-v1';
const readJson = <T>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; return v ?? d; } catch { return d; } };
export const favourites = (): string[] => readJson<string[]>(FAV_KEY, ['trend', 'hline', 'fib', 'rect', 'long']).filter(id => TOOLS.some(t => t.id === id));
const setFavourites = (ids: string[]): void => localStorage.setItem(FAV_KEY, JSON.stringify(ids));

export interface DrawToolsDeps { store: Store; draw: DrawController; drawBar: DrawBar; invalidate(): void; host: HTMLElement }

/** The tool armed now, by its id (a ray and a trend line share a kind: the preset tells them apart). */
let armedId: string | null = null;
export function activeTool(draw: DrawController): ToolDef | null {
  if (!draw.tool) return null;
  const t = TOOLS.find(x => x.id === armedId);
  return t && t.kind === draw.tool ? t : TOOLS.find(x => x.kind === draw.tool) ?? null;
}

export class DrawTools {
  #last: Record<GroupId, string> = { lines: 'trend', fib: 'fib', shapes: 'rect', projection: 'long', ...readJson<Partial<Record<GroupId, string>>>(LAST_KEY, {}) };
  #groupBtns = new Map<GroupId, HTMLButtonElement>();
  #favBar = h('div', 'ai-favbar');
  #sw: { lock?: HTMLButtonElement; eye?: HTMLButtonElement; magnet?: HTMLButtonElement; cursor?: HTMLButtonElement } = {};
  constructor(private d: DrawToolsDeps) {
    this.#favBar.setAttribute('data-no-capture', '');
    d.host.append(this.#favBar);
    this.#renderFavBar();
  }

  /** Arm a tool (again: put it away), as its button or star does. */
  arm(id: string): void {
    const t = TOOLS.find(x => x.id === id); if (!t) return;
    const { draw, drawBar } = this.d;
    if (activeTool(draw)?.id === id) { draw.disarm(); this.sync(); return; }
    if (!draw.open) drawBar.toggle(true);
    armedId = id;
    draw.armWith(t.kind, t.preset ?? {}, t.quick ?? null);
    this.#last[t.group] = id; localStorage.setItem(LAST_KEY, JSON.stringify(this.#last));
    this.sync();
  }

  /** The left toolbar's buttons (desktop). */
  buildLeft(left: HTMLElement, extra: { undo(): void; redo(): void; list(): void }): void {
    const cursor = btn('ai-lt ai-lt-cursor', 'Cursor', () => { this.d.draw.disarm(); this.sync(); }, icon('cursor'));
    this.#sw.cursor = cursor;
    left.append(cursor, h('span', 'ai-lt-sep'));
    for (const g of GROUPS) {
      const b = btn('ai-lt ai-lt-group', g.name, () => this.arm(this.#last[g.id]));
      const caret = h('i', 'ai-lt-caret');
      caret.addEventListener('click', e => { e.stopPropagation(); this.#openGroup(b, g.id); });
      b.addEventListener('contextmenu', e => { e.preventDefault(); this.#openGroup(b, g.id); });
      b.dataset.group = g.id; b.append(caret);
      this.#groupBtns.set(g.id, b); left.append(b);
    }
    const magnet = btn('ai-lt ai-lt-magnet', 'Magnet', e => this.#openMagnet(e.currentTarget as HTMLElement), icon('magnet'));
    const lock = btn('ai-lt ai-lt-lock', 'Lock all drawings', () => this.#setDraw({ locked: !this.d.store.state.draw.locked }, s => s.locked ? 'Drawings locked' : 'Drawings unlocked'), icon('lock'));
    const eye = btn('ai-lt ai-lt-eye', 'Hide all drawings', () => this.#setDraw({ shown: !this.d.store.state.draw.shown }, s => s.shown ? 'Drawings shown' : 'Drawings hidden'), icon('eye'));
    const del = btn('ai-lt ai-lt-del', 'Remove all drawings', e => this.#confirmDelete(e.currentTarget as HTMLElement), icon('trash'));
    this.#sw = { ...this.#sw, magnet, lock, eye };
    left.append(h('span', 'ai-lt-sep'), magnet, lock, eye, del, h('span', 'ai-lt-sep'),
      btn('ai-lt', 'Undo (Ctrl+Z)', () => extra.undo(), icon('undo')), btn('ai-lt', 'Redo (Ctrl+Y)', () => extra.redo(), icon('redo')),
      btn('ai-lt', 'Drawings list', () => extra.list(), icon('list')),
      btn('ai-lt ai-lt-favs', 'Favourites bar', () => { localStorage.setItem(BAR_KEY, this.#barShown() ? '0' : '1'); this.#renderFavBar(); this.sync(); }, icon('star')));
    this.sync();
  }

  #barShown(): boolean { return localStorage.getItem(BAR_KEY) !== '0'; }

  #setDraw(patch: Partial<Store['state']['draw']>, say: (s: Store['state']['draw']) => string): void {
    const s = { ...this.d.store.state.draw, ...patch };
    this.d.store.set({ draw: s }); this.d.drawBar.sync(); this.d.draw.settingsChanged(); this.d.invalidate(); this.sync();
    toast(say(s), { ms: 1400 });
  }

  #confirmDelete(anchor: HTMLElement): void {
    const n = this.d.draw.list().length, locked = this.d.draw.list().filter(x => x.locked).length;
    if (!n) { toast('No drawings on this symbol.', { ms: 1500 }); return; }
    const build = (card: HTMLElement, close: () => void): void => {
      card.append(h('div', 'ai-confirm-text', `Remove ${n - locked} drawing${n - locked === 1 ? '' : 's'} on this symbol?${locked ? ` ${locked} locked stay.` : ''} Undo brings them back.`),
        h('div', 'ai-confirm-row', btn('ai-dlg-btn', 'Cancel', () => close(), 'Cancel'), btn('ai-dlg-btn danger', 'Remove', () => { close(); this.d.draw.removeAll(); this.d.invalidate(); toast('Drawings removed (Ctrl+Z to undo)', { ms: 2200 }); }, 'Remove')));
    };
    popover(anchor, build, 'right', 'confirm');
  }

  #openMagnet(anchor: HTMLElement): void {
    popover(anchor, (card, close) => {
      const s = this.d.store.state.draw;
      for (const [m, name, text] of [['off', 'Off', 'Points go where you click.'], ['weak', 'Weak magnet', 'Snaps to a candle\'s open, high, low or close when near.'], ['strong', 'Strong magnet', 'Always snaps to the nearest of them.']] as const) {
        card.append(btn(`ai-menu-row${s.magnet === m ? ' on' : ''}`, name, () => { close(); this.d.store.set({ draw: { ...this.d.store.state.draw, magnet: m } }); this.d.drawBar.sync(); this.sync(); },
          h('span', 'ai-menu-main', h('strong', '', name), h('small', '', text))));
      }
      card.append(btn(`ai-menu-row${s.walls ? ' on' : ''}`, 'Walls', () => { close(); this.d.store.set({ draw: { ...this.d.store.state.draw, walls: !s.walls } }); this.d.drawBar.sync(); },
        h('span', 'ai-menu-main', h('strong', '', `${s.walls ? '✓ ' : ''}Snap to order book walls`), h('small', '', 'The magnet also lands on large resting orders.'))),
        btn(`ai-menu-row${s.keep ? ' on' : ''}`, 'Stay in drawing mode', () => { close(); this.d.store.set({ draw: { ...this.d.store.state.draw, keep: !s.keep } }); this.d.drawBar.sync(); },
          h('span', 'ai-menu-main', h('strong', '', `${s.keep ? '✓ ' : ''}Stay in drawing mode`), h('small', '', 'Keep the tool after each drawing.'))));
    }, 'right', 'menu wide');
  }

  #toolRow(t: ToolDef, close: () => void): HTMLElement {
    const favs = favourites(), on = favs.includes(t.id), active = activeTool(this.d.draw)?.id === t.id;
    const star = btn(`ai-star${on ? ' on' : ''}`, on ? 'Remove from favourites' : 'Add to favourites', e => {
      e.stopPropagation();
      const now = favourites(), next = now.includes(t.id) ? now.filter(x => x !== t.id) : [...now, t.id];
      setFavourites(next); star.classList.toggle('on', next.includes(t.id)); star.replaceChildren(icon(next.includes(t.id) ? 'star' : 'starLine')); this.#renderFavBar();
    }, icon(on ? 'star' : 'starLine'));
    delete star.dataset.tip;
    const b = btn(`ai-tool-row${active ? ' on' : ''}`, t.name, () => { close(); this.arm(t.id); }, toolGlyph(t), h('span', 'ai-tool-name', t.name), star);
    delete b.dataset.tip;
    return b;
  }

  #openGroup(anchor: HTMLElement, g: GroupId): void {
    popover(anchor, (card, close) => {
      card.append(h('div', 'ai-menu-title', GROUPS.find(x => x.id === g)!.name));
      for (const t of TOOLS.filter(x => x.group === g)) card.append(this.#toolRow(t, close));
    }, 'right', 'menu tools-fly');
  }

  /** The phone's sheet: every tool by group, stars, and the drawings' switches. */
  openSheet(extra: { list(): void }): void {
    sheet('Drawing tools', (body, close) => {
      for (const g of GROUPS) {
        body.append(h('div', 'ai-sec', g.name));
        const grid = h('div', 'ai-tool-grid');
        for (const t of TOOLS.filter(x => x.group === g.id)) {
          const b = btn(`ai-tool-tile${activeTool(this.d.draw)?.id === t.id ? ' on' : ''}`, t.name, () => { close(); this.arm(t.id); toast(t.hint, { ms: 2600 }); }, toolGlyph(t), h('span', '', t.name));
          delete b.dataset.tip; grid.append(b);
        }
        body.append(grid);
      }
      const s = this.d.store.state.draw;
      const sw = (label: string, ic: Parameters<typeof icon>[0], on: boolean, run: () => void): HTMLButtonElement => { const b = btn(`ai-tool-tile${on ? ' on' : ''}`, label, () => { close(); run(); }, icon(ic), h('span', '', label)); delete b.dataset.tip; return b; };
      body.append(h('div', 'ai-sec', 'Drawings'), h('div', 'ai-tool-grid',
        sw(`Magnet: ${s.magnet}`, 'magnet', s.magnet !== 'off', () => { const modes = ['off', 'weak', 'strong'] as const; const next = modes[(modes.indexOf(s.magnet) + 1) % 3]!; this.d.store.set({ draw: { ...s, magnet: next } }); this.d.drawBar.sync(); toast(`Magnet: ${next}`, { ms: 1400 }); }),
        sw(s.locked ? 'Unlock all' : 'Lock all', 'lock', s.locked, () => this.#setDraw({ locked: !s.locked }, x => x.locked ? 'Drawings locked' : 'Drawings unlocked')),
        sw(s.shown ? 'Hide all' : 'Show all', s.shown ? 'eye' : 'eyeOff', !s.shown, () => this.#setDraw({ shown: !s.shown }, x => x.shown ? 'Drawings shown' : 'Drawings hidden')),
        sw('Remove all', 'trash', false, () => { const n = this.d.draw.list().filter(x => !x.locked).length; if (!n) { toast('No drawings to remove.', { ms: 1400 }); return; } this.d.draw.removeAll(); this.d.invalidate(); toast(`${n} removed · Undo brings them back`, { ms: 2400 }); }),
        sw('List', 'list', false, () => extra.list())));
    }, { tall: true });
  }

  #renderFavBar(): void {
    const favs = favourites(), shown = this.#barShown() && favs.length > 0 && !document.documentElement.matches('[data-ali=phone]');
    this.#favBar.hidden = !shown;
    if (!shown) return;
    const grip = h('span', 'ai-favbar-grip');
    this.#favBar.replaceChildren(grip, ...favs.map(id => {
      const t = TOOLS.find(x => x.id === id)!, b = btn('ai-favbar-btn', t.name, () => this.arm(id), toolGlyph(t));
      b.dataset.tool = id; return b;
    }));
    const pos = readJson<{ x: number; y: number } | null>(`${BAR_KEY}-pos`, null);
    if (pos) { this.#favBar.style.left = `${pos.x}px`; this.#favBar.style.top = `${pos.y}px`; this.#favBar.style.transform = 'none'; }
    // Moved by its grip; where it was put is kept.
    grip.onpointerdown = e => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const host = this.d.host.getBoundingClientRect(), r = this.#favBar.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      grip.onpointermove = m => {
        const x = Math.max(0, Math.min(host.width - r.width, m.clientX - host.left - dx)), y = Math.max(0, Math.min(host.height - r.height, m.clientY - host.top - dy));
        Object.assign(this.#favBar.style, { left: `${x}px`, top: `${y}px`, transform: 'none' });
      };
      grip.onpointerup = () => { grip.onpointermove = null; grip.onpointerup = null; localStorage.setItem(`${BAR_KEY}-pos`, JSON.stringify({ x: parseFloat(this.#favBar.style.left), y: parseFloat(this.#favBar.style.top) })); };
    };
    this.sync();
  }

  /** Every button follows the tools' state. */
  sync(): void {
    const act = activeTool(this.d.draw), s = this.d.store.state.draw;
    for (const [g, b] of this.#groupBtns) {
      const shown = act?.group === g ? act : TOOLS.find(x => x.id === this.#last[g])!;
      if (b.dataset.tool !== shown.id) { b.dataset.tool = shown.id; b.querySelector('svg')?.remove(); b.prepend(toolGlyph(shown)); b.setAttribute('aria-label', shown.name); b.dataset.tip = `${shown.name}`; }
      b.classList.toggle('on', act?.group === g);
    }
    this.#sw.cursor?.classList.toggle('on', !act);
    this.#sw.magnet?.classList.toggle('on', s.magnet !== 'off');
    if (this.#sw.magnet) this.#sw.magnet.dataset.tip = `Magnet: ${s.magnet}`;
    if (this.#sw.lock) { this.#sw.lock.classList.toggle('on', s.locked); this.#sw.lock.replaceChildren(icon(s.locked ? 'lock' : 'unlock')); this.#sw.lock.dataset.tip = s.locked ? 'Unlock all drawings' : 'Lock all drawings'; }
    if (this.#sw.eye) { this.#sw.eye.classList.toggle('on', !s.shown); this.#sw.eye.replaceChildren(icon(s.shown ? 'eye' : 'eyeOff')); this.#sw.eye.dataset.tip = s.shown ? 'Hide all drawings' : 'Show all drawings'; }
    for (const b of this.#favBar.querySelectorAll<HTMLElement>('.ai-favbar-btn')) b.classList.toggle('on', act?.id === b.dataset.tool);
    document.querySelector('.ai-lt-favs')?.classList.toggle('on', this.#barShown());
  }
}
