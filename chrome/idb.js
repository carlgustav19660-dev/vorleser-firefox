// Kleiner Speicher für heruntergeladene Stimmen (IndexedDB).
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("vorleser-voices", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("voices");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function run(mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction("voices", mode);
    const req = fn(tx.objectStore("voices"));
    tx.oncomplete = () => { db.close(); resolve(req && req.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  }));
}

export const idbGet = (key) => run("readonly", (s) => s.get(key));
export const idbPut = (key, val) => run("readwrite", (s) => s.put(val, key));
export const idbDelete = (key) => run("readwrite", (s) => s.delete(key));
export const idbKeys = () => run("readonly", (s) => s.getAllKeys());
