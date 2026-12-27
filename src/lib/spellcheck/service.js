import {
  getEnvReady,
  getSupabase,
  getTargetSchema,
  isDbConnected
} from '../config.js';
import {
  getStaffCredentials,
  isSuperAdminUser,
  isSystemAdminUser
} from '../auth.js';
import { normalizeTextUpper } from '../formatters.js';
import { CacheService } from '../idb-cache.js';
import { invokeStaffProxy } from '../user-auth.js';
import {
  analyzeTitleSpelling,
  getWordCompletionSuggestions,
  isBuiltInDictionaryWord,
  isKnownWord,
  normalizeSpellPhrase,
  setOfficerNames,
  setSpellcheckCustomData
} from './engine.js';

const LEGACY_DICT_STORAGE_KEY = 'memo_ag_custom_spell_dict_v1';
const DICT_PAGE_SIZE = 500;
const MAX_CLEANUP_BATCH_IDS = 500;
const MAX_DICT_RECONNECT_ATTEMPTS = 2;
const DICT_RECONNECT_BASE_MS = 4000;
const DICT_REALTIME_DEBOUNCE_MS = 500;
const DEFAULT_SCAN_CHUNK_SIZE = 150;

let customDictReloadTimer = null;
let customTypoReloadTimer = null;

const customDictWords = new Set();
const pendingCustomWords = new Set();
let customDictRows = [];
let customDictLoaded = false;
let customDictLoadPromise = null;
let customDictFetchSeq = 0;

const customTypoMap = new Map();
const pendingCustomTypos = new Map();
let customTypoRows = [];
let customTypoLoaded = false;
let customTypoLoadPromise = null;
let customTypoFetchSeq = 0;

let customDataVersion = 0;
const dictionaryListeners = new Set();

let isRealtimeActive = false;
let lifecycleBound = false;

let customDictChannel = null;
let isSubscribingCustomDict = false;
let customDictChannelSeq = 0;
let customDictReconnectTimer = null;
let customDictReconnectAttempts = 0;

let customTypoChannel = null;
let isSubscribingCustomTypo = false;
let customTypoChannelSeq = 0;
let customTypoReconnectTimer = null;
let customTypoReconnectAttempts = 0;

function cleanupLegacySpellDictStorage() {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      window.localStorage.removeItem(LEGACY_DICT_STORAGE_KEY);
    }
  } catch {
    return;
  }
}

cleanupLegacySpellDictStorage();

function clearCustomDictReloadTimer() {
  if (customDictReloadTimer !== null) {
    globalThis.clearTimeout(customDictReloadTimer);
    customDictReloadTimer = null;
  }
}

function clearCustomTypoReloadTimer() {
  if (customTypoReloadTimer !== null) {
    globalThis.clearTimeout(customTypoReloadTimer);
    customTypoReloadTimer = null;
  }
}

function scheduleCustomDictReload(delayMs = DICT_REALTIME_DEBOUNCE_MS) {
  if (!isDbConnected()) {
    return;
  }
  clearCustomDictReloadTimer();
  customDictReloadTimer = globalThis.setTimeout(() => {
    customDictReloadTimer = null;
    if (isDbConnected()) {
      loadCustomDictionary(true).catch(() => {});
    }
  }, delayMs);
}

function scheduleCustomTypoReload(delayMs = DICT_REALTIME_DEBOUNCE_MS) {
  if (!isDbConnected()) {
    return;
  }
  clearCustomTypoReloadTimer();
  customTypoReloadTimer = globalThis.setTimeout(() => {
    customTypoReloadTimer = null;
    if (isDbConnected()) {
      loadCustomCorrections(true).catch(() => {});
    }
  }, delayMs);
}

function sortRowsByIdAsc(rows) {
  rows.sort((a, b) => {
    const numA = Number(a?.id);
    const numB = Number(b?.id);
    if (Number.isFinite(numA) && Number.isFinite(numB)) {
      return numA - numB;
    }
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
  return rows;
}

function normalizeWordRow(row) {
  const rawPerkataan = String(row?.perkataan || '');
  const clean = normalizeSpellPhrase(rawPerkataan);
  if (!clean) {
    return null;
  }
  return {
    id: row.id,
    rawPerkataan,
    perkataan: clean,
    ditambah_oleh: String(row?.ditambah_oleh || 'SISTEM').trim(),
    created_at: row?.created_at || null
  };
}

function normalizeCorrectionRow(row) {
  const rawKataSalah = String(row?.kata_salah || '');
  const rawKataBetul = String(row?.kata_betul || '');
  const cleanSalah = normalizeSpellPhrase(rawKataSalah);
  const cleanBetul = normalizeSpellPhrase(rawKataBetul);
  if (!cleanSalah || !cleanBetul) {
    return null;
  }
  return {
    id: row.id,
    rawKataSalah,
    rawKataBetul,
    kata_salah: cleanSalah,
    kata_betul: cleanBetul,
    ditambah_oleh: String(row?.ditambah_oleh || 'SISTEM').trim(),
    created_at: row?.created_at || null
  };
}

function areWordRowsEqual(prevRows, nextRows) {
  if (prevRows.length !== nextRows.length) return false;
  for (let i = 0; i < prevRows.length; i += 1) {
    const a = prevRows[i];
    const b = nextRows[i];
    if (
      String(a.id) !== String(b.id) ||
      a.rawPerkataan !== b.rawPerkataan ||
      a.perkataan !== b.perkataan ||
      a.ditambah_oleh !== b.ditambah_oleh ||
      a.created_at !== b.created_at
    ) {
      return false;
    }
  }
  return true;
}

function areCorrectionRowsEqual(prevRows, nextRows) {
  if (prevRows.length !== nextRows.length) return false;
  for (let i = 0; i < prevRows.length; i += 1) {
    const a = prevRows[i];
    const b = nextRows[i];
    if (
      String(a.id) !== String(b.id) ||
      a.rawKataSalah !== b.rawKataSalah ||
      a.rawKataBetul !== b.rawKataBetul ||
      a.kata_salah !== b.kata_salah ||
      a.kata_betul !== b.kata_betul ||
      a.ditambah_oleh !== b.ditambah_oleh ||
      a.created_at !== b.created_at
    ) {
      return false;
    }
  }
  return true;
}

function rebuildCustomDictWordsFromRows() {
  customDictWords.clear();
  for (let i = 0; i < customDictRows.length; i += 1) {
    const row = customDictRows[i];
    if (row && row.perkataan) {
      customDictWords.add(row.perkataan);
    }
  }
  pendingCustomWords.forEach((word) => {
    if (word) {
      customDictWords.add(word);
    }
  });
}

function rebuildCustomTypoMapFromRows() {
  customTypoMap.clear();
  for (let i = 0; i < customTypoRows.length; i += 1) {
    const row = customTypoRows[i];
    if (row && row.kata_salah && row.kata_betul && !customTypoMap.has(row.kata_salah)) {
      customTypoMap.set(row.kata_salah, row.kata_betul);
    }
  }
  pendingCustomTypos.forEach((kataBetul, kataSalah) => {
    if (kataSalah && kataBetul && !customTypoMap.has(kataSalah)) {
      customTypoMap.set(kataSalah, kataBetul);
    }
  });
}

function removeLocalWordById(rowId) {
  if (rowId === undefined || rowId === null) {
    return false;
  }
  const targetId = String(rowId);
  const nextRows = customDictRows.filter((row) => String(row.id) !== targetId);
  if (nextRows.length === customDictRows.length) {
    return false;
  }
  customDictRows = nextRows;
  return true;
}

function upsertLocalWordRow(rawRow) {
  if (!rawRow || rawRow.id === undefined || rawRow.id === null) {
    return false;
  }
  const normalized = normalizeWordRow(rawRow);
  if (!normalized) {
    return removeLocalWordById(rawRow.id);
  }
  const targetId = String(normalized.id);
  const existingIdx = customDictRows.findIndex((row) => String(row.id) === targetId);
  if (existingIdx !== -1) {
    const existing = customDictRows[existingIdx];
    if (
      existing.rawPerkataan === normalized.rawPerkataan &&
      existing.perkataan === normalized.perkataan &&
      existing.ditambah_oleh === normalized.ditambah_oleh &&
      existing.created_at === normalized.created_at
    ) {
      return false;
    }
    const nextRows = [...customDictRows];
    nextRows[existingIdx] = normalized;
    customDictRows = sortRowsByIdAsc(nextRows);
    return true;
  }
  customDictRows = sortRowsByIdAsc([...customDictRows, normalized]);
  return true;
}

function removeLocalCorrectionById(rowId) {
  if (rowId === undefined || rowId === null) {
    return false;
  }
  const targetId = String(rowId);
  const nextRows = customTypoRows.filter((row) => String(row.id) !== targetId);
  if (nextRows.length === customTypoRows.length) {
    return false;
  }
  customTypoRows = nextRows;
  return true;
}

function upsertLocalCorrectionRow(rawRow) {
  if (!rawRow || rawRow.id === undefined || rawRow.id === null) {
    return false;
  }
  const normalized = normalizeCorrectionRow(rawRow);
  if (!normalized) {
    return removeLocalCorrectionById(rawRow.id);
  }
  const targetId = String(normalized.id);
  const existingIdx = customTypoRows.findIndex((row) => String(row.id) === targetId);
  if (existingIdx !== -1) {
    const existing = customTypoRows[existingIdx];
    if (
      existing.rawKataSalah === normalized.rawKataSalah &&
      existing.rawKataBetul === normalized.rawKataBetul &&
      existing.kata_salah === normalized.kata_salah &&
      existing.kata_betul === normalized.kata_betul &&
      existing.ditambah_oleh === normalized.ditambah_oleh &&
      existing.created_at === normalized.created_at
    ) {
      return false;
    }
    const nextRows = [...customTypoRows];
    nextRows[existingIdx] = normalized;
    customTypoRows = sortRowsByIdAsc(nextRows);
    return true;
  }
  customTypoRows = sortRowsByIdAsc([...customTypoRows, normalized]);
  return true;
}

function emitDictionaryUpdate(reason = 'updated', extra = {}) {
  const engineChanged = Boolean(
    setSpellcheckCustomData({
      words: customDictWords,
      typoMap: customTypoMap
    })
  );
  if (engineChanged) {
    customDataVersion += 1;
  }
  const detail = {
    reason,
    version: customDataVersion,
    engineChanged,
    wordCount: customDictWords.size,
    typoCount: customTypoMap.size,
    ...extra
  };
  dictionaryListeners.forEach((listener) => {
    try {
      listener(detail);
    } catch {
      return;
    }
  });
  return engineChanged;
}

function hasActiveStaffSession(session = null) {
  const creds = getStaffCredentials(session);
  return Boolean(creds.email && creds.role);
}

function isDuplicateKeyError(error) {
  if (!error) return false;
  const errCode = String(error.code || '').toLowerCase();
  const errMsg = String(error.message || '').toLowerCase();
  return (
    error.status === 409 ||
    errCode === '23505' ||
    errCode === 'duplicate_key' ||
    errMsg.includes('duplicate') ||
    errMsg.includes('unique')
  );
}

function yieldMainThread() {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

async function ensureDbReadyForProxy() {
  await getEnvReady();
  if (!isDbConnected()) {
    throw new Error('Sambungan pangkalan data belum sedia.');
  }
}

async function fetchAllRowsOrdered(client, tableName, columns) {
  const dedupMap = new Map();
  const rows = [];
  let from = 0;
  let totalCount = null;

  while (true) {
    const query = (
      from === 0
        ? client.from(tableName).select(columns, { count: 'exact' })
        : client.from(tableName).select(columns)
    )
      .order('id', { ascending: true })
      .range(from, from + DICT_PAGE_SIZE - 1);

    const result = await query;
    if (result.error) {
      if (from > 0 && String(result.error.code || '') === 'PGRST103') {
        break;
      }
      throw result.error;
    }

    const batch = Array.isArray(result.data) ? result.data : [];
    if (from === 0 && typeof result.count === 'number' && Number.isFinite(result.count)) {
      totalCount = result.count;
    }

    if (batch.length === 0) {
      break;
    }

    let newRowsCount = 0;
    for (let i = 0; i < batch.length; i += 1) {
      const row = batch[i];
      if (!row || row.id === undefined || row.id === null) continue;
      if (!dedupMap.has(row.id)) {
        dedupMap.set(row.id, row);
        rows.push(row);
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
    } else if (batch.length < DICT_PAGE_SIZE) {
      break;
    }
  }

  return rows;
}

export function normalizeSpellScope(scope) {
  return String(scope || '').trim().toUpperCase() === 'DARI' ? 'DARI' : 'TAJUK';
}

export function getEffectiveSpellScope(scope, session = null) {
  const target = normalizeSpellScope(scope);
  if (target === 'DARI' && !isSuperAdminUser(session)) {
    return 'TAJUK';
  }
  return target;
}

export function getSpellcheckScopeMeta(scope, session = null) {
  const target = getEffectiveSpellScope(scope, session);
  if (target === 'DARI') {
    return {
      scope: 'DARI',
      dbField: 'dari',
      label: 'Daripada Siapa',
      itemLabel: 'pengirim',
      fullEditBtnLabel: 'Edit Pengirim Penuh',
      fullEditBtnTitle: 'Sunting keseluruhan ruang Daripada Siapa secara terus',
      saveBtnLabel: 'Simpan Pengirim',
      savingBadgeText: 'Menyimpan kemaskini pengirim...',
      emptyErrorMsg: 'Ruang Daripada Siapa tidak boleh dibiarkan kosong.',
      cleanMsg: 'Semua ruang Daripada Siapa mematuhi kamus Bahasa Melayu dan Bahasa Inggeris.'
    };
  }
  return {
    scope: 'TAJUK',
    dbField: 'tajuk_program',
    label: 'Tajuk Surat',
    itemLabel: 'tajuk surat',
    fullEditBtnLabel: 'Edit Tajuk Penuh',
    fullEditBtnTitle: 'Sunting keseluruhan tajuk surat secara terus',
    saveBtnLabel: 'Simpan Tajuk',
    savingBadgeText: 'Menyimpan kemaskini tajuk...',
    emptyErrorMsg: 'Perkara / Tajuk Surat tidak boleh dibiarkan kosong.',
    cleanMsg: 'Semua Perkara / Tajuk Surat mematuhi kamus Bahasa Melayu dan Bahasa Inggeris.'
  };
}

export function subscribeSpellcheckUpdates(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  dictionaryListeners.add(listener);
  return () => {
    dictionaryListeners.delete(listener);
  };
}

export function syncSpellcheckOfficerNames(pegawaiList) {
  return setOfficerNames(pegawaiList);
}

export function isDictionaryLoaded() {
  return customDictLoaded && customTypoLoaded;
}

export function getDictionaryVersion() {
  return customDataVersion;
}

export function getCustomWords() {
  return Array.from(customDictWords).sort();
}

export function getCustomWordRows() {
  return customDictRows.map((row) => ({ ...row }));
}

export function getCustomCorrectionMap() {
  return new Map(customTypoMap);
}

export function getCustomCorrectionRows() {
  return customTypoRows.map((row) => ({ ...row }));
}

export function loadCustomDictionary(forceReload = false) {
  if (!forceReload) {
    if (customDictLoadPromise) {
      return customDictLoadPromise;
    }
    if (customDictLoaded) {
      return Promise.resolve(new Set(customDictWords));
    }
  }

  clearCustomDictReloadTimer();
  customDictFetchSeq += 1;
  const seq = customDictFetchSeq;

  const pendingSnapshot = new Set(pendingCustomWords);

  const task = (async () => {
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!isDbConnected() || !client || typeof client.from !== 'function') {
        return new Set(customDictWords);
      }

      const data = await fetchAllRowsOrdered(
        client,
        'memo_kamus_ejaan',
        'id, perkataan, ditambah_oleh, created_at'
      );

      if (seq !== customDictFetchSeq) {
        return new Set(customDictWords);
      }

      const nextRows = [];
      const fetchedWords = new Set();
      data.forEach((row) => {
        const normalized = normalizeWordRow(row);
        if (normalized) {
          nextRows.push(normalized);
          fetchedWords.add(normalized.perkataan);
        }
      });
      sortRowsByIdAsc(nextRows);

      pendingSnapshot.forEach((word) => {
        pendingCustomWords.delete(word);
      });
      fetchedWords.forEach((word) => {
        pendingCustomWords.delete(word);
      });

      const rowsChanged = !areWordRowsEqual(customDictRows, nextRows);
      const prevWords = new Set(customDictWords);
      customDictRows = nextRows;
      rebuildCustomDictWordsFromRows();
      const wordsChanged =
        prevWords.size !== customDictWords.size ||
        Array.from(customDictWords).some((word) => !prevWords.has(word));

      customDictLoaded = true;
      if (rowsChanged || wordsChanged) {
        emitDictionaryUpdate('dictionary-loaded');
      }
      return new Set(customDictWords);
    } catch {
      return new Set(customDictWords);
    } finally {
      if (customDictLoadPromise === task) {
        customDictLoadPromise = null;
      }
    }
  })();

  customDictLoadPromise = task;
  return task;
}

export function loadCustomCorrections(forceReload = false) {
  if (!forceReload) {
    if (customTypoLoadPromise) {
      return customTypoLoadPromise;
    }
    if (customTypoLoaded) {
      return Promise.resolve(new Map(customTypoMap));
    }
  }

  clearCustomTypoReloadTimer();
  customTypoFetchSeq += 1;
  const seq = customTypoFetchSeq;

  const pendingSnapshot = new Map(pendingCustomTypos);

  const task = (async () => {
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!isDbConnected() || !client || typeof client.from !== 'function') {
        return new Map(customTypoMap);
      }

      const data = await fetchAllRowsOrdered(
        client,
        'memo_kamus_pembetulan',
        'id, kata_salah, kata_betul, ditambah_oleh, created_at'
      );

      if (seq !== customTypoFetchSeq) {
        return new Map(customTypoMap);
      }

      const nextRows = [];
      const fetchedKeys = new Set();
      data.forEach((row) => {
        const normalized = normalizeCorrectionRow(row);
        if (normalized) {
          nextRows.push(normalized);
          fetchedKeys.add(normalized.kata_salah);
        }
      });
      sortRowsByIdAsc(nextRows);

      pendingSnapshot.forEach((betul, salah) => {
        if (pendingCustomTypos.get(salah) === betul) {
          pendingCustomTypos.delete(salah);
        }
      });
      fetchedKeys.forEach((salah) => {
        pendingCustomTypos.delete(salah);
      });

      const rowsChanged = !areCorrectionRowsEqual(customTypoRows, nextRows);
      const prevMap = new Map(customTypoMap);
      customTypoRows = nextRows;
      rebuildCustomTypoMapFromRows();
      const mapChanged =
        prevMap.size !== customTypoMap.size ||
        Array.from(customTypoMap.entries()).some(
          ([key, val]) => !prevMap.has(key) || prevMap.get(key) !== val
        );

      customTypoLoaded = true;
      if (rowsChanged || mapChanged) {
        emitDictionaryUpdate('corrections-loaded');
      }
      return new Map(customTypoMap);
    } catch {
      return new Map(customTypoMap);
    } finally {
      if (customTypoLoadPromise === task) {
        customTypoLoadPromise = null;
      }
    }
  })();

  customTypoLoadPromise = task;
  return task;
}

export function reloadSpellcheckDictionaries(force = true) {
  return Promise.all([loadCustomDictionary(force), loadCustomCorrections(force)]);
}

export async function ensureSpellcheckReady(options = {}) {
  const forceReload = Boolean(options.forceReload);
  const withRealtime = Boolean(options.withRealtime);
  const session = options.session || null;

  if (isDbConnected()) {
    const tasks = [];
    if (forceReload || (!customDictLoaded && !customDictLoadPromise)) {
      tasks.push(loadCustomDictionary(forceReload));
    } else if (customDictLoadPromise) {
      tasks.push(customDictLoadPromise);
    }

    if (forceReload || (!customTypoLoaded && !customTypoLoadPromise)) {
      tasks.push(loadCustomCorrections(forceReload));
    } else if (customTypoLoadPromise) {
      tasks.push(customTypoLoadPromise);
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }

    if (withRealtime && hasActiveStaffSession(session)) {
      startSpellcheckRealtime();
    }
  }

  return isDictionaryLoaded();
}

export function analyzeSpellText(rawText, options = {}) {
  if (isDbConnected()) {
    if (!customDictLoaded && !customDictLoadPromise) {
      loadCustomDictionary(false);
    }
    if (!customTypoLoaded && !customTypoLoadPromise) {
      loadCustomCorrections(false);
    }
  }
  return analyzeTitleSpelling(rawText, customDictWords, options);
}

export function suggestSpellCompletions(rawPrefix, limit = 6) {
  if (isDbConnected()) {
    if (!customDictLoaded && !customDictLoadPromise) {
      loadCustomDictionary(false);
    }
    if (!customTypoLoaded && !customTypoLoadPromise) {
      loadCustomCorrections(false);
    }
  }
  return getWordCompletionSuggestions(rawPrefix, limit, {
    customDict: customDictWords,
    customTypoMap
  });
}

export function isWordAlreadyInAnyDictionary(word) {
  const rawTrimmed = String(word || '').replace(/\s+/g, ' ').trim();
  const clean = normalizeSpellPhrase(rawTrimmed);
  if (!clean) return true;
  if (customDictWords.has(clean)) return true;
  return isKnownWord(rawTrimmed, customDictWords, null, customTypoMap);
}

export async function addCustomWord(word, session = null) {
  const normalized = normalizeSpellPhrase(word);
  if (!normalized) {
    return { inserted: false, alreadyExisted: true, word: '' };
  }
  if (customDictWords.has(normalized)) {
    return { inserted: false, alreadyExisted: true, word: normalized };
  }

  await ensureDbReadyForProxy();

  let res;
  try {
    res = await invokeStaffProxy(
      'kamus_ejaan_add',
      { perkataan: normalized },
      { emitUnauthorized: true }
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      customDictWords.add(normalized);
      pendingCustomWords.add(normalized);
      emitDictionaryUpdate('word-exists', { word: normalized, words: [normalized] });
      if (!customDictRows.some((row) => row.perkataan === normalized)) {
        scheduleCustomDictReload();
      } else {
        pendingCustomWords.delete(normalized);
      }
      return { inserted: false, alreadyExisted: true, word: normalized };
    }
    throw error;
  }

  const hasRow = Boolean(res?.data && res.data.id !== undefined && res.data.id !== null);
  if (res?.alreadyExisted === true) {
    if (hasRow) {
      pendingCustomWords.delete(normalized);
      upsertLocalWordRow(res.data);
      rebuildCustomDictWordsFromRows();
      customDictWords.add(normalized);
      if (!customDictLoaded) {
        scheduleCustomDictReload();
      }
    } else {
      customDictWords.add(normalized);
      if (!customDictRows.some((row) => row.perkataan === normalized)) {
        pendingCustomWords.add(normalized);
        scheduleCustomDictReload();
      } else {
        pendingCustomWords.delete(normalized);
      }
    }
    emitDictionaryUpdate('word-exists', { word: normalized, words: [normalized] });
    return { inserted: false, alreadyExisted: true, word: normalized };
  }

  if (hasRow) {
    pendingCustomWords.delete(normalized);
    upsertLocalWordRow(res.data);
    rebuildCustomDictWordsFromRows();
    customDictWords.add(normalized);
    emitDictionaryUpdate('word-added', {
      id: res.data.id,
      word: normalized,
      words: [normalized]
    });
    if (!customDictLoaded) {
      scheduleCustomDictReload();
    }
  } else {
    customDictWords.add(normalized);
    pendingCustomWords.add(normalized);
    emitDictionaryUpdate('word-added', { word: normalized, words: [normalized] });
    scheduleCustomDictReload();
  }
  return { inserted: true, alreadyExisted: false, word: normalized };
}

export async function addCustomWordsBatch(rawWords, session = null, options = {}) {
  const skipExistingInAnyDict = options?.skipExistingInAnyDict !== false;
  const uniqueTokens = [];
  const seen = new Set();

  (Array.isArray(rawWords) ? rawWords : []).forEach((item) => {
    const clean = normalizeSpellPhrase(item);
    if (!clean || clean.length < 2 || seen.has(clean)) {
      return;
    }
    seen.add(clean);
    uniqueTokens.push(clean);
  });

  const existedWords = [];
  const toInsert = [];

  for (let i = 0; i < uniqueTokens.length; i += 1) {
    const tok = uniqueTokens[i];
    const alreadyExists = skipExistingInAnyDict
      ? isWordAlreadyInAnyDictionary(tok)
      : customDictWords.has(tok);
    if (alreadyExists) {
      existedWords.push(tok);
    } else {
      toInsert.push(tok);
    }
  }

  if (toInsert.length === 0) {
    return {
      addedWords: [],
      existedWords,
      failedWords: [],
      firstError: null
    };
  }

  await ensureDbReadyForProxy();
  const results = await Promise.all(
    toInsert.map(async (tok) => {
      try {
        const res = await invokeStaffProxy(
          'kamus_ejaan_add',
          { perkataan: tok },
          { emitUnauthorized: true }
        );
        if (res?.alreadyExisted === true) {
          return { word: tok, status: 'exists', row: res.data || null };
        }
        return { word: tok, status: 'inserted', row: res?.data || null };
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          return { word: tok, status: 'exists', row: null };
        }
        return { word: tok, status: 'failed', error: err };
      }
    })
  );

  const addedWords = [];
  const newlyConfirmedWords = [];
  const failedWords = [];
  let firstError = null;
  let needsReload = false;
  let rowsMutated = false;

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const hasRow = Boolean(item.row && item.row.id !== undefined && item.row.id !== null);
    if (item.status === 'inserted') {
      addedWords.push(item.word);
      newlyConfirmedWords.push(item.word);
      customDictWords.add(item.word);
      if (hasRow) {
        pendingCustomWords.delete(item.word);
        if (upsertLocalWordRow(item.row)) {
          rowsMutated = true;
        }
        if (!customDictLoaded) {
          needsReload = true;
        }
      } else {
        pendingCustomWords.add(item.word);
        needsReload = true;
      }
    } else if (item.status === 'exists') {
      existedWords.push(item.word);
      if (!customDictWords.has(item.word)) {
        newlyConfirmedWords.push(item.word);
        customDictWords.add(item.word);
      }
      if (hasRow) {
        pendingCustomWords.delete(item.word);
        if (upsertLocalWordRow(item.row)) {
          rowsMutated = true;
        }
        if (!customDictLoaded) {
          needsReload = true;
        }
      } else if (!customDictRows.some((row) => row.perkataan === item.word)) {
        pendingCustomWords.add(item.word);
        needsReload = true;
      }
    } else {
      failedWords.push(item.word);
      if (!firstError && item.error) {
        firstError = item.error;
      }
    }
  }

  if (rowsMutated) {
    rebuildCustomDictWordsFromRows();
    newlyConfirmedWords.forEach((word) => {
      customDictWords.add(word);
    });
  }

  if (newlyConfirmedWords.length > 0) {
    const payloadMeta = { words: newlyConfirmedWords };
    if (newlyConfirmedWords.length === 1) {
      payloadMeta.word = newlyConfirmedWords[0];
    }
    emitDictionaryUpdate('words-added', payloadMeta);
  }
  if (needsReload) {
    scheduleCustomDictReload();
  }

  return {
    addedWords,
    existedWords,
    failedWords,
    firstError
  };
}

export async function deleteCustomWord(rawWord, session = null) {
  const cleanWord = String(rawWord || '').trim();
  if (!cleanWord) {
    return false;
  }
  await ensureDbReadyForProxy();
  await invokeStaffProxy(
    'kamus_ejaan_delete',
    { perkataan: cleanWord },
    { emitUnauthorized: true }
  );

  const cleanNormalized = normalizeSpellPhrase(cleanWord);
  const hadPending = pendingCustomWords.delete(cleanNormalized);
  const nextRows = customDictRows.filter(
    (row) => row.rawPerkataan !== cleanWord && row.perkataan !== cleanNormalized
  );
  if (nextRows.length !== customDictRows.length || hadPending) {
    customDictRows = nextRows;
    rebuildCustomDictWordsFromRows();
    emitDictionaryUpdate('word-deleted', { word: cleanNormalized });
  }
  return true;
}

export async function deleteCustomWordById(rowId, rawWord = '', session = null) {
  const numericId = Number(rowId);
  if (Number.isSafeInteger(numericId) && numericId > 0) {
    await ensureDbReadyForProxy();
    await invokeStaffProxy(
      'kamus_ejaan_delete_by_id',
      { id: numericId },
      { emitUnauthorized: true }
    );
    if (removeLocalWordById(numericId)) {
      rebuildCustomDictWordsFromRows();
      emitDictionaryUpdate('word-deleted', { id: numericId });
    }
    return true;
  }

  return deleteCustomWord(rawWord, session);
}

export async function cleanupDuplicateCustomWords(duplicateEntries, session = null) {
  if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
    return 0;
  }

  const targetIds = Array.from(
    new Set(
      duplicateEntries
        .map((item) => Number(item?.id))
        .filter((idVal) => Number.isSafeInteger(idVal) && idVal > 0)
    )
  );

  if (targetIds.length === 0) {
    return 0;
  }

  await ensureDbReadyForProxy();
  let removedCount = 0;
  for (let i = 0; i < targetIds.length; i += MAX_CLEANUP_BATCH_IDS) {
    const slice = targetIds.slice(i, i + MAX_CLEANUP_BATCH_IDS);
    const res = await invokeStaffProxy(
      'kamus_ejaan_cleanup_duplicates',
      { ids: slice },
      { emitUnauthorized: true }
    );
    removedCount += Number(res?.removedCount) || 0;
  }

  if (removedCount === targetIds.length && removedCount > 0) {
    const idSet = new Set(targetIds.map(String));
    const nextRows = customDictRows.filter((row) => !idSet.has(String(row.id)));
    if (nextRows.length !== customDictRows.length) {
      customDictRows = nextRows;
      rebuildCustomDictWordsFromRows();
      emitDictionaryUpdate('words-cleaned', { count: removedCount });
    }
  } else if (removedCount > 0) {
    scheduleCustomDictReload();
  }
  return removedCount;
}

export async function addCustomCorrection(rawWrong, rawRight, session = null) {
  const cleanSalah = normalizeSpellPhrase(rawWrong);
  const cleanBetul = normalizeSpellPhrase(rawRight);
  if (cleanSalah.length < 2 || cleanBetul.length < 2 || cleanSalah === cleanBetul) {
    return {
      inserted: false,
      alreadyExisted: false,
      isExactDuplicate: false,
      isConflict: false,
      kata_salah: cleanSalah,
      kata_betul: cleanBetul
    };
  }

  if (customTypoMap.has(cleanSalah)) {
    const existingBetul = customTypoMap.get(cleanSalah);
    const isExactPair = existingBetul === cleanBetul;
    return {
      inserted: false,
      alreadyExisted: true,
      isExactDuplicate: isExactPair,
      isConflict: !isExactPair,
      kata_salah: cleanSalah,
      kata_betul: existingBetul
    };
  }

  await ensureDbReadyForProxy();

  let res;
  try {
    res = await invokeStaffProxy(
      'kamus_pembetulan_add',
      {
        kata_salah: cleanSalah,
        kata_betul: cleanBetul
      },
      { emitUnauthorized: true }
    );
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const hasExisting = customTypoMap.has(cleanSalah);
      const existingBetul = hasExisting ? customTypoMap.get(cleanSalah) : cleanBetul;
      if (!hasExisting) {
        customTypoMap.set(cleanSalah, cleanBetul);
        pendingCustomTypos.set(cleanSalah, cleanBetul);
      }
      emitDictionaryUpdate('correction-exists', {
        kata_salah: cleanSalah,
        kata_betul: existingBetul
      });
      if (!customTypoRows.some((row) => row.kata_salah === cleanSalah)) {
        scheduleCustomTypoReload();
      } else {
        pendingCustomTypos.delete(cleanSalah);
      }
      const isExactPair = existingBetul === cleanBetul;
      return {
        inserted: false,
        alreadyExisted: true,
        isExactDuplicate: isExactPair,
        isConflict: !isExactPair,
        kata_salah: cleanSalah,
        kata_betul: existingBetul
      };
    }
    throw error;
  }

  const hasRow = Boolean(res?.data && res.data.id !== undefined && res.data.id !== null);
  if (res?.alreadyExisted === true) {
    const existingBetul = normalizeSpellPhrase(res.kata_betul || cleanBetul) || cleanBetul;
    const isConflict = res.isConflict === true || existingBetul !== cleanBetul;
    if (hasRow) {
      pendingCustomTypos.delete(cleanSalah);
      upsertLocalCorrectionRow(res.data);
      rebuildCustomTypoMapFromRows();
      if (!customTypoMap.has(cleanSalah)) {
        customTypoMap.set(cleanSalah, existingBetul);
      }
      if (!customTypoLoaded) {
        scheduleCustomTypoReload();
      }
    } else {
      if (!customTypoMap.has(cleanSalah)) {
        customTypoMap.set(cleanSalah, existingBetul);
        pendingCustomTypos.set(cleanSalah, existingBetul);
      }
      if (!customTypoRows.some((row) => row.kata_salah === cleanSalah)) {
        scheduleCustomTypoReload();
      } else {
        pendingCustomTypos.delete(cleanSalah);
      }
    }
    emitDictionaryUpdate('correction-exists', {
      kata_salah: cleanSalah,
      kata_betul: existingBetul
    });
    return {
      inserted: false,
      alreadyExisted: true,
      isExactDuplicate: !isConflict,
      isConflict,
      kata_salah: cleanSalah,
      kata_betul: existingBetul
    };
  }

  if (hasRow) {
    pendingCustomTypos.delete(cleanSalah);
    upsertLocalCorrectionRow(res.data);
    rebuildCustomTypoMapFromRows();
    if (!customTypoMap.has(cleanSalah)) {
      customTypoMap.set(cleanSalah, cleanBetul);
    }
    emitDictionaryUpdate('correction-added', {
      id: res.data.id,
      kata_salah: cleanSalah,
      kata_betul: cleanBetul
    });
    if (!customTypoLoaded) {
      scheduleCustomTypoReload();
    }
  } else {
    customTypoMap.set(cleanSalah, cleanBetul);
    pendingCustomTypos.set(cleanSalah, cleanBetul);
    emitDictionaryUpdate('correction-added', {
      kata_salah: cleanSalah,
      kata_betul: cleanBetul
    });
    scheduleCustomTypoReload();
  }
  return {
    inserted: true,
    alreadyExisted: false,
    isExactDuplicate: false,
    isConflict: false,
    kata_salah: cleanSalah,
    kata_betul: cleanBetul
  };
}

export async function deleteCustomCorrectionById(rowId, session = null) {
  const numericId = Number(rowId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw new Error('ID pembetulan kamus tidak sah.');
  }
  await ensureDbReadyForProxy();
  await invokeStaffProxy(
    'kamus_pembetulan_delete_by_id',
    { id: numericId },
    { emitUnauthorized: true }
  );

  if (removeLocalCorrectionById(numericId)) {
    rebuildCustomTypoMapFromRows();
    emitDictionaryUpdate('correction-deleted', { id: numericId });
  }
  return true;
}

export async function cleanupDuplicateCustomCorrections(duplicateEntries, session = null) {
  if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
    return 0;
  }

  const targetIds = Array.from(
    new Set(
      duplicateEntries
        .map((item) => Number(item?.id))
        .filter((idVal) => Number.isSafeInteger(idVal) && idVal > 0)
    )
  );

  if (targetIds.length === 0) {
    return 0;
  }

  await ensureDbReadyForProxy();
  let removedCount = 0;
  for (let i = 0; i < targetIds.length; i += MAX_CLEANUP_BATCH_IDS) {
    const slice = targetIds.slice(i, i + MAX_CLEANUP_BATCH_IDS);
    const res = await invokeStaffProxy(
      'kamus_pembetulan_cleanup_duplicates',
      { ids: slice },
      { emitUnauthorized: true }
    );
    removedCount += Number(res?.removedCount) || 0;
  }

  if (removedCount === targetIds.length && removedCount > 0) {
    const idSet = new Set(targetIds.map(String));
    const nextRows = customTypoRows.filter((row) => !idSet.has(String(row.id)));
    if (nextRows.length !== customTypoRows.length) {
      customTypoRows = nextRows;
      rebuildCustomTypoMapFromRows();
      emitDictionaryUpdate('corrections-cleaned', { count: removedCount });
    }
  } else if (removedCount > 0) {
    scheduleCustomTypoReload();
  }
  return removedCount;
}

export function analyzeCustomDictionaryEntries(rows = customDictRows) {
  const seenNormalized = new Set();
  return rows.map((row) => {
    const normalized = row.perkataan;
    const isRepeatedInTable = seenNormalized.has(normalized);
    if (!isRepeatedInTable) {
      seenNormalized.add(normalized);
    }
    const rawForCheck = row.rawPerkataan || normalized;
    const isBuiltInDup = !isRepeatedInTable && isBuiltInDictionaryWord(rawForCheck);
    const isDuplicate = isRepeatedInTable || isBuiltInDup;
    let duplicateLabel = 'UNIK';
    if (isRepeatedInTable) {
      duplicateLabel = 'DUPLICATE (BERGANDA)';
    } else if (isBuiltInDup) {
      duplicateLabel = 'DUPLICATE (KAMUS UTAMA)';
    }
    return {
      id: row.id,
      rawPerkataan: row.rawPerkataan,
      perkataan: normalized,
      ditambah_oleh: row.ditambah_oleh,
      created_at: row.created_at,
      isRepeatedInTable,
      isBuiltInDup,
      isDuplicate,
      duplicateLabel
    };
  });
}

export function analyzeCustomCorrectionEntries(rows = customTypoRows) {
  const seenPairs = new Set();
  const seenSalahToBetul = new Map();
  return rows.map((row) => {
    const normalizedSalah = row.kata_salah;
    const normalizedBetul = row.kata_betul;
    const pairKey = `${normalizedSalah}\u0000${normalizedBetul}`;
    const isExactDuplicate = seenPairs.has(pairKey);
    const hasSeenSalah = seenSalahToBetul.has(normalizedSalah);
    const firstBetul = hasSeenSalah ? seenSalahToBetul.get(normalizedSalah) : null;
    const isConflict = !isExactDuplicate && hasSeenSalah && firstBetul !== normalizedBetul;

    if (!isExactDuplicate) {
      seenPairs.add(pairKey);
    }
    if (!hasSeenSalah) {
      seenSalahToBetul.set(normalizedSalah, normalizedBetul);
    }

    const isSameWord = normalizedSalah === normalizedBetul;
    const rawSalahForCheck = row.rawKataSalah || normalizedSalah;
    const isAlreadyValidWord =
      !isExactDuplicate &&
      !normalizedSalah.includes(' ') &&
      (customDictWords.has(normalizedSalah) || isBuiltInDictionaryWord(rawSalahForCheck));

    let statusKey = 'UNIQUE';
    let duplicateLabel = 'UNIK';
    if (isExactDuplicate) {
      statusKey = 'EXACT_DUP';
      duplicateLabel = 'DUPLICATE (SALINAN SAMA)';
    } else if (isConflict) {
      statusKey = 'CONFLICT';
      duplicateLabel = 'KONFLIK (KATA SILAP SAMA)';
    } else if (isSameWord) {
      statusKey = 'SAME_WORD';
      duplicateLabel = 'KATA SAMA';
    } else if (isAlreadyValidWord) {
      statusKey = 'VALID_WORD';
      duplicateLabel = 'SEDIA ADA (KAMUS SAH)';
    }

    return {
      id: row.id,
      rawKataSalah: row.rawKataSalah,
      rawKataBetul: row.rawKataBetul,
      kata_salah: normalizedSalah,
      kata_betul: normalizedBetul,
      ditambah_oleh: row.ditambah_oleh,
      created_at: row.created_at,
      isRepeatedInTable: isExactDuplicate,
      isExactDuplicate,
      isConflict,
      conflictingBetul: isConflict ? firstBetul : null,
      isSameWord,
      isAlreadyValidWord,
      isDuplicate: isExactDuplicate,
      statusKey,
      duplicateLabel
    };
  });
}

export async function scanMemosForSpelling(memos, options = {}) {
  const list = Array.isArray(memos) ? memos : [];
  const includeDari = Boolean(options.includeDari);
  const tajukDrafts = options.tajukDrafts instanceof Map ? options.tajukDrafts : null;
  const dariDrafts = options.dariDrafts instanceof Map ? options.dariDrafts : null;
  const processedTajuk = options.processedTajuk instanceof Map ? options.processedTajuk : null;
  const processedDari = options.processedDari instanceof Map ? options.processedDari : null;
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : null;
  const chunkSize =
    Number(options.chunkSize) > 0 ? Number(options.chunkSize) : DEFAULT_SCAN_CHUNK_SIZE;

  const titleResults = [];
  const dariResults = [];

  for (let i = 0; i < list.length; i += 1) {
    if (!isDbConnected() || (shouldCancel && shouldCancel())) {
      return null;
    }

    const memo = list[i];
    if (memo && memo.tajuk_program) {
      const normalizedDbTitle = normalizeTextUpper(memo.tajuk_program);
      let skipTitle = false;
      if (processedTajuk && processedTajuk.has(memo.id) && !(tajukDrafts && tajukDrafts.has(memo.id))) {
        if (processedTajuk.get(memo.id) === normalizedDbTitle) {
          skipTitle = true;
        } else {
          processedTajuk.delete(memo.id);
        }
      }

      if (!skipTitle && normalizedDbTitle) {
        const currentTitle =
          tajukDrafts && tajukDrafts.has(memo.id)
            ? tajukDrafts.get(memo.id)
            : normalizedDbTitle;
        const issues = analyzeTitleSpelling(currentTitle, customDictWords);
        if (issues.length > 0) {
          const hasHighConfidence = issues.some(
            (iss) => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH'
          );
          titleResults.push({
            memo,
            currentTitle,
            originalTitle: normalizedDbTitle,
            issues,
            hasHighConfidence
          });
        }
      }
    }

    if (includeDari && memo && memo.dari !== null && memo.dari !== undefined) {
      const normalizedDbDari = normalizeTextUpper(memo.dari);
      if (normalizedDbDari) {
        let skipDari = false;
        if (processedDari && processedDari.has(memo.id) && !(dariDrafts && dariDrafts.has(memo.id))) {
          if (processedDari.get(memo.id) === normalizedDbDari) {
            skipDari = true;
          } else {
            processedDari.delete(memo.id);
          }
        }

        if (!skipDari) {
          const currentDari =
            dariDrafts && dariDrafts.has(memo.id)
              ? dariDrafts.get(memo.id)
              : normalizedDbDari;
          const dariIssues = analyzeTitleSpelling(currentDari, customDictWords);
          if (dariIssues.length > 0) {
            const hasHighConfDari = dariIssues.some(
              (iss) => iss.suggestions.length > 0 && iss.suggestions[0].confidence === 'HIGH'
            );
            dariResults.push({
              memo,
              currentTitle: currentDari,
              originalTitle: normalizedDbDari,
              issues: dariIssues,
              hasHighConfidence: hasHighConfDari
            });
          }
        }
      }
    }

    if ((i + 1) % chunkSize === 0 && i + 1 < list.length) {
      await yieldMainThread();
      if (!isDbConnected() || (shouldCancel && shouldCancel())) {
        return null;
      }
    }
  }

  return { tajuk: titleResults, dari: dariResults };
}

export async function updateMemoSpellField(memoId, scope, newValue, session = null, options = {}) {
  const rawScope = normalizeSpellScope(scope);
  if (rawScope === 'DARI' && !isSuperAdminUser(session)) {
    throw new Error(
      'Akses Ditolak: Pembetulan ruang Daripada Siapa terhad kepada SUPER ADMIN sahaja.'
    );
  }
  if (!isSystemAdminUser(session)) {
    throw new Error('Akses Ditolak: Pembetulan ejaan rekod terhad kepada Pentadbir sahaja.');
  }
  if (!isDbConnected()) {
    throw new Error('Tiada sambungan langsung ke pangkalan data.');
  }

  const meta = getSpellcheckScopeMeta(rawScope, session);
  const cleanValue = normalizeTextUpper(newValue);
  if (!cleanValue) {
    throw new Error(meta.emptyErrorMsg);
  }

  const numericId = Number(memoId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw new Error('ID rekod memo tidak sah.');
  }

  await ensureDbReadyForProxy();
  const res = await invokeStaffProxy(
    'memo_update_spell_field',
    {
      id: numericId,
      scope: rawScope,
      value: cleanValue
    },
    { emitUnauthorized: true }
  );

  const updatedData = res?.data || null;
  const savedValue =
    updatedData && typeof updatedData[meta.dbField] === 'string'
      ? updatedData[meta.dbField]
      : cleanValue;
  const persistedRow =
    updatedData && updatedData.id !== undefined && updatedData.id !== null
      ? updatedData
      : options?.existingMemo &&
          options.existingMemo.id !== undefined &&
          options.existingMemo.id !== null
        ? { ...options.existingMemo, [meta.dbField]: savedValue }
        : null;

  if (persistedRow) {
    await CacheService.upsertRecord('memo_rekod', persistedRow).catch(() => {});
  } else {
    await CacheService.clearStore('memo_rekod').catch(() => {});
  }

  const extraValidWords = Array.isArray(options?.extraValidWords)
    ? options.extraValidWords.map(normalizeSpellPhrase).filter(Boolean)
    : [];
  const evalDict =
    extraValidWords.length > 0
      ? new Set([...customDictWords, ...extraValidWords])
      : customDictWords;
  const remainingIssues = analyzeTitleSpelling(savedValue, evalDict);

  return {
    id: memoId,
    field: meta.dbField,
    value: savedValue,
    updatedRow: persistedRow,
    remainingIssues
  };
}

export async function applyBulkSpellFieldFixes(candidates, scope, session = null, onProgress = null) {
  const rawScope = normalizeSpellScope(scope);
  if (rawScope === 'DARI' && !isSuperAdminUser(session)) {
    throw new Error(
      'Akses Ditolak: Pembetulan pukal ruang Daripada Siapa terhad kepada SUPER ADMIN sahaja.'
    );
  }
  if (!isSystemAdminUser(session)) {
    throw new Error('Akses Ditolak: Pembetulan ejaan pukal terhad kepada Pentadbir sahaja.');
  }
  if (!isDbConnected()) {
    throw new Error('Tiada sambungan langsung ke pangkalan data.');
  }

  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) {
    return { successCount: 0, failCount: 0, updatedItems: [], clearedIds: [] };
  }

  await ensureDbReadyForProxy();

  const meta = getSpellcheckScopeMeta(rawScope, session);
  let successCount = 0;
  let failCount = 0;
  const updatedItems = [];
  const clearedIds = [];
  const persistedRows = [];

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (typeof onProgress === 'function') {
      onProgress(i + 1, list.length, item.memo.id);
    }

    let text = String(item.currentTitle || '');
    const sortedIssues = [...(item.issues || [])].sort((a, b) => b.start - a.start);
    let prevStart = text.length;

    sortedIssues.forEach((iss) => {
      if (
        iss &&
        Array.isArray(iss.suggestions) &&
        iss.suggestions.length > 0 &&
        iss.suggestions[0].confidence === 'HIGH' &&
        iss.end <= prevStart
      ) {
        text = text.slice(0, iss.start) + iss.suggestions[0].word + text.slice(iss.end);
        prevStart = iss.start;
      }
    });

    const cleanValue = normalizeTextUpper(text);
    if (!cleanValue || cleanValue === item.originalTitle) {
      continue;
    }

    const numericId = Number(item.memo.id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0) {
      failCount += 1;
      continue;
    }

    try {
      const res = await invokeStaffProxy(
        'memo_update_spell_field',
        {
          id: numericId,
          scope: rawScope,
          value: cleanValue
        },
        { emitUnauthorized: true }
      );
      const updatedData = res?.data || null;
      const savedValue =
        updatedData && typeof updatedData[meta.dbField] === 'string'
          ? updatedData[meta.dbField]
          : cleanValue;
      successCount += 1;
      const persistedRow =
        updatedData && updatedData.id !== undefined && updatedData.id !== null
          ? updatedData
          : item.memo && item.memo.id !== undefined && item.memo.id !== null
            ? { ...item.memo, [meta.dbField]: savedValue }
            : null;
      if (persistedRow) {
        persistedRows.push(persistedRow);
      }
      const remainingIssues = analyzeTitleSpelling(savedValue, customDictWords);
      updatedItems.push({
        id: item.memo.id,
        field: meta.dbField,
        value: savedValue,
        updatedRow: persistedRow,
        remainingIssues
      });
      if (remainingIssues.length === 0) {
        clearedIds.push(item.memo.id);
      }
    } catch (err) {
      failCount += 1;
      if (err?.status === 401 || err?.status === 403) {
        if (successCount === 0) {
          throw err;
        }
        break;
      }
    }
  }

  if (persistedRows.length > 0) {
    await Promise.all(
      persistedRows.map((row) => CacheService.upsertRecord('memo_rekod', row).catch(() => {}))
    );
  } else if (successCount > 0) {
    await CacheService.clearStore('memo_rekod').catch(() => {});
  }

  return { successCount, failCount, updatedItems, clearedIds };
}

async function cleanupCustomDictChannel(resetBackoff = true) {
  if (resetBackoff) {
    clearCustomDictReloadTimer();
    if (customDictReconnectTimer !== null) {
      globalThis.clearTimeout(customDictReconnectTimer);
      customDictReconnectTimer = null;
    }
    customDictReconnectAttempts = 0;
  }
  const client = getSupabase();
  const channelToRemove = customDictChannel;
  customDictChannel = null;
  if (channelToRemove && client && typeof client.removeChannel === 'function') {
    try {
      await client.removeChannel(channelToRemove);
    } catch {
      return;
    }
  }
}

async function cleanupCustomTypoChannel(resetBackoff = true) {
  if (resetBackoff) {
    clearCustomTypoReloadTimer();
    if (customTypoReconnectTimer !== null) {
      globalThis.clearTimeout(customTypoReconnectTimer);
      customTypoReconnectTimer = null;
    }
    customTypoReconnectAttempts = 0;
  }
  const client = getSupabase();
  const channelToRemove = customTypoChannel;
  customTypoChannel = null;
  if (channelToRemove && client && typeof client.removeChannel === 'function') {
    try {
      await client.removeChannel(channelToRemove);
    } catch {
      return;
    }
  }
}

function scheduleCustomDictReconnect() {
  if (!isRealtimeActive || !isDbConnected() || !hasActiveStaffSession()) {
    return;
  }
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return;
  }
  if (customDictReconnectAttempts >= MAX_DICT_RECONNECT_ATTEMPTS || customDictReconnectTimer !== null) {
    return;
  }
  customDictReconnectAttempts += 1;
  const delayMs = DICT_RECONNECT_BASE_MS * customDictReconnectAttempts;
  customDictReconnectTimer = globalThis.setTimeout(() => {
    customDictReconnectTimer = null;
    if (isRealtimeActive && isDbConnected() && hasActiveStaffSession()) {
      subscribeCustomDictionaryRealtime(true);
    }
  }, delayMs);
}

function scheduleCustomTypoReconnect() {
  if (!isRealtimeActive || !isDbConnected() || !hasActiveStaffSession()) {
    return;
  }
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return;
  }
  if (customTypoReconnectAttempts >= MAX_DICT_RECONNECT_ATTEMPTS || customTypoReconnectTimer !== null) {
    return;
  }
  customTypoReconnectAttempts += 1;
  const delayMs = DICT_RECONNECT_BASE_MS * customTypoReconnectAttempts;
  customTypoReconnectTimer = globalThis.setTimeout(() => {
    customTypoReconnectTimer = null;
    if (isRealtimeActive && isDbConnected() && hasActiveStaffSession()) {
      subscribeCustomCorrectionsRealtime(true);
    }
  }, delayMs);
}

async function subscribeCustomDictionaryRealtime(forceResubscribe = false) {
  if (isSubscribingCustomDict) {
    return customDictChannel;
  }
  isSubscribingCustomDict = true;

  try {
    await getEnvReady();
    const client = getSupabase();
    if (
      !isRealtimeActive ||
      !isDbConnected() ||
      !hasActiveStaffSession() ||
      !client ||
      typeof client.channel !== 'function'
    ) {
      await cleanupCustomDictChannel(true);
      return null;
    }

    if (customDictChannel) {
      const currentState = customDictChannel.state;
      if (!forceResubscribe && (currentState === 'joined' || currentState === 'joining')) {
        return customDictChannel;
      }
      await cleanupCustomDictChannel(false);
    }

    if (!isRealtimeActive || !isDbConnected() || !hasActiveStaffSession()) {
      return null;
    }

    customDictChannelSeq += 1;
    const channelName = `memo-kamus-ejaan-realtime-${customDictChannelSeq}`;

    const channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: getTargetSchema(),
          table: 'memo_kamus_ejaan'
        },
        (payload) => {
          if (!payload || !payload.eventType) return;
          if (
            (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') &&
            payload.new?.perkataan
          ) {
            if (customDictLoaded && payload.new.id !== undefined && payload.new.id !== null) {
              const normalizedWord = normalizeSpellPhrase(payload.new.perkataan);
              if (normalizedWord) {
                pendingCustomWords.delete(normalizedWord);
              }
              if (pendingCustomWords.size === 0) {
                clearCustomDictReloadTimer();
              }
              const rowsChanged = upsertLocalWordRow(payload.new);
              if (rowsChanged) {
                rebuildCustomDictWordsFromRows();
                emitDictionaryUpdate(
                  payload.eventType === 'INSERT'
                    ? 'realtime-word-added'
                    : 'realtime-word-updated',
                  {
                    id: payload.new.id,
                    word: normalizedWord,
                    words: normalizedWord ? [normalizedWord] : []
                  }
                );
              }
              return;
            }
            const addedWord = normalizeSpellPhrase(payload.new.perkataan);
            if (addedWord && !customDictWords.has(addedWord)) {
              customDictWords.add(addedWord);
              pendingCustomWords.add(addedWord);
              emitDictionaryUpdate('realtime-word-added', {
                word: addedWord,
                words: [addedWord]
              });
            }
            scheduleCustomDictReload();
          } else if (payload.eventType === 'DELETE') {
            const deletedId = payload.old?.id;
            if (deletedId !== undefined && deletedId !== null) {
              if (removeLocalWordById(deletedId)) {
                rebuildCustomDictWordsFromRows();
                emitDictionaryUpdate('realtime-word-deleted', { id: deletedId });
              }
              return;
            }
            scheduleCustomDictReload();
          }
        }
      );

    customDictChannel = channel;

    channel.subscribe((status) => {
      if (customDictChannel !== channel) {
        if (status === 'SUBSCRIBED' && client && typeof client.removeChannel === 'function') {
          client.removeChannel(channel).catch(() => {});
        }
        return;
      }

      if (status === 'SUBSCRIBED') {
        customDictReconnectAttempts = 0;
        if (customDictReconnectTimer !== null) {
          globalThis.clearTimeout(customDictReconnectTimer);
          customDictReconnectTimer = null;
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        cleanupCustomDictChannel(false);
        scheduleCustomDictReconnect();
      } else if (status === 'CLOSED') {
        cleanupCustomDictChannel(false);
      }
    });

    return channel;
  } catch {
    return null;
  } finally {
    isSubscribingCustomDict = false;
  }
}

async function subscribeCustomCorrectionsRealtime(forceResubscribe = false) {
  if (isSubscribingCustomTypo) {
    return customTypoChannel;
  }
  isSubscribingCustomTypo = true;

  try {
    await getEnvReady();
    const client = getSupabase();
    if (
      !isRealtimeActive ||
      !isDbConnected() ||
      !hasActiveStaffSession() ||
      !client ||
      typeof client.channel !== 'function'
    ) {
      await cleanupCustomTypoChannel(true);
      return null;
    }

    if (customTypoChannel) {
      const currentState = customTypoChannel.state;
      if (!forceResubscribe && (currentState === 'joined' || currentState === 'joining')) {
        return customTypoChannel;
      }
      await cleanupCustomTypoChannel(false);
    }

    if (!isRealtimeActive || !isDbConnected() || !hasActiveStaffSession()) {
      return null;
    }

    customTypoChannelSeq += 1;
    const channelName = `memo-kamus-pembetulan-realtime-${customTypoChannelSeq}`;

    const channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: getTargetSchema(),
          table: 'memo_kamus_pembetulan'
        },
        (payload) => {
          if (!payload || !payload.eventType) return;
          if (
            (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') &&
            payload.new?.kata_salah &&
            payload.new?.kata_betul
          ) {
            if (
              customTypoLoaded &&
              payload.new.id !== undefined &&
              payload.new.id !== null
            ) {
              const normalizedSalah = normalizeSpellPhrase(payload.new.kata_salah);
              const normalizedBetul = normalizeSpellPhrase(payload.new.kata_betul);
              if (normalizedSalah) {
                pendingCustomTypos.delete(normalizedSalah);
              }
              if (pendingCustomTypos.size === 0) {
                clearCustomTypoReloadTimer();
              }
              const rowsChanged = upsertLocalCorrectionRow(payload.new);
              if (rowsChanged) {
                rebuildCustomTypoMapFromRows();
                emitDictionaryUpdate(
                  payload.eventType === 'INSERT'
                    ? 'realtime-correction-added'
                    : 'realtime-correction-updated',
                  {
                    id: payload.new.id,
                    kata_salah: normalizedSalah,
                    kata_betul: normalizedBetul
                  }
                );
              }
              return;
            }
            scheduleCustomTypoReload();
          } else if (payload.eventType === 'DELETE') {
            const deletedId = payload.old?.id;
            if (deletedId !== undefined && deletedId !== null) {
              if (removeLocalCorrectionById(deletedId)) {
                rebuildCustomTypoMapFromRows();
                emitDictionaryUpdate('realtime-correction-deleted', { id: deletedId });
              }
              return;
            }
            scheduleCustomTypoReload();
          }
        }
      );

    customTypoChannel = channel;

    channel.subscribe((status) => {
      if (customTypoChannel !== channel) {
        if (status === 'SUBSCRIBED' && client && typeof client.removeChannel === 'function') {
          client.removeChannel(channel).catch(() => {});
        }
        return;
      }

      if (status === 'SUBSCRIBED') {
        customTypoReconnectAttempts = 0;
        if (customTypoReconnectTimer !== null) {
          globalThis.clearTimeout(customTypoReconnectTimer);
          customTypoReconnectTimer = null;
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        cleanupCustomTypoChannel(false);
        scheduleCustomTypoReconnect();
      } else if (status === 'CLOSED') {
        cleanupCustomTypoChannel(false);
      }
    });

    return channel;
  } catch {
    return null;
  } finally {
    isSubscribingCustomTypo = false;
  }
}

function onDbConnectionChanged(event) {
  if (!isRealtimeActive) return;
  const connected = Boolean(event?.detail?.connected);
  if (connected && hasActiveStaffSession()) {
    subscribeCustomDictionaryRealtime(false);
    subscribeCustomCorrectionsRealtime(false);
  } else {
    cleanupCustomDictChannel(true);
    cleanupCustomTypoChannel(true);
  }
}

function onPageHide() {
  cleanupCustomDictChannel(true);
  cleanupCustomTypoChannel(true);
}

function bindRealtimeLifecycle() {
  if (lifecycleBound || typeof window === 'undefined') {
    return;
  }
  lifecycleBound = true;
  window.addEventListener('dbConnectionStateChanged', onDbConnectionChanged);
  window.addEventListener('pagehide', onPageHide);
}

function unbindRealtimeLifecycle() {
  if (!lifecycleBound || typeof window === 'undefined') {
    return;
  }
  lifecycleBound = false;
  window.removeEventListener('dbConnectionStateChanged', onDbConnectionChanged);
  window.removeEventListener('pagehide', onPageHide);
}

export function startSpellcheckRealtime() {
  if (!hasActiveStaffSession()) {
    return Promise.resolve([]);
  }
  isRealtimeActive = true;
  bindRealtimeLifecycle();
  return Promise.all([
    subscribeCustomDictionaryRealtime(false),
    subscribeCustomCorrectionsRealtime(false)
  ]);
}

export function stopSpellcheckRealtime() {
  isRealtimeActive = false;
  unbindRealtimeLifecycle();
  return Promise.all([
    cleanupCustomDictChannel(true),
    cleanupCustomTypoChannel(true)
  ]);
}