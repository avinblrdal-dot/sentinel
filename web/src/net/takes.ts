// Recorded takes live in IndexedDB until exported, so a 100-take collection
// session does not have to fit in memory and survives a reload.
const DB = "sentinel";
const STORE = "takes";

export interface StoredTake {
  name: string;
  wav: Uint8Array<ArrayBuffer>;
  label: string;
  createdAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "name" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const saveTake = (t: StoredTake) => tx("readwrite", (s) => s.put(t));
export const listTakes = () => tx<StoredTake[]>("readonly", (s) => s.getAll());
export const clearTakes = () => tx("readwrite", (s) => s.clear());
