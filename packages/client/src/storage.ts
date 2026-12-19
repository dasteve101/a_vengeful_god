// Save the village to IndexedDB so a page refresh resumes it.
import { loadWorld, saveWorld, type SavedWorld, type World } from "@avg/sim";

const DB = "a-vengeful-god";
const STORE = "saves";
const KEY = "current";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function storeWorld(w: World): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(saveWorld(w), KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function restoreWorld(): Promise<World | undefined> {
  try {
    const db = await open();
    const saved = await new Promise<SavedWorld | undefined>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result as SavedWorld | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return saved ? loadWorld(saved) : undefined;
  } catch (e) {
    console.warn("Could not restore the saved village:", e);
    return undefined;
  }
}
