import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Filter,
  Loader2,
  Search,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { DelegationModal } from "../components/DelegationModal.jsx";
import { EmptyState, PaginationBar } from "../components/UiPrimitives.jsx";
import { useDialog } from "../components/DialogModal.jsx";
import { useToast } from "../components/ToastProvider.jsx";
import { isManagerUser, isSystemAdminUser } from "../lib/auth.js";
import {
  extractPenerimaAsalDisplay,
  extractPenerimaAsalKey,
  formatDateMY,
  isPendingManagerMemo,
  isSafeHttpUrl,
  normalizeEmail,
  normalizeRole,
  stripSektorCode,
} from "../lib/formatters.js";

const PAGE_SIZE = 20;

export function DelegationPage({
  session = null,
  memos = [],
  pegawaiList = [],
  dbConnected = true,
  onRefresh = null,
}) {
  const { showAlert } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();

  const [statusFilter, setStatusFilter] = useState("PENDING");
  const [sektorFilter, setSektorFilter] = useState("");
  const [asalFilter, setAsalFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [manualDeselectedAsalIds, setManualDeselectedAsalIds] = useState(
    () => new Set(),
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [isBulkModal, setIsBulkModal] = useState(false);
  const [targetMemo, setTargetMemo] = useState(null);
  const [activeAsalKey, setActiveAsalKey] = useState("");
  const [batchProgress, setBatchProgress] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const mountedRef = useRef(true);
  const checkAllRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const normalizedRole = normalizeRole(session?.role);
  const isSuperAdmin = normalizedRole === "SUPER ADMIN";
  const isSystemAdmin = isSystemAdminUser(session);
  const canAccessDelegation = Boolean(isManagerUser(session) || isSystemAdmin);
  const isGlobalScope = isSystemAdmin;
  const activeSessionEmail = normalizeEmail(session?.email);

  const scopedMemos = useMemo(() => {
    const list = Array.isArray(memos) ? memos.filter(Boolean) : [];
    if (isSystemAdmin) {
      return list;
    }
    const managerUnit = String(session?.managerUnit || "").trim();
    if (normalizedRole === "TPPD") {
      if (!managerUnit || !activeSessionEmail) {
        return [];
      }
      return list.filter((m) => {
        const unitMatch = String(m.unit || "").trim() === managerUnit;
        const emailMatch = String(m.emel_penerima || "")
          .toLowerCase()
          .includes(activeSessionEmail);
        return unitMatch && emailMatch;
      });
    }
    const managerSektor = String(session?.managerSektor || "").trim();
    if (!managerSektor || !managerUnit) {
      return [];
    }
    return list.filter(
      (m) =>
        String(m.sektor || "").trim() === managerSektor &&
        String(m.unit || "").trim() === managerUnit,
    );
  }, [
    memos,
    isSystemAdmin,
    normalizedRole,
    activeSessionEmail,
    session?.managerSektor,
    session?.managerUnit,
  ]);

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
      if (isPendingManagerMemo(m)) {
        pending += 1;
      } else {
        assigned += 1;
      }
    });
    return {
      total: scopedMemos.length,
      pending,
      assigned,
    };
  }, [scopedMemos]);

  const statusScopedMemos = useMemo(
    () =>
      scopedMemos.filter((m) => {
        const pending = isPendingManagerMemo(m);
        if (statusFilter === "PENDING" && !pending) return false;
        if (statusFilter === "ASSIGNED" && pending) return false;
        if (sektorFilter && String(m.sektor || "").trim() !== sektorFilter) {
          return false;
        }
        return true;
      }),
    [scopedMemos, statusFilter, sektorFilter],
  );

  const asalOptions = useMemo(() => {
    if (!isSuperAdmin) {
      return [];
    }
    const countsMap = new Map();
    statusScopedMemos.forEach((row) => {
      const asalKey = extractPenerimaAsalKey(row);
      if (!asalKey) return;
      countsMap.set(asalKey, (countsMap.get(asalKey) || 0) + 1);
    });
    return Array.from(countsMap.entries())
      .map(([key, count]) => ({ key, label: key, count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [isSuperAdmin, statusScopedMemos]);

  const filteredMemos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return statusScopedMemos.filter((m) => {
      if (
        isSuperAdmin &&
        asalFilter &&
        extractPenerimaAsalKey(m) !== asalFilter
      ) {
        return false;
      }
      if (q) {
        const hay = [
          m.no_rujukan,
          m.no_tambahan,
          m.tajuk_program,
          m.dari,
          m.nama_penerima,
          m.unit,
          m.sektor,
        ]
          .map((v) => String(v || "").toLowerCase())
          .join(" ");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [statusScopedMemos, isSuperAdmin, asalFilter, searchQuery]);

  useEffect(() => {
    const validIds = new Set(statusScopedMemos.map((m) => m.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set();
      prev.forEach((id) => {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setManualDeselectedAsalIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set();
      prev.forEach((id) => {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [statusScopedMemos]);

  useEffect(() => {
    if (!isSuperAdmin) {
      if (asalFilter) {
        setAsalFilter("");
        setManualDeselectedAsalIds(new Set());
      }
      return;
    }
    if (asalFilter && !asalOptions.some((opt) => opt.key === asalFilter)) {
      setAsalFilter("");
      setManualDeselectedAsalIds(new Set());
    }
  }, [isSuperAdmin, asalFilter, asalOptions]);

  const totalPages = Math.max(1, Math.ceil(filteredMemos.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const pagedMemos = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredMemos.slice(start, start + PAGE_SIZE);
  }, [filteredMemos, safePage]);

  const selectedMemoObjects = useMemo(
    () => scopedMemos.filter((m) => selectedIds.has(m.id)),
    [scopedMemos, selectedIds],
  );

  const isAsalMode = Boolean(isSuperAdmin && asalFilter);

  const allMatchingAsalIds = useMemo(() => {
    if (!isAsalMode) {
      return [];
    }
    return filteredMemos.map((m) => m.id);
  }, [isAsalMode, filteredMemos]);

  const selectedMatchingAsalCount = useMemo(() => {
    if (!isAsalMode) {
      return 0;
    }
    let count = 0;
    allMatchingAsalIds.forEach((id) => {
      if (selectedIds.has(id) && !manualDeselectedAsalIds.has(id)) {
        count += 1;
      }
    });
    return count;
  }, [isAsalMode, allMatchingAsalIds, selectedIds, manualDeselectedAsalIds]);

  const allPageSelected =
    pagedMemos.length > 0 && pagedMemos.every((m) => selectedIds.has(m.id));

  const headerChecked = isAsalMode
    ? allMatchingAsalIds.length > 0 &&
      selectedMatchingAsalCount === allMatchingAsalIds.length
    : allPageSelected;

  const headerIndeterminate = isAsalMode
    ? selectedMatchingAsalCount > 0 &&
      selectedMatchingAsalCount < allMatchingAsalIds.length
    : pagedMemos.length > 0 &&
      pagedMemos.some((m) => selectedIds.has(m.id)) &&
      !allPageSelected;

  useEffect(() => {
    if (checkAllRef.current) {
      checkAllRef.current.indeterminate = headerIndeterminate;
    }
  }, [headerIndeterminate]);

  const toggleSelectOne = (memoId) => {
    const isCurrentlySelected = selectedIds.has(memoId);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (isCurrentlySelected) {
        next.delete(memoId);
      } else {
        next.add(memoId);
      }
      return next;
    });
    if (isAsalMode) {
      setManualDeselectedAsalIds((prev) => {
        const next = new Set(prev);
        if (isCurrentlySelected) {
          next.add(memoId);
        } else {
          next.delete(memoId);
        }
        return next;
      });
    }
  };

  const toggleSelectPage = () => {
    if (isAsalMode) {
      const shouldSelectAll =
        selectedMatchingAsalCount < allMatchingAsalIds.length;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shouldSelectAll) {
          allMatchingAsalIds.forEach((id) => next.add(id));
        } else {
          allMatchingAsalIds.forEach((id) => next.delete(id));
        }
        return next;
      });
      setManualDeselectedAsalIds((prev) => {
        const next = new Set(prev);
        if (shouldSelectAll) {
          allMatchingAsalIds.forEach((id) => next.delete(id));
        } else {
          allMatchingAsalIds.forEach((id) => next.add(id));
        }
        return next;
      });
      return;
    }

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
    setActiveAsalKey(isSuperAdmin ? extractPenerimaAsalKey(memo) : "");
    setModalOpen(true);
  };

  const handleAsalFilterChange = (nextKey) => {
    if (!isSuperAdmin) {
      return;
    }
    const cleanKey = String(nextKey || "")
      .trim()
      .toUpperCase();
    setAsalFilter(cleanKey);
    setManualDeselectedAsalIds(new Set());
    setCurrentPage(1);
    if (!cleanKey) {
      setSelectedIds(new Set());
      return;
    }
    const matchingIds = new Set();
    statusScopedMemos.forEach((row) => {
      if (extractPenerimaAsalKey(row) === cleanKey) {
        matchingIds.add(row.id);
      }
    });
    setSelectedIds(matchingIds);
  };

  const handleClearSelection = () => {
    setAsalFilter("");
    setSelectedIds(new Set());
    setManualDeselectedAsalIds(new Set());
    setCurrentPage(1);
  };

  const openBulkAssign = () => {
    if (selectedMemoObjects.length === 0) return;
    let resolvedAsalKey = "";
    if (isSuperAdmin) {
      if (asalFilter) {
        resolvedAsalKey = asalFilter;
      } else {
        const distinctKeys = new Set(
          selectedMemoObjects
            .map((m) => extractPenerimaAsalKey(m))
            .filter(Boolean),
        );
        if (distinctKeys.size === 1) {
          resolvedAsalKey = Array.from(distinctKeys)[0];
        }
      }
    }
    setIsBulkModal(true);
    setTargetMemo(null);
    setActiveAsalKey(resolvedAsalKey);
    setModalOpen(true);
  };

  const handleBatchCompleted = async (result) => {
    if (!mountedRef.current) return;
    setBatchProgress(null);
    setSelectedIds(new Set());
    setManualDeselectedAsalIds(new Set());
    setAsalFilter("");

    if (typeof onRefresh === "function") {
      setIsRefreshing(true);
      try {
        await onRefresh();
      } finally {
        if (mountedRef.current) setIsRefreshing(false);
      }
    }

    const totalJobs = Number(result?.totalJobs) || 0;
    const successCount = Number(result?.successCount) || 0;
    const errorCount = Number(result?.errorCount) || 0;
    const notifyErrorCount = Number(result?.notifyErrorCount) || 0;
    const notifyUnconfiguredCount =
      Number(result?.notifyUnconfiguredCount) || 0;

    if (result?.fatalError) {
      showError(result.fatalError);
      return;
    }

    if (errorCount > 0 || notifyErrorCount > 0 || notifyUnconfiguredCount > 0) {
      const details = [
        `Berjaya disimpan ke pangkalan data: ${successCount}/${totalJobs} rekod.`,
      ];
      if (errorCount > 0) {
        details.push(`Gagal kemaskini pangkalan data: ${errorCount} rekod.`);
      }
      if (notifyErrorCount > 0) {
        details.push(
          `Notifikasi e-mel GAS gagal dihantar: ${notifyErrorCount} rekod.`,
        );
      }
      if (notifyUnconfiguredCount > 0) {
        details.push(
          `Endpoint GAS belum dikonfigurasi: ${notifyUnconfiguredCount} rekod.`,
        );
      }

      if (errorCount > 0) {
        showWarning(
          `Delegasi separa: ${successCount}/${totalJobs} dikemaskini, ${errorCount} gagal.`,
        );
      } else if (notifyErrorCount > 0) {
        showWarning(
          `Rekod dikemaskini (${successCount}/${totalJobs}), tetapi ${notifyErrorCount} notifikasi e-mel GAS gagal.`,
        );
      } else {
        showWarning(
          `Rekod dikemaskini (${successCount}/${totalJobs}), tetapi endpoint GAS belum dikonfigurasi.`,
        );
      }

      await showAlert({
        tone: "warning",
        title:
          errorCount > 0
            ? "Status Delegasi Tidak Lengkap"
            : "Notifikasi E-mel Tidak Lengkap",
        message:
          errorCount > 0
            ? "Sebahagian rekod gagal dikemaskini atau dihantar notifikasi."
            : "Penugasan pangkalan data berjaya, namun terdapat isu penghantaran notifikasi e-mel.",
        details,
      });
      return;
    }

    showSuccess(`Penugasan PIC selesai untuk ${successCount} rekod memo.`);
  };

  if (!canAccessDelegation) {
    return (
      <section className="p-6 sm:p-10">
        <EmptyState
          icon={ShieldCheck}
          tone="warning"
          title="Akses Pengurusan Diperlukan"
          description="Halaman ini hanya boleh diakses oleh TPPD, KETUA SEKTOR, KETUA UNIT, ADMIN, atau SUPER ADMIN."
        />
      </section>
    );
  }

  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-accent-primary">
            Pengurusan &amp; Agihan PIC
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
            Panel Delegasi Memo
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-0.5">
            {isSystemAdmin
              ? "Skop Global: Tetapkan unit dan pegawai bertanggungjawab rentas sektor."
              : normalizedRole === "TPPD"
                ? `Skop TPPD: ${session?.managerUnit || "TPPD"} (${activeSessionEmail || "-"})`
                : `Skop Sektor / Unit: ${session?.managerSektor || "Tidak ditetapkan"} — ${session?.managerUnit || "Tidak ditetapkan"}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
          <div className="px-3.5 py-2 rounded-xl bg-card-tint-amber border border-warning/40 border-l-4 border-l-accent-secondary text-xs shadow-xs">
            <span className="text-warning-ink block font-semibold">
              Belum Diagih
            </span>
            <span className="font-display font-extrabold text-warning-ink text-sm">
              {stats.pending}
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-card-tint-emerald border border-success/35 border-l-4 border-l-success text-xs shadow-xs">
            <span className="text-success-ink block font-semibold">
              Telah Diagih
            </span>
            <span className="font-display font-extrabold text-success-ink text-sm">
              {stats.assigned}
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-card-tint-indigo border border-accent-primary/30 border-l-4 border-l-accent-primary text-xs shadow-xs">
            <span className="text-info-ink block font-semibold">
              Jumlah Skop
            </span>
            <span className="font-display font-extrabold text-ink text-sm">
              {stats.total}
            </span>
          </div>
        </div>
      </div>

      {batchProgress &&
        (() => {
          const total = Math.max(0, Number(batchProgress.total) || 0);
          const current =
            total > 0
              ? Math.max(0, Math.min(Number(batchProgress.current) || 0, total))
              : 0;
          const percent = total > 0 ? Math.round((current / total) * 100) : 0;
          return (
            <div
              role="status"
              aria-live="polite"
              className="px-4 py-3 rounded-xl bg-info-soft border border-info/30 border-l-4 border-l-accent-primary text-xs font-bold text-info-ink space-y-2 tabular-nums"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Loader2
                    className="w-4 h-4 text-info animate-spin motion-reduce:animate-none shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{batchProgress.text}</span>
                </span>
                <span className="shrink-0 font-extrabold">{percent}%</span>
              </div>
              <progress
                value={percent}
                max={100}
                aria-label={`Kemajuan delegasi pukal: ${percent}%`}
                className="block h-2.5 w-full overflow-hidden rounded-full appearance-none bg-surface [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent-primary [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-accent-primary"
              />
            </div>
          );
        })()}

      <div className="bg-surface-elevated rounded-2xl border border-border-subtle p-4 space-y-3 shadow-card-primary">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: "PENDING", label: `Belum Diagih (${stats.pending})` },
              { key: "ASSIGNED", label: `Telah Diagih (${stats.assigned})` },
              { key: "ALL", label: `Semua (${stats.total})` },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.key);
                  setAsalFilter("");
                  setSelectedIds(new Set());
                  setManualDeselectedAsalIds(new Set());
                  setCurrentPage(1);
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums ${
                  statusFilter === tab.key
                    ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                    : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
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
                  className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <select
                  aria-label="Tapis mengikut sektor"
                  value={sektorFilter}
                  onChange={(e) => {
                    setSektorFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full sm:w-52 min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-semibold text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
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
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-medium text-ink placeholder:text-ink-muted/80 focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>
          </div>
        </div>

        {isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 bg-surface border border-border-subtle border-l-4 border-l-accent-secondary rounded-xl px-3.5 py-2.5">
            <label
              htmlFor="delegation-asal-filter"
              className="text-xs font-bold text-ink whitespace-nowrap"
            >
              Tanda Pukal (Nama Asal):
            </label>
            <select
              id="delegation-asal-filter"
              value={asalFilter}
              disabled={asalOptions.length === 0}
              onChange={(e) => handleAsalFilterChange(e.target.value)}
              className="flex-1 min-w-[220px] sm:max-w-sm min-h-[44px] px-3 py-2 rounded-xl border border-border-strong bg-surface-elevated text-xs font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-accent-primary disabled:opacity-50"
            >
              <option value="">
                {asalOptions.length > 0
                  ? "-- Pilih Nama Asal untuk Tanda Pukal --"
                  : "-- Tiada Rekod Dalam Paparan --"}
              </option>
              {asalOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label} ({opt.count} surat)
                </option>
              ))}
            </select>
            {isAsalMode && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] tabular-nums whitespace-nowrap">
                {selectedMatchingAsalCount}/{allMatchingAsalIds.length} surat
                sepadan ditanda (semua halaman)
              </span>
            )}
            {(asalFilter || selectedIds.size > 0) && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-surface-elevated hover:bg-accent-primary-soft text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
              >
                Kosongkan Tanda
              </button>
            )}
          </div>
        )}

        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-info-soft border border-info/30 border-l-4 border-l-accent-primary rounded-xl px-4 py-2.5">
            <span className="text-xs font-bold text-info-ink tabular-nums">
              {selectedIds.size} rekod dipilih untuk penugasan pukal
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearSelection}
                className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-surface-elevated hover:bg-surface text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
              >
                Batal Pilihan
              </button>
              <button
                type="button"
                onClick={openBulkAssign}
                className="min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
              >
                <UserCheck className="w-4 h-4" aria-hidden="true" />
                <span>Tugaskan Pukal</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
        {isRefreshing && (
          <div className="px-4 py-2 text-xs font-semibold text-info-ink bg-info-soft border-b border-info/25 flex items-center gap-2">
            <Loader2
              className="w-3.5 h-3.5 text-info animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Menyegarkan senarai delegasi...</span>
          </div>
        )}

        {pagedMemos.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            tone={statusFilter === "PENDING" ? "success" : "default"}
            title={
              statusFilter === "PENDING"
                ? "Tiada memo belum diagih dalam skop ini."
                : "Tiada rekod memo sepadan dengan penapis."
            }
            description="Cuba tukar tab status, sektor, atau kata kunci carian."
          />
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                <tr>
                  <th className="p-1.5 w-12 text-center">
                    <label className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center cursor-pointer">
                      <input
                        ref={checkAllRef}
                        type="checkbox"
                        aria-label={
                          isAsalMode
                            ? "Pilih atau batal semua rekod sepadan merentas semua halaman"
                            : "Pilih semua rekod di halaman ini"
                        }
                        checked={headerChecked}
                        onChange={toggleSelectPage}
                        className="w-4 h-4 rounded border-border-strong accent-accent-primary focus:ring-accent-primary cursor-pointer"
                      />
                    </label>
                  </th>
                  <th className="p-3">Rujukan &amp; Tarikh</th>
                  <th className="p-3">Tajuk &amp; Pengirim</th>
                  <th className="p-3">Sektor / Unit</th>
                  <th className="p-3">PIC / Penerima</th>
                  <th className="p-3 text-center w-36">Tindakan</th>
                </tr>
              </thead>
              <tbody className="text-xs divide-y divide-border-subtle">
                {pagedMemos.map((memo) => {
                  const pending = isPendingManagerMemo(memo);
                  const isChecked = selectedIds.has(memo.id);
                  const asalDisplay = extractPenerimaAsalDisplay(memo);
                  const isMine =
                    activeSessionEmail &&
                    String(memo.emel_penerima || "")
                      .toLowerCase()
                      .includes(activeSessionEmail);

                  return (
                    <tr
                      key={memo.id}
                      className={
                        isChecked
                          ? "bg-accent-primary-soft"
                          : "hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150"
                      }
                    >
                      <td className="p-1.5 text-center align-top">
                        <label className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center cursor-pointer">
                          <input
                            type="checkbox"
                            aria-label={`Pilih memo ${memo.no_rujukan || memo.id}`}
                            checked={isChecked}
                            onChange={() => toggleSelectOne(memo.id)}
                            className="w-4 h-4 rounded border-border-strong accent-accent-primary focus:ring-accent-primary cursor-pointer"
                          />
                        </label>
                      </td>
                      <td className="p-3 align-top tabular-nums">
                        <div className="font-mono font-bold text-ink">
                          {memo.no_rujukan || "TIADA RUJUKAN"}
                        </div>
                        <div className="text-[11px] text-ink-muted mt-0.5">
                          Terima: {formatDateMY(memo.tarikh_terima)}
                        </div>
                        {isSafeHttpUrl(memo.file_url) && (
                          <a
                            href={memo.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-info-ink hover:text-accent-primary hover:underline motion-safe:transition-colors motion-safe:duration-150"
                          >
                            <span>Salinan</span>
                            <ExternalLink
                              className="w-3 h-3"
                              aria-hidden="true"
                            />
                          </a>
                        )}
                      </td>
                      <td className="p-3 align-top max-w-md">
                        <div className="font-bold text-ink leading-snug break-words">
                          {memo.tajuk_program || "-"}
                        </div>
                        <div className="text-[11px] text-ink-muted mt-0.5 break-words">
                          Daripada: {memo.dari || "-"}
                        </div>
                      </td>
                      <td className="p-3 align-top">
                        <div className="font-semibold text-ink">
                          {stripSektorCode(memo.sektor) || "-"}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          {memo.unit || "Belum ditetapkan"}
                        </div>
                      </td>
                      <td className="p-3 align-top space-y-1.5">
                        {pending ? (
                          <div>
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E]">
                              Belum Diagih
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-success-soft text-success-ink border border-success/30">
                              <CheckCircle2
                                className="w-3 h-3"
                                aria-hidden="true"
                              />
                              <span>{isMine ? "Tugasan Anda" : "Diagih"}</span>
                            </span>
                            <div className="text-[11px] text-ink-muted break-words">
                              {memo.nama_penerima || asalDisplay || "-"}
                            </div>
                          </div>
                        )}
                        {asalDisplay && (
                          <div>
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-neutral-soft text-neutral-ink border border-border-subtle break-words">
                              Asal: {asalDisplay}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="p-3 align-top text-center">
                        <button
                          type="button"
                          onClick={() => openSingleAssign(memo)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer whitespace-nowrap"
                        >
                          {pending ? "Tetapkan PIC" : "Ubah Hala"}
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
