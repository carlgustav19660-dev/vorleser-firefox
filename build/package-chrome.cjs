// Syncs the files shared with the Firefox add-on from addon/ into chrome/,
// then packs chrome/ into vorleser-chrome.zip.
// Windows: built-in bsdtar (System32\tar.exe). Linux/macOS: "zip".
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '..');
const addon = path.join(root, 'addon');
const chrome = path.join(root, 'chrome');
const zip = path.join(root, 'vorleser-chrome.zip');
for (const f of ['lib', 'idb.js', 'tts-worker.js', 'popup.css', 'icon.svg', 'LICENSE.txt']) {
  fs.cpSync(path.join(addon, f), path.join(chrome, f), { recursive: true });
}
fs.rmSync(zip, { force: true });
const files = fs.readdirSync(chrome);
if (process.platform === 'win32') {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-a', '-c', '-f', zip, ...files], { cwd: chrome, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', '-X', '-q', zip, ...files], { cwd: chrome, stdio: 'inherit' });
}
console.log('Created', zip);
