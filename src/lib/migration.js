import {
  getEnvReady,
  getSupabase,
  getTargetSchema,
  verifySuperAdminServer
} from './config.js';
import {
  downloadJsonFile,
  getTimestampStamp,
  normalizeRole
} from './formatters.js';
import { CACHE_STORES, CacheService } from './idb-cache.js';
import { RealtimeService } from './realtime.js';
import { reloadSpellcheckDictionaries } from './spellcheck/service.js';

export const APP_NAME = 'Memo@AG';
export const SCHEMA_VERSION = '2.0.0';
export const MIGRATION_BATCH_SIZE = 100;
const EXPORT_PAGE_SIZE = 500;

export const TABLE_ORDER = Object.freeze([
  'memo_admin',
  'memo_pegawai',
  'memo_rekod',
  'memo_kamus_ejaan',
  'memo_kamus_pembetulan'
]);

export const TABLE_SCHEMAS = Object.freeze({
  memo_admin: Object.freeze({
    table_name: 'memo_admin',
    primary_key: 'id',
    headers: Object.freeze(['id', 'email', 'role']),
    optional_headers: Object.freeze([
      'password_hash',
      'failed_login_attempts',
      'locked_until',
      'last_login_at',
      'created_at',
      'updated_at'
    ])
  }),
  memo_pegawai: Object.freeze({
    table_name: 'memo_pegawai',
    primary_key: 'id',
    headers: Object.freeze(['id', 'nama', 'sektor', 'unit', 'emel_rasmi']),
    optional_headers: Object.freeze(['jawatan_penyandang', 'created_at', 'updated_at'])
  }),
  memo_rekod: Object.freeze({
    table_name: 'memo_rekod',
    primary_key: 'id',
    headers: Object.freeze([
      'id',
      'created_at',
      'sektor',
      'unit',
      'nama_penerima',
      'emel_penerima',
      'no_rujukan',
      'no_tambahan',
      'tarikh_surat',
      'dari',
      'tajuk_program',
      'tarikh_terima',
      'masa_rekod',
      'file_url',
      'calendar_event_id'
    ]),
    optional_headers: Object.freeze(['updated_at'])
  }),
  memo_kamus_ejaan: Object.freeze({
    table_name: 'memo_kamus_ejaan',
    primary_key: 'id',
    headers: Object.freeze(['id', 'perkataan', 'ditambah_oleh', 'created_at']),
    optional_headers: Object.freeze(['updated_at'])
  }),
  memo_kamus_pembetulan: Object.freeze({
    table_name: 'memo_kamus_pembetulan',
    primary_key: 'id',
    headers: Object.freeze([
      'id',
      'kata_salah',
      'kata_betul',
      'ditambah_oleh',
      'created_at'
    ]),
    optional_headers: Object.freeze(['updated_at'])
  })
});

let isMigrating = false;
let activeAbortController = null;

function emitStatus(onStatus, type, title, details) {
  if (typeof onStatus === 'function') {
    onStatus({ type, title, details });
  }
}

function buildDeterministicRow(row, headers) {
  const cleanRow = {};
  headers.forEach((col) => {
    cleanRow[col] =
      Object.prototype.hasOwnProperty.call(row, col) && row[col] !== undefined
        ? row[col]
        : null;
  });
  return cleanRow;
}

function throwIfAborted(signal, message) {
  if (signal && signal.aborted) {
    throw new Error(message);
  }
}

function isAbortLikeError(err, signal) {
  if (signal && signal.aborted) return true;
  if (!err) return false;
  return (
    err.name === 'AbortError' ||
    String(err.message || '').toLowerCase().includes('abort')
  );
}

async function getSupabaseClient() {
  await getEnvReady();
  const client = getSupabase();
  if (!client || typeof client.from !== 'function') {
    throw new Error('Sambungan Supabase belum tersedia.');
  }
  return client;
}

async function ensureSuperAdminAuthSession(client) {
  if (!client.auth || typeof client.auth.getSession !== 'function') {
    throw new Error('Modul Supabase Auth tidak tersedia.');
  }
  const { data, error } = await client.auth.getSession();
  if (error || !data?.session?.user) {
    throw new Error(
      'Sesi Supabase Auth tidak aktif. Sila log keluar dan log masuk semula menggunakan akaun SUPER ADMIN berdaftar (Authentication > Users) sebelum menjalankan operasi sandaran atau pemulihan data.'
    );
  }
  return data.session;
}

async function verifySystemAdminAccess(activeAdmin) {
  if (!activeAdmin || normalizeRole(activeAdmin.role) !== 'SUPER ADMIN') {
    throw new Error(
      'Akses Ditolak: Operasi sandaran dan pemulihan data hanya dibenarkan untuk SUPER ADMIN.'
    );
  }
  const isServerVerified = await verifySuperAdminServer({ requireAuthSession: true });
  if (!isServerVerified) {
    throw new Error(
      'Akses Ditolak: Sesi SUPER ADMIN tidak disahkan pada pelayan. Sila log keluar dan log masuk semula menggunakan akaun SUPER ADMIN berdaftar.'
    );
  }
  return activeAdmin;
}

async function fetchTableRowsForExport(client, tableName, primaryKey, signal) {
  if (tableName === 'memo_admin') {
    let rpcQuery = client.rpc('export_memo_admin_rows');
    if (typeof rpcQuery.abortSignal === 'function') {
      rpcQuery = rpcQuery.abortSignal(signal);
    }
    const rpcRes = await rpcQuery;
    if (rpcRes.error) {
      throw new Error(`Gagal membaca jadual ${tableName}: ${rpcRes.error.message}`);
    }
    return Array.isArray(rpcRes.data) ? rpcRes.data : [];
  }

  const dedupMap = new Map();
  const rows = [];
  let from = 0;
  let totalCount = null;

  while (true) {
    throwIfAborted(signal, 'Operasi eksport dibatalkan oleh pengguna.');

    let query = (
      from === 0
        ? client.from(tableName).select('*', { count: 'exact' })
        : client.from(tableName).select('*')
    )
      .order(primaryKey, { ascending: true })
      .range(from, from + EXPORT_PAGE_SIZE - 1);

    if (typeof query.abortSignal === 'function') {
      query = query.abortSignal(signal);
    }

    const result = await query;
    if (result.error) {
      if (from > 0 && String(result.error.code || '') === 'PGRST103') {
        break;
      }
      throw new Error(`Gagal membaca jadual ${tableName}: ${result.error.message}`);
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
      if (!row || typeof row !== 'object') continue;
      const pkVal = row[primaryKey];
      if (pkVal !== undefined && pkVal !== null) {
        if (!dedupMap.has(pkVal)) {
          dedupMap.set(pkVal, row);
          rows.push(row);
          newRowsCount += 1;
        }
      } else {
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
    } else if (batch.length < EXPORT_PAGE_SIZE) {
      break;
    }
  }

  return rows;
}

async function refreshPostMigrationState(onRefresh) {
  for (let i = 0; i < TABLE_ORDER.length; i += 1) {
    const tableName = TABLE_ORDER[i];
    if (CACHE_STORES.includes(tableName)) {
      await CacheService.clearStore(tableName).catch(() => {});
    }
  }

  await reloadSpellcheckDictionaries(true).catch(() => {});

  if (typeof onRefresh === 'function') {
    await onRefresh();
  }

  RealtimeService.syncNow();
}

export function getMigrationSchema() {
  return {
    app: APP_NAME,
    schema: getTargetSchema(),
    schema_version: SCHEMA_VERSION,
    table_order: [...TABLE_ORDER],
    tables: JSON.parse(JSON.stringify(TABLE_SCHEMAS))
  };
}

export function isMigrationRunning() {
  return isMigrating;
}

export function abortMigration() {
  if (activeAbortController) {
    activeAbortController.abort();
  }
}

export function validateMigrationPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Struktur akar fail JSON tidak sah.');
  }

  if (!parsed.metadata || typeof parsed.metadata !== 'object' || Array.isArray(parsed.metadata)) {
    throw new Error('Objek "metadata" tiada dalam fail JSON.');
  }

  if (!Array.isArray(parsed.metadata.table_order)) {
    throw new Error('Tatasusunan "metadata.table_order" tidak sah.');
  }

  if (parsed.metadata.table_order.length !== TABLE_ORDER.length) {
    throw new Error(
      `Bilangan jadual dalam table_order tidak sepadan (dijangka ${TABLE_ORDER.length}).`
    );
  }

  for (let i = 0; i < TABLE_ORDER.length; i += 1) {
    if (parsed.metadata.table_order[i] !== TABLE_ORDER[i]) {
      throw new Error(
        `Susunan table_order tidak sah pada indeks ${i}: dijangka "${TABLE_ORDER[i]}", diterima "${parsed.metadata.table_order[i]}".`
      );
    }
  }

  if (!parsed.tables || typeof parsed.tables !== 'object' || Array.isArray(parsed.tables)) {
    throw new Error('Objek "tables" tiada dalam fail JSON.');
  }

  const normalizedTables = {};

  TABLE_ORDER.forEach((tableName) => {
    const schema = TABLE_SCHEMAS[tableName];
    const tableBlock = parsed.tables[tableName];

    if (!tableBlock || typeof tableBlock !== 'object' || Array.isArray(tableBlock)) {
      throw new Error(`Definisi jadual "${tableName}" tiada dalam "tables".`);
    }

    if (tableBlock.table_name !== tableName) {
      throw new Error(`Nilai "table_name" tidak sepadan bagi "${tableName}".`);
    }

    if (tableBlock.primary_key !== schema.primary_key) {
      throw new Error(`Kunci primer bagi "${tableName}" mesti "${schema.primary_key}".`);
    }

    if (!Array.isArray(tableBlock.headers) || tableBlock.headers.length === 0) {
      throw new Error(`Tatasusunan "headers" bagi "${tableName}" tidak sah atau kosong.`);
    }

    const allowedHeaders = new Set([...schema.headers, ...schema.optional_headers]);
    const seenHeaders = new Set();

    tableBlock.headers.forEach((header) => {
      if (typeof header !== 'string') {
        throw new Error(
          `Lajur tidak sah "${String(header)}" dikesan dalam headers jadual "${tableName}".`
        );
      }
      if (tableName === 'memo_admin' && header === 'password') {
        throw new Error(
          'Lajur kata laluan mentah "password" tidak dibenarkan dalam jadual "memo_admin".'
        );
      }
      if (!allowedHeaders.has(header)) {
        throw new Error(
          `Lajur tidak sah "${header}" dikesan dalam headers jadual "${tableName}".`
        );
      }
      if (seenHeaders.has(header)) {
        throw new Error(
          `Lajur pendua "${header}" dikesan dalam headers jadual "${tableName}".`
        );
      }
      seenHeaders.add(header);
    });

    schema.headers.forEach((reqCol) => {
      if (!seenHeaders.has(reqCol)) {
        throw new Error(
          `Lajur wajib "${reqCol}" tiada dalam headers jadual "${tableName}".`
        );
      }
    });

    if (!Array.isArray(tableBlock.rows)) {
      throw new Error(`Tatasusunan "rows" bagi "${tableName}" tidak sah.`);
    }

    const cleanRows = tableBlock.rows.map((rawRow, rowIdx) => {
      if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) {
        throw new Error(`Baris ke-${rowIdx + 1} dalam "${tableName}" bukan objek sah.`);
      }

      const pkVal = rawRow[schema.primary_key];
      if (pkVal === undefined || pkVal === null || pkVal === '') {
        throw new Error(
          `Nilai kunci primer "${schema.primary_key}" tiada pada baris ke-${rowIdx + 1} dalam "${tableName}".`
        );
      }

      return buildDeterministicRow(rawRow, tableBlock.headers);
    });

    normalizedTables[tableName] = {
      table_name: tableName,
      primary_key: schema.primary_key,
      headers: [...tableBlock.headers],
      rows: cleanRows
    };
  });

  return {
    metadata: parsed.metadata,
    tables: normalizedTables
  };
}

export async function exportBackupJson({ activeAdmin, onStatus } = {}) {
  if (isMigrating) {
    return {
      ok: false,
      busy: true,
      error: 'Operasi sandaran atau pemulihan sedang berjalan.'
    };
  }

  try {
    await verifySystemAdminAccess(activeAdmin);
  } catch (authErr) {
    const message = authErr?.message || 'Akses ditolak.';
    emitStatus(onStatus, 'error', 'Eksport sandaran ditolak', message);
    return { ok: false, error: message };
  }

  isMigrating = true;
  activeAbortController = new AbortController();
  const { signal } = activeAbortController;

  try {
    const targetSchema = getTargetSchema();
    emitStatus(
      onStatus,
      'loading',
      `Menjana fail sandaran 1-to-1 JSON (${targetSchema})...`,
      'Sedang membaca semua rekod daripada pangkalan data.'
    );

    const client = await getSupabaseClient();
    await ensureSuperAdminAuthSession(client);

    const exportedTables = {};
    const summaryLines = [];

    for (let i = 0; i < TABLE_ORDER.length; i += 1) {
      throwIfAborted(signal, 'Operasi eksport dibatalkan oleh pengguna.');

      const tableName = TABLE_ORDER[i];
      const schema = TABLE_SCHEMAS[tableName];
      const primaryKey = schema.primary_key;

      emitStatus(
        onStatus,
        'loading',
        `Mengeksport jadual (${i + 1}/${TABLE_ORDER.length}): ${targetSchema}.${tableName}...`,
        'Sila tunggu sehingga semua jadual selesai dimuat turun.'
      );

      const rawRows = await fetchTableRowsForExport(client, tableName, primaryKey, signal);
      const headers = [...schema.headers];

      rawRows.forEach((row) => {
        Object.keys(row).forEach((key) => {
          if (!headers.includes(key) && schema.optional_headers.includes(key)) {
            headers.push(key);
          }
        });
      });

      const normalizedRows = rawRows.map((row) => buildDeterministicRow(row, headers));

      exportedTables[tableName] = {
        table_name: tableName,
        primary_key: primaryKey,
        headers,
        rows: normalizedRows
      };

      summaryLines.push(`${targetSchema}.${tableName}: ${normalizedRows.length} rekod`);
    }

    throwIfAborted(signal, 'Operasi eksport dibatalkan oleh pengguna.');

    const payload = {
      metadata: {
        app: APP_NAME,
        schema: targetSchema,
        schema_version: SCHEMA_VERSION,
        exported_at: new Date().toISOString(),
        table_order: [...TABLE_ORDER]
      },
      tables: exportedTables
    };

    const fileName = `Backup_MemoAG_${getTimestampStamp()}.json`;
    downloadJsonFile(payload, fileName);

    emitStatus(onStatus, 'success', `Eksport sandaran berjaya: ${fileName}`, summaryLines);
    return { ok: true, fileName, payload, summary: summaryLines };
  } catch (err) {
    const message = isAbortLikeError(err, signal)
      ? 'Operasi eksport dibatalkan oleh pengguna.'
      : err?.message || 'Ralat tidak diketahui.';
    emitStatus(onStatus, 'error', 'Eksport sandaran gagal', message);
    return { ok: false, error: message };
  } finally {
    isMigrating = false;
    activeAbortController = null;
  }
}

export async function importBackupJson(
  file,
  { activeAdmin, onStatus, onConfirm, onRefresh } = {}
) {
  if (isMigrating) {
    return {
      ok: false,
      busy: true,
      error: 'Operasi sandaran atau pemulihan sedang berjalan.'
    };
  }

  try {
    await verifySystemAdminAccess(activeAdmin);
  } catch (authErr) {
    const message = authErr?.message || 'Akses ditolak.';
    emitStatus(onStatus, 'error', 'Pemulihan data ditolak', message);
    return { ok: false, error: message };
  }

  if (!file) {
    const message = 'Sila pilih fail sandaran berformat .json terlebih dahulu.';
    emitStatus(onStatus, 'error', 'Tiada fail dipilih', message);
    return { ok: false, error: message };
  }

  const fileName = String(file.name || '').toLowerCase();
  if (!fileName.endsWith('.json')) {
    const message = 'Hanya fail sambungan .json (application/json) dibenarkan.';
    emitStatus(onStatus, 'error', 'Format fail ditolak', message);
    return { ok: false, error: message };
  }

  if (file.size <= 0) {
    const message = 'Fail sandaran yang dipilih kosong.';
    emitStatus(onStatus, 'error', 'Fail tidak sah', message);
    return { ok: false, error: message };
  }

  isMigrating = true;
  activeAbortController = new AbortController();
  const { signal } = activeAbortController;

  try {
    const targetSchema = getTargetSchema();
    emitStatus(
      onStatus,
      'loading',
      'Membaca dan mengesahkan skema fail JSON...',
      file.name
    );

    const rawText = await file.text();
    throwIfAborted(signal, 'Operasi pemulihan dibatalkan oleh pengguna.');

    let parsedJson;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new Error('Sintaks JSON rosak atau tidak boleh dihuraikan.');
    }

    const validated = validateMigrationPayload(parsedJson);

    if (typeof onConfirm === 'function') {
      const confirmed = await onConfirm(validated, targetSchema);
      if (!confirmed) {
        emitStatus(
          onStatus,
          'info',
          'Pemulihan dibatalkan',
          'Tiada perubahan dilakukan terhadap pangkalan data.'
        );
        return { ok: false, cancelled: true };
      }
    }

    const client = await getSupabaseClient();
    await ensureSuperAdminAuthSession(client);

    const restoredSummary = [];

    for (let tIdx = 0; tIdx < TABLE_ORDER.length; tIdx += 1) {
      throwIfAborted(signal, 'Operasi pemulihan dibatalkan oleh pengguna.');

      const tableName = TABLE_ORDER[tIdx];
      const rows = validated.tables[tableName].rows;

      if (rows.length === 0) {
        restoredSummary.push(
          `${targetSchema}.${tableName}: 0 rekod (tiada baris untuk dipulihkan)`
        );
        continue;
      }

      const totalBatches = Math.ceil(rows.length / MIGRATION_BATCH_SIZE);

      for (let bIdx = 0; bIdx < totalBatches; bIdx += 1) {
        throwIfAborted(signal, 'Operasi pemulihan dibatalkan oleh pengguna.');

        const start = bIdx * MIGRATION_BATCH_SIZE;
        const batchSlice = rows.slice(start, start + MIGRATION_BATCH_SIZE);

        emitStatus(
          onStatus,
          'loading',
          `Memulihkan jadual ${targetSchema}.${tableName} (Kelompok ${bIdx + 1}/${totalBatches})...`,
          `Memproses rekod ${start + 1} hingga ${start + batchSlice.length} daripada ${rows.length}.`
        );

        let rpcBatchQuery = client.rpc('import_memo_backup_batch', {
          p_table_name: tableName,
          p_rows: batchSlice
        });

        if (typeof rpcBatchQuery.abortSignal === 'function') {
          rpcBatchQuery = rpcBatchQuery.abortSignal(signal);
        }

        const { error: batchError } = await rpcBatchQuery;
        if (batchError) {
          throw new Error(
            `Ralat pemulihan pada jadual ${targetSchema}.${tableName} (kelompok ${bIdx + 1}): ${batchError.message}`
          );
        }
      }

      restoredSummary.push(
        `${targetSchema}.${tableName}: ${rows.length} rekod berjaya dipulihkan`
      );
    }

    throwIfAborted(signal, 'Operasi pemulihan dibatalkan oleh pengguna.');

    emitStatus(
      onStatus,
      'loading',
      'Menyelaraskan jujukan ID pangkalan data...',
      `Menjalankan penetapan semula urutan kunci primer di skema ${targetSchema}.`
    );

    let rpcSeqQuery = client.rpc('reset_memo_sequences');
    if (typeof rpcSeqQuery.abortSignal === 'function') {
      rpcSeqQuery = rpcSeqQuery.abortSignal(signal);
    }

    const { error: rpcError } = await rpcSeqQuery;
    if (rpcError) {
      throw new Error(
        `Data dipulihkan, tetapi gagal menyelaraskan jujukan ID (RPC reset_memo_sequences): ${rpcError.message}`
      );
    }

    restoredSummary.push(`Jujukan ID skema ${targetSchema} (sequences) berjaya diselaraskan`);

    await refreshPostMigrationState(onRefresh);

    emitStatus(
      onStatus,
      'success',
      `Pemulihan data 1-to-1 JSON ke skema ${targetSchema} selesai sepenuhnya`,
      restoredSummary
    );

    return { ok: true, summary: restoredSummary, schema: targetSchema };
  } catch (err) {
    const message = isAbortLikeError(err, signal)
      ? 'Operasi pemulihan dibatalkan oleh pengguna.'
      : err?.message || 'Ralat tidak diketahui.';
    emitStatus(onStatus, 'error', 'Pemulihan data gagal', message);
    return { ok: false, error: message };
  } finally {
    isMigrating = false;
    activeAbortController = null;
  }
}

export const MigrationService = {
  exportJSON: exportBackupJson,
  importJSON: importBackupJson,
  validatePayload: validateMigrationPayload,
  abort: abortMigration,
  isRunning: isMigrationRunning,
  getSchema: getMigrationSchema
};