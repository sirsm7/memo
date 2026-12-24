import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload
} from 'lucide-react';
import { AddAdminModal } from '../components/AddAdminModal.jsx';
import { CustomDictionaryModal } from '../components/CustomDictionaryModal.jsx';
import { useDialog } from '../components/DialogModal.jsx';
import { MemoEditModal } from '../components/MemoEditModal.jsx';
import { PegawaiModal } from '../components/PegawaiModal.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import { EmptyState, PaginationBar } from '../components/UiPrimitives.jsx';
import {
  isSuperAdminUser,
  isSystemAdminUser
} from '../lib/auth.js';
import {
  getEnvReady,
  getSupabase,
  getTargetSchema,
  isDbConnected,
  verifySuperAdminServer
} from '../lib/config.js';
import {
  formatDateMY,
  isSafeHttpUrl,
  normalizeEmail,
  stripSektorCode
} from '../lib/formatters.js';
import {
  deleteCalendarEventGas,
  isGasConfigured
} from '../lib/gas-client.js';
import { CacheService } from '../lib/idb-cache.js';
import {
  abortMigration,
  exportBackupJson,
  importBackupJson
} from '../lib/migration.js';
import {
  getCustomCorrectionRows,
  getCustomWordRows,
  reloadSpellcheckDictionaries,
  subscribeSpellcheckUpdates
} from '../lib/spellcheck/service.js';

const MEMO_PAGE_SIZE = 15;
const PEGAWAI_PAGE_SIZE = 15;

export function AdminPage({
  session = null,
  memos = [],
  pegawaiList = [],
  admins = [],
  dbConnected = true,
  onBack = null,
  onRefresh = null,
  onOpenSpellcheck = null
}) {
  const { showAlert, showConfirm } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');

  const backupFileInputRef = useRef(null);
  const mountedRef = useRef(true);

  const [activeTab, setActiveTab] = useState('MEMO');
  const [memoSearch, setMemoSearch] = useState('');
  const [memoPage, setMemoPage] = useState(1);

  const [pegawaiSearch, setPegawaiSearch] = useState('');
  const [pegawaiPage, setPegawaiPage] = useState(1);

  const [editingMemo, setEditingMemo] = useState(null);
  const [memoModalOpen, setMemoModalOpen] = useState(false);

  const [editingPegawai, setEditingPegawai] = useState(null);
  const [pegawaiModalOpen, setPegawaiModalOpen] = useState(false);

  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [dictModalOpen, setDictModalOpen] = useState(false);

  const [dictCounts, setDictCounts] = useState(() => ({
    words: getCustomWordRows().length,
    typos: getCustomCorrectionRows().length
  }));

  const [migrationStatus, setMigrationStatus] = useState(null);
  const [isMigratingUi, setIsMigratingUi] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyRowKey, setBusyRowKey] = useState(null);

  const isAdmin = isSystemAdminUser(session);
  const isSuperAdmin = isSuperAdminUser(session);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const syncCounts = () => {
      if (!mountedRef.current) return;
      setDictCounts({
        words: getCustomWordRows().length,
        typos: getCustomCorrectionRows().length
      });
    };

    const unsubscribe = subscribeSpellcheckUpdates(syncCounts);
    if (isAdmin && dbConnected) {
      reloadSpellcheckDictionaries(false).catch(() => {});
    }

    return () => {
      unsubscribe();
    };
  }, [isAdmin, dbConnected]);

  const filteredMemos = useMemo(() => {
    const q = memoSearch.trim().toLowerCase();
    const list = Array.isArray(memos) ? memos.filter(Boolean) : [];
    if (!q) return list;
    return list.filter((m) => {
      const hay = [
        m.no_rujukan,
        m.no_tambahan,
        m.tajuk_program,
        m.dari,
        m.nama_penerima,
        m.sektor,
        m.unit
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      return hay.includes(q);
    });
  }, [memos, memoSearch]);

  const pagedMemos = useMemo(() => {
    const totalPages = Math.max(1, Math.ceil(filteredMemos.length / MEMO_PAGE_SIZE));
    const safePage = Math.min(memoPage, totalPages);
    const start = (safePage - 1) * MEMO_PAGE_SIZE;
    return filteredMemos.slice(start, start + MEMO_PAGE_SIZE);
  }, [filteredMemos, memoPage]);

  const filteredPegawai = useMemo(() => {
    const q = pegawaiSearch.trim().toLowerCase();
    const list = Array.isArray(pegawaiList) ? pegawaiList.filter(Boolean) : [];
    if (!q) return list;
    return list.filter((p) => {
      const hay = [p.nama, p.sektor, p.unit, p.emel_rasmi]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      return hay.includes(q);
    });
  }, [pegawaiList, pegawaiSearch]);

  const pagedPegawai = useMemo(() => {
    const totalPages = Math.max(
      1,
      Math.ceil(filteredPegawai.length / PEGAWAI_PAGE_SIZE)
    );
    const safePage = Math.min(pegawaiPage, totalPages);
    const start = (safePage - 1) * PEGAWAI_PAGE_SIZE;
    return filteredPegawai.slice(start, start + PEGAWAI_PAGE_SIZE);
  }, [filteredPegawai, pegawaiPage]);

  const triggerRefresh = async () => {
    if (typeof onRefresh !== 'function') return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      if (mountedRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const handleDeleteMemo = async (memo) => {
    if (!memo?.id || busyRowKey !== null) return;
    if (!dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return;
    }

    const confirmed = await showConfirm({
      tone: 'danger',
      confirmVariant: 'danger',
      title: 'Padam Rekod Memo?',
      message: `Rekod #${memo.id} (${memo.no_rujukan || 'TIADA RUJUKAN'}) akan dipadam secara kekal.`,
      confirmText: 'Ya, Padam',
      cancelText: 'Batal'
    });
    if (!confirmed) return;

    const rowKey = `memo-${memo.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      const rawCalId = String(memo.calendar_event_id || '').trim();
      const calId = rawCalId.startsWith('PENDING_')
        ? rawCalId.slice('PENDING_'.length).trim()
        : rawCalId;
      if (
        calId &&
        calId !== 'SYNC' &&
        !calId.startsWith('RESOLVED') &&
        isGasConfigured()
      ) {
        await deleteCalendarEventGas(calId).catch(() => {});
      }

      const { error } = await client.from('memo_rekod').delete().eq('id', memo.id);
      if (error) throw error;

      await CacheService.clearStore('memo_rekod').catch(() => {});
      showSuccess(`Rekod memo #${memo.id} berjaya dipadam.`);
      await triggerRefresh();
    } catch (err) {
      showError(`Gagal memadam memo: ${err?.message || 'Ralat pangkalan data.'}`);
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleDeletePegawai = async (pegawai) => {
    if (!pegawai?.id || busyRowKey !== null) return;
    if (!dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return;
    }

    const confirmed = await showConfirm({
      tone: 'danger',
      confirmVariant: 'danger',
      title: 'Padam Profil Pegawai?',
      message: `Profil "${pegawai.nama}" akan dipadam daripada senarai pegawai.`,
      confirmText: 'Ya, Padam',
      cancelText: 'Batal'
    });
    if (!confirmed) return;

    const rowKey = `pegawai-${pegawai.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.from !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      const { error } = await client.from('memo_pegawai').delete().eq('id', pegawai.id);
      if (error) throw error;

      await CacheService.clearStore('memo_pegawai').catch(() => {});
      showSuccess('Profil pegawai berjaya dipadam.');
      await triggerRefresh();
    } catch (err) {
      showError(`Gagal memadam pegawai: ${err?.message || 'Ralat pangkalan data.'}`);
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleDeleteAdmin = async (adminRow) => {
    if (!adminRow?.id || busyRowKey !== null) return;
    if (!isSuperAdmin) {
      showError('Akses Ditolak: Hanya SUPER ADMIN boleh memadam akses sistem.');
      return;
    }
    if (!dbConnected || !isDbConnected()) {
      showError('Tiada sambungan langsung ke pangkalan data.');
      return;
    }
    if (normalizeEmail(adminRow.email) === normalizeEmail(session?.email)) {
      showWarning('Anda tidak boleh memadam akaun sesi yang sedang aktif.');
      return;
    }

    const confirmed = await showConfirm({
      tone: 'danger',
      confirmVariant: 'danger',
      title: 'Padam Akses Pengguna?',
      message: `Akses ${adminRow.email} (${adminRow.role}) akan dibatalkan.`,
      confirmText: 'Ya, Batalkan',
      cancelText: 'Batal'
    });
    if (!confirmed) return;

    const rowKey = `admin-${adminRow.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.rpc !== 'function') {
        throw new Error('Klien Supabase belum sedia.');
      }

      const isVerified = await verifySuperAdminServer({ requireAuthSession: true });
      if (!isVerified) {
        throw new Error(
          'Akses ditolak: Sesi pentadbir tidak disahkan di pelayan. Sila log masuk menggunakan akaun SUPER ADMIN berdaftar.'
        );
      }

      const { error } = await client.rpc('admin_delete_user', {
        p_id: adminRow.id
      });
      if (error) throw error;

      await CacheService.clearStore('memo_admin').catch(() => {});
      showSuccess(`Akses ${adminRow.email} berjaya dipadam.`);
      await triggerRefresh();
    } catch (err) {
      showError(`Gagal memadam akses: ${err?.message || 'Ralat pangkalan data.'}`);
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleExportBackup = async () => {
    if (!isSuperAdmin || isMigratingUi) return;
    setIsMigratingUi(true);
    try {
      const res = await exportBackupJson({
        activeAdmin: session,
        onStatus: (status) => {
          if (mountedRef.current) setMigrationStatus(status);
        }
      });
      if (res.ok) {
        showSuccess(`Fail sandaran ${res.fileName} berjaya dimuat turun.`);
      } else if (!res.busy) {
        showError(res.error || 'Eksport sandaran gagal.');
      }
    } finally {
      if (mountedRef.current) setIsMigratingUi(false);
    }
  };

  const handleImportBackupFile = async (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    if (!file || !isSuperAdmin || isMigratingUi) return;

    setIsMigratingUi(true);
    try {
      const res = await importBackupJson(file, {
        activeAdmin: session,
        onStatus: (status) => {
          if (mountedRef.current) setMigrationStatus(status);
        },
        onConfirm: async (validated, targetSchema) => {
          const counts = Object.entries(validated.tables).map(
            ([tbl, blk]) => `${targetSchema}.${tbl}: ${blk.rows.length} rekod`
          );
          return showConfirm({
            tone: 'warning',
            confirmVariant: 'warning',
            title: 'Sahkan Pemulihan Data 1-ke-1 JSON',
            message: 'Tindakan ini akan menimpa/memulihkan rekod ke skema aktif:',
            details: counts,
            confirmText: 'Teruskan Pemulihan',
            cancelText: 'Batal'
          });
        },
        onRefresh: triggerRefresh
      });

      if (res.ok) {
        showSuccess('Pemulihan data JSON selesai.');
        await showAlert({
          tone: 'success',
          title: 'Pemulihan Selesai',
          message: 'Semua jadual dan jujukan ID telah diselaraskan.',
          details: res.summary || []
        });
      } else if (!res.cancelled && !res.busy) {
        showError(res.error || 'Pemulihan data gagal.');
      }
    } finally {
      if (mountedRef.current) setIsMigratingUi(false);
    }
  };

  if (!isAdmin) {
    return (
      <section className="p-6 sm:p-10">
        <EmptyState
          icon={ShieldCheck}
          tone="warning"
          title="Akses Pentadbir Diperlukan"
          description="Halaman ini hanya boleh diakses oleh akaun ADMIN atau SUPER ADMIN."
          action={
            typeof onBack === 'function' && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white cursor-pointer"
              >
                Kembali ke Menu Utama
              </button>
            )
          }
        />
      </section>
    );
  }

  const tabs = [
    { id: 'MEMO', label: `Rekod Memo (${memos.length})` },
    { id: 'PEGAWAI', label: `Direktori Pegawai (${pegawaiList.length})` },
    { id: 'ADMIN', label: `Akses Pengguna (${admins.length})` },
    { id: 'MIGRASI', label: 'Sandaran & Kamus' }
  ];

  const memoTabId = `${baseId}-tab-MEMO`;
  const pegawaiTabId = `${baseId}-tab-PEGAWAI`;
  const adminTabId = `${baseId}-tab-ADMIN`;
  const migrasiTabId = `${baseId}-tab-MIGRASI`;

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
            Konsol Pentadbir • {session?.role}
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Penyelenggaraan Sistem Memo@AG
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={triggerRefresh}
            disabled={isRefreshing}
            className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            <span>Segar Semula</span>
          </button>
          {typeof onBack === 'function' && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Menu Utama</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Tab Konsol Pentadbir"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-3"
      >
        {tabs.map((tab) => {
          const isSelected = activeTab === tab.id;
          const tabId = `${baseId}-tab-${tab.id}`;
          const panelId = `${baseId}-panel-${tab.id}`;
          return (
            <button
              key={tab.id}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={panelId}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                isSelected
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'MEMO' && (
        <div
          id={`${baseId}-panel-MEMO`}
          role="tabpanel"
          aria-labelledby={memoTabId}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari rekod memo"
                value={memoSearch}
                onChange={(e) => {
                  setMemoSearch(e.target.value);
                  setMemoPage(1);
                }}
                placeholder="Cari rujukan, tajuk, sektor, PIC..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
              />
            </div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">
              {filteredMemos.length} rekod sepadan
            </span>
          </div>

          {pagedMemos.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="Tiada rekod memo dijumpai."
              description="Cuba ubah kata kunci carian."
            />
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[780px]">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3 w-16">ID</th>
                    <th className="p-3">Rujukan &amp; Tarikh</th>
                    <th className="p-3">Tajuk Surat</th>
                    <th className="p-3">Sektor / Unit</th>
                    <th className="p-3 text-center w-36">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedMemos.map((memo) => {
                    const isBusy = busyRowKey === `memo-${memo.id}`;
                    return (
                      <tr key={memo.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          #{memo.id}
                        </td>
                        <td className="p-3 tabular-nums">
                          <div className="font-bold text-slate-800 dark:text-slate-100">
                            {memo.no_rujukan || 'TIADA'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateMY(memo.tarikh_terima)}
                          </div>
                          {isSafeHttpUrl(memo.file_url) && (
                            <a
                              href={memo.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                            >
                              <span>Dokumen</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          )}
                        </td>
                        <td className="p-3 max-w-md">
                          <div className="font-bold text-slate-800 dark:text-slate-100 break-words">
                            {memo.tajuk_program || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                            PIC: {memo.nama_penerima || '-'}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">
                            {stripSektorCode(memo.sektor) || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {memo.unit || '-'}
                          </div>
                        </td>
                        <td className="p-3 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMemo(memo);
                                setMemoModalOpen(true);
                              }}
                              aria-label={`Sunting memo ${memo.id}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={busyRowKey !== null}
                              onClick={() => handleDeleteMemo(memo)}
                              aria-label={`Padam memo ${memo.id}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                            {isBusy && <span className="text-[10px]">...</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            currentPage={memoPage}
            totalItems={filteredMemos.length}
            pageSize={MEMO_PAGE_SIZE}
            onPageChange={setMemoPage}
            itemLabel="memo"
          />
        </div>
      )}

      {activeTab === 'PEGAWAI' && (
        <div
          id={`${baseId}-panel-PEGAWAI`}
          role="tabpanel"
          aria-labelledby={pegawaiTabId}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari pegawai"
                value={pegawaiSearch}
                onChange={(e) => {
                  setPegawaiSearch(e.target.value);
                  setPegawaiPage(1);
                }}
                placeholder="Cari nama, sektor, unit, emel..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setEditingPegawai(null);
                setPegawaiModalOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Tambah Pegawai</span>
            </button>
          </div>

          {pagedPegawai.length === 0 ? (
            <EmptyState
              icon={Database}
              title="Tiada rekod pegawai dijumpai."
              description="Tambah pegawai baharu atau ubah kata kunci carian."
            />
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3">Nama Pegawai</th>
                    <th className="p-3">Sektor / Unit</th>
                    <th className="p-3">Emel Rasmi</th>
                    <th className="p-3 text-center w-36">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                  {pagedPegawai.map((p) => {
                    const isBusy = busyRowKey === `pegawai-${p.id}`;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="p-3 font-bold text-slate-800 dark:text-slate-100">
                          {p.nama}
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">
                            {stripSektorCode(p.sektor) || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {p.unit || '-'}
                          </div>
                        </td>
                        <td className="p-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {p.emel_rasmi}
                        </td>
                        <td className="p-3 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPegawai(p);
                                setPegawaiModalOpen(true);
                              }}
                              aria-label={`Sunting pegawai ${p.nama}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={busyRowKey !== null}
                              onClick={() => handleDeletePegawai(p)}
                              aria-label={`Padam pegawai ${p.nama}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                            {isBusy && <span className="text-[10px]">...</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            currentPage={pegawaiPage}
            totalItems={filteredPegawai.length}
            pageSize={PEGAWAI_PAGE_SIZE}
            onPageChange={setPegawaiPage}
            itemLabel="pegawai"
          />
        </div>
      )}

      {activeTab === 'ADMIN' && (
        <div
          id={`${baseId}-panel-ADMIN`}
          role="tabpanel"
          aria-labelledby={adminTabId}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>Senarai Akses Staf &amp; Pentadbir</span>
            </div>

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setAddAdminOpen(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Tambah Akses Sistem</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-3">Emel Pengguna</th>
                  <th className="p-3">Peranan</th>
                  <th className="p-3 text-center w-28">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {admins.map((adm) => {
                  const isSelf =
                    normalizeEmail(adm.email) === normalizeEmail(session?.email);
                  const isBusy = busyRowKey === `admin-${adm.id}`;
                  return (
                    <tr key={adm.id ?? adm.email} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="p-3 font-semibold text-slate-800 dark:text-slate-100">
                        {adm.email}
                      </td>
                      <td className="p-3">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
                          {adm.role}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        {isSuperAdmin && !isSelf && adm.id ? (
                          <button
                            type="button"
                            disabled={busyRowKey !== null}
                            onClick={() => handleDeleteAdmin(adm)}
                            aria-label={`Padam akses ${adm.email}`}
                            className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 cursor-pointer disabled:opacity-40"
                          >
                            {isBusy ? '...' : 'Padam'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {isSelf ? 'Sesi Aktif' : 'Terkunci'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'MIGRASI' && (
        <div
          id={`${baseId}-panel-MIGRASI`}
          role="tabpanel"
          aria-labelledby={migrasiTabId}
          className="grid grid-cols-1 lg:grid-cols-2 gap-5"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                Sandaran &amp; Pemulihan 1-ke-1 JSON
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                Skema aktif: <span className="font-mono font-bold">{getTargetSchema()}</span> • Terhad kepada SUPER ADMIN dengan sesi Auth aktif.
              </p>
            </div>

            <input
              ref={backupFileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportBackupFile}
              className="sr-only"
            />

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!isSuperAdmin || isMigratingUi}
                onClick={handleExportBackup}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Eksport Sandaran JSON</span>
              </button>

              <button
                type="button"
                disabled={!isSuperAdmin || isMigratingUi}
                onClick={() => backupFileInputRef.current?.click()}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Import &amp; Pulihkan JSON</span>
              </button>

              {isMigratingUi && (
                <button
                  type="button"
                  onClick={abortMigration}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                >
                  Batal Operasi
                </button>
              )}
            </div>

            {migrationStatus && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-3.5 text-xs space-y-1.5"
              >
                <p className="font-bold text-slate-800 dark:text-slate-100">
                  {migrationStatus.title}
                </p>
                {Array.isArray(migrationStatus.details) ? (
                  <ul className="space-y-1 text-slate-600 dark:text-slate-300 tabular-nums">
                    {migrationStatus.details.map((line, idx) => (
                      <li key={idx}>• {line}</li>
                    ))}
                  </ul>
                ) : (
                  migrationStatus.details && (
                    <p className="text-slate-600 dark:text-slate-300">
                      {migrationStatus.details}
                    </p>
                  )
                )}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
            <div>
              <h2 className="text-sm font-extrabold text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                Kamus Khas &amp; Imbasan Ejaan
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
                Perkataan sah: <strong className="text-slate-800 dark:text-slate-100">{dictCounts.words}</strong> • Pasangan pembetulan: <strong className="text-slate-800 dark:text-slate-100">{dictCounts.typos}</strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setDictModalOpen(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
              >
                Urus Kamus Khas
              </button>

              {typeof onOpenSpellcheck === 'function' && (
                <button
                  type="button"
                  onClick={onOpenSpellcheck}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer"
                >
                  Buka Imbasan Ejaan Pukal
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <MemoEditModal
        open={memoModalOpen}
        onClose={() => {
          setMemoModalOpen(false);
          setEditingMemo(null);
        }}
        memo={editingMemo}
        pegawaiList={pegawaiList}
        session={session}
        dbConnected={dbConnected}
        onSaved={triggerRefresh}
      />

      <PegawaiModal
        open={pegawaiModalOpen}
        onClose={() => {
          setPegawaiModalOpen(false);
          setEditingPegawai(null);
        }}
        pegawai={editingPegawai}
        pegawaiList={pegawaiList}
        dbConnected={dbConnected}
        onSaved={triggerRefresh}
      />

      <AddAdminModal
        open={addAdminOpen}
        onClose={() => setAddAdminOpen(false)}
        pegawaiList={pegawaiList}
        dbConnected={dbConnected}
        onSaved={triggerRefresh}
      />

      <CustomDictionaryModal
        open={dictModalOpen}
        onClose={() => setDictModalOpen(false)}
        session={session}
        onDictionaryChanged={() => {
          if (mountedRef.current) {
            setDictCounts({
              words: getCustomWordRows().length,
              typos: getCustomCorrectionRows().length
            });
          }
        }}
      />
    </section>
  );
}

export default AdminPage;