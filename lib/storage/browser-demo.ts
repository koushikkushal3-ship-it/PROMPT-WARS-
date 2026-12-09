import type { OperationWorkspace } from "../domain/models";
import { createSeededWorkspace } from "../fixtures/flood-exercise";

const DB_NAME = "reliefgrid_demo_v1";
const STORE_NAME = "workspaces";
const DEFAULT_KEY = "private-sim-default";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this environment."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

export async function loadDemoWorkspace(
  workspaceKey: string = DEFAULT_KEY
): Promise<OperationWorkspace> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(workspaceKey);
      getReq.onsuccess = () => {
        const result = getReq.result as OperationWorkspace | undefined;
        if (result && result.operation && Array.isArray(result.requests)) {
          resolve(result);
        } else {
          resolve(createSeededWorkspace());
        }
      };
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    return createSeededWorkspace();
  }
}

export async function saveDemoWorkspace(
  workspace: OperationWorkspace,
  workspaceKey: string = DEFAULT_KEY
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(workspace, workspaceKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

export async function resetDemoWorkspace(
  workspaceKey: string = DEFAULT_KEY
): Promise<OperationWorkspace> {
  const seeded = createSeededWorkspace();
  await saveDemoWorkspace(seeded, workspaceKey);
  return seeded;
}
