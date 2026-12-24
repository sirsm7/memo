import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Filter,
  Loader2,
  Search,
  UserCheck
} from 'lucide-react';
import { DelegationModal } from '../components/DelegationModal.jsx';
import { EmptyState, PaginationBar } from '../components/UiPrimitives.jsx';
import { useDialog } from '../components/DialogModal.jsx';
import { useToast } from '../components/ToastProvider.jsx';
import {
  extractPenerimaAsalDisplay,
  extractPenerimaAsalKey,
  formatDateMY,
  isSafeHttpUrl,
  normalizeEmail,
  normalizeRole,
  stripSektorCode
} from '../lib/formatters.js';

const PAGE_SIZE = 15;

function isPendingAssignment(memo) {
  if (!memo) return false;
  const penerima = String(memo.nama_penerima || '').trim().toUpperCase();
  const emel = String(memo.emel_penerima || '').trim().toUpperCase();
  const unit = String(memo.unit || '').trim().toUpperCase();
  return (
    !penerima ||
    penerima === 'BELUM DITETAPKAN' ||
    penerima === 'MENUNGGU DELEGASI' ||
    !emel ||
    unit === 'BELUM DITETAPKAN'
  );
}

export function DelegationPage({
  session = null,
  memos = [],
  pegawaiList = [],
  dbConnected = true,
  onRefresh = null
}) {
  const { showAlert } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();

  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [sektorFilter, setSektorFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [isBulkModal, setIsBulkModal] = useState(false);
  const [targetMemo, setTargetMemo] = useState(null);
  const [activeAsalKey, setActiveAsalKey] = useState('');
  const [batchProgress, setBatchProgress] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const normalizedRole = normalizeRole(session?.role);
  const isSuperAdmin = normalizedRole === 'SUPER ADMIN';
  const isGlobalScope = Boolean(session?.isSystemAdmin || normalizedRole === 'TPPD');

  const scopedMemos = useMemo(() => {
    const list = Array.isArray(memos) ? memos.filter(Boolean) : [];
    if (isGlobalScope) {
      return list;
    }
    const managerSektor = String(session?.managerSektor || '').trim();
    if (!managerSektor) {
      return [];
    }
    return list.filter((m) => String(m.sektor || '').trim() === managerSektor);
  }, [memos, isGlobalScope, session?.managerSektor]);

  const sektorOptions = useMemo(() => {
    const setSektor = new Set();
    scopedMemos.forEach((m) => {
      if (m.sektor) setSektor.add(String(m.sektor).trim());
    });
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [scopedMemos]);

  const stats = useMemo(() => {
    let pending = 0;
    let assigned = 0;
    scopedMemos.forEach((m) => {
      if (isPendingAssignment(m)) {
        pending += 1;
      } else {
        assigned += 1;
      }
    });
    return {
      total: scopedMemos.length,
      pending,
      assigned
    };
  }, [scopedMemos]);

  const filteredMemos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedMemos.filter((m) => {
      const pending = isPendingAssignment(m);
      if (statusFilter === 'PENDING' && !pending) return false;
      if (statusFilter === 'ASSIGNED' && pending) return false;
      if (sektorFilter && String(m.sektor || '').trim() !== sektorFilter) return false;
      if (q) {
        const hay = [
          m.no_rujukan,
          m.no_tambahan,
          m.tajuk_program,
          m.dari,
          m.nama_penerima,
          m.unit,
          m.sektor
        ]
          .map((v) => String(v || '').toLowerCase())
          .join(' ');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedMemos, statusFilter, sektorFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredMemos.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedMemos = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredMemos.slice(start, start + PAGE_SIZE);
  }, [filteredMemos, safePage]);

  const selectedMemoObjects = useMemo(
    () => scopedMemos.filter((m) => selectedIds.has(m.id)),
    [scopedMemos, selectedIds]
  );

  const allPageSelected =
    pagedMemos.length > 0 && pagedMemos.every((m) => selectedIds.has(m.id));

  const toggleSelectOne = (memoId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(memoId)) {
        next.delete(memoId);
      } else {
        next.add(memoId);
      }
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        pagedMemos.forEach((m) => next.delete(m.id));
      } else {
        pagedMemos.forEach((m) => next.add(m.id));
      }
      return next;
    });
  };

  const openSingleAssign = (memo) => {
    setIsBulkModal(false);
    setTargetMemo(memo);
    setActiveAsalKey(isSuperAdmin ? extractPenerimaAsalKey(memo) : '');
    setModalOpen(true);
  };

  const openBulkAssign = () => {
    if (selectedMemoObjects.length === 0) return;
    const firstKey = isSuperAdmin
      ? extractPenerimaAsalKey(selectedMemoObjects[0])
      : '';
    setIsBulkModal(true);
    setTargetMemo(null);
    setActiveAsalKey(firstKey);
    setModalOpen(true);
  };

  const handleBatchCompleted = async (result) => {
    if (!mountedRef.current) return;
    setBatchProgress(null);
    setSelectedIds(new Set());

    if (typeof onRefresh === 'function') {
      setIsRefreshing(true);
      try {
        await onRefresh();
      } finally {
        if (mountedRef.current) setIsRefreshing(false);
      }
    }

    if (result?.fatalError) {
      showError(result.fatalError);
      return;
    }

    if (result?.errorCount > 0) {
      showWarning(
        `Delegasi selesai: ${result.successCount}/${result.totalJobs} berjaya, ${result.errorCount} gagal.`
      );
      await showAlert({
        tone: 'warning',
        title: 'Status Delegasi Tidak Lengkap',
        message: `${result.successCount} rekod dikemaskini, namun ${result.errorCount} rekod gagal diproses.`
      });
    } else {
      showSuccess(
        `Penugasan PIC selesai untuk ${result?.successCount || 0} rekod memo.`
      );
    }
  };

  const activeSessionEmail = normalizeEmail(session?.email);

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Pengurusan &amp; Agihan PIC
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Panel Delegasi Memo
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            {isGlobalScope
              ? 'Skop Global: Tetapkan unit dan pegawai bertanggungjawab rentas sektor.'
              : `Skop Sektor: ${session?.managerSektor || 'Tidak ditetapkan'}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
          <div className="px-3.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs">
            <span className="text-amber-700 dark:text-amber-300 block font-semibold">
              Belum Diagih
            </span>
            <span className="font-extrabold text-amber-900 dark:text-amber-100 text-sm">
              {stats.pending}
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs">
            <span className="text-emerald-700 dark:text-emerald-300 block font-semibold">
              Telah Diagih
            </span>
            <span className="font-extrabold text-emerald-900 dark:text-emerald-100 text-sm">
              {stats.assigned}
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <span className="text-slate-500 dark:text-slate-400 block font-semibold">
              Jumlah Skop
            </span>
            <span className="font-extrabold text-slate-800 dark:text-slate-100 text-sm">
              {stats.total}
            </span>
          </div>
        </div>
      </div>

      {batchProgress && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 px-4 py-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-800 dark:text-indigo-200 tabular-nums"
        >
          <Loader2
            className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          />
          <span>{batchProgress.text}</span>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: 'PENDING', label: `Belum Diagih (${stats.pending})` },
              { key: 'ASSIGNED', label: `Telah Diagih (${stats.assigned})` },
              { key: 'ALL', label: `Semua (${stats.total})` }
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setCurrentPage(1);
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                  statusFilter === tab.key
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {isGlobalScope && (
              <div className="relative">
                <Filter
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <select
                  aria-label="Tapis mengikut sektor"
                  value={sektorFilter}
                  onChange={(e) => {
                    setSektorFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full sm:w-52 min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  <option value="">Semua Sektor</option>
                  {sektorOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="relative flex-1 sm:w-64">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari memo untuk delegasi"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari rujukan, tajuk, PIC..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl px-4 py-2.5">
            <span className="text-xs font-bold text-indigo-800 dark:text-indigo-200 tabular-nums">
              {selectedIds.size} rekod dipilih untuk penugasan pukal
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer"
              >
                Batal Pilihan
              </button>
              <button
                type="button"
                onClick={openBulkAssign}
                className="min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" aria-hidden="true" />
                <span>Tugaskan Pukal</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {isRefreshing && (
          <div className="px-4 py-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900 flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span>Menyegarkan senarai delegasi...</span>
          </div>
        )}

        {pagedMemos.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            tone={statusFilter === 'PENDING' ? 'success' : 'default'}
            title={
              statusFilter === 'PENDING'
                ? 'Tiada memo belum diagih dalam skop ini.'
                : 'Tiada rekod memo sepadan dengan penapis.'
            }
            description="Cuba tukar tab status, sektor, atau kata kunci carian."
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-3 w-11 text-center">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua rekod di halaman ini"
                      checked={allPageSelected}
                      onChange={toggleSelectPage}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600 cursor-pointer"
                    />
                  </th>
                  <th className="p-3">Rujukan &amp; Tarikh</th>
                  <th className="p-3">Tajuk &amp; Pengirim</th>
                  <th className="p-3">Sektor / Unit</th>
                  <th className="p-3">PIC / Penerima</th>
                  <th className="p-3 text-center w-36">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {pagedMemos.map((memo) => {
                  const pending = isPendingAssignment(memo);
                  const isChecked = selectedIds.has(memo.id);
                  const asalDisplay = extractPenerimaAsalDisplay(memo);
                  const isMine =
                    activeSessionEmail &&
                    String(memo.emel_penerima || '')
                      .toLowerCase()
                      .includes(activeSessionEmail);

                  return (
                    <tr
                      key={memo.id}
                      className={
                        isChecked
                          ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors'
                      }
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih memo ${memo.no_rujukan || memo.id}`}
                          checked={isChecked}
                          onChange={() => toggleSelectOne(memo.id)}
                          className="w-4 h-4 rounded border-slate-300 text-indigo-600 cursor-pointer"
                        />
                      </td>
                      <td className="p-3 align-top tabular-nums">
                        <div className="font-bold text-slate-800 dark:text-slate-100">
                          {memo.no_rujukan || 'TIADA RUJUKAN'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Terima: {formatDateMY(memo.tarikh_terima)}
                        </div>
                        {isSafeHttpUrl(memo.file_url) && (
                          <a
                            href={memo.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline mt-1"
                          >
                            <span>Salinan</span>
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                      </td>
                      <td className="p-3 align-top max-w-md">
                        <div className="font-bold text-slate-800 dark:text-slate-100 leading-snug break-words">
                          {memo.tajuk_program || '-'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                          Daripada: {memo.dari || '-'}
                        </div>
                      </td>
                      <td className="p-3 align-top">
                        <div className="font-semibold text-slate-700 dark:text-slate-200">
                          {stripSektorCode(memo.sektor) || '-'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {memo.unit || 'Belum ditetapkan'}
                        </div>
                      </td>
                      <td className="p-3 align-top">
                        {pending ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                            Belum Diagih
                          </span>
                        ) : (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                              <span>{isMine ? 'Tugasan Anda' : 'Diagih'}</span>
                            </span>
                            <div className="text-[11px] text-slate-700 dark:text-slate-200 break-words">
                              {memo.nama_penerima || asalDisplay || '-'}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="p-3 align-top text-center">
                        <button
                          type="button"
                          onClick={() => openSingleAssign(memo)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors cursor-pointer"
                        >
                          {pending ? 'Tetapkan PIC' : 'Ubah Hala'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <PaginationBar
          currentPage={safePage}
          totalItems={filteredMemos.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="memo"
        />
      </div>

      <DelegationModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        isBulk={isBulkModal}
        targetMemo={targetMemo}
        selectedMemos={selectedMemoObjects}
        activeAsalKey={activeAsalKey}
        pegawaiList={pegawaiList}
        session={session}
        dbConnected={dbConnected}
        onBatchProgress={(prog) => setBatchProgress(prog)}
        onCompleted={handleBatchCompleted}
      />
    </section>
  );
}

export default DelegationPage;