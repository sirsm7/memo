import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { useDialog } from "../components/DialogModal.jsx";
import { MemoEditModal } from "../components/MemoEditModal.jsx";
import { useToast } from "../components/ToastProvider.jsx";
import { EmptyState, PaginationBar } from "../components/UiPrimitives.jsx";
import { canEditMemoRecords } from "../lib/auth.js";
import { getEnvReady, isDbConnected } from "../lib/config.js";
import {
  exportRecordsToCsv,
  formatDateMY,
  formatMonthMY,
  getTodayIsoMY,
  isDeletableCalendarEventId,
  isPendingManagerMemo,
  isSafeHttpUrl,
  stripSektorCode,
} from "../lib/formatters.js";
import { deleteCalendarEventGas, isGasConfigured } from "../lib/gas-client.js";
import { CacheService } from "../lib/idb-cache.js";
import { invokeStaffProxy } from "../lib/user-auth.js";

const PAGE_SIZE = 20;

function extractIsoDate(rawValue) {
  return String(rawValue || "")
    .split("T")[0]
    .trim();
}

function extractIsoMonth(rawValue) {
  const iso = extractIsoDate(rawValue);
  return /^\d{4}-\d{2}/.test(iso) ? iso.slice(0, 7) : "";
}

export function AnalyticsPage({
  session = null,
  memos = [],
  pegawaiList = [],
  dbConnected = true,
  onBack = null,
  onSelectMemo = null,
  onRefresh = null,
}) {
  const { showConfirm } = useDialog();
  const { showError, showSuccess } = useToast();
  const mountedRef = useRef(true);

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sektorFilter, setSektorFilter] = useState("");
  const [unitFilter, setUnitFilter] = useState("");
  const [bulanFilter, setBulanFilter] = useState("");
  const [tarikhFilter, setTarikhFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const [editingMemo, setEditingMemo] = useState(null);
  const [memoModalOpen, setMemoModalOpen] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const canEdit = canEditMemoRecords(session);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const safeMemos = useMemo(
    () => (Array.isArray(memos) ? memos.filter(Boolean) : []),
    [memos],
  );

  const sektorOptions = useMemo(() => {
    const setSektor = new Set();
    safeMemos.forEach((m) => {
      const val = String(m.sektor || "").trim();
      if (val) setSektor.add(val);
    });
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [safeMemos]);

  const unitOptions = useMemo(() => {
    const setUnit = new Set();
    safeMemos.forEach((m) => {
      if (sektorFilter && String(m.sektor || "").trim() !== sektorFilter) {
        return;
      }
      const val = String(m.unit || "").trim();
      if (val) setUnit.add(val);
    });
    return Array.from(setUnit).sort((a, b) => a.localeCompare(b));
  }, [safeMemos, sektorFilter]);

  const bulanOptions = useMemo(() => {
    const setBulan = new Set();
    safeMemos.forEach((m) => {
      if (sektorFilter && String(m.sektor || "").trim() !== sektorFilter) {
        return;
      }
      if (unitFilter && String(m.unit || "").trim() !== unitFilter) {
        return;
      }
      const ym = extractIsoMonth(m.tarikh_terima);
      if (ym) setBulan.add(ym);
    });
    return Array.from(setBulan).sort((a, b) => b.localeCompare(a));
  }, [safeMemos, sektorFilter, unitFilter]);

  const tarikhOptions = useMemo(() => {
    const setTarikh = new Set();
    safeMemos.forEach((m) => {
      if (sektorFilter && String(m.sektor || "").trim() !== sektorFilter) {
        return;
      }
      if (unitFilter && String(m.unit || "").trim() !== unitFilter) {
        return;
      }
      const iso = extractIsoDate(m.tarikh_terima);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        return;
      }
      if (bulanFilter && !iso.startsWith(bulanFilter)) {
        return;
      }
      setTarikh.add(iso);
    });
    return Array.from(setTarikh).sort((a, b) => b.localeCompare(a));
  }, [safeMemos, sektorFilter, unitFilter, bulanFilter]);

  useEffect(() => {
    if (unitFilter && !unitOptions.includes(unitFilter)) {
      setUnitFilter("");
    }
  }, [unitFilter, unitOptions]);

  useEffect(() => {
    if (bulanFilter && !bulanOptions.includes(bulanFilter)) {
      setBulanFilter("");
    }
  }, [bulanFilter, bulanOptions]);

  useEffect(() => {
    if (tarikhFilter && !tarikhOptions.includes(tarikhFilter)) {
      setTarikhFilter("");
    }
  }, [tarikhFilter, tarikhOptions]);

  const filteredMemos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return safeMemos.filter((m) => {
      if (sektorFilter && String(m.sektor || "").trim() !== sektorFilter) {
        return false;
      }
      if (unitFilter && String(m.unit || "").trim() !== unitFilter) {
        return false;
      }

      const pending = isPendingManagerMemo(m);
      if (statusFilter === "PENDING" && !pending) return false;
      if (statusFilter === "ASSIGNED" && pending) return false;

      const terimaDate = extractIsoDate(m.tarikh_terima);
      if (bulanFilter && (!terimaDate || !terimaDate.startsWith(bulanFilter))) {
        return false;
      }
      if (tarikhFilter && terimaDate !== tarikhFilter) {
        return false;
      }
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
          m.unit,
        ]
          .map((v) => String(v || "").toLowerCase())
          .join(" ");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    safeMemos,
    sektorFilter,
    unitFilter,
    statusFilter,
    bulanFilter,
    tarikhFilter,
    dateFrom,
    dateTo,
    searchQuery,
  ]);

  const summary = useMemo(() => {
    const todayIso = getTodayIsoMY();
    let todayCount = 0;
    let pending = 0;
    let pendingTppd = 0;
    let pendingKs = 0;
    let pendingKu = 0;
    const sektorCounts = new Map();
    const activeSektorCounts = new Map();

    filteredMemos.forEach((m) => {
      const terimaDate = extractIsoDate(m.tarikh_terima);
      if (terimaDate === todayIso) {
        todayCount += 1;
      }

      if (isPendingManagerMemo(m)) {
        pending += 1;
        const unitUpper = String(m.unit || "")
          .trim()
          .toUpperCase();
        if (unitUpper === "TPPD") {
          pendingTppd += 1;
        } else if (unitUpper === "KETUA SEKTOR") {
          pendingKs += 1;
        } else if (unitUpper.startsWith("KETUA UNIT")) {
          pendingKu += 1;
        }
      }

      const stripped = stripSektorCode(m.sektor).trim();
      const chartLabel = stripped || "TIADA SEKTOR";
      sektorCounts.set(chartLabel, (sektorCounts.get(chartLabel) || 0) + 1);
      if (stripped) {
        activeSektorCounts.set(
          stripped,
          (activeSektorCounts.get(stripped) || 0) + 1,
        );
      }
    });

    const breakdown = Array.from(sektorCounts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const maxCount = breakdown.length > 0 ? breakdown[0].count : 1;

    const sortedActive = Array.from(activeSektorCounts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const sektorTeraktif = sortedActive.length > 0 ? sortedActive[0][0] : "-";
    const sektorTeraktifCount =
      sortedActive.length > 0 ? sortedActive[0][1] : 0;

    return {
      total: filteredMemos.length,
      todayCount,
      pending,
      pendingTppd,
      pendingKs,
      pendingKu,
      sektorTeraktif,
      sektorTeraktifCount,
      breakdown,
      maxCount,
    };
  }, [filteredMemos]);

  const totalPages = Math.max(1, Math.ceil(filteredMemos.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedMemos = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredMemos.slice(start, start + PAGE_SIZE);
  }, [filteredMemos, safePage]);

  const triggerRefresh = async () => {
    if (typeof onRefresh === "function") {
      await onRefresh();
    }
  };

  const handleResetFilters = () => {
    setStatusFilter("ALL");
    setSektorFilter("");
    setUnitFilter("");
    setBulanFilter("");
    setTarikhFilter("");
    setDateFrom("");
    setDateTo("");
    setSearchQuery("");
    setCurrentPage(1);
  };

  const handleExportCsv = () => {
    try {
      const { fileName, count } = exportRecordsToCsv(filteredMemos);
      showSuccess(`Fail ${fileName} (${count} rekod) berjaya dieksport.`);
    } catch (err) {
      showError(err?.message || "Gagal mengeksport rekod ke CSV.");
    }
  };

  const handleDeleteMemo = async (memo) => {
    if (!canEdit || !memo?.id || deletingId !== null) {
      return;
    }
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }

    const confirmed = await showConfirm({
      tone: "danger",
      confirmVariant: "danger",
      title: "Padam Rekod Memo?",
      message: `Rekod #${memo.id} (${memo.no_rujukan || "TIADA RUJUKAN"}) akan dipadam secara kekal.`,
      confirmText: "Ya, Padam",
      cancelText: "Batal",
    });
    if (!confirmed) {
      return;
    }

    setDeletingId(memo.id);
    try {
      await getEnvReady();

      await invokeStaffProxy(
        "memo_delete",
        { id: memo.id },
        { emitUnauthorized: true },
      );

      const rawCalId = String(memo.calendar_event_id || "").trim();
      const calId = rawCalId.startsWith("PENDING_")
        ? rawCalId.slice("PENDING_".length).trim()
        : rawCalId;

      if (isDeletableCalendarEventId(calId) && isGasConfigured()) {
        await deleteCalendarEventGas(calId).catch(() => {});
      }

      await CacheService.clearStore("memo_rekod").catch(() => {});
      if (mountedRef.current) {
        showSuccess(`Rekod memo #${memo.id} berjaya dipadam.`);
      }
      await triggerRefresh();
    } catch (err) {
      if (mountedRef.current && err?.status !== 401) {
        showError(
          `Gagal memadam memo: ${err?.message || "Ralat pangkalan data."}`,
        );
      }
    } finally {
      if (mountedRef.current) {
        setDeletingId(null);
      }
    }
  };

  return (
    <section className="p-5 sm:p-8 space-y-5 fade-in-panel">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-accent-primary">
            Laporan &amp; Statistik
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
            Semakan &amp; Analisis Memo
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredMemos.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] inline-flex items-center gap-2 shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Eksport CSV</span>
          </button>
          {typeof onBack === "function" && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Kembali ke Menu</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 tabular-nums">
        <div className="rounded-2xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end text-white border border-melaka-blue/40 dark:border-border-subtle shadow-card-accent overflow-hidden min-w-0">
          <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
          <div className="p-4">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#DBE6FA]">
              <span>Jumlah Surat</span>
              <FileText
                className="w-4 h-4 text-melaka-yellow shrink-0"
                aria-hidden="true"
              />
            </div>
            <p className="font-display text-2xl font-extrabold text-white mt-1.5">
              {summary.total}
            </p>
          </div>
        </div>

        <div className="bg-card-tint-teal rounded-2xl border border-info/30 border-l-4 border-l-accent-primary p-4 shadow-card-primary min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-info-ink">
            <span>Tindakan Hari Ini</span>
            <CalendarClock
              className="w-4 h-4 text-accent-primary shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="font-display text-2xl font-extrabold text-accent-primary mt-1.5">
            {summary.todayCount}
          </p>
        </div>

        <div className="bg-card-tint-amber rounded-2xl border border-warning/40 border-l-4 border-l-accent-secondary p-4 shadow-card-primary min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-warning-ink">
            <span>Menunggu Tindakan</span>
            <Clock
              className="w-4 h-4 text-warning shrink-0"
              aria-hidden="true"
            />
          </div>
          <p className="font-display text-2xl font-extrabold text-warning-ink mt-1.5">
            {summary.pending}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-2.5 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-info-soft text-info-ink border border-info/30">
              <span
                className="w-2 h-2 rounded-full bg-accent-primary"
                aria-hidden="true"
              />
              <span>TPPD {summary.pendingTppd}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-melaka-yellow text-melaka-blue border border-[#E5BC0E]">
              <span
                className="w-2 h-2 rounded-full bg-melaka-blue"
                aria-hidden="true"
              />
              <span>KS {summary.pendingKs}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft text-success-ink border border-success/30">
              <span
                className="w-2 h-2 rounded-full bg-success"
                aria-hidden="true"
              />
              <span>KU {summary.pendingKu}</span>
            </span>
          </div>
        </div>

        <div className="bg-card-tint-emerald rounded-2xl border border-success/30 border-l-4 border-l-success p-4 shadow-card-primary min-w-0">
          <div className="flex items-center justify-between gap-2 text-xs font-bold text-success-ink">
            <span>Sektor Teraktif</span>
            <TrendingUp
              className="w-4 h-4 text-success shrink-0"
              aria-hidden="true"
            />
          </div>
          <p
            title={summary.sektorTeraktif}
            className="font-display text-sm sm:text-base font-extrabold text-ink mt-2 leading-snug break-words"
          >
            {summary.sektorTeraktif}
          </p>
          {summary.sektorTeraktifCount > 0 && (
            <p className="text-[11px] font-semibold text-success-ink mt-1">
              {summary.sektorTeraktifCount} surat direkodkan
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-7 bg-surface-elevated rounded-2xl border border-border-subtle p-4 shadow-card-primary space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
            <div className="flex items-center gap-2 font-display text-xs font-extrabold uppercase tracking-wider text-ink">
              <Filter
                className="w-4 h-4 text-accent-primary shrink-0"
                aria-hidden="true"
              />
              <span>Penapis &amp; Carian</span>
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center justify-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Set Semula</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-medium text-ink placeholder:text-ink-muted/80 focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <select
              aria-label="Tapis mengikut status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
            >
              <option value="ALL">Semua Status</option>
              <option value="PENDING">Menunggu Tindakan</option>
              <option value="ASSIGNED">Selesai Diagih</option>
            </select>

            <div className="relative min-w-0">
              <Filter
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="Tapis mengikut sektor"
                value={sektorFilter}
                onChange={(e) => {
                  setSektorFilter(e.target.value);
                  setUnitFilter("");
                  setCurrentPage(1);
                }}
                className="w-full min-w-0 min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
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
              aria-label="Tapis mengikut unit"
              value={unitFilter}
              onChange={(e) => {
                setUnitFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
            >
              <option value="">Semua Unit</option>
              {unitOptions.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>

            <select
              aria-label="Tapis mengikut bulan penerimaan"
              value={bulanFilter}
              onChange={(e) => {
                setBulanFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold tabular-nums text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
            >
              <option value="">Semua Bulan Penerimaan</option>
              {bulanOptions.map((ym) => (
                <option key={ym} value={ym}>
                  {formatMonthMY(ym)}
                </option>
              ))}
            </select>

            <select
              aria-label="Tapis mengikut tarikh penerimaan"
              value={tarikhFilter}
              onChange={(e) => {
                setTarikhFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="sm:col-span-2 w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold tabular-nums text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
            >
              <option value="">Semua Tarikh Penerimaan</option>
              {tarikhOptions.map((ymd) => (
                <option key={ymd} value={ymd}>
                  {formatDateMY(ymd)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5 text-xs">
            <label className="flex items-center gap-2 text-ink-muted font-semibold min-w-0">
              <span className="w-12 shrink-0">Dari:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setCurrentPage(1);
                }}
                className="flex-1 min-w-0 min-h-[44px] px-2.5 py-2 rounded-lg border border-border-strong bg-surface tabular-nums text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </label>
            <label className="flex items-center gap-2 text-ink-muted font-semibold min-w-0">
              <span className="w-12 shrink-0">Hingga:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setCurrentPage(1);
                }}
                className="flex-1 min-w-0 min-h-[44px] px-2.5 py-2 rounded-lg border border-border-strong bg-surface tabular-nums text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </label>
          </div>
        </div>

        <div className="lg:col-span-5 bg-surface-elevated rounded-2xl border border-border-subtle p-4 shadow-card-primary flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2.5 min-h-[44px]">
            <div className="flex items-center gap-2 font-display text-xs font-extrabold uppercase tracking-wider text-ink min-w-0">
              <BarChart3
                className="w-4 h-4 text-accent-primary shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">Pecahan Rekod Mengikut Sektor</span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-ink-muted tabular-nums shrink-0">
              {summary.breakdown.length} sektor
            </span>
          </div>
          {summary.breakdown.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-border-strong bg-surface px-4 py-8 text-center">
              <p className="text-xs font-medium text-ink-muted">
                Tiada data pecahan sektor bagi penapis semasa.
              </p>
            </div>
          ) : (
            <div className="flex-1 min-h-0 max-h-[296px] overflow-y-auto custom-scrollbar pr-1 space-y-2.5">
              {summary.breakdown.map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="text-ink truncate min-w-0">
                      {item.label}
                    </span>
                    <span className="font-mono text-ink-muted tabular-nums shrink-0">
                      {item.count}
                    </span>
                  </div>
                  <progress
                    value={item.count}
                    max={summary.maxCount}
                    aria-label={`${item.label}: ${item.count} rekod`}
                    className="block h-2 w-full overflow-hidden rounded-full appearance-none bg-surface [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent-primary [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-accent-primary"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
        <div className="px-4 py-2.5 bg-surface border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
          <span className="font-display text-xs font-extrabold uppercase tracking-wider text-ink">
            Senarai Rekod Memo
          </span>
          <span className="font-mono text-[11px] font-bold text-info-ink bg-info-soft border border-info/30 rounded-md px-2 py-0.5 tabular-nums">
            {filteredMemos.length} REKOD
          </span>
        </div>

        {pagedMemos.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="Tiada rekod memo sepadan."
            description="Cuba laraskan penapis status, sektor, unit, bulan, tarikh, atau julat tarikh."
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[1180px]">
              <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                <tr>
                  <th className="px-2.5 py-2.5 w-12 text-center">Bil</th>
                  <th className="px-2.5 py-2.5 w-36">Tarikh Penerimaan</th>
                  <th className="px-2.5 py-2.5 w-48">
                    No.Fail Kementerian Ibu Pejabat
                  </th>
                  <th className="px-2.5 py-2.5 w-36">
                    Nombor-Nombor Yang Lain
                  </th>
                  <th className="px-2.5 py-2.5 w-28">Tarikh Surat</th>
                  <th className="px-2.5 py-2.5 w-44">Daripada Siapa</th>
                  <th className="px-2.5 py-2.5 min-w-[200px]">Perkara</th>
                  <th className="px-2.5 py-2.5 w-52">Dirujukkan Kepada</th>
                  <th className="px-2.5 py-2.5 w-36 text-center">Status</th>
                  <th className="px-2.5 py-2.5 w-44 text-center">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-border-subtle tabular-nums">
                {pagedMemos.map((memo, idx) => {
                  const rowNum = (safePage - 1) * PAGE_SIZE + idx + 1;
                  const pending = isPendingManagerMemo(memo);
                  const canSelect = typeof onSelectMemo === "function";
                  const hasSafeFile = isSafeHttpUrl(memo.file_url);
                  const refLabel = memo.no_rujukan || "TIADA RUJUKAN";
                  const isDeleting = deletingId === memo.id;

                  return (
                    <tr
                      key={memo.id}
                      onClick={canSelect ? () => onSelectMemo(memo) : undefined}
                      className={`motion-safe:transition-colors motion-safe:duration-150 ${
                        canSelect
                          ? "hover:bg-accent-primary-soft/60 cursor-pointer"
                          : "hover:bg-surface/70"
                      }`}
                    >
                      <td className="px-2.5 py-2.5 align-top text-center font-mono font-semibold text-ink-muted tabular-nums">
                        {rowNum}
                      </td>
                      <td className="px-2.5 py-2.5 align-top tabular-nums">
                        <div className="font-bold text-ink">
                          {formatDateMY(memo.tarikh_terima)}
                        </div>
                        <div className="font-mono text-[11px] font-semibold text-accent-primary mt-0.5 tabular-nums">
                          {memo.masa_rekod || "-"}
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 align-top break-words">
                        {canSelect ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectMemo(memo);
                            }}
                            aria-label={`Lihat butiran ${refLabel}`}
                            className="min-h-[44px] inline-flex items-center text-left font-mono font-bold text-ink hover:text-accent-primary hover:underline motion-safe:transition-colors motion-safe:duration-150 rounded-lg cursor-pointer tabular-nums"
                          >
                            {refLabel}
                          </button>
                        ) : (
                          <span className="font-mono font-bold text-ink tabular-nums">
                            {refLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 align-top font-mono text-[11px] text-ink-muted break-words tabular-nums">
                        {memo.no_tambahan || "-"}
                      </td>
                      <td className="px-2.5 py-2.5 align-top tabular-nums text-ink-muted whitespace-nowrap">
                        {formatDateMY(memo.tarikh_surat)}
                      </td>
                      <td className="px-2.5 py-2.5 align-top text-ink-muted break-words">
                        {memo.dari || "-"}
                      </td>
                      <td className="px-2.5 py-2.5 align-top font-bold text-ink leading-snug break-words">
                        {memo.tajuk_program || "-"}
                      </td>
                      <td className="px-2.5 py-2.5 align-top space-y-1.5">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-info-soft text-info-ink border border-info/30 break-words">
                          {stripSektorCode(memo.sektor) || "-"}
                        </span>
                        <div className="text-[11px] text-ink-muted font-medium break-words">
                          {memo.nama_penerima || "-"}
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 align-top text-center">
                        {pending ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] whitespace-nowrap">
                            Menunggu Pengurusan
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-success-soft text-success-ink border border-success/30 whitespace-nowrap">
                            Selesai Diagih
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 align-top text-center">
                        <div className="flex flex-col items-center gap-1.5">
                          {hasSafeFile ? (
                            <a
                              href={memo.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="w-full min-h-[44px] px-3 py-1.5 rounded-lg text-[11px] font-bold bg-info-soft hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1"
                            >
                              <span>Buka</span>
                              <ExternalLink
                                className="w-3 h-3 shrink-0"
                                aria-hidden="true"
                              />
                            </a>
                          ) : (
                            <span className="text-[11px] font-medium text-ink-muted py-1">
                              Tiada Fail
                            </span>
                          )}

                          {canEdit && (
                            <div className="flex items-center justify-center gap-1.5 w-full">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingMemo(memo);
                                  setMemoModalOpen(true);
                                }}
                                aria-label={`Edit memo ${memo.id}`}
                                className="flex-1 min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-surface hover:bg-accent-primary-soft text-info-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Pencil
                                  className="w-3.5 h-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={deletingId !== null}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteMemo(memo);
                                }}
                                aria-label={`Padam memo ${memo.id}`}
                                className="flex-1 min-h-[44px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-critical-soft hover:bg-melaka-red text-critical-ink hover:text-white border border-critical/35 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {isDeleting ? (
                                  <Loader2
                                    className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none shrink-0"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Trash2
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>Padam</span>
                              </button>
                            </div>
                          )}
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
          currentPage={safePage}
          totalItems={filteredMemos.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
          itemLabel="memo"
        />
      </div>

      {canEdit && (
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
          allowFileReplace={true}
          onSaved={triggerRefresh}
        />
      )}
    </section>
  );
}

export default AnalyticsPage;
