import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
const DAY = 86400000;
const dayOf = t => new Date(t).toISOString().slice(0,10);
function entries(dir) {
  try { return fs.readdirSync(dir, {withFileTypes: true}); }
  catch (e) { console.warn('Archive directory unavailable', e.code); return []; }
}
export function maintain(root, days, now = Date.now()) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 36500) throw new RangeError('Invalid archive retention');
  if (!fs.existsSync(root) || !fs.lstatSync(root).isDirectory()) return;
  const today = dayOf(now), cutoff = dayOf(now - days * DAY);
  for (const dir of entries(root)) {
    if (!dir.isDirectory() || !/^[A-Z0-9]{2,12}$/.test(dir.name)) continue;
    const base = path.join(root, dir.name);
    for (const entry of entries(base)) {
      const match = /^(\d{4}-\d\d-\d\d)\.jsonl(\.gz)?$/.exec(entry.name);
      if (!entry.isFile() || !match) continue;
      const date = Date.parse(match[1]);
      if (!Number.isFinite(date) || dayOf(date) !== match[1] || match[1] >= today) continue;
      const file = path.join(base,entry.name);
      try {
        const st = fs.lstatSync(file);
        if (!st.isFile() || st.nlink !== 1) continue;
        if (match[1] < cutoff) { fs.unlinkSync(file); continue; }
        if (match[2] || fs.existsSync(file+'.gz') || st.size > 64 * 1024 * 1024) continue;
        const bytes = fs.readFileSync(file);
        const temp = file+'.tmp-'+randomUUID();
        try {
          fs.writeFileSync(temp,zlib.gzipSync(bytes),{flag:'wx',mode:0o600});
          if (!zlib.gunzipSync(fs.readFileSync(temp)).equals(bytes)) continue;
          fs.linkSync(temp,file+'.gz');
          const after = fs.lstatSync(file);
          if (after.ino === st.ino && after.size === st.size && after.mtimeMs === st.mtimeMs) fs.unlinkSync(file);
        } finally { fs.rmSync(temp,{force:true}); }
      } catch (e) { console.warn('Archive maintenance skipped a file', e.code); }
    }
  }
}
