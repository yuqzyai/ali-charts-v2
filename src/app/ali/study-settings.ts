import type { ScriptRecord, OptionValue } from '../script/records.ts';
import { studyOf, studyOptions, studyDefaults, presetOf, type StudyDef } from './studies.ts';
import { dialog, h, row, section, checkRow, select, numberBox, colorSwatch, widthPick, lineStylePick, presetPicker, note, type LineStyle } from './ui.ts';

/** What a study's settings dialog needs of the scripts: the list, and a way to change it. */
export interface StudyHost { readonly records: readonly ScriptRecord[]; setRecords(list: ScriptRecord[]): boolean }

/**
 * A study's settings, as TradingView lays them out: Inputs (its presets, each said in a line, and Custom with the numbers; inputs the presets
 * do not set, like the source, always shown) and Style (each plot's visibility, colour, width and line style; the other colours). Every
 * change shows on the chart at once; Cancel puts the copy back as it was.
 */
export function openStudySettings(host: StudyHost, id: string, tab: 'inputs' | 'style' = 'inputs'): boolean {
  const first = host.records.find(r => r.id === id), d = first ? studyOf(first) : undefined;
  if (!first || !d) return false;
  const before = { ...first, options: { ...first.options } };
  const rec = (): ScriptRecord => host.records.find(r => r.id === id) ?? before;
  const opts = (): Record<string, OptionValue> => studyOptions(d, rec());
  const set = (patch: Record<string, OptionValue>): void => {
    const options = { ...opts(), ...patch };
    host.setRecords(host.records.map(r => r.id === id ? { ...r, options, name: d.title(options) } : r));
  };
  const ui = dialog({
    title: d.name, tab, onCancel: () => host.setRecords(host.records.map(r => r.id === id ? before : r)),
    defaults: [{ label: 'Reset settings', run: () => set(studyDefaults(d)) }],
    tabs: [
      ...(d.inputs.length ? [{ id: 'inputs', label: 'Inputs', build: (body: HTMLElement) => inputsTab(body, d, opts, set, () => presetOf(d, rec())) }] : []),
      { id: 'style', label: 'Style', build: (body: HTMLElement) => styleTab(body, d, opts, set) },
    ],
  });
  void ui;
  return true;
}

function inputRow(i: StudyDef['inputs'][number], o: Record<string, OptionValue>, set: (patch: Record<string, OptionValue>) => void): HTMLElement {
  if (i.kind === 'list') return row(i.label, select((i.choices ?? []).map(c => [c, c] as const), String(o[i.name] ?? i.value), v => set({ [i.name]: v })));
  return row(i.label, numberBox(Number(o[i.name] ?? i.value), { min: i.min, max: i.max, step: i.step, width: 84 }, v => set({ [i.name]: v })));
}

function inputsTab(body: HTMLElement, d: StudyDef, opts: () => Record<string, OptionValue>, set: (patch: Record<string, OptionValue>) => void, preset: () => string): void {
  const byPreset = new Set(d.presets.flatMap(p => Object.keys(p.values)));
  const free = d.inputs.filter(i => !byPreset.has(i.name)), tuned = d.inputs.filter(i => byPreset.has(i.name));
  if (d.presets.length) {
    body.append(presetPicker(d.presets.map(p => ({ id: p.id, name: p.name, text: p.text })), preset(), v => {
      if (v !== 'custom') set({ ...d.presets.find(p => p.id === v)!.values });
    }, box => { const o = opts(); for (const i of tuned) box.append(inputRow(i, o, set)); }, 'Set the lengths and levels yourself.'));
  } else for (const i of tuned) body.append(inputRow(i, opts(), set));
  if (free.length) {
    if (d.presets.length) body.append(section('Also'));
    const o = opts();
    for (const i of free) body.append(inputRow(i, o, set));
  }
  body.append(note(d.desc));
}

function styleTab(body: HTMLElement, d: StudyDef, opts: () => Record<string, OptionValue>, set: (patch: Record<string, OptionValue>) => void): void {
  const o = opts();
  for (const p of d.plots) {
    const k = `p_${p.key}_`;
    body.append(checkRow(p.label, o[`${k}on`] !== false, on => set({ [`${k}on`]: on }),
      colorSwatch(String(o[`${k}color`] ?? p.color), c => set({ [`${k}color`]: c }), { label: `${p.label} colour` }),
      widthPick(Number(o[`${k}width`] ?? p.width ?? 2), w => set({ [`${k}width`]: w })),
      lineStylePick((o[`${k}style`] ?? p.style ?? 'solid') as LineStyle, s => set({ [`${k}style`]: s }))));
  }
  if (d.colors?.length) {
    if (d.plots.length) body.append(section('Colours'));
    for (const c of d.colors) body.append(row(c.label, colorSwatch(String(o[`c_${c.key}`] ?? c.color), v => set({ [`c_${c.key}`]: v }), { label: c.label })));
  }
  if (!d.plots.length && !d.colors?.length) body.append(h('p', 'ai-note', 'This study has no style settings.'));
}
