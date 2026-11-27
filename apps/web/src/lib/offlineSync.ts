const DB_NAME = 'ombor_pos_v1';
const DB_VERSION = 1;
const STORE_PRODUCTS = 'products_cache';
const STORE_QUEUE = 'offline_sales';
const DEVICE_ID_KEY = 'ombor_pos_device_id';

export function getPosDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'browser-unknown';
  }
}

export interface CachedPosProduct {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  sku: string;
  barcode?: string | null;
  barcodes?: Array<{ barcode: string; format: string; isPrimary: boolean }>;
  salePrice: string;
  minSalePrice?: string;
  trackInventory: boolean;
  category?: { id: string; name: string; nameUz?: string | null; nameRu?: string | null } | null;
  unit?: { id: string; name: string; shortName: string } | null;
  taxPercent: string;
  onHand: string;
  available: string;
}

export interface OfflineSaleRecord {
  idempotencyKey: string;
  payload: {
    registerId: string;
    shiftId: string;
    customerId?: string | null;
    idempotencyKey: string;
    deviceId?: string;
    notes?: string;
    orderDiscountPercent?: number;
    isOffline: true;
    offlineCreatedAt: string;
    items: Array<{
      productId: string;
      quantity: number;
      unitPrice: string;
      discountPercent?: number;
      taxPercent?: number;
    }>;
    payments: Array<{
      method: 'CASH' | 'CARD' | 'QR' | 'PAYME' | 'CLICK' | 'UZUM' | 'LOYALTY' | 'BANK';
      amount: string;
      reference?: string;
    }>;
  };
  localTotal: string;
  itemNames: string[];
  status: 'PENDING_SYNC' | 'SYNC_FAILED';
  lastError?: string;
  createdAt: string;
}

function openPosDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PRODUCTS)) {
        db.createObjectStore(STORE_PRODUCTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function cachePosProducts(products: CachedPosProduct[]): Promise<void> {
  try {
    const db = await openPosDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRODUCTS, 'readwrite');
      const store = tx.objectStore(STORE_PRODUCTS);
      store.clear();
      for (const p of products) {
        store.put(p);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB unavailable in private/restricted environment
  }
}

export async function getCachedPosProducts(): Promise<CachedPosProduct[]> {
  try {
    const db = await openPosDb();
    const items = await new Promise<CachedPosProduct[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PRODUCTS, 'readonly');
      const req = tx.objectStore(STORE_PRODUCTS).getAll();
      req.onsuccess = () => resolve(req.result as CachedPosProduct[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items;
  } catch {
    return [];
  }
}

export async function queueOfflineSale(record: OfflineSaleRecord): Promise<void> {
  const db = await openPosDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getOfflineQueue(): Promise<OfflineSaleRecord[]> {
  try {
    const db = await openPosDb();
    const items = await new Promise<OfflineSaleRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve(req.result as OfflineSaleRecord[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function removeOfflineSale(idempotencyKey: string): Promise<void> {
  const db = await openPosDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(idempotencyKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function markOfflineSaleFailed(idempotencyKey: string, error: string): Promise<void> {
  const db = await openPosDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_QUEUE);
    const getReq = store.get(idempotencyKey);
    getReq.onsuccess = () => {
      const rec = getReq.result as OfflineSaleRecord | undefined;
      if (rec) {
        rec.status = 'SYNC_FAILED';
        rec.lastError = error;
        store.put(rec);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

let inFlightSync = false;

async function runSyncBatch(
  requester: <T>(path: string, options?: RequestInit) => Promise<T>
): Promise<{ syncedCount: number; failedCount: number }> {
  const queue = await getOfflineQueue();
  if (queue.length === 0) return { syncedCount: 0, failedCount: 0 };

  const res = await requester<{
    syncedCount: number;
    failedCount: number;
    results: Array<{ idempotencyKey: string; status: 'SYNCED' | 'FAILED'; error?: string }>;
  }>('/pos/offline/sync', {
    method: 'POST',
    body: JSON.stringify({ sales: queue.map((q) => q.payload) }),
  });

  for (const r of res.results) {
    if (r.status === 'SYNCED') {
      await removeOfflineSale(r.idempotencyKey);
    } else {
      await markOfflineSaleFailed(r.idempotencyKey, r.error ?? 'Sync failed');
    }
  }

  return { syncedCount: res.syncedCount, failedCount: res.failedCount };
}

export async function syncOfflineSalesBatch(
  requester: <T>(path: string, options?: RequestInit) => Promise<T>
): Promise<{ syncedCount: number; failedCount: number }> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request('ombor_pos_offline_sync', () => runSyncBatch(requester));
  }
  if (inFlightSync) return { syncedCount: 0, failedCount: 0 };
  inFlightSync = true;
  try {
    return await runSyncBatch(requester);
  } finally {
    inFlightSync = false;
  }
}
