// IndexedDB: todo se guarda en el dispositivo.
const NAME = 'rumbo';
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('stores', { keyPath: 'id' });
      req.result.createObjectStore('routes', { keyPath: 'id' });
      req.result.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(names, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const out = work(tx);
    tx.oncomplete = () => resolve(out?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getAll = (name) => run(name, 'readonly', (tx) => tx.objectStore(name).getAll());
export const getKv = (key) => run('kv', 'readonly', (tx) => tx.objectStore('kv').get(key));
export const putKv = (key, value) => run('kv', 'readwrite', (tx) => tx.objectStore('kv').put(value, key));
export const put = (name, ...values) =>
  run(name, 'readwrite', (tx) => values.forEach((v) => tx.objectStore(name).put(v)));
export const del = (name, id) => run(name, 'readwrite', (tx) => tx.objectStore(name).delete(id));

/** Sustituye todo en una sola transacción (al restaurar una copia). */
export const replaceAll = ({ stores, routes, settings }) =>
  run(['stores', 'routes', 'kv'], 'readwrite', (tx) => {
    for (const [name, list] of [['stores', stores], ['routes', routes]]) {
      tx.objectStore(name).clear();
      list.forEach((v) => tx.objectStore(name).put(v));
    }
    tx.objectStore('kv').put(settings, 'settings');
  });
