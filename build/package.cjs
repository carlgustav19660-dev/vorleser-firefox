// Packs addon/ into vorleser.xpi (a zip file).
// Windows: built-in bsdtar (System32\tar.exe). Linux/macOS: "zip".
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '..');
const addon = path.join(root, 'addon');
const out = path.join(root, 'vorleser.xpi');
const zip = path.join(root, 'vorleser.zip');
for (const f of [out, zip]) if (fs.existsSync(f)) fs.rmSync(f);
const files = fs.readdirSync(addon);
if (process.platform === 'win32') {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-a', '-c', '-f', zip, ...files], { cwd: addon, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', '-X', '-q', zip, ...files], { cwd: addon, stdio: 'inherit' });
}
fs.renameSync(zip, out);
console.log('Created', out);
