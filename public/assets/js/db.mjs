/* Browser storage. Stores: events, log, themes (instructor), phone (TA), views (displays). */
let opening = null;
function database() {
  opening = opening || new Promise((resolve, reject) => {
    const r = indexedDB.open('leader-board', 1);
    r.onupgradeneeded = () => {
      for (const name of ['events', 'themes', 'phone', 'views']) { r.result.createObjectStore(name, { keyPath: 'id' }); }
      r.result.createObjectStore('log', { keyPath: ['ev', 'n'] });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new Error('This browser does not allow the app to store data. Private windows often block it.'));
  });
  return opening;
}
const result = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
async function write(stores, fn) {
  const tx = (await database()).transaction(stores, 'readwrite');
  const done = new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || new Error('Saving failed.')); });
  fn(tx);
  return done;
}
const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

export const get = async (store, id) => result((await database()).transaction(store).objectStore(store).get(id));
export const all = async (store) => result((await database()).transaction(store).objectStore(store).getAll());
export const put = (store, value) => write([store], (tx) => tx.objectStore(store).put(value));
export const remove = (store, id) => write([store], (tx) => tx.objectStore(store).delete(id));

export async function loadLog(id) {
  const rows = await result((await database()).transaction('log').objectStore('log').getAll(range(id)));
  return rows.map(({ ev, ...entry }) => entry);
}
/** Saves the event and its new log entries together. */
export const commit = (event, entries) => write(['events', 'log'], (tx) => {
  tx.objectStore('events').put(event);
  entries.forEach((e) => tx.objectStore('log').put({ ...e, ev: event.id }));
});
export const replaceEvent = (event, log) => write(['events', 'log'], (tx) => {
  tx.objectStore('log').delete(range(event.id));
  tx.objectStore('events').put(event);
  log.forEach((e) => tx.objectStore('log').put({ ...e, ev: event.id }));
});
export const removeEvent = (id) => write(['events', 'log'], (tx) => { tx.objectStore('events').delete(id); tx.objectStore('log').delete(range(id)); });
export async function wipe() {
  const db = await database();
  await write([...db.objectStoreNames], (tx) => { for (const n of db.objectStoreNames) { tx.objectStore(n).clear(); } });
}
/** Asks the browser not to delete the data on its own. */
export const persist = () => (navigator.storage && navigator.storage.persist ? navigator.storage.persist().catch(() => false) : Promise.resolve(false));
