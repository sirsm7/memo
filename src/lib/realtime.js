import {
  getEnvReady,
  getSupabase,
  getTargetSchema,
  isDbConnected,
  reloadAppConfig,
  setDatabaseConnectionState,
  verifyDatabaseConnection
} from './config.js';
import { CacheService } from './idb-cache.js';

const PUBLIC_WATCHED_TABLES = Object.freeze(['memo_rekod', 'memo_pegawai']);
const ADMIN_WATCHED_TABLES = Object.freeze(['memo_admin']);
const ADMIN_SAFE_FIELDS = Object.freeze(['id', 'email', 'role', 'created_at', 'updated_at']);
const MAX_RECONNECT_ATTEMPTS = 3;
const RESUME_THROTTLE_MS = 5000;
const SYNC_DEBOUNCE_MS = 300;
const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 15000;
const VERIFY_TIMEOUT_MS = 10000;

const changeListeners = new Set();
const syncListeners = new Set();

let activeChannel = null;
let activeIncludesAdmin = false;
let isStarted = false;
let isSubscribing = false;
let pendingInitAfterCurrent = false;
let listenersBound = false;
let syncDebounceTimer = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
let channelSequence = 0;
let lastResumeAt = 0;

async function checkHasAuthSession(client) {
  if (!client || !client.auth || typeof client.auth.getSession !== 'function') {
    return false;
  }
  try {
    const { data, error } = await client.auth.getSession();
    return Boolean(!error && data?.session?.user);
  } catch {
    return false;
  }
}

function isNewerOrEqualTimestamp(newRecord, cachedRecord) {
  if (!newRecord || !cachedRecord) {
    return true;
  }
  if (!newRecord.updated_at || !cachedRecord.updated_at) {
    return true;
  }
  const newTime = Date.parse(newRecord.updated_at);
  const cachedTime = Date.parse(cachedRecord.updated_at);
  if (Number.isNaN(newTime) || Number.isNaN(cachedTime)) {
    return true;
  }
  return newTime >= cachedTime;
}

function pickAllowedFields(record, allowedFields) {
  if (!record || typeof record !== 'object') {
    return record;
  }
  const clean = {};
  for (let i = 0; i < allowedFields.length; i += 1) {
    const field = allowedFields[i];
    if (Object.prototype.hasOwnProperty.call(record, field)) {
      clean[field] = record[field];
    }
  }
  return clean;
}

function sanitizePayloadForClient(tableName, payload) {
  if (tableName !== 'memo_admin' || !payload || typeof payload !== 'object') {
    return payload;
  }
  const nextPayload = { ...payload };
  if (payload.new && typeof payload.new === 'object') {
    nextPayload.new = pickAllowedFields(payload.new, ADMIN_SAFE_FIELDS);
  }
  if (payload.old && typeof payload.old === 'object') {
    nextPayload.old = pickAllowedFields(payload.old, ['id']);
  }
  return nextPayload;
}

async function shouldProcessPayload(tableName, payload) {
  if (!payload || !payload.eventType) {
    return false;
  }
  if (payload.eventType === 'DELETE') {
    return true;
  }
  const newRecord = payload.new;
  if (!newRecord || newRecord.id === undefined || newRecord.id === null) {
    return false;
  }
  try {
    const cachedList = await CacheService.getAll(tableName, 'id', true);
    const targetId = String(newRecord.id);
    const cachedRecord = Array.isArray(cachedList)
      ? cachedList.find(
          (item) =>
            item &&
            item.id !== undefined &&
            item.id !== null &&
            String(item.id) === targetId
        )
      : null;
    return isNewerOrEqualTimestamp(newRecord, cachedRecord);
  } catch {
    return true;
  }
}

function emitTableChange(tableName, payload) {
  const eventDetail = {
    table: tableName,
    eventType: payload.eventType,
    payload
  };
  changeListeners.forEach((listener) => {
    try {
      listener(eventDetail);
    } catch {
      return;
    }
  });
}

function emitSyncNow() {
  syncListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      return;
    }
  });
}

async function handleTableChange(tableName, payload) {
  if (!isStarted || !isDbConnected()) {
    return;
  }
  if (tableName === 'memo_admin') {
    const hasAuth = await checkHasAuthSession(getSupabase());
    if (!hasAuth || !isStarted || !isDbConnected()) {
      return;
    }
  }
  const safePayload = sanitizePayloadForClient(tableName, payload);
  const valid = await shouldProcessPayload(tableName, safePayload);
  if (!valid || !isStarted || !isDbConnected()) {
    return;
  }
  await CacheService.handleRealtimePayload(tableName, safePayload).catch(() => {});
  if (!isStarted || !isDbConnected()) {
    return;
  }
  emitTableChange(tableName, safePayload);
}

function clearTimers(resetBackoff) {
  if (syncDebounceTimer !== null) {
    globalThis.clearTimeout(syncDebounceTimer);
    syncDebounceTimer = null;
  }
  if (resetBackoff) {
    if (reconnectTimer !== null) {
      globalThis.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnectAttempts = 0;
  }
}

async function cleanupChannel(resetBackoff = true) {
  clearTimers(resetBackoff);
  const client = getSupabase();
  const channelToRemove = activeChannel;
  activeChannel = null;
  activeIncludesAdmin = false;
  if (channelToRemove && client && typeof client.removeChannel === 'function') {
    try {
      await client.removeChannel(channelToRemove);
    } catch {
      return;
    }
  }
}

function scheduleReconnect() {
  if (!isStarted || !isDbConnected()) {
    return;
  }
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return;
  }
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS || reconnectTimer !== null) {
    return;
  }
  reconnectAttempts += 1;
  const delayMs = Math.min(
    RECONNECT_BASE_MS * Math.pow(2, reconnectAttempts - 1),
    RECONNECT_MAX_MS
  );
  reconnectTimer = globalThis.setTimeout(() => {
    reconnectTimer = null;
    if (isStarted && isDbConnected()) {
      initRealtimeSubscription(true);
    }
  }, delayMs);
}

async function initRealtimeSubscription(forceResubscribe = false) {
  if (isSubscribing) {
    pendingInitAfterCurrent = true;
    return activeChannel;
  }
  isSubscribing = true;

  try {
    await getEnvReady();

    if (!isStarted || !isDbConnected()) {
      await cleanupChannel(true);
      return null;
    }

    const client = getSupabase();
    if (!client || typeof client.channel !== 'function') {
      return null;
    }

    const includeAdmin = await checkHasAuthSession(client);
    if (!isStarted || !isDbConnected()) {
      await cleanupChannel(true);
      return null;
    }

    if (activeChannel) {
      const currentState = activeChannel.state;
      if (
        !forceResubscribe &&
        includeAdmin === activeIncludesAdmin &&
        (currentState === 'joined' || currentState === 'joining')
      ) {
        return activeChannel;
      }
      await cleanupChannel(false);
    }

    if (!isStarted || !isDbConnected()) {
      return null;
    }

    const targetSchema = getTargetSchema();
    channelSequence += 1;
    const channelName = `memo-realtime-${targetSchema}-${channelSequence}`;
    const watchedTables = includeAdmin
      ? PUBLIC_WATCHED_TABLES.concat(ADMIN_WATCHED_TABLES)
      : PUBLIC_WATCHED_TABLES;

    let channel = client.channel(channelName);
    watchedTables.forEach((tableName) => {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: targetSchema, table: tableName },
        (payload) => {
          handleTableChange(tableName, payload);
        }
      );
    });

    activeChannel = channel;
    activeIncludesAdmin = includeAdmin;

    channel.subscribe((status) => {
      if (activeChannel !== channel) {
        if (
          status === 'SUBSCRIBED' &&
          client &&
          typeof client.removeChannel === 'function'
        ) {
          client.removeChannel(channel).catch(() => {});
        }
        return;
      }

      if (status === 'SUBSCRIBED') {
        reconnectAttempts = 0;
        if (reconnectTimer !== null) {
          globalThis.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        cleanupChannel(false);
        verifyDatabaseConnection({
          timeoutMs: VERIFY_TIMEOUT_MS,
          silent: true
        }).then((isAlive) => {
          if (isAlive && isStarted) {
            scheduleReconnect();
          }
        });
      } else if (status === 'CLOSED') {
        cleanupChannel(false);
      }
    });

    return channel;
  } catch {
    return null;
  } finally {
    isSubscribing = false;
    const shouldRetryInit = pendingInitAfterCurrent && isStarted && isDbConnected();
    pendingInitAfterCurrent = false;
    if (shouldRetryInit) {
      initRealtimeSubscription(false).catch(() => {});
    }
  }
}

function triggerSyncNow() {
  if (!isDbConnected()) {
    return;
  }
  if (syncDebounceTimer !== null) {
    globalThis.clearTimeout(syncDebounceTimer);
  }
  syncDebounceTimer = globalThis.setTimeout(() => {
    syncDebounceTimer = null;
    if (!isDbConnected()) {
      return;
    }
    emitSyncNow();
  }, SYNC_DEBOUNCE_MS);
}

async function handleLifecycleResume() {
  if (!isStarted) {
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setDatabaseConnectionState(
      false,
      'Peranti terputus daripada sambungan internet.'
    );
    return;
  }

  const now = Date.now();
  if (now - lastResumeAt < RESUME_THROTTLE_MS) {
    return;
  }
  lastResumeAt = now;

  try {
    await getEnvReady();
  } catch {
    try {
      await reloadAppConfig();
    } catch {
      return;
    }
  }

  const needsReconnect = !activeChannel || activeChannel.state !== 'joined';
  if (!isDbConnected() || needsReconnect) {
    const isAlive = await verifyDatabaseConnection({
      timeoutMs: VERIFY_TIMEOUT_MS,
      silent: true
    });
    if (!isAlive || !isStarted) {
      return;
    }
  }

  reconnectAttempts = 0;
  if (!activeChannel || activeChannel.state !== 'joined') {
    await initRealtimeSubscription(true);
  } else {
    const includeAdmin = await checkHasAuthSession(getSupabase());
    if (!isStarted || !isDbConnected()) {
      return;
    }
    if (includeAdmin !== activeIncludesAdmin) {
      await initRealtimeSubscription(true);
    }
  }
  triggerSyncNow();
}

function onDbStateChanged(event) {
  if (!isStarted) {
    return;
  }
  const isConnected = Boolean(event?.detail?.connected);
  if (!isConnected) {
    cleanupChannel(true);
  } else if (!activeChannel || activeChannel.state !== 'joined') {
    initRealtimeSubscription(false);
  }
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    handleLifecycleResume();
  }
}

function onOnline() {
  handleLifecycleResume();
}

function onPageHide() {
  cleanupChannel(true);
}

function bindLifecycleListeners() {
  if (listenersBound || typeof window === 'undefined') {
    return;
  }
  listenersBound = true;
  window.addEventListener('dbConnectionStateChanged', onDbStateChanged);
  window.addEventListener('online', onOnline);
  window.addEventListener('pagehide', onPageHide);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
}

function unbindLifecycleListeners() {
  if (!listenersBound || typeof window === 'undefined') {
    return;
  }
  listenersBound = false;
  window.removeEventListener('dbConnectionStateChanged', onDbStateChanged);
  window.removeEventListener('online', onOnline);
  window.removeEventListener('pagehide', onPageHide);
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
}

export const RealtimeService = {
  start() {
    isStarted = true;
    bindLifecycleListeners();
    return initRealtimeSubscription(false);
  },

  stop() {
    isStarted = false;
    pendingInitAfterCurrent = false;
    unbindLifecycleListeners();
    return cleanupChannel(true);
  },

  init(forceResubscribe = false) {
    isStarted = true;
    bindLifecycleListeners();
    return initRealtimeSubscription(forceResubscribe);
  },

  cleanup(resetBackoff = true) {
    return cleanupChannel(resetBackoff);
  },

  syncNow() {
    triggerSyncNow();
  },

  subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    changeListeners.add(listener);
    return () => {
      changeListeners.delete(listener);
    };
  },

  subscribeSync(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    syncListeners.add(listener);
    return () => {
      syncListeners.delete(listener);
    };
  },

  getChannel() {
    return activeChannel;
  }
};