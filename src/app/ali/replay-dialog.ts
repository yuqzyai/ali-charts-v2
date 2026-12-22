import type { Store } from '../store.ts';
import { TIMEFRAMES } from '../hub.ts';
import { clampGoTo, formatDateTime, parseDateTime } from '../price-line.ts';
import { btn, h, note, section, sheet } from './ui.ts';

/**
 * Bar replay (phase 4, item 11), honest about what is held: candles reach back as far as the venues give them, but the order book heatmap,
 * the footprint and the trades are what this browser recorded while it was open. The dialog says both, warns when a start is before the
 * recording, and offers starts that have everything.
 */
export interface ReplayHost { centre(): number; earliest(): { depth: number | null; candles: number | null }; go(t: number): void; live(): void; replay(t: number): void }

const when = (t: number): string => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (ms: number): string => { const m = Math.round(ms / 60_000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };

export function openReplayDialog(host: ReplayHost, store: Store): void {
  sheet('Replay from a date', (body, close) => {
    const zone = store.state.timeZone, now = Date.now(), { depth, candles } = host.earliest(), tf = TIMEFRAMES[store.state.timeframe] ?? 60_000;
    const earliest = [depth, candles].filter((v): v is number => v !== null).reduce<number | null>((a, b) => a === null ? b : Math.min(a, b), null);
    const msg = h('p', 'ai-replay-msg');
    const say = (text: string, warn = false): void => { msg.textContent = text; msg.classList.toggle('warn', warn); };
    const start = (t: number): void => {
      const where = clampGoTo(t, earliest, Date.now());
      if (where.clamped === 'live') { say('That moment has not happened yet: there is nothing to replay.', true); return; }
      host.replay(where.t); close();
    };
    // What is held, plainly.
    body.append(section('What this replay has'), h('div', 'ai-replay-held',
      h('div', '', h('strong', '', 'Candles'), h('span', '', candles !== null ? `from ${when(candles)} (${ago(now - candles)} back)` : 'loading…')),
      h('div', depth !== null ? '' : 'warn', h('strong', '', 'Heatmap, footprint, trades'), h('span', '', depth !== null ? `recorded in this browser from ${when(depth)} (${ago(now - depth)} back)` : 'nothing recorded yet in this browser'))),
      note('The order book and trades are not downloadable history: Ali Charts records them while a page is open. Before the recording starts, a replay plays candles only, with an empty heatmap.'));
    const quick = (label: string, t: number | null, sub: string): HTMLButtonElement | null => t === null || t >= now - Math.min(tf, 60_000) ? null : btn('ai-replay-quick', label, () => start(t), h('strong', '', label), h('small', '', sub));
    body.append(section('Start from'), h('div', 'ai-replay-quicks',
      quick('Start of recording', depth, depth !== null ? when(depth) : ''),
      quick('15 minutes ago', now - 15 * 60_000, depth !== null && now - 15 * 60_000 < depth ? 'candles only before the recording' : 'everything held'),
      quick('1 hour ago', now - 3_600_000, depth !== null && now - 3_600_000 < depth ? 'candles only before the recording' : 'everything held'),
      quick('Today\'s open', new Date(new Date().setHours(0, 0, 0, 0)).getTime(), depth !== null && new Date().setHours(0, 0, 0, 0) < depth ? 'candles only before the recording' : 'everything held')));
    const input = h('input', 'ai-input ai-replay-time'); input.type = 'datetime-local'; input.value = formatDateTime(Math.max(earliest ?? now - 3_600_000, now - 3_600_000), zone);
    input.onkeydown = e => e.stopPropagation();
    const check = (): number | null => {
      const t = parseDateTime(input.value, zone);
      if (t === null) { say('Choose a date and a time.', true); return null; }
      if (depth !== null && t < depth) say(`Before ${when(depth)} only candles are held: the heatmap and footprint fill in from there.`, true);
      else if (depth === null) say('Nothing of the book is recorded yet: the replay will show candles only.', true);
      else say('Everything is held from this moment.');
      return t;
    };
    input.onchange = () => { check(); };
    body.append(section('Or a moment'), h('div', 'ai-replay-row', input, btn('ai-primary', 'Replay', () => { const t = check(); if (t !== null) start(t); }, 'Replay'), btn('ai-dlg-btn', 'Go to', () => { const t = check(); if (t !== null) { host.go(t); close(); } }, 'Go to')), msg,
      note('The replay toolbar plays a candle at a time (½ to 10 a second), steps one candle forward or back (Shift+→ / Shift+←, Shift+↓ plays and pauses), picks another candle and jumps back to real time. Drawings stay and can be added; alerts wait for the live chart.'));
    check();
  });
}
