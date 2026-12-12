// Packs addon/ into vorleser.xpi (zip) using the system "tar" (bsdtar: Windows 10+, macOS).
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '..');
const addon = path.join(root, 'addon');
const out = path.join(root, 'vorleser.xpi');
const zip = path.join(root, 'vorleser.zip');
for (const f of [out, zip]) if (fs.existsSync(f)) fs.rmSync(f);
// On Windows use the built-in bsdtar (Git's GNU tar cannot write zip files).
const tar = process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  : 'tar';
execFileSync(tar, ['-a', '-c', '-f', zip, ...fs.readdirSync(addon)], { cwd: addon, stdio: 'inherit' });
fs.renameSync(zip, out);
console.log('Created', out);
