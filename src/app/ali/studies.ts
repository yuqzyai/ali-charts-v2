import { SCRIPT_API, ROW_DEFAULT, MAX_SCRIPTS, type ScriptRecord, type OptionValue } from '../script/records.ts';

/**
 * Ali Charts' technical studies (phase 4): TradingView's classic indicators written in the page's script language, each one a definition
 * here (inputs, plots and their style, presets) from which the script's text is made. Every study can be added more than once: each copy
 * is a script record of its own (`ali-st-<study>-<n>`) holding its input and style values as the script's options.
 *
 * Style options follow one naming: `p_<plot>_on | _color | _width | _style` for a plot's visibility, colour, width and line style, and
 * `c_<name>` for another colour (a fill, a histogram's tones), so the settings dialog lays them out without knowing the study.
 */
export type StudyCategory = 'Moving averages' | 'Bands & channels' | 'Oscillators' | 'Trend' | 'Volatility' | 'Volume';

export interface StudyInput { name: string; label: string; kind: 'number' | 'list'; value: number | string; min?: number; max?: number; step?: number; choices?: readonly string[] }
export interface StudyPlot { key: string; label: string; color: string; width?: number; style?: 'solid' | 'dotted' | 'dashed'; on?: boolean }
export interface StudyColor { key: string; label: string; color: string }
export interface StudyPreset { id: string; name: string; text: string; values: Record<string, number | string> }
export interface StudyDef {
  id: string; name: string; short: string; category: StudyCategory; place: 'map' | 'pane'; desc: string;
  inputs: readonly StudyInput[]; plots: readonly StudyPlot[]; colors?: readonly StudyColor[];
  /** The script's body: `@key` stands for the plot's style arguments (colour, width, line style, visible). */
  body: string;
  presets: readonly StudyPreset[];
  /** The legend's name from the inputs ("EMA 21", "BB 20 2"). */
  title(o: Readonly<Record<string, OptionValue>>): string;
}

const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'] as const;
const src = (value = 'close'): StudyInput => ({ name: 'src', label: 'Source', kind: 'list', value, choices: SOURCES });
const len = (value: number, label = 'Length', name = 'len', min = 1): StudyInput => ({ name, label, kind: 'number', value, min, max: 2000, step: 1 });
const num = (name: string, label: string, value: number, min: number, max: number, step: number): StudyInput => ({ name, label, kind: 'number', value, min, max, step });
/** The chosen source as a series. */
const SRC = `bi = cum(1)
x = src == "open" ? $price.open : src == "high" ? $price.high : src == "low" ? $price.low : src == "hl2" ? ($price.high + $price.low) / 2 : src == "hlc3" ? ($price.high + $price.low + $price.close) / 3 : src == "ohlc4" ? ($price.open + $price.high + $price.low + $price.close) / 4 : $price.close`;
const HLC = `bi = cum(1)
h = $price.high
l = $price.low
c = $price.close`;
const srcName = (o: Readonly<Record<string, OptionValue>>): string => o.src && o.src !== 'close' ? ` ${String(o.src)}` : '';
const n = (o: Readonly<Record<string, OptionValue>>, k: string): string => String(o[k] ?? '');

/** TradingView's palette: blue, orange, purple, teal, red, green, grey. */
const BLUE = '#2962ff', ORANGE = '#ff6d00', PURPLE = '#7e57c2', TEAL = '#089981', RED = '#f23645', GREEN = '#22ab94', GREY = '#787b86', YELLOW = '#fbc02d';
const band = (key: string, label: string): StudyPlot => ({ key, label, color: GREY, width: 1, style: 'dashed' });

const wma = (out: string, of: string, length: string): string => `ws_${out} = 0
for (let i = 0; i < ${length}; i++) { ws_${out} += ${of}[i] * (${length} - i) }
${out} = bi >= ${length} ? ws_${out} / (${length} * (${length} + 1) / 2) : NaN`;

export const STUDIES: readonly StudyDef[] = [
  // ---- moving averages ----
  { id: 'sma', name: 'Moving Average Simple', short: 'SMA', category: 'Moving averages', place: 'map', desc: 'The plain average of the last N closes.',
    inputs: [len(9), src()], plots: [{ key: 'ma', label: 'MA', color: BLUE }],
    body: `${SRC}\nline(sma(x, len), title="MA", @ma)`,
    presets: [
      { id: 'fast', name: 'Fast · 9', text: 'Hugs the price; for scalps and short swings.', values: { len: 9 } },
      { id: 'mid', name: 'Medium · 50', text: 'The trend of the recent past; often support or resistance.', values: { len: 50 } },
      { id: 'slow', name: 'Long · 200', text: 'The long-term trend: price above it is broadly strong.', values: { len: 200 } },
    ], title: o => `SMA ${n(o, 'len')}${srcName(o)}` },
  { id: 'ema', name: 'Moving Average Exponential', short: 'EMA', category: 'Moving averages', place: 'map', desc: 'An average that weights recent closes more, so it turns sooner.',
    inputs: [len(9), src()], plots: [{ key: 'ma', label: 'EMA', color: BLUE }],
    body: `${SRC}\nline(ema(x, len), title="EMA", @ma)`,
    presets: [
      { id: 'fast', name: 'Fast · 9', text: 'Turns with every swing; for entries on low timeframes.', values: { len: 9 } },
      { id: 'swing', name: 'Swing · 21', text: 'The pulse of a swing; pullbacks often stop here.', values: { len: 21 } },
      { id: 'trend', name: 'Trend · 50', text: 'The medium trend.', values: { len: 50 } },
      { id: 'long', name: 'Long · 200', text: 'The long-term trend line most traders watch.', values: { len: 200 } },
    ], title: o => `EMA ${n(o, 'len')}${srcName(o)}` },
  { id: 'wma', name: 'Moving Average Weighted', short: 'WMA', category: 'Moving averages', place: 'map', desc: 'An average with linearly falling weights: newest counts most.',
    inputs: [len(9), src()], plots: [{ key: 'ma', label: 'WMA', color: BLUE }],
    body: `${SRC}\n${wma('w', 'x', 'len')}\nline(w, title="WMA", @ma)`,
    presets: [
      { id: 'fast', name: 'Fast · 9', text: 'Close to the price.', values: { len: 9 } },
      { id: 'mid', name: 'Medium · 30', text: 'A calmer line for swings.', values: { len: 30 } },
      { id: 'slow', name: 'Slow · 100', text: 'The broader trend.', values: { len: 100 } },
    ], title: o => `WMA ${n(o, 'len')}${srcName(o)}` },
  { id: 'vwma', name: 'Volume Weighted Moving Average', short: 'VWMA', category: 'Moving averages', place: 'map', desc: 'An average where candles that traded more count more.',
    inputs: [len(20), src()], plots: [{ key: 'ma', label: 'VWMA', color: BLUE }],
    body: `${SRC}\nv = $price.volume\nsv = sum(v, len)\nline(sv > 0 ? sum(x * v, len) / sv : NaN, title="VWMA", @ma)`,
    presets: [
      { id: 'fast', name: 'Fast · 10', text: 'Follows where volume traded lately.', values: { len: 10 } },
      { id: 'std', name: 'Standard · 20', text: 'The usual setting.', values: { len: 20 } },
      { id: 'slow', name: 'Slow · 50', text: 'The volume-backed trend.', values: { len: 50 } },
    ], title: o => `VWMA ${n(o, 'len')}${srcName(o)}` },
  { id: 'hma', name: 'Hull Moving Average', short: 'HMA', category: 'Moving averages', place: 'map', desc: 'A fast, smooth average with very little lag.',
    inputs: [len(9, 'Length', 'len', 2), src()], plots: [{ key: 'ma', label: 'HMA', color: BLUE }],
    body: `${SRC}\nhalf = Math.max(1, Math.round(len / 2))\nroot = Math.max(1, Math.round(Math.sqrt(len)))\n${wma('wh', 'x', 'half')}\n${wma('wf', 'x', 'len')}\nd = 2 * wh - wf\n${wma('hull0', 'd', 'root')}\nhull = bi >= len + root ? hull0 : NaN\nline(hull, title="HMA", @ma)`,
    presets: [
      { id: 'fast', name: 'Fast · 9', text: 'Very quick turns.', values: { len: 9 } },
      { id: 'mid', name: 'Medium · 21', text: 'Swings without much lag.', values: { len: 21 } },
      { id: 'slow', name: 'Slow · 55', text: 'A smooth trend line.', values: { len: 55 } },
    ], title: o => `HMA ${n(o, 'len')}${srcName(o)}` },
  { id: 'macross', name: 'MA Cross', short: 'MA Cross', category: 'Moving averages', place: 'map', desc: 'A fast and a slow average; their crossings mark trend changes.',
    inputs: [len(9, 'Fast length', 'fast'), len(21, 'Slow length', 'slow'), { name: 'type', label: 'Average', kind: 'list', value: 'EMA', choices: ['EMA', 'SMA'] }, src()],
    plots: [{ key: 'fast', label: 'Fast', color: TEAL }, { key: 'slow', label: 'Slow', color: RED }],
    body: `${SRC}\nf = type == "SMA" ? sma(x, fast) : ema(x, fast)\ns = type == "SMA" ? sma(x, slow) : ema(x, slow)\nline(f, title="Fast", @fast)\nline(s, title="Slow", @slow)`,
    presets: [
      { id: 'short', name: '9 / 21', text: 'Short-term crosses: early, with more false signals.', values: { fast: 9, slow: 21 } },
      { id: 'mid', name: '20 / 50', text: 'Swing crosses.', values: { fast: 20, slow: 50 } },
      { id: 'golden', name: '50 / 200', text: 'The golden and death cross: slow, long-term.', values: { fast: 50, slow: 200 } },
    ], title: o => `MA Cross ${n(o, 'fast')} ${n(o, 'slow')} ${n(o, 'type')}` },

  // ---- bands and channels ----
  { id: 'bb', name: 'Bollinger Bands', short: 'BB', category: 'Bands & channels', place: 'map', desc: 'An average with bands N standard deviations away: wide when the price swings, narrow when it rests.',
    inputs: [len(20), num('mult', 'StdDev', 2, 0.1, 10, 0.1), src()],
    plots: [{ key: 'basis', label: 'Basis', color: ORANGE, width: 1 }, { key: 'upper', label: 'Upper', color: BLUE, width: 1 }, { key: 'lower', label: 'Lower', color: BLUE, width: 1 }],
    colors: [{ key: 'fill', label: 'Background', color: 'rgba(33,150,243,0.06)' }],
    body: `${SRC}\nmid = sma(x, len)\nsd = Math.sqrt(Math.max(0, sma(x * x, len) - mid * mid))\nup = mid + mult * sd\ndn = mid - mult * sd\ncloudarea(dn, up, positiveColor=c_fill, negativeColor=c_fill, higherLineColor="rgba(0,0,0,0)", lowerLineColor="rgba(0,0,0,0)", title="Background")\nline(mid, title="Basis", @basis)\nline(up, title="Upper", @upper)\nline(dn, title="Lower", @lower)`,
    presets: [
      { id: 'std', name: 'Standard · 20, 2', text: 'The classic: about 95% of closes inside the bands.', values: { len: 20, mult: 2 } },
      { id: 'tight', name: 'Tight · 20, 1.5', text: 'Bands closer to the price: more touches, earlier warnings.', values: { len: 20, mult: 1.5 } },
      { id: 'wide', name: 'Wide · 20, 2.5', text: 'Only real extremes reach the bands.', values: { len: 20, mult: 2.5 } },
      { id: 'fast', name: 'Fast · 10, 1.5', text: 'For short-term moves on low timeframes.', values: { len: 10, mult: 1.5 } },
    ], title: o => `BB ${n(o, 'len')} ${n(o, 'mult')}${srcName(o)}` },
  { id: 'kc', name: 'Keltner Channels', short: 'KC', category: 'Bands & channels', place: 'map', desc: 'An EMA with bands a multiple of the average true range away.',
    inputs: [len(20), num('mult', 'Multiplier', 2, 0.1, 10, 0.1), len(10, 'ATR length', 'atrLen'), src()],
    plots: [{ key: 'basis', label: 'Basis', color: BLUE, width: 1 }, { key: 'upper', label: 'Upper', color: BLUE, width: 1 }, { key: 'lower', label: 'Lower', color: BLUE, width: 1 }],
    colors: [{ key: 'fill', label: 'Background', color: 'rgba(33,150,243,0.05)' }],
    body: `${SRC}\n${HLC}\ntr = Math.max(h - l, Math.abs(h - (bi > 1 ? c[1] : c)), Math.abs(l - (bi > 1 ? c[1] : c)))\natr = rma(tr, atrLen)\nmid = ema(x, len)\ncloudarea(mid - mult * atr, mid + mult * atr, positiveColor=c_fill, negativeColor=c_fill, higherLineColor="rgba(0,0,0,0)", lowerLineColor="rgba(0,0,0,0)", title="Background")\nline(mid, title="Basis", @basis)\nline(mid + mult * atr, title="Upper", @upper)\nline(mid - mult * atr, title="Lower", @lower)`,
    presets: [
      { id: 'std', name: 'Standard · 20, 2', text: 'The usual channel.', values: { len: 20, mult: 2, atrLen: 10 } },
      { id: 'tight', name: 'Tight · 20, 1.5', text: 'A narrower channel for breakouts.', values: { len: 20, mult: 1.5, atrLen: 10 } },
      { id: 'wide', name: 'Wide · 20, 3', text: 'Only strong moves leave it.', values: { len: 20, mult: 3, atrLen: 10 } },
    ], title: o => `KC ${n(o, 'len')} ${n(o, 'mult')}` },
  { id: 'dc', name: 'Donchian Channels', short: 'DC', category: 'Bands & channels', place: 'map', desc: 'The highest high and lowest low of the last N candles, and their middle.',
    inputs: [len(20)],
    plots: [{ key: 'upper', label: 'Upper', color: BLUE, width: 1 }, { key: 'basis', label: 'Basis', color: ORANGE, width: 1 }, { key: 'lower', label: 'Lower', color: BLUE, width: 1 }],
    colors: [{ key: 'fill', label: 'Background', color: 'rgba(33,150,243,0.05)' }],
    body: `hi = highest($price.high, len)\nlo = lowest($price.low, len)\ncloudarea(lo, hi, positiveColor=c_fill, negativeColor=c_fill, higherLineColor="rgba(0,0,0,0)", lowerLineColor="rgba(0,0,0,0)", title="Background")\nline(hi, title="Upper", @upper)\nline((hi + lo) / 2, title="Basis", @basis)\nline(lo, title="Lower", @lower)`,
    presets: [
      { id: 'short', name: 'Short · 10', text: 'Recent range; quick breakouts.', values: { len: 10 } },
      { id: 'std', name: 'Standard · 20', text: 'The classic turtle breakout range.', values: { len: 20 } },
      { id: 'long', name: 'Long · 55', text: 'Long breakouts only.', values: { len: 55 } },
    ], title: o => `DC ${n(o, 'len')}` },
  { id: 'linreg', name: 'Linear Regression Curve', short: 'LinReg', category: 'Trend', place: 'map', desc: 'The end of a straight line fitted to the last N closes, candle by candle.',
    inputs: [len(50, 'Length', 'len', 2), src()], plots: [{ key: 'lr', label: 'Curve', color: PURPLE }],
    body: `${SRC}\nline(linreg(x, len), title="LinReg", @lr)`,
    presets: [
      { id: 'fast', name: 'Fast · 20', text: 'Tracks short swings.', values: { len: 20 } },
      { id: 'std', name: 'Standard · 50', text: 'The medium trend, smoothed.', values: { len: 50 } },
      { id: 'slow', name: 'Slow · 100', text: 'The broad direction.', values: { len: 100 } },
    ], title: o => `LinReg ${n(o, 'len')}${srcName(o)}` },
  { id: 'supertrend', name: 'Supertrend', short: 'Supertrend', category: 'Trend', place: 'map', desc: 'A trailing stop line a multiple of ATR from the price: green under an uptrend, red over a downtrend.',
    inputs: [len(10, 'ATR length', 'atrLen'), num('factor', 'Factor', 3, 0.5, 20, 0.1)],
    plots: [{ key: 'st', label: 'Supertrend', color: GREEN }], colors: [{ key: 'up', label: 'Up trend', color: GREEN }, { key: 'down', label: 'Down trend', color: RED }],
    body: `${HLC}\ntr = Math.max(h - l, Math.abs(h - (bi > 1 ? c[1] : c)), Math.abs(l - (bi > 1 ? c[1] : c)))\natr = rma(tr, atrLen)\nmid = (h + l) / 2\nbu = mid - factor * atr\nbd = mid + factor * atr\npu = fu[1] > 0 ? fu[1] : bu\npd = fd[1] > 0 ? fd[1] : bd\nfu = c[1] > pu ? Math.max(bu, pu) : bu\nfd = c[1] < pd ? Math.min(bd, pd) : bd\nprev = dir[1] == -1 ? -1 : 1\ndir = prev == -1 && c > pd ? 1 : prev == 1 && c < pu ? -1 : prev\nline({time: time, value: dir == 1 ? fu : fd, color: dir == 1 ? c_up : c_down}, title="Supertrend", @st)`,
    presets: [
      { id: 'std', name: 'Standard · 10, 3', text: 'The usual: holds through normal pullbacks.', values: { atrLen: 10, factor: 3 } },
      { id: 'tight', name: 'Tight · 10, 2', text: 'Flips sooner; more signals, more noise.', values: { atrLen: 10, factor: 2 } },
      { id: 'loose', name: 'Loose · 14, 4', text: 'Stays with big trends; flips rarely.', values: { atrLen: 14, factor: 4 } },
    ], title: o => `Supertrend ${n(o, 'atrLen')} ${n(o, 'factor')}` },

  // ---- oscillators ----
  { id: 'rsi', name: 'Relative Strength Index', short: 'RSI', category: 'Oscillators', place: 'pane', desc: 'Momentum from 0 to 100: over 70 stretched up, under 30 stretched down.',
    inputs: [len(14), src(), num('upper', 'Upper band', 70, 50, 100, 1), num('lower', 'Lower band', 30, 0, 50, 1)],
    plots: [{ key: 'rsi', label: 'RSI', color: PURPLE }, band('upper', 'Upper band'), { ...band('mid', 'Middle band'), style: 'dotted' }, band('lower', 'Lower band')],
    colors: [{ key: 'fill', label: 'Background', color: 'rgba(126,87,194,0.08)' }],
    body: `${SRC}\nup = rma(Math.max(x - (bi > 1 ? x[1] : x), 0), len)\ndn = rma(Math.max((bi > 1 ? x[1] : x) - x, 0), len)\nr = dn == 0 ? 100 : 100 - 100 / (1 + up / dn)\ncloudarea(lower, upper, positiveColor=c_fill, negativeColor=c_fill, higherLineColor="rgba(0,0,0,0)", lowerLineColor="rgba(0,0,0,0)", title="Background")\nline(r, title="RSI", @rsi)\nline(upper, title="Upper", @upper)\nline(50, title="Middle", @mid)\nline(lower, title="Lower", @lower)`,
    presets: [
      { id: 'std', name: 'Standard · 14 (70 / 30)', text: 'The classic setting.', values: { len: 14, upper: 70, lower: 30 } },
      { id: 'fast', name: 'Fast · 7 (80 / 20)', text: 'Quicker, so the bands are wider to keep signals rare.', values: { len: 7, upper: 80, lower: 20 } },
      { id: 'smooth', name: 'Smooth · 21 (70 / 30)', text: 'Calmer; fewer, slower signals.', values: { len: 21, upper: 70, lower: 30 } },
    ], title: o => `RSI ${n(o, 'len')}${srcName(o)}` },
  { id: 'macd', name: 'MACD', short: 'MACD', category: 'Oscillators', place: 'pane', desc: 'The gap between a fast and a slow EMA, its signal line and the histogram between them.',
    inputs: [len(12, 'Fast length', 'fast'), len(26, 'Slow length', 'slow'), len(9, 'Signal smoothing', 'sig'), src()],
    plots: [{ key: 'macd', label: 'MACD', color: BLUE, width: 1 }, { key: 'signal', label: 'Signal', color: ORANGE, width: 1 }],
    colors: [{ key: 'hup', label: 'Histogram above 0', color: 'rgba(38,166,154,0.7)' }, { key: 'hdown', label: 'Histogram below 0', color: 'rgba(255,82,82,0.7)' }],
    body: `${SRC}\nm = ema(x, fast) - ema(x, slow)\ns = ema(m, sig)\nhistogram(m - s, title="Histogram", color=m - s >= 0 ? c_hup : c_hdown)\nline(m, title="MACD", @macd)\nline(s, title="Signal", @signal)`,
    presets: [
      { id: 'std', name: 'Standard · 12, 26, 9', text: 'The classic setting.', values: { fast: 12, slow: 26, sig: 9 } },
      { id: 'fast', name: 'Fast · 8, 17, 9', text: 'Crosses sooner; for shorter swings.', values: { fast: 8, slow: 17, sig: 9 } },
      { id: 'slow', name: 'Slow · 19, 39, 9', text: 'Fewer, more reliable crosses.', values: { fast: 19, slow: 39, sig: 9 } },
    ], title: o => `MACD ${n(o, 'fast')} ${n(o, 'slow')} ${n(o, 'sig')}` },
  { id: 'stoch', name: 'Stochastic', short: 'Stoch', category: 'Oscillators', place: 'pane', desc: 'Where the close sits in the recent high–low range, 0 to 100, with its average.',
    inputs: [len(14, '%K length', 'kLen'), len(1, '%K smoothing', 'kSmooth'), len(3, '%D smoothing', 'dSmooth'), num('upper', 'Upper band', 80, 50, 100, 1), num('lower', 'Lower band', 20, 0, 50, 1)],
    plots: [{ key: 'k', label: '%K', color: BLUE, width: 1 }, { key: 'd', label: '%D', color: ORANGE, width: 1 }, band('upper', 'Upper band'), band('lower', 'Lower band')],
    colors: [{ key: 'fill', label: 'Background', color: 'rgba(33,150,243,0.07)' }],
    body: `${HLC}\nk = sma(stoch(c, h, l, kLen), kSmooth)\nd = sma(k, dSmooth)\ncloudarea(lower, upper, positiveColor=c_fill, negativeColor=c_fill, higherLineColor="rgba(0,0,0,0)", lowerLineColor="rgba(0,0,0,0)", title="Background")\nline(k, title="%K", @k)\nline(d, title="%D", @d)\nline(upper, title="Upper", @upper)\nline(lower, title="Lower", @lower)`,
    presets: [
      { id: 'fast', name: 'Fast · 5, 1, 3', text: 'Very quick; many signals.', values: { kLen: 5, kSmooth: 1, dSmooth: 3 } },
      { id: 'std', name: 'Standard · 14, 1, 3', text: 'The usual setting.', values: { kLen: 14, kSmooth: 1, dSmooth: 3 } },
      { id: 'slow', name: 'Slow · 14, 3, 3', text: 'The slow stochastic: smoother lines.', values: { kLen: 14, kSmooth: 3, dSmooth: 3 } },
    ], title: o => `Stoch ${n(o, 'kLen')} ${n(o, 'kSmooth')} ${n(o, 'dSmooth')}` },
  { id: 'stochrsi', name: 'Stochastic RSI', short: 'Stoch RSI', category: 'Oscillators', place: 'pane', desc: 'The stochastic of the RSI: a faster, more sensitive momentum gauge.',
    inputs: [len(3, 'K', 'kSmooth'), len(3, 'D', 'dSmooth'), len(14, 'RSI length', 'rsiLen'), len(14, 'Stochastic length', 'stLen'), src()],
    plots: [{ key: 'k', label: 'K', color: BLUE, width: 1 }, { key: 'd', label: 'D', color: ORANGE, width: 1 }, band('upper', 'Upper band'), band('lower', 'Lower band')],
    body: `${SRC}\nup = rma(Math.max(x - (bi > 1 ? x[1] : x), 0), rsiLen)\ndn = rma(Math.max((bi > 1 ? x[1] : x) - x, 0), rsiLen)\nr = dn == 0 ? 100 : 100 - 100 / (1 + up / dn)\nk = sma(stoch(r, r, r, stLen), kSmooth)\nd = sma(k, dSmooth)\nline(k, title="K", @k)\nline(d, title="D", @d)\nline(80, title="Upper", @upper)\nline(20, title="Lower", @lower)`,
    presets: [
      { id: 'std', name: 'Standard · 3, 3, 14, 14', text: 'The usual setting.', values: { kSmooth: 3, dSmooth: 3, rsiLen: 14, stLen: 14 } },
      { id: 'fast', name: 'Fast · 3, 3, 7, 7', text: 'Very sensitive.', values: { kSmooth: 3, dSmooth: 3, rsiLen: 7, stLen: 7 } },
      { id: 'smooth', name: 'Smooth · 5, 5, 21, 21', text: 'Calmer turns.', values: { kSmooth: 5, dSmooth: 5, rsiLen: 21, stLen: 21 } },
    ], title: o => `Stoch RSI ${n(o, 'kSmooth')} ${n(o, 'dSmooth')} ${n(o, 'rsiLen')} ${n(o, 'stLen')}` },
  { id: 'cci', name: 'Commodity Channel Index', short: 'CCI', category: 'Oscillators', place: 'pane', desc: 'How far the typical price is from its average, in mean deviations: over +100 strong, under −100 weak.',
    inputs: [len(20, 'Length', 'len', 2), src('hlc3')],
    plots: [{ key: 'cci', label: 'CCI', color: BLUE }, band('upper', 'Upper band'), band('lower', 'Lower band')],
    body: `${SRC}\nma = sma(x, len)\nmd = 0\nfor (let i = 0; i < len; i++) { md += Math.abs(x[i] - ma) }\nmd = md / len\nline(md > 0 ? (x - ma) / (0.015 * md) : NaN, title="CCI", @cci)\nline(100, title="Upper", @upper)\nline(-100, title="Lower", @lower)`,
    presets: [
      { id: 'fast', name: 'Fast · 14', text: 'Quick swings.', values: { len: 14 } },
      { id: 'std', name: 'Standard · 20', text: 'The usual setting.', values: { len: 20 } },
      { id: 'slow', name: 'Slow · 50', text: 'Longer cycles.', values: { len: 50 } },
    ], title: o => `CCI ${n(o, 'len')}${srcName(o) === ' hlc3' ? '' : srcName(o)}` },
  { id: 'willr', name: 'Williams %R', short: '%R', category: 'Oscillators', place: 'pane', desc: 'The close against the recent range, 0 to −100: over −20 overbought, under −80 oversold.',
    inputs: [len(14)], plots: [{ key: 'r', label: '%R', color: PURPLE }, band('upper', 'Upper band'), band('lower', 'Lower band')],
    body: `${HLC}\nhh = highest(h, len)\nll = lowest(l, len)\nline(hh > ll ? (hh - c) / (hh - ll) * -100 : NaN, title="%R", @r)\nline(-20, title="Upper", @upper)\nline(-80, title="Lower", @lower)`,
    presets: [
      { id: 'fast', name: 'Fast · 7', text: 'Very sensitive.', values: { len: 7 } },
      { id: 'std', name: 'Standard · 14', text: 'The usual setting.', values: { len: 14 } },
      { id: 'slow', name: 'Slow · 28', text: 'Calmer.', values: { len: 28 } },
    ], title: o => `%R ${n(o, 'len')}` },
  { id: 'mom', name: 'Momentum', short: 'Mom', category: 'Oscillators', place: 'pane', desc: 'The close minus the close N candles ago.',
    inputs: [len(10), src()], plots: [{ key: 'm', label: 'Momentum', color: BLUE }, { ...band('zero', 'Zero line'), style: 'dotted' }],
    body: `${SRC}\nline(bi > len ? x - x[len] : NaN, title="Momentum", @m)\nline(0, title="Zero", @zero)`,
    presets: [
      { id: 'fast', name: 'Fast · 5', text: 'Short bursts.', values: { len: 5 } },
      { id: 'std', name: 'Standard · 10', text: 'The usual setting.', values: { len: 10 } },
      { id: 'slow', name: 'Slow · 20', text: 'Broader momentum.', values: { len: 20 } },
    ], title: o => `Mom ${n(o, 'len')}${srcName(o)}` },
  { id: 'roc', name: 'Rate Of Change', short: 'ROC', category: 'Oscillators', place: 'pane', desc: 'The percent change over the last N candles.',
    inputs: [len(9), src()], plots: [{ key: 'roc', label: 'ROC', color: BLUE }, { ...band('zero', 'Zero line'), style: 'dotted' }],
    body: `${SRC}\nline(bi > len && x[len] != 0 ? 100 * (x - x[len]) / x[len] : NaN, title="ROC", @roc)\nline(0, title="Zero", @zero)`,
    presets: [
      { id: 'fast', name: 'Fast · 5', text: 'Short-term change.', values: { len: 5 } },
      { id: 'std', name: 'Standard · 9', text: 'The usual setting.', values: { len: 9 } },
      { id: 'slow', name: 'Slow · 25', text: 'Longer change.', values: { len: 25 } },
    ], title: o => `ROC ${n(o, 'len')}${srcName(o)}` },
  { id: 'ao', name: 'Awesome Oscillator', short: 'AO', category: 'Oscillators', place: 'pane', desc: 'A 5-candle against a 34-candle average of the middle price, as a histogram: green rising, red falling.',
    inputs: [len(5, 'Fast', 'fast'), len(34, 'Slow', 'slow')], plots: [],
    colors: [{ key: 'up', label: 'Rising', color: 'rgba(8,153,129,0.8)' }, { key: 'down', label: 'Falling', color: 'rgba(242,54,69,0.8)' }],
    body: `bi = cum(1)\nmid = ($price.high + $price.low) / 2\nao = sma(mid, fast) - sma(mid, slow)\nhistogram(ao, title="AO", color=ao >= (bi > 1 ? ao[1] : ao) ? c_up : c_down)`,
    presets: [
      { id: 'std', name: 'Standard · 5, 34', text: 'The classic setting.', values: { fast: 5, slow: 34 } },
      { id: 'fast', name: 'Fast · 3, 21', text: 'Quicker turns.', values: { fast: 3, slow: 21 } },
    ], title: o => `AO ${n(o, 'fast')} ${n(o, 'slow')}` },
  { id: 'mfi', name: 'Money Flow Index', short: 'MFI', category: 'Volume', place: 'pane', desc: 'An RSI weighted by volume: over 80 overbought, under 20 oversold.',
    inputs: [len(14), num('upper', 'Upper band', 80, 50, 100, 1), num('lower', 'Lower band', 20, 0, 50, 1)],
    plots: [{ key: 'mfi', label: 'MF', color: PURPLE }, band('upper', 'Upper band'), band('lower', 'Lower band')],
    body: `bi = cum(1)\ntp = ($price.high + $price.low + $price.close) / 3\nmf = tp * $price.volume\npos = tp > (bi > 1 ? tp[1] : tp) ? mf : 0\nneg = tp < (bi > 1 ? tp[1] : tp) ? mf : 0\nsp = sum(pos, len)\nsn = sum(neg, len)\nline(sn == 0 ? 100 : 100 - 100 / (1 + sp / sn), title="MF", @mfi)\nline(upper, title="Upper", @upper)\nline(lower, title="Lower", @lower)`,
    presets: [
      { id: 'std', name: 'Standard · 14', text: 'The usual setting.', values: { len: 14, upper: 80, lower: 20 } },
      { id: 'fast', name: 'Fast · 7', text: 'Quicker, wider bands.', values: { len: 7, upper: 85, lower: 15 } },
      { id: 'slow', name: 'Slow · 21', text: 'Calmer.', values: { len: 21, upper: 80, lower: 20 } },
    ], title: o => `MFI ${n(o, 'len')}` },
  { id: 'adx', name: 'Directional Movement Index', short: 'DMI', category: 'Trend', place: 'pane', desc: 'ADX for the trend\'s strength (over 25 trending), with +DI and −DI for its direction.',
    inputs: [len(14, 'DI length', 'len'), len(14, 'ADX smoothing', 'smooth')],
    plots: [{ key: 'adx', label: 'ADX', color: RED }, { key: 'plus', label: '+DI', color: BLUE, width: 1 }, { key: 'minus', label: '−DI', color: ORANGE, width: 1 }, { ...band('key', 'Key level 25'), on: false }],
    body: `${HLC}\nupm = h - (bi > 1 ? h[1] : h)\ndnm = (bi > 1 ? l[1] : l) - l\npdm = upm > dnm && upm > 0 ? upm : 0\nndm = dnm > upm && dnm > 0 ? dnm : 0\ntr = Math.max(h - l, Math.abs(h - (bi > 1 ? c[1] : c)), Math.abs(l - (bi > 1 ? c[1] : c)))\natr = rma(tr, len)\npdi = atr > 0 ? 100 * rma(pdm, len) / atr : 0\nndi = atr > 0 ? 100 * rma(ndm, len) / atr : 0\ndx = pdi + ndi > 0 ? 100 * Math.abs(pdi - ndi) / (pdi + ndi) : 0\nadx = rma(dx, smooth)\nline(bi >= len + smooth ? adx : NaN, title="ADX", @adx)\nline(pdi, title="+DI", @plus)\nline(ndi, title="-DI", @minus)\nline(25, title="25", @key)`,
    presets: [
      { id: 'std', name: 'Standard · 14, 14', text: 'The usual setting.', values: { len: 14, smooth: 14 } },
      { id: 'fast', name: 'Fast · 7, 7', text: 'Reacts sooner.', values: { len: 7, smooth: 7 } },
    ], title: o => `DMI ${n(o, 'len')} ${n(o, 'smooth')}` },

  // ---- volatility ----
  { id: 'atr', name: 'Average True Range', short: 'ATR', category: 'Volatility', place: 'pane', desc: 'How far the price moves in a candle on average, gaps included.',
    inputs: [len(14), { name: 'smoothing', label: 'Smoothing', kind: 'list', value: 'RMA', choices: ['RMA', 'SMA', 'EMA'] }],
    plots: [{ key: 'atr', label: 'ATR', color: RED }],
    body: `${HLC}\ntr = Math.max(h - l, Math.abs(h - (bi > 1 ? c[1] : c)), Math.abs(l - (bi > 1 ? c[1] : c)))\nline(smoothing == "SMA" ? sma(tr, len) : smoothing == "EMA" ? ema(tr, len) : rma(tr, len), title="ATR", @atr)`,
    presets: [
      { id: 'std', name: 'Standard · 14', text: 'The usual setting.', values: { len: 14 } },
      { id: 'fast', name: 'Fast · 7', text: 'Recent volatility.', values: { len: 7 } },
      { id: 'slow', name: 'Slow · 28', text: 'The broader volatility.', values: { len: 28 } },
    ], title: o => `ATR ${n(o, 'len')} ${n(o, 'smoothing')}` },
  { id: 'bbw', name: 'Bollinger BandWidth', short: 'BBW', category: 'Volatility', place: 'pane', desc: 'The width of the Bollinger Bands as a share of their middle: low values come before big moves.',
    inputs: [len(20), num('mult', 'StdDev', 2, 0.1, 10, 0.1), src()], plots: [{ key: 'w', label: 'BBW', color: BLUE }],
    body: `${SRC}\nmid = sma(x, len)\nsd = Math.sqrt(Math.max(0, sma(x * x, len) - mid * mid))\nline(mid != 0 ? 2 * mult * sd / mid : NaN, title="BBW", @w)`,
    presets: [
      { id: 'std', name: 'Standard · 20, 2', text: 'Matches the standard Bollinger Bands.', values: { len: 20, mult: 2 } },
      { id: 'fast', name: 'Fast · 10, 1.5', text: 'Short squeezes.', values: { len: 10, mult: 1.5 } },
    ], title: o => `BBW ${n(o, 'len')} ${n(o, 'mult')}` },

  // ---- volume ----
  { id: 'obv', name: 'On Balance Volume', short: 'OBV', category: 'Volume', place: 'pane', desc: 'A running total of volume, added on up candles and taken away on down ones.',
    inputs: [len(0, 'Smoothing (0 = off)', 'smooth', 0)], plots: [{ key: 'obv', label: 'OBV', color: BLUE }, { key: 'ma', label: 'Smoothing', color: YELLOW, width: 1 }],
    body: `bi = cum(1)\nc = $price.close\nv = $price.volume\nobv = cum(c > (bi > 1 ? c[1] : c) ? v : c < (bi > 1 ? c[1] : c) ? -v : 0)\nline(obv, title="OBV", @obv)\nline(smooth > 0 ? sma(obv, smooth) : NaN, title="Smoothing", @ma)`,
    presets: [
      { id: 'plain', name: 'Plain', text: 'The running total only.', values: { smooth: 0 } },
      { id: 'smooth', name: 'With a 20 average', text: 'Crosses of its average show volume turning.', values: { smooth: 20 } },
    ], title: () => 'OBV' },
  { id: 'cmf', name: 'Chaikin Money Flow', short: 'CMF', category: 'Volume', place: 'pane', desc: 'Volume weighted by where each candle closed in its range, over N candles: above 0 buying, below 0 selling.',
    inputs: [len(20)], plots: [{ key: 'cmf', label: 'CMF', color: TEAL }, { ...band('zero', 'Zero line'), style: 'dotted' }],
    body: `${HLC}\nv = $price.volume\nmfv = h > l ? ((c - l) - (h - c)) / (h - l) * v : 0\nsv = sum(v, len)\nline(sv > 0 ? sum(mfv, len) / sv : NaN, title="CMF", @cmf)\nline(0, title="Zero", @zero)`,
    presets: [
      { id: 'std', name: 'Standard · 20', text: 'The usual setting.', values: { len: 20 } },
      { id: 'slow', name: 'Slow · 50', text: 'The broader flow.', values: { len: 50 } },
    ], title: o => `CMF ${n(o, 'len')}` },
  { id: 'ad', name: 'Accumulation/Distribution', short: 'A/D', category: 'Volume', place: 'pane', desc: 'A running total of volume weighted by where each candle closed in its range.',
    inputs: [], plots: [{ key: 'ad', label: 'A/D', color: BLUE }],
    body: `${HLC}\nline(cum(h > l ? ((c - l) - (h - c)) / (h - l) * $price.volume : 0), title="A/D", @ad)`,
    presets: [], title: () => 'A/D' },
];

export const STUDY_CATEGORIES: readonly StudyCategory[] = ['Moving averages', 'Bands & channels', 'Trend', 'Oscillators', 'Volatility', 'Volume'];
export const studyDef = (id: string): StudyDef | undefined => STUDIES.find(s => s.id === id);

// ---- the script's text --------------------------------------------------------------------------------------------------------------

const q = (s: string): string => JSON.stringify(s);
const lineStyleExpr = (k: string): string => `(p_${k}_style == "dotted" ? 1 : p_${k}_style == "dashed" ? 2 : 0)`;

/** The script's text for a study: its inputs and style as options, then its body with the plots' style arguments filled in. */
export function studySource(d: StudyDef): string {
  const out = [`// ${d.name} (Ali Charts study "${d.id}"). Its settings are in the indicator's Settings dialog.`];
  for (const i of d.inputs) {
    if (i.kind === 'list') out.push(`${i.name} = option(type=list, default=${q(String(i.value))}, options=[${(i.choices ?? []).map(q).join(', ')}], label=${q(i.label)})`);
    else out.push(`${i.name} = option(type=number, default=${i.value}, min=${i.min ?? 0}, max=${i.max ?? 100000}, step=${i.step ?? 1}, label=${q(i.label)})`);
  }
  for (const p of d.plots) {
    out.push(`p_${p.key}_on = option(type=checkbox, default=${p.on === false ? 'false' : 'true'}, label=${q(p.label)})`,
      `p_${p.key}_color = option(type=color, default=${q(p.color)}, label=${q(`${p.label} colour`)})`,
      `p_${p.key}_width = option(type=number, default=${p.width ?? 2}, min=1, max=4, step=1, label=${q(`${p.label} width`)})`,
      `p_${p.key}_style = option(type=list, default=${q(p.style ?? 'solid')}, options=["solid", "dotted", "dashed"], label=${q(`${p.label} style`)})`);
  }
  for (const c of d.colors ?? []) out.push(`c_${c.key} = option(type=color, default=${q(c.color)}, label=${q(c.label)})`);
  out.push(d.body.replace(/@(\w+)/g, (_, k: string) => `color=p_${k}_color, lineWidth=p_${k}_width, lineStyle=${lineStyleExpr(k)}, visible=p_${k}_on`));
  return out.join('\n') + '\n';
}

/** Every option's default value: inputs and style. */
export function studyDefaults(d: StudyDef): Record<string, OptionValue> {
  const o: Record<string, OptionValue> = {};
  for (const i of d.inputs) o[i.name] = i.value;
  for (const p of d.plots) { o[`p_${p.key}_on`] = p.on !== false; o[`p_${p.key}_color`] = p.color; o[`p_${p.key}_width`] = p.width ?? 2; o[`p_${p.key}_style`] = p.style ?? 'solid'; }
  for (const c of d.colors ?? []) o[`c_${c.key}`] = c.color;
  return o;
}

const PREFIX = 'ali-st-';
/** The study a script record is a copy of, or undefined for any other script. */
export function studyOf(r: Pick<ScriptRecord, 'id'>): StudyDef | undefined {
  if (!r.id.startsWith(PREFIX)) return undefined;
  return studyDef(r.id.slice(PREFIX.length).split('-')[0] ?? '');
}
export const isStudy = (r: Pick<ScriptRecord, 'id'>): boolean => r.id.startsWith(PREFIX);
/** A study record's options, with defaults for any it lacks. */
export const studyOptions = (d: StudyDef, r: ScriptRecord): Record<string, OptionValue> => ({ ...studyDefaults(d), ...r.options });
export const studyTitle = (d: StudyDef, r: ScriptRecord): string => d.title(studyOptions(d, r));

/** A new copy of a study, on, with the given values over its defaults. */
export function newStudy(d: StudyDef, existing: readonly ScriptRecord[], values: Record<string, OptionValue> = {}): ScriptRecord {
  let k = 1; while (existing.some(r => r.id === `${PREFIX}${d.id}-${k}`)) k++;
  const options = { ...studyDefaults(d), ...values };
  return { id: `${PREFIX}${d.id}-${k}`, name: d.title(options), source: studySource(d), options, on: true, api: SCRIPT_API, height: d.place === 'pane' ? 120 : ROW_DEFAULT, place: d.place };
}
export const canAddStudy = (list: readonly ScriptRecord[]): boolean => list.length < MAX_SCRIPTS;

/** The preset whose values the record's options match, or 'custom'. */
export function presetOf(d: StudyDef, r: ScriptRecord): string {
  const o = studyOptions(d, r);
  return d.presets.find(p => Object.entries(p.values).every(([k, v]) => o[k] === v))?.id ?? 'custom';
}

/**
 * The older builds' fixed studies (EMA 20 / 50, SMA 200, Bollinger, RSI, MACD as five scripts with ids `ali-ema` ...): those on become copies
 * of the new studies with the same values, and the five are taken out of the list. Returns null when there was nothing to change.
 */
export function migrateStudies(list: readonly ScriptRecord[]): ScriptRecord[] | null {
  const OLD: Record<string, [string, Record<string, OptionValue>][]> = {
    'ali-ema': [['ema', { len: 20 }], ['ema', { len: 50, p_ma_color: '#ffc44d' }]], 'ali-sma': [['sma', { len: 200, p_ma_color: '#ececee' }]], 'ali-bb': [['bb', {}]], 'ali-rsi': [['rsi', {}]], 'ali-macd': [['macd', {}]],
  };
  if (!list.some(r => r.id in OLD)) return null;
  const out = list.filter(r => !(r.id in OLD));
  for (const r of list) if (r.id in OLD && r.on) for (const [id, values] of OLD[r.id]!) { const d = studyDef(id); if (d) out.push(newStudy(d, out, values)); }
  return out;
}
/** A study copy whose script text is from an older build of its definition gets the current text (its values kept). */
export function refreshStudies(list: readonly ScriptRecord[]): ScriptRecord[] | null {
  let changed = false;
  const out = list.map(r => { const d = studyOf(r); if (!d) return r; const s = studySource(d); if (r.source === s) return r; changed = true; return { ...r, source: s }; });
  return changed ? out : null;
}
