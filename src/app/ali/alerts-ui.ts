import type { Store } from '../store.ts';
import type { DrawController } from '../draw/controller.ts';
import { ALERTABLE, alertPrices, type Drawing } from '../draw/model.ts';
import { describe, toolName } from '../draw/bar.ts';
import { price as fmtPrice } from '../format.ts';
import { toast } from '../toast.ts';
import { btn, h, ib, popover, sheet } from './ui.ts';
import { icon } from './icons.ts';
import { prefs, setPrefs } from './prefs.ts';
import { alertLog, askNotify, clearAlertLog, iosTab, notifyPermission, registerAlertWorker } from './notify.ts';

/**
 * Alerts from the chart (phase 4, item 12): the manager (price alerts, alerts on drawings, notifications, sound, the log) and the chart's
 * right-click menu (an alert at the price under the pointer or on the drawing under it).
 */
export interface AlertsDeps {
  store: Store; draw: DrawController; coin(): string;
  openSound(): void; openDrawingSettings(id: string): void; openChartSettings(): void; invalidate(): void;
}

const pct = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)}%`;

/** Turn sound on with the first alert, so it is heard (the page's alerts sound only with Sounds on). */
function ensureSound(store: Store): void { if (!store.state.sounds.on) store.set({ sounds: { ...store.state.sounds, on: true } }); }

export function addPriceAlert(d: AlertsDeps, price: number): boolean {
  if (!d.draw.addLevel(price, true)) { toast('No alert could be added (drawings locked, or this symbol has 100 drawings).'); return false; }
  ensureSound(d.store); d.invalidate();
  toast(`Alert at ${fmtPrice(price)} on ${d.coin()}: crossing either way`, { ms: 2600 });
  return true;
}

export function setDrawingAlert(d: AlertsDeps, x: Drawing, on: boolean): void {
  if (x.locked) { toast('Unlock the drawing to change its alert.'); return; }
  d.draw.update(x.id, { alert: on }); if (on) ensureSound(d.store); d.invalidate();
  toast(on ? `Alert on: price crossing this ${toolName(x.kind).toLowerCase()}` : 'Alert off', { ms: 2200 });
}

export function openAlertsManager(d: AlertsDeps): void {
  sheet('Alerts', body => {
    const { draw, store } = d, mark = store.state.mark.price;
    const input = h('input', 'ai-search ai-price-in'); input.type = 'number'; input.step = 'any'; input.placeholder = 'Price'; input.value = mark > 0 ? String(Number(mark.toPrecision(6))) : '';
    input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') addBtn.click(); };
    const list = h('div', 'ai-alert-list'), log = h('div', 'ai-alert-log');
    const render = (): void => {
      const now = store.state.mark.price, t = Date.now(), items = draw.list().filter(x => x.alert);
      list.replaceChildren(...items.map(x => {
        const ps = alertPrices(x, t), p = ps[0], dist = now > 0 && p ? p / now - 1 : 0;
        const sub = ps.length ? `${x.kind === 'level' ? (p! > now ? 'Crossing up' : 'Crossing down') : 'Crossing'}${x.text ? ` · ${x.text}` : ''} · ${pct(dist)} away` : 'Not active now (outside its time span)';
        return h('div', 'ai-alert', icon('bell'), h('span', 'ai-alert-text', h('strong', '', x.kind === 'level' ? fmtPrice(x.points[0]!.p) : describe(x)), h('small', '', sub)),
          x.kind === 'level' ? null : ib('settings', 'Drawing settings', () => d.openDrawingSettings(x.id)),
          ib('trash', x.kind === 'level' ? 'Delete this alert and its line' : 'Turn this alert off', () => { if (x.kind === 'level') draw.remove(x.id); else draw.update(x.id, { alert: false }); d.invalidate(); render(); }));
      }));
      if (!items.length) list.append(h('p', 'ai-note', `No alerts on ${d.coin()}. Add one at a price here, or right-click the chart: at a price, or on a trend line, zone or channel.`));
      const entries = alertLog().slice(0, 8);
      log.replaceChildren(...entries.map(e => h('div', 'ai-log-row', h('span', 'muted', new Date(e.at).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })), h('span', '', `${e.coin}: ${e.text}`))));
      if (!entries.length) log.append(h('p', 'ai-note', 'Nothing has fired yet.'));
    };
    const quick = (label: string, f: number): HTMLButtonElement => { const b = btn('ai-chip', label, () => { const m = store.state.mark.price; if (m > 0) input.value = String(Number((m * (1 + f)).toPrecision(6))); }); b.textContent = label; return b; };
    const addBtn = btn('ai-primary', 'Add alert', () => { const v = Number(input.value); if (v > 0 && addPriceAlert(d, v)) render(); }, 'Add alert');
    const sw = (on: boolean, set: (on: boolean) => void): HTMLButtonElement => { const b = h('button', `ai-switch${on ? ' on' : ''}`, h('i')); b.type = 'button'; b.onclick = () => { const next = !b.classList.contains('on'); b.classList.toggle('on', next); set(next); }; return b; };
    const perm = notifyPermission();
    const permText = perm === 'granted' ? 'Allowed by the browser.' : perm === 'denied' ? 'Blocked in the browser\'s site settings: allow notifications for this site there.' : perm === 'unsupported' ? (iosTab() ? 'Safari tabs cannot show notifications.' : 'This browser offers no notifications.') : 'The browser will ask once you turn this on.';
    const notifySw = sw(prefs().notify && perm === 'granted', on => {
      if (!on) { setPrefs({ notify: false }); return; }
      void askNotify().then(p => {
        const ok = p === 'granted'; setPrefs({ notify: ok }); notifySw.classList.toggle('on', ok);
        toast(ok ? 'Notifications on: alerts also show outside this tab' : p === 'denied' ? 'Notifications are blocked for this site in the browser' : 'Notifications are not available here', { ms: 3200 });
      });
    });
    body.append(h('div', 'ai-alert-add', input, addBtn),
      h('div', 'ai-quick', quick('−1%', -0.01), quick('−0.5%', -0.005), quick('Now', 0), quick('+0.5%', 0.005), quick('+1%', 0.01)),
      h('div', 'ai-sec', `On ${d.coin()}`), list,
      h('div', 'ai-sec', 'How you are told'),
      h('div', 'ai-kv ai-sound', h('span', '', 'Sound'), sw(store.state.sounds.on, on => store.set({ sounds: { ...store.state.sounds, on } }))),
      h('div', 'ai-kv ai-sound', h('span', '', 'System notifications', h('small', 'ai-kv-sub', permText)), notifySw),
      h('p', 'ai-note', 'iPhone: in Safari tap Share → Add to Home Screen, open Ali Charts from the Home Screen, then turn notifications on here (iOS 16.4 or later). Alerts are checked while the page or app is open, on the live price of the symbol on screen.'),
      btn('ai-wide-btn', 'Sound settings', () => d.openSound(), 'Sound settings…'),
      h('div', 'ai-sec ai-sec-row', h('span', '', 'Recent'), btn('ai-link', 'Clear', () => { clearAlertLog(); render(); }, 'Clear')), log);
    render();
  }, { tall: true });
}

/** The chart's right-click menu at a price (and on a drawing, when the pointer is on one). */
export function openChartMenu(d: AlertsDeps, at: DOMRect, price: number | null, drawing: Drawing | null, more: { hline(p: number): void; removeAll(): void }): void {
  popover(at, (card, close) => {
    const item = (ic: Parameters<typeof icon>[0], label: string, run: () => void, sub = ''): HTMLButtonElement => {
      const b = btn('ai-menu-row', label, () => { close(); run(); }, icon(ic), h('span', '', label), ...(sub ? [h('small', '', sub)] : [])); delete b.dataset.tip; return b;
    };
    if (drawing) {
      card.append(h('div', 'ai-menu-title', describe(drawing)));
      if (ALERTABLE.includes(drawing.kind)) card.append(drawing.alert ? item('bell', 'Remove alert', () => setDrawingAlert(d, drawing, false)) : item('bell', `Add alert on ${toolName(drawing.kind).toLowerCase()}`, () => setDrawingAlert(d, drawing, true), 'crossing'));
      card.append(item('settings', 'Settings…', () => d.openDrawingSettings(drawing.id)),
        item(drawing.locked ? 'unlock' : 'lock', drawing.locked ? 'Unlock' : 'Lock', () => { d.draw.update(drawing.id, { locked: !drawing.locked }); d.invalidate(); }),
        item('eyeOff', 'Hide', () => { d.draw.update(drawing.id, { hidden: true }); d.invalidate(); }),
        item('copy', 'Clone', () => { d.draw.duplicate(drawing.id); d.invalidate(); }),
        item('trash', 'Remove', () => { d.draw.remove(drawing.id); d.invalidate(); }));
      card.append(h('span', 'ai-tool-sep'));
    }
    if (price && price > 0) {
      card.append(item('bell', `Add alert at ${fmtPrice(price)}`, () => addPriceAlert(d, price), 'Alt+A'),
        item('pen', `Draw horizontal line at ${fmtPrice(price)}`, () => more.hline(price)));
    }
    card.append(item('bell', 'Alerts…', () => openAlertsManager(d)), item('settings', 'Chart settings…', () => d.openChartSettings()));
    if (d.draw.list().length) card.append(item('trash', 'Remove all drawings', () => more.removeAll()));
  }, 'below', 'menu wide');
}

export { registerAlertWorker };
