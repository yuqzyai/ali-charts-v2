import { toast } from '../toast.ts';
import { prefs } from './prefs.ts';

/**
 * Alerts as the person sees them (phase 4, item 12): a toast on the page every time, a system notification when they allowed them, and a
 * log of the last fifty, kept in this browser. The sound is the page's own (sound/alerts.ts, under its Sounds switch).
 */
export interface AlertLogEntry { at: number; text: string; coin: string }
const LOG_KEY = 'ali-alert-log-v1', COOLDOWN_MS = 30_000;
const last = new Map<string, number>();

export const alertLog = (): AlertLogEntry[] => { try { const v = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as AlertLogEntry[]; return Array.isArray(v) ? v : []; } catch { return []; } };
export const clearAlertLog = (): void => localStorage.removeItem(LOG_KEY);

export const notifySupported = (): boolean => typeof window !== 'undefined' && 'Notification' in window;
export const notifyPermission = (): NotificationPermission | 'unsupported' => notifySupported() ? Notification.permission : 'unsupported';
/** Whether this is an iPhone or iPad browser tab (not the app added to the Home Screen), where Safari gives web pages no notifications. */
export const iosTab = (): boolean => /iP(hone|ad|od)/.test(navigator.userAgent) && !(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** The notification-only service worker (public/ali-sw.js), registered once notifications are wanted. */
export function registerAlertWorker(): void {
  try { void navigator.serviceWorker?.register('./ali-sw.js').catch(() => {}); } catch { /* not offered */ }
}

const iosStandalone = (): boolean => /iP(hone|ad|od)/.test(navigator.userAgent) && !iosTab();

export async function askNotify(): Promise<NotificationPermission | 'unsupported'> {
  registerAlertWorker();
  if (!notifySupported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

/** An alert fired: toast, log, and the system notification where allowed. */
export function aliNotify(text: string, key: string, coin: string): void {
  if (!document.documentElement.classList.contains('ali')) return;
  const now = Date.now();
  if ((last.get(key) ?? 0) > now - COOLDOWN_MS) return;
  last.set(key, now);
  toast(`🔔 ${coin}: ${text}`, { ms: 8000 });
  try { localStorage.setItem(LOG_KEY, JSON.stringify([{ at: now, text, coin }, ...alertLog()].slice(0, 50))); } catch { /* full */ }
  if (!prefs().notify || notifyPermission() !== 'granted') return;
  const title = `Ali Charts · ${coin}`, opts: NotificationOptions = { body: text, tag: key };
  // A page added to the Home Screen (iOS 16.4+) shows notifications through its service worker; a desktop tab can make one directly.
  const sw = navigator.serviceWorker;
  if (sw && (sw.controller || iosStandalone())) void sw.ready.then(r => r.showNotification(title, opts)).catch(() => { try { new Notification(title, opts); } catch { /* blocked */ } });
  else { try { new Notification(title, opts); } catch { /* blocked */ } }
}
