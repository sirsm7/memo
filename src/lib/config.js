import { createClient } from '@supabase/supabase-js';
import { safeJsonParse } from './formatters.js';

export const STAFF_SESSION_KEY = 'memo_admin_session';

const DEFAULT_SCHEMA = 'memo_ag';
const CONFIG_TIMEOUT_MS = 12000;
const VERIFY_TIMEOUT_MS = 15000;
const RECENT_VERIFY_GRACE_MS = 30000;
const VISIBILITY_VERIFY_THROTTLE_MS = 15000;

const memoryStorage = new Map();
const statusListeners = new Set();

let frozenConfig = null;
let supabaseClient = null;
let dbConnected = false;
let dbConnectionError = '';
let hasEvaluatedDbState = false;
let lastDbVerifiedAt = 0;
let lastVisibilityVerifyAt = 0;
let activeVerifyPromise = null;
let activeInitPromise = null;
let lifecycleBound = false;

export let envReady = Promise.resolve(null);

export const safeSessionStorage = {
  getItem(key) {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        return window.sessionStorage.getItem(key);
      }
    } catch {
      return memoryStorage.has(key) ? memoryStorage.get(key) : null;
    }
    return memoryStorage.has(key) ? memoryStorage.get(key) : null;
  },
  setItem(key, value) {
    const strValue = String(value);
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(key, strValue);
        memoryStorage.delete(key);
        return;
      }
    } catch {
      memoryStorage.set(key, strValue);
      return;
    }
    memoryStorage.set(key, strValue);
  },
  removeItem(key) {
    memoryStorage.delete(key);
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.removeItem(key);
      }
    } catch {
      return;
    }
  }
};

function isAbortError(err) {
  if (!err) return false;
  return (
    err.name === 'AbortError' ||
    String(err.message || '').toLowerCase().includes('abort')
  );
}

function notifyDbStatus(connected, reason) {
  const snapshot = {
    connected,
    reason,
    checked: hasEvaluatedDbState
  };

  statusListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      return;
    }
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('dbConnectionStateChanged', {
        detail: { connected, reason }
      })
    );
  }
}

function invalidateStoredSession(onInvalidated) {
  safeSessionStorage.removeItem(STAFF_SESSION_KEY);
  if (typeof onInvalidated === 'function') {
    onInvalidated();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('staffSessionInvalidated'));
  }
}

export function getEnv() {
  return frozenConfig;
}

export function getEnvReady() {
  return envReady;
}

export function getSupabase() {
  return supabaseClient;
}

export function getTargetSchema() {
  return frozenConfig?.SUPABASE_SCHEMA || DEFAULT_SCHEMA;
}

export function getTurnstileSiteKey() {
  return frozenConfig?.TURNSTILE_SITE_KEY || '';
}

export function isDbConnected() {
  return Boolean(dbConnected);
}

export function getDbStatus() {
  return {
    connected: dbConnected,
    reason: dbConnectionError,
    checked: hasEvaluatedDbState
  };
}

export function subscribeDbStatus(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function setDatabaseConnectionState(isConnected, reason = '') {
  const nextState = Boolean(isConnected);
  const previousState = Boolean(dbConnected);
  const cleanReason = nextState
    ? ''
    : String(reason || 'Tiada sambungan langsung ke pangkalan data.').trim();

  if (nextState) {
    lastDbVerifiedAt = Date.now();
  } else if (
    previousState &&
    lastDbVerifiedAt > 0 &&
    Date.now() - lastDbVerifiedAt < RECENT_VERIFY_GRACE_MS &&
    cleanReason.toLowerCase().includes('memuat turun rekod')
  ) {
    if (supabaseClient && !activeVerifyPromise) {
      verifyDatabaseConnection({
        timeoutMs: VERIFY_TIMEOUT_MS,
        retries: 2,
        silent: true
      });
    }
    return true;
  }

  if (hasEvaluatedDbState && previousState && nextState) {
    return true;
  }

  dbConnected = nextState;
  dbConnectionError = cleanReason;
  hasEvaluatedDbState = true;

  notifyDbStatus(nextState, cleanReason);
  return nextState;
}

async function pingDatabaseOnce(client, singleTimeoutMs) {
  const controller = new AbortController();
  const timerId = globalThis.setTimeout(() => {
    controller.abort();
  }, singleTimeoutMs);

  try {
    let query = client.from('memo_pegawai').select('id').limit(1);
    if (typeof query.abortSignal === 'function') {
      query = query.abortSignal(controller.signal);
    }
    const { error } = await query;
    if (error) {
      const errCode = String(error.code || '').trim().toUpperCase();
      if (errCode !== '42501') {
        throw new Error(error.message || 'Pangkalan data gagal memberi maklum balas.');
      }
    }
  } finally {
    globalThis.clearTimeout(timerId);
  }
}

export function verifyDatabaseConnection(options = {}) {
  if (activeVerifyPromise) {
    return activeVerifyPromise;
  }

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : VERIFY_TIMEOUT_MS;
  const silent = Boolean(options.silent);
  const maxAttempts = Number(options.retries) >= 0 ? Number(options.retries) + 1 : 3;

  activeVerifyPromise = (async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('Peranti berada di luar talian (tiada sambungan internet).');
      }

      if (!supabaseClient || typeof supabaseClient.from !== 'function') {
        throw new Error('Klien pangkalan data belum sedia atau gagal dikonfigurasi.');
      }

      let lastError = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await pingDatabaseOnce(supabaseClient, timeoutMs);
          lastError = null;
          break;
        } catch (attemptErr) {
          lastError = attemptErr;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            break;
          }
          if (attempt < maxAttempts) {
            await new Promise((resolve) => globalThis.setTimeout(resolve, 750 * attempt));
          }
        }
      }

      if (lastError) {
        throw lastError;
      }

      setDatabaseConnectionState(true, '');
      return true;
    } catch (err) {
      const errorMsg = isAbortError(err)
        ? 'Sambungan ke pangkalan data tamat masa (timeout).'
        : err?.message || 'Gagal menyambung ke pangkalan data.';

      lastDbVerifiedAt = 0;
      setDatabaseConnectionState(false, errorMsg);

      if (!silent) {
        throw new Error(errorMsg);
      }
      return false;
    } finally {
      activeVerifyPromise = null;
    }
  })();

  return activeVerifyPromise;
}

async function initializeAppConfig() {
  try {
    const controller = new AbortController();
    const timerId = globalThis.setTimeout(() => {
      controller.abort();
    }, CONFIG_TIMEOUT_MS);

    let response;
    try {
      response = await fetch('/api/config', {
        method: 'GET',
        headers: {
          Accept: 'application/json'
        },
        cache: 'no-store',
        signal: controller.signal
      });
    } finally {
      globalThis.clearTimeout(timerId);
    }

    if (!response.ok) {
      let serverError = `Gagal memuatkan konfigurasi pelayan (HTTP ${response.status}).`;
      try {
        const errorBody = await response.json();
        if (errorBody?.error) {
          serverError = errorBody.error;
        }
      } catch {
        serverError = `Gagal memuatkan konfigurasi pelayan (HTTP ${response.status}).`;
      }
      throw new Error(serverError);
    }

    const config = await response.json();

    const supabaseUrl = String(config?.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const supabaseAnonKey = String(config?.SUPABASE_ANON_KEY || '').trim();
    const supabaseSchema = String(config?.SUPABASE_SCHEMA || DEFAULT_SCHEMA).trim() || DEFAULT_SCHEMA;
    const turnstileSiteKey = String(config?.TURNSTILE_SITE_KEY || '').trim();

    if (!supabaseUrl || !supabaseAnonKey) {
      throw new Error('Konfigurasi tidak lengkap: SUPABASE_URL atau SUPABASE_ANON_KEY tiada.');
    }

    if (supabaseClient && typeof supabaseClient.removeAllChannels === 'function') {
      await supabaseClient.removeAllChannels().catch(() => {});
    }

    const nextClient = createClient(supabaseUrl, supabaseAnonKey, {
      db: {
        schema: supabaseSchema
      },
      auth: {
        storage: safeSessionStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false
      },
      realtime: {
        timeout: 20000,
        params: {
          eventsPerSecond: 10
        }
      }
    });

    supabaseClient = nextClient;
    frozenConfig = Object.freeze({
      SUPABASE_URL: supabaseUrl,
      SUPABASE_ANON_KEY: supabaseAnonKey,
      SUPABASE_SCHEMA: supabaseSchema,
      TURNSTILE_SITE_KEY: turnstileSiteKey
    });

    await verifyDatabaseConnection({
      timeoutMs: VERIFY_TIMEOUT_MS,
      retries: 2,
      silent: false
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('appConfigLoaded', {
          detail: {
            supabaseUrl,
            supabaseSchema,
            turnstileSiteKey
          }
        })
      );
    }

    return frozenConfig;
  } catch (err) {
    const reason = isAbortError(err)
      ? 'Sambungan ke pelayan konfigurasi tamat masa (timeout).'
      : err?.message || 'Gagal menyambung ke pangkalan data.';

    lastDbVerifiedAt = 0;
    setDatabaseConnectionState(false, reason);
    throw new Error(reason);
  }
}

export function reloadAppConfig() {
  if (activeInitPromise) {
    return activeInitPromise;
  }
  const promise = initializeAppConfig().finally(() => {
    if (activeInitPromise === promise) {
      activeInitPromise = null;
    }
  });
  activeInitPromise = promise;
  envReady = promise;
  envReady.catch(() => {});
  return promise;
}

export async function verifySuperAdminServer(options = {}) {
  try {
    await envReady;
    if (!dbConnected || !supabaseClient || typeof supabaseClient.rpc !== 'function') {
      return false;
    }

    const requireAuthSession = Boolean(options && options.requireAuthSession);
    let authSession = null;

    if (supabaseClient.auth && typeof supabaseClient.auth.getSession === 'function') {
      const { data: sessionData, error: sessionErr } = await supabaseClient.auth.getSession();
      if (!sessionErr && sessionData?.session?.user) {
        authSession = sessionData.session;
      }
    }

    if (authSession) {
      const { data: isSuper, error: rpcErr } = await supabaseClient.rpc('verify_super_admin_server');
      if (rpcErr || isSuper !== true) {
        if (supabaseClient.auth && typeof supabaseClient.auth.signOut === 'function') {
          await supabaseClient.auth.signOut().catch(() => {});
        }
        invalidateStoredSession(options.onInvalidated);
        return false;
      }
      return true;
    }

    if (requireAuthSession) {
      return false;
    }

    const sessionStr = safeSessionStorage.getItem(STAFF_SESSION_KEY);
    if (!sessionStr) {
      return false;
    }

    const parsed = safeJsonParse(sessionStr, null);
    if (!parsed || !parsed.email || !parsed.role || parsed.isSupabaseAuthSession) {
      invalidateStoredSession(options.onInvalidated);
      return false;
    }

    const controller = new AbortController();
    const timerId = globalThis.setTimeout(() => {
      controller.abort();
    }, CONFIG_TIMEOUT_MS);

    let response;
    try {
      response = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json'
        },
        cache: 'no-store',
        signal: controller.signal
      });
    } finally {
      globalThis.clearTimeout(timerId);
    }

    if (response.status >= 500) {
      return false;
    }

    if (!response.ok) {
      invalidateStoredSession(options.onInvalidated);
      return false;
    }

    const cookieData = await response.json().catch(() => null);
    if (!cookieData || cookieData.authenticated !== true || !cookieData.user) {
      invalidateStoredSession(options.onInvalidated);
      return false;
    }

    const serverEmail = String(cookieData.user.email || '').trim().toLowerCase();
    const serverRole = String(cookieData.user.role || '').trim().toUpperCase();
    const localEmail = String(parsed.email || '').trim().toLowerCase();
    const localRole = String(parsed.role || '').trim().toUpperCase();

    if (
      !serverEmail ||
      !serverRole ||
      serverRole === 'SUPER ADMIN' ||
      serverEmail !== localEmail ||
      serverRole !== localRole
    ) {
      invalidateStoredSession(options.onInvalidated);
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

function bindLifecycleListeners() {
  if (lifecycleBound || typeof window === 'undefined') {
    return;
  }
  lifecycleBound = true;

  window.addEventListener('offline', () => {
    lastDbVerifiedAt = 0;
    setDatabaseConnectionState(false, 'Peranti terputus daripada sambungan internet.');
  });

  window.addEventListener('online', () => {
    if (supabaseClient) {
      verifyDatabaseConnection({
        timeoutMs: VERIFY_TIMEOUT_MS,
        retries: 2,
        silent: true
      });
    } else {
      reloadAppConfig().catch(() => {});
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastVisibilityVerifyAt < VISIBILITY_VERIFY_THROTTLE_MS) return;
      lastVisibilityVerifyAt = now;
      if (supabaseClient) {
        verifyDatabaseConnection({
          timeoutMs: VERIFY_TIMEOUT_MS,
          retries: 2,
          silent: true
        });
      }
    });
  }
}

bindLifecycleListeners();
envReady = reloadAppConfig();