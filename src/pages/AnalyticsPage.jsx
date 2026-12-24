import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Filter,
  RotateCcw,
  Search
} from 'lucide-react';
import { useToast } from '../components/ToastProvider.jsx';
import { EmptyState, PaginationBar } from '../components/UiPrimitives.jsx';
import {
  exportRecordsToCsv,
  formatDateMY,
  isPendingManagerMemo,
  isSafeHttpUrl,
  stripSektorCode
} from '../lib/formatters.js';

const PAGE_SIZE = 15;

export function AnalyticsPage({
  memos = [],
  onBack = null,
  onSelectMemo = null
}) {
  const { showError, showSuccess } = useToast();
  const [sektorFilter, setSektorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const safeMemos = useMemo(
    () => (Array.isArray(memos) ? memos.filter(Boolean) : []),
    [memos]
  );

  const sektorOptions = useMemo(() => {
    const setSektor = new Set();
    safeMemos.forEach((m) => {
      if (m.sektor) {
        setSektor.add(String(m.sektor).trim());
      }
    });
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [safeMemos]);

  const filteredMemos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return safeMemos.filter((m) => {
      if (sektorFilter && String(m.sektor || '').trim() !== sektorFilter) {
        return false;
      }

      const pending = isPendingManagerMemo(m);
      if (statusFilter === 'PENDING' && !pending) return false;
      if (statusFilter === 'ASSIGNED' && pending) return false;

      const terimaDate = String(m.tarikh_terima || '').split('T')[0];
      if (dateFrom && (!terimaDate || terimaDate < dateFrom)) return false;
      if (dateTo && (!terimaDate || terimaDate > dateTo)) return false;

      if (q) {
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
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [safeMemos, sektorFilter, statusFilter, dateFrom, dateTo, searchQuery]);

  const summary = useMemo(() => {
    let pending = 0;
    let assigned = 0;
    let withAttachment = 0;
    const sektorCounts = new Map();

    filteredMemos.forEach((m) => {
      if (isPendingManagerMemo(m)) {
        pending += 1;
      } else {
        assigned += 1;
      }
      if (isSafeHttpUrl(m.file_url)) {
        withAttachment += 1;
      }
      const label = stripSektorCode(m.sektor) || 'TIADA SEKTOR';
      sektorCounts.set(label, (sektorCounts.get(label) || 0) + 1);
    });

    const breakdown = Array.from(sektorCounts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const maxCount = breakdown.length > 0 ? breakdown[0].count : 1;

    return {
      total: filteredMemos.length,
      pending,
      assigned,
      withAttachment,
      breakdown,
      maxCount
    };
  }, [filteredMemos]);

  const totalPages = Math.max(1, Math.ceil(filteredMemos.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedMemos = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredMemos.slice(start, start + PAGE_SIZE);
  }, [filteredMemos, safePage]);

  const handleResetFilters = () => {
    setSektorFilter('');
    setStatusFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const handleExportCsv = () => {
    try {
      const { fileName, count } = exportRecordsToCsv(filteredMemos);
      showSuccess(`Fail ${fileName} (${count} rekod) berjaya dieksport.`);
    } catch (err) {
      showError(err?.message || 'Gagal mengeksport rekod ke CSV.');
    }
  };

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Laporan &amp; Statistik
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Semakan &amp; Analisis Memo
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredMemos.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Eksport CSV</span>
          </button>
          {typeof onBack === 'function' && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Kembali ke Menu</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>Jumlah Rekod</span>
            <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-800 dark:text-slate-100 mt-1.5">
            {summary.total}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-emerald-200 dark:border-emerald-900/70 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <span>Telah Diagih</span>
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-300 mt-1.5">
            {summary.assigned}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-200 dark:border-amber-900/70 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-amber-700 dark:text-amber-300">
            <span>Belum Diagih</span>
            <Clock className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-amber-700 dark:text-amber-300 mt-1.5">
            {summary.pending}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
            <span>Ada Salinan</span>
            <ExternalLink className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-slate-800 dark:text-slate-100 mt-1.5">
            {summary.withAttachment}
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Cari rujukan, tajuk, pengirim atau penerima"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Cari rujukan, tajuk, pengirim, PIC..."
              className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100"
            />
          </div>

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
              className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100"
            >
              <option value="">Semua Sektor</option>
              {sektorOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <select
            aria-label="Tapis mengikut status agihan"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100"
          >
            <option value="ALL">Semua Status</option>
            <option value="ASSIGNED">Telah Diagih</option>
            <option value="PENDING">Belum Diagih</option>
          </select>

          <button
            type="button"
            onClick={handleResetFilters}
            className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reset Tapisan</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 font-semibold">
            <span>Dari:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 tabular-nums text-slate-800 dark:text-slate-100"
            />
          </label>
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 font-semibold">
            <span>Hingga:</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[44px] px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 tabular-nums text-slate-800 dark:text-slate-100"
            />
          </label>
        </div>
      </div>

      {summary.breakdown.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            <BarChart3 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>Pecahan Rekod Mengikut Sektor</span>
          </div>
          <div className="space-y-2.5">
            {summary.breakdown.map((item) => (
              <div key={item.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-700 dark:text-slate-200 truncate pr-2">
                    {item.label}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                    {item.count}
                  </span>
                </div>
                <progress
                  value={item.count}
                  max={summary.maxCount}
                  aria-label={`${item.label}: ${item.count} rekod`}
                  className="block h-2.5 w-full overflow-hidden rounded-full appearance-none bg-slate-100 dark:bg-slate-800 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-100 dark:[&::-webkit-progress-bar]:bg-slate-800 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-600 dark:[&::-webkit-progress-value]:bg-indigo-500 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-indigo-600 dark:[&::-moz-progress-bar]:bg-indigo-500"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {pagedMemos.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Tiada rekod memo sepadan."
            description="Cuba laraskan penapis sektor, status agihan, atau julat tarikh."
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="p-3">Rujukan &amp; Tarikh</th>
                  <th className="p-3">Tajuk &amp; Pengirim</th>
                  <th className="p-3">Sektor / Unit</th>
                  <th className="p-3">Penerima</th>
                  <th className="p-3 text-center w-28">Status</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
                {pagedMemos.map((memo) => {
                  const pending = isPendingManagerMemo(memo);
                  const canSelect = typeof onSelectMemo === 'function';
                  const refLabel = memo.no_rujukan || 'TIADA RUJUKAN';
                  return (
                    <tr
                      key={memo.id}
                      onClick={
                        canSelect ? () => onSelectMemo(memo) : undefined
                      }
                      className={`transition-colors ${
                        canSelect
                          ? 'hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30 cursor-pointer'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="p-3 align-top tabular-nums">
                        {canSelect ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectMemo(memo);
                            }}
                            aria-label={`Lihat butiran ${refLabel}`}
                            className="min-h-[44px] inline-flex items-center text-left font-bold text-slate-800 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline rounded-lg cursor-pointer"
                          >
                            {refLabel}
                          </button>
                        ) : (
                          <div className="font-bold text-slate-800 dark:text-slate-100">
                            {refLabel}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Terima: {formatDateMY(memo.tarikh_terima)}
                        </div>
                        {isSafeHttpUrl(memo.file_url) && (
                          <a
                            href={memo.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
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
                      <td className="p-3 align-top text-slate-700 dark:text-slate-200 break-words">
                        {memo.nama_penerima || '-'}
                      </td>
                      <td className="p-3 align-top text-center">
                        {pending ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                            Belum Diagih
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                            Diagih
                          </span>
                        )}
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
    </section>
  );
}

export default AnalyticsPage;