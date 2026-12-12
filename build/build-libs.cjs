// Copies the third-party runtime files into addon/lib/ and trims the
// eSpeak NG data inside piper_phonemize to German and English.
// Usage: npm install && npm run build:libs
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const lib = path.join(root, 'addon', 'lib');
const ort = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const piper = path.join(root, 'node_modules', '@diffusionstudio', 'piper-wasm', 'build');
fs.mkdirSync(lib, { recursive: true });

// 1) ONNX Runtime Web – copied unchanged
for (const f of ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  fs.copyFileSync(path.join(ort, f), path.join(lib, f));
}
// 2) piper-phonemize WASM – copied unchanged
fs.copyFileSync(path.join(piper, 'piper_phonemize.wasm'), path.join(lib, 'piper_phonemize.wasm'));

// 3) piper-phonemize data + loader – keep only de/en dictionaries
let js = fs.readFileSync(path.join(piper, 'piper_phonemize.js'), 'utf8');
const data = fs.readFileSync(path.join(piper, 'piper_phonemize.data'));
const start = js.indexOf('loadPackage({') + 'loadPackage('.length;
let depth = 0, end = start;
for (let i = start; i < js.length; i++) {
  if (js[i] === '{') depth++;
  else if (js[i] === '}' && --depth === 0) { end = i + 1; break; }
}
const meta = JSON.parse(js.slice(start, end));
const keep = (f) => {
  if (f.includes('/mbrola_ph/')) return false;
  const m = f.match(/\/([a-z-]+)_dict$/);
  return m ? m[1] === 'de' || m[1] === 'en' : true;
};
const parts = [];
const files = [];
let off = 0;
for (const f of meta.files) {
  if (!keep(f.filename)) continue;
  const buf = data.subarray(f.start, f.end);
  files.push({ ...f, start: off, end: off + buf.length });
  parts.push(buf);
  off += buf.length;
}
js = js.slice(0, start) + JSON.stringify({ ...meta, files, remote_package_size: off }) + js.slice(end);
fs.writeFileSync(path.join(lib, 'piper_phonemize.data'), Buffer.concat(parts));
fs.writeFileSync(path.join(lib, 'piper_phonemize.mjs'), js + '\nexport default createPiperPhonemize;\n');
console.log(`piper_phonemize.data: ${meta.files.length} -> ${files.length} files, ${data.length} -> ${off} bytes`);
console.log('addon/lib is ready.');
