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
const MAX_DICT_RECONNECT_ATTEMPTS = 2;
const DICT_RECONNECT_BASE_MS = 4000;
const DEFAULT_SCAN_CHUNK_SIZE = 40;

const customDictWords = new Set();
let customDictRows = [];
let customDictLoaded = false;
let customDictLoadPromise = null;
let customDictFetchSeq = 0;

const customTypoMap = new Map();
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

function syncEngineData() {
  setSpellcheckCustomData({
    words: customDictWords,
    typoMap: customTypoMap
  });
}

function emitDictionaryUpdate(reason = 'updated', extra = {}) {
  customDataVersion += 1;
  syncEngineData();
  const detail = {
    reason,
    version: customDataVersion,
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
}

function hasActiveStaffSession(session = null) {
  const creds = getStaffCredentials(session);
  return Boolean(creds.email && creds.role);
}

function isDuplicateKeyError(error) {
  if (!error) return false;
  const errCode = String(error.code || '');
  const errMsg = String(error.message || '').toLowerCase();
  return errCode === '23505' || errMsg.includes('duplicate') || errMsg.includes('unique');
}

function yieldMainThread() {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => resolve(), { timeout: 250 });
    } else {
      globalThis.setTimeout(resolve, 0);
    }
  });
}

async function getReadyRpcClient() {
  await getEnvReady();
  const client = getSupabase();
  if (!isDbConnected() || !client || typeof client.rpc !== 'function') {
    throw new Error('Sambungan pangkalan data belum sedia.');
  }
  return client;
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
  if (customDictLoadPromise && !forceReload) {
    return customDictLoadPromise;
  }

  customDictFetchSeq += 1;
  const seq = customDictFetchSeq;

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

      customDictWords.clear();
      customDictRows = [];

      data.forEach((row) => {
        const rawPerkataan = String(row?.perkataan || '');
        const clean = normalizeSpellPhrase(rawPerkataan);
        if (clean) {
          customDictWords.add(clean);
          customDictRows.push({
            id: row.id,
            rawPerkataan,
            perkataan: clean,
            ditambah_oleh: String(row?.ditambah_oleh || 'SISTEM').trim(),
            created_at: row?.created_at || null
          });
        }
      });

      customDictLoaded = true;
      emitDictionaryUpdate('dictionary-loaded');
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
  if (customTypoLoadPromise && !forceReload) {
    return customTypoLoadPromise;
  }

  customTypoFetchSeq += 1;
  const seq = customTypoFetchSeq;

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

      customTypoMap.clear();
      customTypoRows = [];

      data.forEach((row) => {
        const rawKataSalah = String(row?.kata_salah || '');
        const rawKataBetul = String(row?.kata_betul || '');
        const cleanSalah = normalizeSpellPhrase(rawKataSalah);
        const cleanBetul = normalizeSpellPhrase(rawKataBetul);
        if (cleanSalah && cleanBetul) {
          if (!customTypoMap.has(cleanSalah)) {
            customTypoMap.set(cleanSalah, cleanBetul);
          }
          customTypoRows.push({
            id: row.id,
            rawKataSalah,
            rawKataBetul,
            kata_salah: cleanSalah,
            kata_betul: cleanBetul,
            ditambah_oleh: String(row?.ditambah_oleh || 'SISTEM').trim(),
            created_at: row?.created_at || null
          });
        }
      });

      customTypoLoaded = true;
      emitDictionaryUpdate('corrections-loaded');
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
  const clean = normalizeSpellPhrase(word);
  if (!clean) return true;
  if (customDictWords.has(clean)) return true;
  return isKnownWord(clean, customDictWords, null, customTypoMap);
}

export async function addCustomWord(word, session = null) {
  const normalized = normalizeSpellPhrase(word);
  if (!normalized) {
    return { inserted: false, alreadyExisted: true, word: '' };
  }
  if (customDictWords.has(normalized)) {
    return { inserted: false, alreadyExisted: true, word: normalized };
  }

  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const { error } = await client.rpc('add_kamus_ejaan', {
    p_perkataan: normalized,
    p_email: creds.email,
    p_role: creds.role
  });

  if (error) {
    if (isDuplicateKeyError(error)) {
      customDictWords.add(normalized);
      emitDictionaryUpdate('word-exists', { word: normalized });
      return { inserted: false, alreadyExisted: true, word: normalized };
    }
    throw error;
  }

  customDictWords.add(normalized);
  emitDictionaryUpdate('word-added', { word: normalized });
  loadCustomDictionary(true).catch(() => {});
  return { inserted: true, alreadyExisted: false, word: normalized };
}

export async function deleteCustomWord(rawWord, session = null) {
  const cleanWord = String(rawWord || '').trim();
  if (!cleanWord) {
    return false;
  }
  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const { error } = await client.rpc('delete_kamus_ejaan', {
    p_perkataan: cleanWord,
    p_email: creds.email,
    p_role: creds.role
  });
  if (error) throw error;
  return true;
}

export async function deleteCustomWordById(rowId, rawWord = '', session = null) {
  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const numericId = Number(rowId);

  if (Number.isFinite(numericId) && numericId > 0) {
    const { error } = await client.rpc('delete_kamus_ejaan_by_id', {
      p_id: numericId,
      p_email: creds.email,
      p_role: creds.role
    });
    if (!error) return true;

    const errCode = String(error.code || '');
    const errMsg = String(error.message || '').toLowerCase();
    if (errCode !== 'PGRST202' && !errMsg.includes('delete_kamus_ejaan_by_id')) {
      throw error;
    }
  }

  return deleteCustomWord(rawWord, session);
}

export async function cleanupDuplicateCustomWords(duplicateEntries, session = null) {
  if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
    return 0;
  }

  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const targetIds = duplicateEntries
    .map((item) => Number(item?.id))
    .filter((idVal) => Number.isFinite(idVal) && idVal > 0);

  const { data, error } = await client.rpc('cleanup_kamus_ejaan_duplicates', {
    p_ids: targetIds.length > 0 ? targetIds : null,
    p_email: creds.email,
    p_role: creds.role
  });

  if (!error) {
    return typeof data === 'number' ? data : targetIds.length;
  }

  const errCode = String(error.code || '');
  const errMsg = String(error.message || '').toLowerCase();
  if (errCode !== 'PGRST202' && !errMsg.includes('cleanup_kamus_ejaan_duplicates')) {
    throw error;
  }

  let deletedCount = 0;
  for (let i = 0; i < duplicateEntries.length; i += 1) {
    await deleteCustomWordById(
      duplicateEntries[i]?.id,
      duplicateEntries[i]?.rawPerkataan,
      session
    );
    deletedCount += 1;
  }
  return deletedCount;
}

export async function addCustomCorrection(rawWrong, rawRight, session = null) {
  const cleanSalah = normalizeSpellPhrase(rawWrong);
  const cleanBetul = normalizeSpellPhrase(rawRight);
  if (cleanSalah.length < 2 || cleanBetul.length < 2 || cleanSalah === cleanBetul) {
    return {
      inserted: false,
      alreadyExisted: false,
      kata_salah: cleanSalah,
      kata_betul: cleanBetul
    };
  }

  if (customTypoMap.has(cleanSalah)) {
    return {
      inserted: false,
      alreadyExisted: true,
      kata_salah: cleanSalah,
      kata_betul: customTypoMap.get(cleanSalah)
    };
  }

  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const { error } = await client.rpc('add_kamus_pembetulan', {
    p_kata_salah: cleanSalah,
    p_kata_betul: cleanBetul,
    p_email: creds.email,
    p_role: creds.role
  });

  if (error) {
    if (isDuplicateKeyError(error)) {
      customTypoMap.set(cleanSalah, cleanBetul);
      emitDictionaryUpdate('correction-exists', { kata_salah: cleanSalah });
      return {
        inserted: false,
        alreadyExisted: true,
        kata_salah: cleanSalah,
        kata_betul: cleanBetul
      };
    }
    throw error;
  }

  customTypoMap.set(cleanSalah, cleanBetul);
  emitDictionaryUpdate('correction-added', {
    kata_salah: cleanSalah,
    kata_betul: cleanBetul
  });
  loadCustomCorrections(true).catch(() => {});
  return {
    inserted: true,
    alreadyExisted: false,
    kata_salah: cleanSalah,
    kata_betul: cleanBetul
  };
}

export async function deleteCustomCorrectionById(rowId, session = null) {
  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const numericId = Number(rowId);
  const { error } = await client.rpc('delete_kamus_pembetulan_by_id', {
    p_id: numericId,
    p_email: creds.email,
    p_role: creds.role
  });
  if (error) throw error;
  return true;
}

export async function cleanupDuplicateCustomCorrections(duplicateEntries, session = null) {
  if (!Array.isArray(duplicateEntries) || duplicateEntries.length === 0) {
    return 0;
  }

  const client = await getReadyRpcClient();
  const creds = getStaffCredentials(session);
  const targetIds = duplicateEntries
    .map((item) => Number(item?.id))
    .filter((idVal) => Number.isFinite(idVal) && idVal > 0);

  const { data, error } = await client.rpc('cleanup_kamus_pembetulan_duplicates', {
    p_ids: targetIds.length > 0 ? targetIds : null,
    p_email: creds.email,
    p_role: creds.role
  });

  if (error) throw error;
  return typeof data === 'number' ? data : targetIds.length;
}

export function analyzeCustomDictionaryEntries(rows = customDictRows) {
  const seenNormalized = new Set();
  return rows.map((row) => {
    const normalized = row.perkataan;
    const isRepeatedInTable = seenNormalized.has(normalized);
    if (!isRepeatedInTable) {
      seenNormalized.add(normalized);
    }
    const isBuiltInDup = !isRepeatedInTable && isBuiltInDictionaryWord(normalized);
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
  const seenSalah = new Set();
  return rows.map((row) => {
    const normalizedSalah = row.kata_salah;
    const isRepeatedInTable = seenSalah.has(normalizedSalah);
    if (!isRepeatedInTable) {
      seenSalah.add(normalizedSalah);
    }
    const isSameWord = normalizedSalah === row.kata_betul;
    const isAlreadyValidWord =
      !isRepeatedInTable &&
      !normalizedSalah.includes(' ') &&
      (customDictWords.has(normalizedSalah) || isBuiltInDictionaryWord(normalizedSalah));
    const isDuplicate = isRepeatedInTable || isSameWord || isAlreadyValidWord;
    let duplicateLabel = 'UNIK';
    if (isRepeatedInTable) {
      duplicateLabel = 'DUPLICATE (BERGANDA)';
    } else if (isSameWord) {
      duplicateLabel = 'DUPLICATE (KATA SAMA)';
    } else if (isAlreadyValidWord) {
      duplicateLabel = 'DUPLICATE (KAMUS SAH)';
    }
    return {
      id: row.id,
      rawKataSalah: row.rawKataSalah,
      rawKataBetul: row.rawKataBetul,
      kata_salah: normalizedSalah,
      kata_betul: row.kata_betul,
      ditambah_oleh: row.ditambah_oleh,
      created_at: row.created_at,
      isRepeatedInTable,
      isSameWord,
      isAlreadyValidWord,
      isDuplicate,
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

export async function updateMemoSpellField(memoId, scope, newValue, session = null) {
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

  await getEnvReady();
  const client = getSupabase();
  if (!client || typeof client.from !== 'function') {
    throw new Error('Klien Supabase belum sedia.');
  }

  const updatePayload = { [meta.dbField]: cleanValue };
  const { error } = await client
    .from('memo_rekod')
    .update(updatePayload)
    .eq('id', memoId);

  if (error) {
    throw error;
  }

  await CacheService.clearStore('memo_rekod').catch(() => {});
  const remainingIssues = analyzeTitleSpelling(cleanValue, customDictWords);

  return {
    id: memoId,
    field: meta.dbField,
    value: cleanValue,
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

  await getEnvReady();
  const client = getSupabase();
  if (!client || typeof client.from !== 'function') {
    throw new Error('Klien Supabase belum sedia.');
  }

  const meta = getSpellcheckScopeMeta(rawScope, session);
  let successCount = 0;
  let failCount = 0;
  const updatedItems = [];
  const clearedIds = [];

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

    const { error } = await client
      .from('memo_rekod')
      .update({ [meta.dbField]: cleanValue })
      .eq('id', item.memo.id);

    if (!error) {
      successCount += 1;
      const remainingIssues = analyzeTitleSpelling(cleanValue, customDictWords);
      updatedItems.push({
        id: item.memo.id,
        field: meta.dbField,
        value: cleanValue,
        remainingIssues
      });
      if (remainingIssues.length === 0) {
        clearedIds.push(item.memo.id);
      }
    } else {
      failCount += 1;
    }
  }

  if (successCount > 0) {
    await CacheService.clearStore('memo_rekod').catch(() => {});
  }

  return { successCount, failCount, updatedItems, clearedIds };
}

async function cleanupCustomDictChannel(resetBackoff = true) {
  if (resetBackoff) {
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
            const addedWord = normalizeSpellPhrase(payload.new.perkataan);
            const alreadyExists = customDictWords.has(addedWord);
            if (addedWord) {
              customDictWords.add(addedWord);
              customDictLoaded = true;
              if (!alreadyExists) {
                emitDictionaryUpdate('realtime-word-added', { word: addedWord });
              }
            }
            loadCustomDictionary(true);
          } else if (payload.eventType === 'DELETE') {
            const deletedId = payload.old?.id;
            if (deletedId !== undefined && deletedId !== null) {
              customDictRows = customDictRows.filter((row) => String(row.id) !== String(deletedId));
            }
            loadCustomDictionary(true);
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
        () => {
          loadCustomCorrections(true);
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