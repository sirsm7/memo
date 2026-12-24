import {
  getEnvReady,
  getSupabase,
  isDbConnected,
  setDatabaseConnectionState,
  verifyDatabaseConnection
} from './config.js';
import { sortRecords } from './formatters.js';

export const CACHE_DB_NAME = 'MemoAG_CacheDB';
export const CACHE_DB_VERSION = 4;
export const CACHE_STORES = Object.freeze([
  'memo_rekod',
  'memo_pegawai',
  'memo_admin',
  'cache_meta'
]);
export const DEFAULT_CACHE_TTL = 30 * 60 * 1000;

const FETCH_MAX_ATTEMPTS = 2;
const FETCH_TIMEOUT_MS = 20000;
const FETCH_PAGE_SIZE = 500;

const memoryCache = {
  memo_rekod: new Map(),
  memo_pegawai: new Map(),
  memo_admin: new Map(),
  cache_meta: new Map()
};

function getMemoryStore(storeName) {
  if (!memoryCache[storeName]) {
    memoryCache[storeName] = new Map();
  }
  return memoryCache[storeName];
}

function isValidRecord(item) {
  return Boolean(item && item.id !== undefined && item.id !== null);
}

function isAbortError(err) {
  if (!err) return false;
  return (
    err.name === 'AbortError' ||
    String(err.message || '').toLowerCase().includes('abort')
  );
}

function hasObjectStore(db, storeName) {
  return Boolean(db && db.objectStoreNames && db.objectStoreNames.contains(storeName));
}

export const CacheService = {
  db: null,
  initPromise: null,
  isMemory: false,
  ttl: DEFAULT_CACHE_TTL,
  inFlightFetches: new Map(),

  init() {
    if (this.db) {
      return Promise.resolve(this.db);
    }

    if (this.isMemory || typeof indexedDB === 'undefined') {
      this.isMemory = true;
      return Promise.resolve(null);
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);

        request.onupgradeneeded = (event) => {
          const upgradedDb = event.target.result;
          CACHE_STORES.forEach((storeName) => {
            if (upgradedDb.objectStoreNames.contains(storeName)) {
              upgradedDb.deleteObjectStore(storeName);
            }
            upgradedDb.createObjectStore(storeName, { keyPath: 'id' });
          });
        };

        request.onsuccess = (event) => {
          const openedDb = event.target.result;
          openedDb.onversionchange = () => {
            openedDb.close();
            if (this.db === openedDb) {
              this.db = null;
            }
          };
          this.db = openedDb;
          this.initPromise = null;
          resolve(openedDb);
        };

        request.onerror = () => {
          this.isMemory = true;
          this.initPromise = null;
          resolve(null);
        };

        request.onblocked = () => {
          this.isMemory = true;
          this.initPromise = null;
          resolve(null);
        };
      } catch {
        this.isMemory = true;
        this.initPromise = null;
        resolve(null);
      }
    });

    return this.initPromise;
  },

  async setMeta(storeName) {
    const meta = { id: storeName, updatedAt: Date.now() };
    if (this.isMemory || !hasObjectStore(this.db, 'cache_meta')) {
      getMemoryStore('cache_meta').set(storeName, meta);
      return;
    }

    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('cache_meta', 'readwrite');
        tx.objectStore('cache_meta').put(meta);
        tx.oncomplete = () => resolve();
        tx.onerror = () => {
          getMemoryStore('cache_meta').set(storeName, meta);
          resolve();
        };
      } catch {
        getMemoryStore('cache_meta').set(storeName, meta);
        resolve();
      }
    });
  },

  async getMeta(storeName) {
    if (this.isMemory || !hasObjectStore(this.db, 'cache_meta')) {
      return getMemoryStore('cache_meta').get(storeName) || null;
    }

    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('cache_meta', 'readonly');
        const req = tx.objectStore('cache_meta').get(storeName);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(getMemoryStore('cache_meta').get(storeName) || null);
      } catch {
        resolve(getMemoryStore('cache_meta').get(storeName) || null);
      }
    });
  },

  async isExpired(storeName, customTtl) {
    const meta = await this.getMeta(storeName);
    if (!meta || !meta.updatedAt) return true;
    const duration = customTtl !== undefined ? customTtl : this.ttl;
    return Date.now() - meta.updatedAt > duration;
  },

  async setAll(storeName, dataArray) {
    await this.init();
    const items = (Array.isArray(dataArray) ? dataArray : []).filter(isValidRecord);

    const saveToMemory = async () => {
      const store = getMemoryStore(storeName);
      store.clear();
      items.forEach((item) => {
        store.set(item.id, item);
      });
      await this.setMeta(storeName);
    };

    if (
      this.isMemory ||
      !hasObjectStore(this.db, storeName) ||
      !hasObjectStore(this.db, 'cache_meta')
    ) {
      await saveToMemory();
      return;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction([storeName, 'cache_meta'], 'readwrite');
        const store = tx.objectStore(storeName);
        const metaStore = tx.objectStore('cache_meta');

        store.clear();
        items.forEach((item) => {
          store.put(item);
        });
        metaStore.put({ id: storeName, updatedAt: Date.now() });

        tx.oncomplete = () => resolve();
        tx.onerror = (event) => reject(event.target?.error || new Error('Gagal menulis cache.'));
        tx.onabort = (event) => reject(event.target?.error || new Error('Transaksi cache dibatalkan.'));
      } catch {
        saveToMemory().then(resolve);
      }
    });
  },

  async getAll(storeName, orderCol = 'id', ascending = true) {
    await this.init();

    if (this.isMemory || !hasObjectStore(this.db, storeName)) {
      const data = Array.from(getMemoryStore(storeName).values());
      return sortRecords(data, orderCol, ascending);
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => {
          resolve(sortRecords(req.result || [], orderCol, ascending));
        };
        req.onerror = (event) => reject(event.target?.error || new Error('Gagal membaca cache.'));
      } catch {
        const data = Array.from(getMemoryStore(storeName).values());
        resolve(sortRecords(data, orderCol, ascending));
      }
    });
  },

  async upsertRecord(storeName, record) {
    if (!isValidRecord(record)) return;
    await this.init();

    const upsertToMemory = async () => {
      getMemoryStore(storeName).set(record.id, record);
      await this.setMeta(storeName);
    };

    if (
      this.isMemory ||
      !hasObjectStore(this.db, storeName) ||
      !hasObjectStore(this.db, 'cache_meta')
    ) {
      await upsertToMemory();
      return;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction([storeName, 'cache_meta'], 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.objectStore('cache_meta').put({ id: storeName, updatedAt: Date.now() });

        tx.oncomplete = () => resolve();
        tx.onerror = (event) => reject(event.target?.error || new Error('Gagal mengemaskini cache.'));
        tx.onabort = (event) => reject(event.target?.error || new Error('Transaksi cache dibatalkan.'));
      } catch {
        upsertToMemory().then(resolve);
      }
    });
  },

  async deleteRecord(storeName, id) {
    if (id === undefined || id === null) return;
    await this.init();

    const deleteFromMemory = async () => {
      getMemoryStore(storeName).delete(id);
      await this.setMeta(storeName);
    };

    if (
      this.isMemory ||
      !hasObjectStore(this.db, storeName) ||
      !hasObjectStore(this.db, 'cache_meta')
    ) {
      await deleteFromMemory();
      return;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction([storeName, 'cache_meta'], 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.objectStore('cache_meta').put({ id: storeName, updatedAt: Date.now() });

        tx.oncomplete = () => resolve();
        tx.onerror = (event) => reject(event.target?.error || new Error('Gagal memadam rekod cache.'));
        tx.onabort = (event) => reject(event.target?.error || new Error('Transaksi cache dibatalkan.'));
      } catch {
        deleteFromMemory().then(resolve);
      }
    });
  },

  async clearStore(storeName) {
    await this.init();

    const clearMemory = () => {
      getMemoryStore(storeName).clear();
      getMemoryStore('cache_meta').delete(storeName);
    };

    if (
      this.isMemory ||
      !hasObjectStore(this.db, storeName) ||
      !hasObjectStore(this.db, 'cache_meta')
    ) {
      clearMemory();
      return;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction([storeName, 'cache_meta'], 'readwrite');
        tx.objectStore(storeName).clear();
        tx.objectStore('cache_meta').delete(storeName);

        tx.oncomplete = () => resolve();
        tx.onerror = (event) => reject(event.target?.error || new Error('Gagal mengosongkan cache.'));
        tx.onabort = (event) => reject(event.target?.error || new Error('Transaksi cache dibatalkan.'));
      } catch {
        clearMemory();
        resolve();
      }
    });
  },

  async handleRealtimePayload(storeName, payload) {
    if (!payload || !payload.eventType) return;

    const { eventType, new: newRecord, old: oldRecord } = payload;

    if (eventType === 'INSERT' || eventType === 'UPDATE') {
      if (isValidRecord(newRecord)) {
        await this.upsertRecord(storeName, newRecord);
      }
    } else if (eventType === 'DELETE') {
      const targetId =
        oldRecord && oldRecord.id !== undefined ? oldRecord.id : payload.id ?? null;
      if (targetId !== null && targetId !== undefined) {
        await this.deleteRecord(storeName, targetId);
      }
    }
  },

  async fetchSWR(tableName, orderCol, ascending, callback) {
    if (typeof callback !== 'function') {
      return null;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setDatabaseConnectionState(
        false,
        'Peranti berada di luar talian (tiada sambungan internet).'
      );
      return null;
    }

    try {
      await getEnvReady();
    } catch (configErr) {
      setDatabaseConnectionState(
        false,
        configErr?.message || 'Konfigurasi pelayan gagal.'
      );
      return null;
    }

    if (!isDbConnected()) {
      return null;
    }

    let hasCachedFallback = false;
    try {
      const cachedData = await this.getAll(tableName, orderCol, ascending);
      if (cachedData.length > 0 && isDbConnected()) {
        hasCachedFallback = true;
        callback(cachedData, true);
      }
    } catch {
      hasCachedFallback = false;
    }

    const fetchTableFromServer = async () => {
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      let lastError = null;

      for (let attempt = 1; attempt <= FETCH_MAX_ATTEMPTS; attempt += 1) {
        try {
          const dedupMap = new Map();
          const noIdRows = [];
          let from = 0;
          let totalCount = null;

          while (true) {
            const controller = new AbortController();
            const timerId = globalThis.setTimeout(() => {
              controller.abort();
            }, FETCH_TIMEOUT_MS);

            let batch = [];
            let count = null;
            let rangeExhausted = false;

            try {
              let query = (
                from === 0
                  ? client.from(tableName).select('*', { count: 'exact' })
                  : client.from(tableName).select('*')
              ).order(orderCol, { ascending });

              if (orderCol !== 'id') {
                query = query.order('id', { ascending });
              }

              query = query.range(from, from + FETCH_PAGE_SIZE - 1);

              if (typeof query.abortSignal === 'function') {
                query = query.abortSignal(controller.signal);
              }

              const result = await query;
              if (result.error) {
                if (from > 0 && String(result.error.code || '') === 'PGRST103') {
                  rangeExhausted = true;
                } else {
                  throw result.error;
                }
              } else {
                batch = Array.isArray(result.data) ? result.data : [];
                count = result.count;
              }
            } finally {
              globalThis.clearTimeout(timerId);
            }

            if (from === 0 && typeof count === 'number' && Number.isFinite(count)) {
              totalCount = count;
            }

            if (rangeExhausted || batch.length === 0) {
              break;
            }

            let newRowsCount = 0;
            for (let i = 0; i < batch.length; i += 1) {
              const row = batch[i];
              if (isValidRecord(row)) {
                if (!dedupMap.has(row.id)) {
                  newRowsCount += 1;
                }
                dedupMap.set(row.id, row);
              } else if (row) {
                noIdRows.push(row);
                newRowsCount += 1;
              }
            }

            if (from > 0 && newRowsCount === 0) {
              break;
            }

            from += batch.length;

            if (totalCount !== null) {
              if (from >= totalCount) {
                break;
              }
            } else if (batch.length < FETCH_PAGE_SIZE) {
              break;
            }
          }

          const freshData = Array.from(dedupMap.values()).concat(noIdRows);
          await this.setAll(tableName, freshData).catch(() => {});
          return freshData;
        } catch (attemptErr) {
          lastError = attemptErr;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            break;
          }
          if (attempt < FETCH_MAX_ATTEMPTS) {
            await new Promise((resolve) => globalThis.setTimeout(resolve, 800 * attempt));
          }
        }
      }

      throw lastError || new Error('Gagal memuat turun rekod dari pangkalan data.');
    };

    let networkPromise = this.inFlightFetches.get(tableName);
    if (!networkPromise) {
      networkPromise = fetchTableFromServer().finally(() => {
        if (this.inFlightFetches.get(tableName) === networkPromise) {
          this.inFlightFetches.delete(tableName);
        }
      });
      this.inFlightFetches.set(tableName, networkPromise);
    }

    try {
      const freshData = await networkPromise;
      const sortedFreshData = sortRecords(freshData, orderCol, ascending);

      if (isDbConnected()) {
        callback(sortedFreshData, false);
      }
      return sortedFreshData;
    } catch (networkErr) {
      const errorMsg = isAbortError(networkErr)
        ? 'Sambungan ke pangkalan data tamat masa semasa memuat turun rekod.'
        : networkErr?.message || 'Gagal menyambung ke pangkalan data.';

      if (hasCachedFallback) {
        verifyDatabaseConnection({ timeoutMs: 15000, retries: 1, silent: true });
      } else {
        setDatabaseConnectionState(false, errorMsg);
      }
      return null;
    }
  }
};