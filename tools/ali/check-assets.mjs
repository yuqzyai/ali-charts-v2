import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import init from '../../src/app/wasm/hlm_kernels.js';
const wasm = fs.readFileSync('src/app/wasm/hlm_kernels_bg.wasm');
assert(WebAssembly.validate(wasm), 'Invalid kernel');
const result = await init({ module_or_path:wasm });
for (const name of ['spread_levels','raster_columns','blur_rows','merge_by_distance']) assert.equal(typeof result[name],'function',name);
const built = process.argv.includes('--dist');
const dir = built ? 'dist' : 'src/app/public';
const manifest = JSON.parse(fs.readFileSync(path.join(dir,'manifest.webmanifest'),'utf8'));
for (const icon of manifest.icons) {
  const bytes = fs.readFileSync(path.join(dir,icon.src));
  assert.equal(bytes.readUInt32BE(0),0x89504e47);
  assert.equal(bytes.readUInt32BE(16)+'x'+bytes.readUInt32BE(20),icon.sizes);
}
if (built) {
  const all = fs.readdirSync(dir,{recursive:true});
  if (process.env.HLM_SOURCEMAP !== 'on') assert(!all.some(f => f.endsWith('.map')), 'Unexpected source map');
  assert(!all.some(f => /(?:^|[\\/])\.env|moved-site/i.test(f)), 'Unexpected public file');
  const file = all.find(f => f.endsWith('.wasm'));
  assert(file && fs.readFileSync(path.join(dir,file)).equals(wasm), 'Missing or incorrect WASM in dist');
  const main = fs.readFileSync('dist/index.html','utf8');
  for (const [,src] of main.matchAll(/(?:src|href)="([^"#?]+)"/g)) {
    if (!src.includes(':')) assert(fs.existsSync(path.join(dir,src)), 'Missing asset '+src);
  }
}
console.log('Kernel initialization and asset checks passed for '+dir);

