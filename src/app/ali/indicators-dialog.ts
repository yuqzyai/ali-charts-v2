import type { Store } from '../store.ts';
import type { ScriptRecord } from '../script/records.ts';
import { isPhone } from '../device.ts';
import { toast } from '../toast.ts';
import { icon } from './icons.ts';
import { INDICATORS, isOn, setIndicator, type Indicator } from './indicators.ts';
import { STUDIES, newStudy, canAddStudy, studyOf, type StudyDef } from './studies.ts';
import { paintPreview } from './indicator-preview.ts';
import { h, btn, sheet } from './ui.ts';

/**
 * The Indicators dialog (2026-11-21, after OpenMarket's): a search field, a carousel of featured cards with a live preview, category chips
 * and a list of rows (preview, name, one line, a round + that adds at once). A tap on a row opens its card: a large preview, the name, a big
 * Add to chart / Remove button, Settings, and the description. Every preview is drawn from real gold candles (`indicator-preview.ts`).
 * A desktop gets the same as a modal: categories down the left and a grid of cards.
 */
export interface IndicatorsDeps {
  store: Store;
  script: { readonly records: readonly ScriptRecord[]; setRecords(list: ScriptRecord[]): boolean };
  /** After a change: the legend and badge are drawn again. */
  changed(): void;
  /** Open an entry's settings (a layer's panel, or the newest copy of a study). */
  settings(e: { layer?: Indicator; study?: ScriptRecord }): void;
}

export type IndCategory = 'Featured' | 'Order flow & liquidity' | 'Volume' | 'Trend' | 'Oscillators' | 'Drawing aids';
export const IND_CATEGORIES: readonly IndCategory[] = ['Featured', 'Order flow & liquidity', 'Volume', 'Trend', 'Oscillators', 'Drawing aids'];
const FEATURED = ['l:orderFlow', 'l:heatmap', 'l:footprint', 'l:liqLevels', 'l:vwap', 'l:traded', 's:ema', 's:rsi', 's:bb', 's:macd'];
const AIDS = new Set(['l:keyLevels', 'l:highlight', 'l:tpo', 's:dc', 's:linreg']);

export type Entry = { key: string; name: string; cat: Exclude<IndCategory, 'Featured'>; desc: string; layer?: Indicator; study?: StudyDef };
/** Every layer and study in the dialog's own categories. */
export function entries(phone = isPhone()): Entry[] {
  const layerCat = (i: Indicator): Entry['cat'] => AIDS.has(`l:${i.id}`) ? 'Drawing aids' : i.category === 'Volume' ? 'Volume' : i.category === 'Trend' ? 'Trend' : i.category === 'Oscillators' ? 'Oscillators' : 'Order flow & liquidity';
  const studyCat = (s: StudyDef): Entry['cat'] => AIDS.has(`s:${s.id}`) ? 'Drawing aids' : s.category === 'Volume' ? 'Volume' : s.category === 'Oscillators' || s.category === 'Volatility' ? 'Oscillators' : 'Trend';
  return [
    ...INDICATORS.filter(i => !(phone && i.desktopOnly)).map(i => ({ key: `l:${i.id}`, name: i.name, cat: layerCat(i), desc: i.desc, layer: i })),
    ...STUDIES.map(s => ({ key: `s:${s.id}`, name: s.name, cat: studyCat(s), desc: s.desc, study: s })),
  ];
}
/** The first sentence, for a row's single line. */
const short = (t: string): string => { const m = /^(.+?[.:])(\s|$)/.exec(t); return (m ? m[1]! : t).replace(/[:.]$/, ''); };

function preview(key: string, cls: string): HTMLCanvasElement {
  const c = h('canvas', cls);
  // Drawn once it has a size (the sheet is laid out on the next frame), and again if it is resized.
  const draw = (): void => { if (c.clientWidth) paintPreview(c, key); };
  requestAnimationFrame(draw);
  if (typeof ResizeObserver === 'function') { let last = 0; new ResizeObserver(() => { if (c.clientWidth !== last) { last = c.clientWidth; draw(); } }).observe(c); }
  return c;
}

export function openIndicatorsDialog(d: IndicatorsDeps): () => void {
  let query = '', cat: IndCategory = 'Featured';
  const phone = isPhone();
  const copies = (s: StudyDef): ScriptRecord[] => d.script.records.filter(r => r.on && studyOf(r)?.id === s.id);
  const onChart = (e: Entry): boolean => e.layer ? isOn(e.layer, d.store.state, d.script.records) : copies(e.study!).length > 0;
  /** Add or remove: a layer switches; a study is added (another copy from the + of a row already on) or all its copies removed. */
  const toggle = (e: Entry, wantOn: boolean): boolean => {
    if (e.layer) { setIndicator(e.layer, d.store, d.script, wantOn); toast(`${e.name} ${wantOn ? 'added' : 'removed'}`); }
    else if (wantOn) {
      if (!canAddStudy(d.script.records)) { toast('Up to 20 scripts and studies at once: remove one first.'); return false; }
      const rec = newStudy(e.study!, d.script.records); d.script.setRecords([...d.script.records, rec]);
      if (!d.store.state.show.script) d.store.set({ show: { ...d.store.state.show, script: true } });
      toast(`${rec.name} added`);
    } else { const gone = new Set(copies(e.study!).map(r => r.id)); d.script.setRecords(d.script.records.filter(r => !gone.has(r.id))); toast(`${e.name} removed`); }
    navigator.vibrate?.(8);
    queueMicrotask(() => d.changed());
    return true;
  };

  return sheet('Indicators', (body, close) => {
    body.classList.add('ai-ix');
    const search = h('input', 'ai-search ai-ix-search'); search.type = 'search'; search.placeholder = 'Search indicators'; search.spellcheck = false; search.autocomplete = 'off';
    const nav = h('div', 'ai-ix-nav'), main = h('div', 'ai-ix-main');
    const addBtn = (e: Entry, refresh: () => void): HTMLButtonElement => {
      const on = onChart(e);
      const b = btn(`ai-ix-add${on ? ' on' : ''}`, on ? (e.layer ? `Remove ${e.name}` : `Add another ${e.name}`) : `Add ${e.name}`, ev => {
        ev.stopPropagation(); b.classList.add('pop'); window.setTimeout(() => b.classList.remove('pop'), 220);
        if (toggle(e, e.layer ? !on : true)) window.setTimeout(refresh, 0);
      }, icon(on && e.layer ? 'check' : 'plus'));
      delete b.dataset.tip; return b;
    };
    const openCard = (e: Entry): void => {
      sheet(e.name, (cb, closeCard) => {
        cb.classList.add('ai-ix-card');
        const big = preview(e.key, 'ai-ix-big');
        const act = h('div', 'ai-ix-actions'), state = h('div', 'ai-ix-state');
        const paint = (): void => {
          const on = onChart(e), n = e.study ? copies(e.study).length : 0;
          state.textContent = on ? (e.study && n > 1 ? `${n} on the chart` : 'On the chart') : '';
          const main2 = btn(`ai-ix-cta${on ? ' remove' : ''}`, on ? 'Remove from chart' : 'Add to chart', () => { if (toggle(e, !on)) { paint(); render(); if (!on && phone) window.setTimeout(() => { closeCard(); close(); }, 260); } }, h('span', '', on ? 'Remove from chart' : 'Add to chart'));
          const canSet = !!(e.study || e.layer?.settings || e.layer?.script);
          const set = canSet ? btn('ai-ix-settings', 'Settings', () => {
            if (!onChart(e) && !toggle(e, true)) return;
            const rec = e.study ? copies(e.study).at(-1) : undefined;
            closeCard(); close(); window.setTimeout(() => d.settings({ layer: e.layer, study: rec }), 180);
          }, icon('settings'), h('span', '', 'Settings')) : null;
          act.replaceChildren(main2, ...(set ? [set] : []));
        };
        paint();
        cb.append(big, h('div', 'ai-ix-card-head', h('div', '', h('strong', '', e.name), h('small', '', `${e.cat}${e.study ? ` · ${e.study.place === 'pane' ? 'own pane' : 'on the candles'}` : e.layer?.onChart ? ' · on the candles' : ' · own panel'}`)), state), act,
          h('p', 'ai-ix-desc', e.desc), h('p', 'ai-ix-note', 'Preview drawn on 120 real hourly candles of gold.'));
      }, { cls: 'ai-ix-card-sheet' });
    };
    const row = (e: Entry, refresh: () => void): HTMLElement => {
      const r = btn(`ai-ix-row${onChart(e) ? ' on' : ''}`, e.name, () => openCard(e), preview(e.key, 'ai-ix-thumb'), h('span', 'ai-ix-text', h('strong', '', e.name), h('small', '', short(e.desc))), addBtn(e, refresh));
      delete r.dataset.tip; return r;
    };
    const tile = (e: Entry, refresh: () => void, featured = false): HTMLElement => {
      const t = btn(`ai-ix-tile${featured ? ' feat' : ''}${onChart(e) ? ' on' : ''}`, e.name, () => openCard(e), preview(e.key, 'ai-ix-tile-prev'), h('span', 'ai-ix-tile-text', h('strong', '', e.name), h('small', '', e.cat)), addBtn(e, refresh));
      delete t.dataset.tip; return t;
    };
    const render = (): void => {
      const q = query.trim().toLowerCase(), all = entries();
      const chips = IND_CATEGORIES.map(c => { const b = btn(`ai-ix-chip${cat === c && !q ? ' on' : ''}`, c, () => { cat = c; query = ''; search.value = ''; render(); main.scrollTop = 0; }, h('span', '', c)); delete b.dataset.tip; return b; });
      nav.replaceChildren(...chips);
      const scroll = main.scrollTop;
      main.replaceChildren();
      if (q) {
        const hits = all.filter(e => `${e.name} ${e.desc} ${e.cat} ${e.study?.short ?? ''}`.toLowerCase().includes(q));
        main.append(h('div', 'ai-ix-head', hits.length ? `${hits.length} result${hits.length === 1 ? '' : 's'}` : `Nothing matches “${query.trim()}”`));
        main.append(phone ? h('div', 'ai-ix-list', ...hits.map(e => row(e, render))) : h('div', 'ai-ix-grid', ...hits.map(e => tile(e, render))));
      } else if (cat === 'Featured') {
        const feat = FEATURED.map(k => all.find(e => e.key === k)).filter((e): e is Entry => !!e);
        if (phone) {
          main.append(h('div', 'ai-ix-carousel', ...feat.slice(0, 6).map(e => tile(e, render, true))));
          main.append(h('div', 'ai-ix-head', 'Popular'), h('div', 'ai-ix-list', ...feat.slice(6).concat(all.filter(e => !FEATURED.includes(e.key) && onChart(e))).map(e => row(e, render))));
        } else main.append(h('div', 'ai-ix-grid', ...feat.map(e => tile(e, render, true))));
        const live = all.filter(e => onChart(e));
        if (live.length && !phone) main.append(h('div', 'ai-ix-head', 'On your chart'), h('div', 'ai-ix-grid', ...live.map(e => tile(e, render))));
      } else {
        const list = all.filter(e => e.cat === cat);
        main.append(phone ? h('div', 'ai-ix-list', ...list.map(e => row(e, render))) : h('div', 'ai-ix-grid', ...list.map(e => tile(e, render))));
      }
      main.scrollTop = scroll;
    };
    search.oninput = () => { query = search.value; render(); main.scrollTop = 0; };
    body.append(search, phone ? h('div', 'ai-ix-cols', nav, main) : h('div', 'ai-ix-cols', nav, main));
    render();
    if (!phone) search.focus();
  }, { wide: true, tall: true, cls: 'ai-inds-sheet ai-ix-sheet' });
}
