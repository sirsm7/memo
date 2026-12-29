import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { AddAdminModal } from "../components/AddAdminModal.jsx";
import { CustomDictionaryModal } from "../components/CustomDictionaryModal.jsx";
import { useDialog } from "../components/DialogModal.jsx";
import { MemoEditModal } from "../components/MemoEditModal.jsx";
import { PegawaiModal } from "../components/PegawaiModal.jsx";
import { useToast } from "../components/ToastProvider.jsx";
import { EmptyState, PaginationBar } from "../components/UiPrimitives.jsx";
import { isSuperAdminUser, isSystemAdminUser } from "../lib/auth.js";
import {
  getEnvReady,
  getSupabase,
  getTargetSchema,
  isDbConnected,
  verifySuperAdminServer,
} from "../lib/config.js";
import {
  formatDateMY,
  isDeletableCalendarEventId,
  isSafeHttpUrl,
  normalizeEmail,
  normalizeRole,
  splitCsvList,
  stripSektorCode,
} from "../lib/formatters.js";
import {
  deleteCalendarEventGas,
  isGasConfigured,
  notifyMemoGas,
} from "../lib/gas-client.js";
import { CacheService } from "../lib/idb-cache.js";
import {
  abortMigration,
  exportBackupJson,
  importBackupJson,
} from "../lib/migration.js";
import {
  ensureSpellcheckReady,
  getCustomCorrectionRows,
  getCustomWordRows,
  reloadSpellcheckDictionaries,
  scanMemosForSpelling,
  subscribeSpellcheckUpdates,
} from "../lib/spellcheck/service.js";
import { invokeStaffProxy } from "../lib/user-auth.js";
import { AdminSpellcheckTab } from "./AdminSpellcheckTab.jsx";

const MEMO_PAGE_SIZE = 20;
const PEGAWAI_PAGE_SIZE = 20;
const VALID_SECTIONS = Object.freeze(["MEMO", "PEGAWAI", "SISTEM", "EJAAN"]);

function normalizeSectionKey(rawValue) {
  const upper = String(rawValue || "")
    .trim()
    .toUpperCase();
  if (VALID_SECTIONS.includes(upper)) {
    return upper;
  }
  return "MEMO";
}

function toTimeInputValue(rawValue) {
  const clean = String(rawValue || "").trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/.exec(clean);
  return match ? `${match[1]}:${match[2]}` : clean;
}

function sortAdminRows(rows, column, direction) {
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const rawA = a ? a[column] : null;
    const rawB = b ? b[column] : null;

    if (column === "id") {
      const numA = Number(rawA);
      const numB = Number(rawB);
      if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return (numA - numB) * factor;
      }
    }

    const strA =
      rawA === null || rawA === undefined
        ? ""
        : String(rawA).trim().toLowerCase();
    const strB =
      rawB === null || rawB === undefined
        ? ""
        : String(rawB).trim().toLowerCase();

    if (strA < strB) return -1 * factor;
    if (strA > strB) return 1 * factor;
    return 0;
  });
}

function getRoleBadgeClass(role) {
  const upper = normalizeRole(role);
  if (upper === "SUPER ADMIN") {
    return "bg-accent-primary text-white dark:text-[#0B1730] border-accent-primary";
  }
  if (upper === "ADMIN") {
    return "bg-hero-end text-white border-hero-end";
  }
  if (upper === "TPPD") {
    return "bg-card-tint-teal text-info-ink border-info/30";
  }
  if (upper === "PERAKAM") {
    return "bg-warning-soft text-warning-ink border-warning/40";
  }
  return "bg-neutral-soft text-neutral-ink border-border-strong";
}

function SortIndicator({ sortState, column }) {
  if (sortState.column !== column) {
    return (
      <ArrowUpDown
        className="w-3.5 h-3.5 text-ink-muted/70 shrink-0"
        aria-hidden="true"
      />
    );
  }
  if (sortState.direction === "asc") {
    return (
      <ArrowUp
        className="w-3.5 h-3.5 text-accent-primary shrink-0"
        aria-hidden="true"
      />
    );
  }
  return (
    <ArrowDown
      className="w-3.5 h-3.5 text-accent-primary shrink-0"
      aria-hidden="true"
    />
  );
}

function getAriaSort(sortState, column) {
  if (sortState.column !== column) {
    return "none";
  }
  return sortState.direction === "asc" ? "ascending" : "descending";
}

export function AdminPage({
  session = null,
  memos = [],
  pegawaiList = [],
  admins = [],
  dbConnected = true,
  initialSection = "MEMO",
  activeSection = null,
  onSectionChange = null,
  onBack = null,
  onRefresh = null,
  onPatchMemos = null,
  onCalendarChanged = null,
  onSpellcheckCountChange = null,
}) {
  const { showAlert, showConfirm } = useDialog();
  const { showError, showSuccess, showWarning } = useToast();
  const reactId = useId();
  const baseId = reactId.replace(/:/g, "");

  const backupFileInputRef = useRef(null);
  const mountedRef = useRef(true);
  const batchRunningRef = useRef(false);
  const spellScanSeqRef = useRef(0);
  const onSpellcheckCountChangeRef = useRef(onSpellcheckCountChange);

  onSpellcheckCountChangeRef.current = onSpellcheckCountChange;

  const [internalTab, setInternalTab] = useState(() =>
    normalizeSectionKey(initialSection),
  );
  const activeTab =
    activeSection !== null && activeSection !== undefined
      ? normalizeSectionKey(activeSection)
      : internalTab;
  const [hasVisitedEjaan, setHasVisitedEjaan] = useState(
    () => activeTab === "EJAAN",
  );

  const [memoSearch, setMemoSearch] = useState("");
  const [memoPage, setMemoPage] = useState(1);
  const [memoSort, setMemoSort] = useState({ column: "id", direction: "desc" });

  const [pegawaiSearch, setPegawaiSearch] = useState("");
  const [pegawaiPage, setPegawaiPage] = useState(1);
  const [pegawaiSort, setPegawaiSort] = useState({
    column: "nama",
    direction: "asc",
  });

  const [editingMemo, setEditingMemo] = useState(null);
  const [memoModalOpen, setMemoModalOpen] = useState(false);

  const [editingPegawai, setEditingPegawai] = useState(null);
  const [pegawaiModalOpen, setPegawaiModalOpen] = useState(false);

  const [addAdminOpen, setAddAdminOpen] = useState(false);
  const [dictModalOpen, setDictModalOpen] = useState(false);

  const [dictCounts, setDictCounts] = useState(() => ({
    words: getCustomWordRows().length,
    typos: getCustomCorrectionRows().length,
  }));
  const [dictVersion, setDictVersion] = useState(0);
  const [spellIssueCount, setSpellIssueCount] = useState(0);

  const [batchProgress, setBatchProgress] = useState(null);
  const [migrationStatus, setMigrationStatus] = useState(null);
  const [isMigratingUi, setIsMigratingUi] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyRowKey, setBusyRowKey] = useState(null);

  const isAdmin = isSystemAdminUser(session);
  const isSuperAdmin = isSuperAdminUser(session);
  const isProcessingBatch = Boolean(batchProgress);
  const isMemoActionsLocked = isProcessingBatch || busyRowKey !== null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      spellScanSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (activeSection === null || activeSection === undefined) {
      setInternalTab(normalizeSectionKey(initialSection));
    }
  }, [initialSection, activeSection]);

  useEffect(() => {
    if (activeTab === "EJAAN") {
      setHasVisitedEjaan(true);
    }
  }, [activeTab]);

  useEffect(() => {
    const syncCounts = (detail) => {
      if (!mountedRef.current) return;
      const nextWords = getCustomWordRows().length;
      const nextTypos = getCustomCorrectionRows().length;
      setDictCounts((prev) =>
        prev.words === nextWords && prev.typos === nextTypos
          ? prev
          : { words: nextWords, typos: nextTypos },
      );
      if (detail?.engineChanged !== false) {
        setDictVersion((prev) => prev + 1);
      }
    };

    const unsubscribe = subscribeSpellcheckUpdates(syncCounts);
    if (isAdmin && dbConnected) {
      reloadSpellcheckDictionaries(false).catch(() => {});
    }

    return () => {
      unsubscribe();
    };
  }, [isAdmin, dbConnected]);

  const handleTabSelect = (nextSection) => {
    if (isProcessingBatch) return;
    const normalized = normalizeSectionKey(nextSection);
    setInternalTab(normalized);
    if (normalized === "EJAAN") {
      setHasVisitedEjaan(true);
    }
    if (typeof onSectionChange === "function") {
      onSectionChange(normalized);
    }
  };

  const handleSpellcheckCounts = useCallback((counts) => {
    const total = Number(counts?.total) || 0;
    if (mountedRef.current) {
      setSpellIssueCount(total);
    }
    if (typeof onSpellcheckCountChangeRef.current === "function") {
      onSpellcheckCountChangeRef.current({
        tajuk: Number(counts?.tajuk) || 0,
        dari: Number(counts?.dari) || 0,
        total,
      });
    }
  }, []);

  const shouldRunBackgroundScan =
    isAdmin && dbConnected && activeTab !== "EJAAN" && !hasVisitedEjaan;

  useEffect(() => {
    if (!shouldRunBackgroundScan || !isDbConnected()) {
      spellScanSeqRef.current += 1;
      return undefined;
    }

    spellScanSeqRef.current += 1;
    const seq = spellScanSeqRef.current;

    const timerId = window.setTimeout(async () => {
      try {
        await ensureSpellcheckReady({
          forceReload: false,
          withRealtime: true,
          session,
        });
        if (!mountedRef.current || spellScanSeqRef.current !== seq) {
          return;
        }
        const scanRes = await scanMemosForSpelling(memos, {
          includeDari: isSuperAdmin,
          shouldCancel: () =>
            !mountedRef.current || spellScanSeqRef.current !== seq,
        });
        if (
          !scanRes ||
          !mountedRef.current ||
          spellScanSeqRef.current !== seq
        ) {
          return;
        }
        const tajukCount = Array.isArray(scanRes.tajuk)
          ? scanRes.tajuk.length
          : 0;
        const dariCount =
          isSuperAdmin && Array.isArray(scanRes.dari) ? scanRes.dari.length : 0;
        handleSpellcheckCounts({
          tajuk: tajukCount,
          dari: dariCount,
          total: tajukCount + dariCount,
        });
      } catch {
        return;
      }
    }, 250);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [
    shouldRunBackgroundScan,
    isSuperAdmin,
    memos,
    dictVersion,
    session,
    handleSpellcheckCounts,
  ]);

  const safeMemos = useMemo(
    () => (Array.isArray(memos) ? memos.filter(Boolean) : []),
    [memos],
  );

  const unsyncedCalendarMemos = useMemo(
    () => safeMemos.filter((m) => !String(m.calendar_event_id || "").trim()),
    [safeMemos],
  );

  const deletableCalendarMemos = useMemo(
    () =>
      safeMemos.filter((m) => isDeletableCalendarEventId(m.calendar_event_id)),
    [safeMemos],
  );

  const filteredMemos = useMemo(() => {
    const q = memoSearch.trim().toLowerCase();
    const matched = !q
      ? safeMemos
      : safeMemos.filter((m) => {
          const hay = [
            m.id,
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
          return hay.includes(q);
        });
    return sortAdminRows(matched, memoSort.column, memoSort.direction);
  }, [safeMemos, memoSearch, memoSort]);

  const memoTotalPages = Math.max(
    1,
    Math.ceil(filteredMemos.length / MEMO_PAGE_SIZE),
  );
  const safeMemoPage = Math.min(memoPage, memoTotalPages);

  const pagedMemos = useMemo(() => {
    const start = (safeMemoPage - 1) * MEMO_PAGE_SIZE;
    return filteredMemos.slice(start, start + MEMO_PAGE_SIZE);
  }, [filteredMemos, safeMemoPage]);

  const filteredPegawai = useMemo(() => {
    const q = pegawaiSearch.trim().toLowerCase();
    const list = Array.isArray(pegawaiList) ? pegawaiList.filter(Boolean) : [];
    const matched = !q
      ? list
      : list.filter((p) => {
          const hay = [p.nama, p.sektor, p.unit, p.emel_rasmi]
            .map((v) => String(v || "").toLowerCase())
            .join(" ");
          return hay.includes(q);
        });
    return sortAdminRows(matched, pegawaiSort.column, pegawaiSort.direction);
  }, [pegawaiList, pegawaiSearch, pegawaiSort]);

  const pegawaiTotalPages = Math.max(
    1,
    Math.ceil(filteredPegawai.length / PEGAWAI_PAGE_SIZE),
  );
  const safePegawaiPage = Math.min(pegawaiPage, pegawaiTotalPages);

  const pagedPegawai = useMemo(() => {
    const start = (safePegawaiPage - 1) * PEGAWAI_PAGE_SIZE;
    return filteredPegawai.slice(start, start + PEGAWAI_PAGE_SIZE);
  }, [filteredPegawai, safePegawaiPage]);

  const toggleMemoSort = (column) => {
    setMemoSort((prev) => ({
      column,
      direction:
        prev.column === column && prev.direction === "asc" ? "desc" : "asc",
    }));
    setMemoPage(1);
  };

  const togglePegawaiSort = (column) => {
    setPegawaiSort((prev) => ({
      column,
      direction:
        prev.column === column && prev.direction === "asc" ? "desc" : "asc",
    }));
    setPegawaiPage(1);
  };

  const notifyCalendarIframeRefresh = () => {
    if (typeof onCalendarChanged === "function") {
      onCalendarChanged();
    }
  };

  const triggerRefresh = async () => {
    if (typeof onRefresh !== "function") return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      if (mountedRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const buildNotifyPayloadForMemo = (memo) => ({
    sektor: memo.sektor || "TIADA SEKTOR",
    unit: memo.unit || "",
    namaArray: splitCsvList(memo.nama_penerima),
    emailArray: splitCsvList(memo.emel_penerima),
    noRujukan: memo.no_rujukan || "TIADA",
    tajukProgram: memo.tajuk_program || "",
    tarikhTerima: String(memo.tarikh_terima || "")
      .split("T")[0]
      .trim(),
    masaRekod: toTimeInputValue(memo.masa_rekod) || "08:00",
    fileUrl: memo.file_url || "Tiada Salinan",
  });

  const handleSyncSingleCalendar = async (memo) => {
    if (!memo?.id || isMemoActionsLocked) return;
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }
    if (!isGasConfigured()) {
      showError(
        "Endpoint Google Apps Script belum dikonfigurasi untuk penyegerakan kalendar.",
      );
      return;
    }

    const cleanTarikh = String(memo.tarikh_terima || "")
      .split("T")[0]
      .trim();
    if (!cleanTarikh) {
      showError(`Rekod #${memo.id} tiada Tarikh Penerimaan yang sah.`);
      return;
    }

    const confirmed = await showConfirm({
      tone: "warning",
      confirmVariant: "success",
      title: "Segerak Acara Kalendar?",
      message: `Jana acara Google Calendar dan hantar jemputan RSVP bagi rekod #${memo.id} (${memo.no_rujukan || "TIADA RUJUKAN"})?`,
      confirmText: "Ya, Segerak",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    const rowKey = `cal-sync-${memo.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();

      const notifyRes = await notifyMemoGas(buildNotifyPayloadForMemo(memo));
      const newEventId = String(notifyRes?.calendarEventId || "").trim();
      if (!newEventId) {
        throw new Error(
          "Google Apps Script tidak memulangkan ID acara kalendar yang sah.",
        );
      }

      await invokeStaffProxy(
        "memo_update_calendar",
        {
          id: memo.id,
          calendar_event_id: newEventId,
        },
        { emitUnauthorized: true },
      );

      await CacheService.clearStore("memo_rekod").catch(() => {});
      notifyCalendarIframeRefresh();
      if (mountedRef.current) {
        showSuccess(`Acara kalendar rekod #${memo.id} berjaya disegerakkan.`);
      }
      await triggerRefresh();
    } catch (err) {
      if (mountedRef.current && err?.status !== 401) {
        showError(
          `Gagal menyegerak kalendar #${memo.id}: ${err?.message || "Ralat tidak diketahui."}`,
        );
      }
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleRemoveSingleCalendar = async (memo) => {
    if (!memo?.id || isMemoActionsLocked) return;
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }

    const rawCalId = String(memo.calendar_event_id || "").trim();
    const cleanedCalId = rawCalId.startsWith("PENDING_")
      ? rawCalId.slice("PENDING_".length).trim()
      : rawCalId;
    const shouldCallGas = isDeletableCalendarEventId(cleanedCalId);

    if (shouldCallGas && !isGasConfigured()) {
      showError(
        "Endpoint Google Apps Script belum dikonfigurasi untuk memadam acara kalendar.",
      );
      return;
    }

    const confirmed = await showConfirm({
      tone: "danger",
      confirmVariant: "danger",
      title: "Padam Acara Kalendar?",
      message: shouldCallGas
        ? `Acara Google Calendar bagi rekod #${memo.id} (${memo.no_rujukan || "TIADA RUJUKAN"}) akan dipadam dan ID kalendar dikosongkan.`
        : `ID kalendar tempatan bagi rekod #${memo.id} (${rawCalId}) akan dikosongkan tanpa memadam acara luaran.`,
      confirmText: "Ya, Padam Kalendar",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    const rowKey = `cal-del-${memo.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();

      if (shouldCallGas) {
        await deleteCalendarEventGas(cleanedCalId);
      }

      await invokeStaffProxy(
        "memo_update_calendar",
        {
          id: memo.id,
          calendar_event_id: null,
        },
        { emitUnauthorized: true },
      );

      await CacheService.clearStore("memo_rekod").catch(() => {});
      notifyCalendarIframeRefresh();
      if (mountedRef.current) {
        showSuccess(`Acara kalendar rekod #${memo.id} berjaya dipadam.`);
      }
      await triggerRefresh();
    } catch (err) {
      if (mountedRef.current && err?.status !== 401) {
        showError(
          `Gagal memadam kalendar #${memo.id}: ${err?.message || "Ralat tidak diketahui."}`,
        );
      }
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleBatchSyncCalendar = async () => {
    if (isMemoActionsLocked || batchRunningRef.current) return;
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }
    if (!isGasConfigured()) {
      showError(
        "Endpoint Google Apps Script belum dikonfigurasi untuk penyegerakan kalendar pukal.",
      );
      return;
    }

    const targets = [...unsyncedCalendarMemos];
    if (targets.length === 0) {
      showWarning("Semua rekod memo sudah mempunyai ID acara kalendar.");
      return;
    }

    const confirmed = await showConfirm({
      tone: "warning",
      confirmVariant: "success",
      title: "Segerak Kalendar Pukal?",
      message: `Sistem akan menjana acara Google Calendar dan menghantar jemputan RSVP bagi ${targets.length} rekod memo tanpa calendar_event_id.`,
      confirmText: "Mula Segerak",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    batchRunningRef.current = true;
    const total = targets.length;
    let successCount = 0;
    let failCount = 0;
    const failedItems = [];

    setBatchProgress({
      mode: "sync",
      current: 0,
      total,
      text: `Menyediakan penyegerakan kalendar (${total} rekod)...`,
    });

    let fatalAuthError = "";
    let fatalForbiddenError = "";

    try {
      await getEnvReady();

      for (let i = 0; i < total; i += 1) {
        const memo = targets[i];
        if (mountedRef.current) {
          setBatchProgress({
            mode: "sync",
            current: i,
            total,
            text: `Menyegerak rekod #${memo.id} (${i + 1}/${total})...`,
          });
        }

        try {
          const cleanTarikh = String(memo.tarikh_terima || "")
            .split("T")[0]
            .trim();
          if (!cleanTarikh) {
            throw new Error("Tarikh penerimaan tiada.");
          }
          const notifyRes = await notifyMemoGas(
            buildNotifyPayloadForMemo(memo),
          );
          const newEventId = String(notifyRes?.calendarEventId || "").trim();
          if (!newEventId) {
            throw new Error("ID acara kalendar kosong.");
          }

          await invokeStaffProxy(
            "memo_update_calendar",
            {
              id: memo.id,
              calendar_event_id: newEventId,
            },
            { emitUnauthorized: true },
          );

          successCount += 1;
        } catch (itemErr) {
          if (itemErr?.status === 401) {
            fatalAuthError =
              itemErr.message ||
              "Sesi anda telah tamat. Sila log masuk semula.";
            failCount += total - i;
            break;
          }
          if (itemErr?.status === 403) {
            fatalForbiddenError =
              itemErr.message ||
              "Peranan akaun anda tidak dibenarkan untuk tindakan ini.";
            failCount += total - i;
            break;
          }
          failCount += 1;
          failedItems.push(
            `#${memo.id} (${memo.no_rujukan || "TIADA"}): ${itemErr?.message || "Ralat"}`,
          );
        }
      }

      if (mountedRef.current) {
        setBatchProgress({
          mode: "sync",
          current: total,
          total,
          text: "Menyelesaikan penyegerakan...",
        });
      }

      if (successCount > 0) {
        await CacheService.clearStore("memo_rekod").catch(() => {});
        notifyCalendarIframeRefresh();
        await triggerRefresh();
      }

      if (!mountedRef.current || fatalAuthError) {
        return;
      }

      if (fatalForbiddenError) {
        showError(fatalForbiddenError);
        return;
      }

      if (failCount > 0) {
        showWarning(
          `Segerak pukal selesai: ${successCount}/${total} berjaya, ${failCount} gagal.`,
        );
        await showAlert({
          tone: "warning",
          title: "Segerak Kalendar Pukal Tidak Lengkap",
          message: `${successCount} berjaya disegerakkan dan ${failCount} gagal.`,
          details: failedItems.slice(0, 15),
        });
      } else {
        showSuccess(
          `Semua ${successCount} acara kalendar berjaya disegerakkan.`,
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        showError(
          `Segerak kalendar pukal gagal: ${err?.message || "Ralat tidak diketahui."}`,
        );
      }
    } finally {
      batchRunningRef.current = false;
      if (mountedRef.current) {
        setBatchProgress(null);
      }
    }
  };

  const handleBatchDeleteCalendar = async () => {
    if (isMemoActionsLocked || batchRunningRef.current) return;
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }
    if (!isGasConfigured()) {
      showError(
        "Endpoint Google Apps Script belum dikonfigurasi untuk memadam acara kalendar pukal.",
      );
      return;
    }

    const targets = [...deletableCalendarMemos];
    if (targets.length === 0) {
      showWarning("Tiada acara kalendar aktif yang boleh dipadam.");
      return;
    }

    const confirmed = await showConfirm({
      tone: "danger",
      confirmVariant: "danger",
      title: "Padam Kalendar Pukal?",
      message: `Sistem akan memadam ${targets.length} acara daripada Google Calendar dan mengosongkan medan calendar_event_id berkaitan.`,
      confirmText: "Ya, Padam Semua",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    batchRunningRef.current = true;
    const total = targets.length;
    let successCount = 0;
    let failCount = 0;
    const failedItems = [];

    setBatchProgress({
      mode: "delete",
      current: 0,
      total,
      text: `Menyediakan pemadaman kalendar (${total} rekod)...`,
    });

    let fatalAuthError = "";
    let fatalForbiddenError = "";

    try {
      await getEnvReady();

      for (let i = 0; i < total; i += 1) {
        const memo = targets[i];
        const eventId = String(memo.calendar_event_id || "").trim();
        if (mountedRef.current) {
          setBatchProgress({
            mode: "delete",
            current: i,
            total,
            text: `Memadam acara rekod #${memo.id} (${i + 1}/${total})...`,
          });
        }

        try {
          await deleteCalendarEventGas(eventId);
          await invokeStaffProxy(
            "memo_update_calendar",
            {
              id: memo.id,
              calendar_event_id: null,
            },
            { emitUnauthorized: true },
          );

          successCount += 1;
        } catch (itemErr) {
          if (itemErr?.status === 401) {
            fatalAuthError =
              itemErr.message ||
              "Sesi anda telah tamat. Sila log masuk semula.";
            failCount += total - i;
            break;
          }
          if (itemErr?.status === 403) {
            fatalForbiddenError =
              itemErr.message ||
              "Peranan akaun anda tidak dibenarkan untuk tindakan ini.";
            failCount += total - i;
            break;
          }
          failCount += 1;
          failedItems.push(
            `#${memo.id} (${memo.no_rujukan || "TIADA"}): ${itemErr?.message || "Ralat"}`,
          );
        }
      }

      if (mountedRef.current) {
        setBatchProgress({
          mode: "delete",
          current: total,
          total,
          text: "Menyelesaikan pemadaman...",
        });
      }

      if (successCount > 0) {
        await CacheService.clearStore("memo_rekod").catch(() => {});
        notifyCalendarIframeRefresh();
        await triggerRefresh();
      }

      if (!mountedRef.current || fatalAuthError) {
        return;
      }

      if (fatalForbiddenError) {
        showError(fatalForbiddenError);
        return;
      }

      if (failCount > 0) {
        showWarning(
          `Padam pukal selesai: ${successCount}/${total} berjaya, ${failCount} gagal.`,
        );
        await showAlert({
          tone: "warning",
          title: "Padam Kalendar Pukal Tidak Lengkap",
          message: `${successCount} berjaya dipadam dan ${failCount} gagal.`,
          details: failedItems.slice(0, 15),
        });
      } else {
        showSuccess(`Semua ${successCount} acara kalendar berjaya dipadam.`);
      }
    } catch (err) {
      if (mountedRef.current) {
        showError(
          `Padam kalendar pukal gagal: ${err?.message || "Ralat tidak diketahui."}`,
        );
      }
    } finally {
      batchRunningRef.current = false;
      if (mountedRef.current) {
        setBatchProgress(null);
      }
    }
  };

  const handleDeleteMemo = async (memo) => {
    if (!memo?.id || isMemoActionsLocked) return;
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
    if (!confirmed) return;

    const rowKey = `memo-${memo.id}`;
    setBusyRowKey(rowKey);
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
      notifyCalendarIframeRefresh();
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
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleDeletePegawai = async (pegawai) => {
    if (!pegawai?.id || busyRowKey !== null || isProcessingBatch) return;
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }

    const confirmed = await showConfirm({
      tone: "danger",
      confirmVariant: "danger",
      title: "Padam Profil Pegawai?",
      message: `Profil "${pegawai.nama}" akan dipadam daripada senarai pegawai.`,
      confirmText: "Ya, Padam",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    const rowKey = `pegawai-${pegawai.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();

      await invokeStaffProxy(
        "pegawai_delete",
        { id: pegawai.id },
        { emitUnauthorized: true },
      );

      await CacheService.clearStore("memo_pegawai").catch(() => {});
      if (mountedRef.current) {
        showSuccess("Profil pegawai berjaya dipadam.");
      }
      await triggerRefresh();
    } catch (err) {
      if (mountedRef.current && err?.status !== 401) {
        showError(
          `Gagal memadam pegawai: ${err?.message || "Ralat pangkalan data."}`,
        );
      }
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleDeleteAdmin = async (adminRow) => {
    if (!adminRow?.id || busyRowKey !== null || isProcessingBatch) return;
    if (!isSuperAdmin) {
      showError("Akses Ditolak: Hanya SUPER ADMIN boleh memadam akses sistem.");
      return;
    }
    if (!dbConnected || !isDbConnected()) {
      showError("Tiada sambungan langsung ke pangkalan data.");
      return;
    }
    if (normalizeEmail(adminRow.email) === normalizeEmail(session?.email)) {
      showWarning("Anda tidak boleh memadam akaun sesi yang sedang aktif.");
      return;
    }
    if (normalizeRole(adminRow.role) === "SUPER ADMIN") {
      showWarning(
        "Akaun SUPER ADMIN tidak boleh digugurkan melalui konsol ini.",
      );
      return;
    }

    const confirmed = await showConfirm({
      tone: "danger",
      confirmVariant: "danger",
      title: "Gugurkan Akses Pengguna?",
      message: `Akses ${adminRow.email} (${adminRow.role}) akan digugurkan secara kekal.`,
      confirmText: "Ya, Gugurkan",
      cancelText: "Batal",
    });
    if (!confirmed) return;

    const rowKey = `admin-${adminRow.id}`;
    setBusyRowKey(rowKey);
    try {
      await getEnvReady();
      const client = getSupabase();
      if (!client || typeof client.rpc !== "function") {
        throw new Error("Klien Supabase belum sedia.");
      }

      const isVerified = await verifySuperAdminServer({
        requireAuthSession: true,
      });
      if (!isVerified) {
        throw new Error(
          "Akses ditolak: Sesi pentadbir tidak disahkan di pelayan. Sila log masuk menggunakan akaun SUPER ADMIN berdaftar.",
        );
      }

      const { error } = await client.rpc("admin_delete_user", {
        p_id: adminRow.id,
      });
      if (error) throw error;

      await CacheService.clearStore("memo_admin").catch(() => {});
      showSuccess(`Akses ${adminRow.email} berjaya digugurkan.`);
      await triggerRefresh();
    } catch (err) {
      showError(
        `Gagal menggugurkan akses: ${err?.message || "Ralat pangkalan data."}`,
      );
    } finally {
      if (mountedRef.current) setBusyRowKey(null);
    }
  };

  const handleExportBackup = async () => {
    if (!isSuperAdmin || isMigratingUi || isProcessingBatch) return;
    setIsMigratingUi(true);
    try {
      const res = await exportBackupJson({
        activeAdmin: session,
        onStatus: (status) => {
          if (mountedRef.current) setMigrationStatus(status);
        },
      });
      if (res.ok) {
        showSuccess(`Fail sandaran ${res.fileName} berjaya dimuat turun.`);
      } else if (!res.busy) {
        showError(res.error || "Eksport sandaran gagal.");
      }
    } finally {
      if (mountedRef.current) setIsMigratingUi(false);
    }
  };

  const handleImportBackupFile = async (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    if (!file || !isSuperAdmin || isMigratingUi || isProcessingBatch) return;

    setIsMigratingUi(true);
    try {
      const res = await importBackupJson(file, {
        activeAdmin: session,
        onStatus: (status) => {
          if (mountedRef.current) setMigrationStatus(status);
        },
        onConfirm: async (validated, targetSchema) => {
          const counts = Object.entries(validated.tables).map(
            ([tbl, blk]) => `${targetSchema}.${tbl}: ${blk.rows.length} rekod`,
          );
          return showConfirm({
            tone: "warning",
            confirmVariant: "warning",
            title: "Sahkan Pemulihan Data 1-ke-1 JSON",
            message:
              "Tindakan ini akan menimpa/memulihkan rekod ke skema aktif:",
            details: counts,
            confirmText: "Teruskan Pemulihan",
            cancelText: "Batal",
          });
        },
        onRefresh: triggerRefresh,
      });

      if (res.ok) {
        showSuccess("Pemulihan data JSON selesai.");
        await showAlert({
          tone: "success",
          title: "Pemulihan Selesai",
          message: "Semua jadual dan jujukan ID telah diselaraskan.",
          details: res.summary || [],
        });
      } else if (!res.cancelled && !res.busy) {
        showError(res.error || "Pemulihan data gagal.");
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
            typeof onBack === "function" && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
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
    { id: "MEMO", label: `Urus Memo & Kalendar (${safeMemos.length})` },
    { id: "PEGAWAI", label: `Urus Pegawai (${pegawaiList.length})` },
    { id: "SISTEM", label: `Akses Sistem (${admins.length})` },
    { id: "EJAAN", label: "Semak Ejaan Tajuk", badge: spellIssueCount },
  ];

  const batchPercent =
    batchProgress && batchProgress.total > 0
      ? Math.round(
          (Math.min(batchProgress.current, batchProgress.total) /
            batchProgress.total) *
            100,
        )
      : 0;

  return (
    <section className="p-5 sm:p-8 space-y-5 fade-in-panel">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border-subtle pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-accent-primary">
            Konsol Pentadbir • {session?.role}
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
            Penyelenggaraan Sistem Memo@AG
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={triggerRefresh}
            disabled={isRefreshing || isProcessingBatch}
            className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-surface-elevated hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center gap-1.5 shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRefreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
              aria-hidden="true"
            />
            <span>Segar Semula</span>
          </button>
          {typeof onBack === "function" && (
            <button
              type="button"
              disabled={isProcessingBatch}
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Menu Utama</span>
            </button>
          )}
        </div>
      </div>

      <ul
        aria-label="Ringkasan statistik pentadbir"
        className="flex items-stretch gap-2.5 overflow-x-auto scrollbar-none snap-x snap-mandatory lg:grid lg:grid-cols-4 lg:overflow-visible"
      >
        <li className="snap-start shrink-0 min-w-[144px] rounded-2xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end text-white border border-melaka-blue/40 dark:border-border-subtle shadow-card-accent overflow-hidden tabular-nums flex flex-col">
          <div
            aria-hidden="true"
            className="melaka-ribbon h-1 w-full shrink-0"
          />
          <div className="px-4 py-3 flex-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#DBE6FA] block">
              Rekod Memo
            </span>
            <span className="font-display text-xl font-extrabold text-white mt-0.5 block">
              {safeMemos.length}
            </span>
          </div>
        </li>
        <li
          className={`snap-start shrink-0 min-w-[144px] rounded-2xl border border-l-4 px-4 py-3 shadow-card-primary tabular-nums ${
            unsyncedCalendarMemos.length > 0
              ? "bg-card-tint-amber border-warning/40 border-l-accent-secondary"
              : "bg-surface-elevated border-border-subtle border-l-success"
          }`}
        >
          <span
            className={`text-[11px] font-bold uppercase tracking-wider block ${
              unsyncedCalendarMemos.length > 0
                ? "text-warning-ink"
                : "text-ink-muted"
            }`}
          >
            Tanpa Kalendar
          </span>
          <span
            className={`font-display text-xl font-extrabold mt-0.5 block ${
              unsyncedCalendarMemos.length > 0
                ? "text-warning-ink"
                : "text-success-ink"
            }`}
          >
            {unsyncedCalendarMemos.length}
          </span>
        </li>
        <li className="snap-start shrink-0 min-w-[144px] rounded-2xl bg-card-tint-teal border border-info/30 border-l-4 border-l-accent-primary px-4 py-3 shadow-card-primary tabular-nums">
          <span className="text-[11px] font-bold uppercase tracking-wider text-info-ink block">
            Pegawai
          </span>
          <span className="font-display text-xl font-extrabold text-ink mt-0.5 block">
            {pegawaiList.length}
          </span>
        </li>
        <li className="snap-start shrink-0 min-w-[144px] rounded-2xl bg-card-tint-indigo border border-accent-primary/30 border-l-4 border-l-accent-primary px-4 py-3 shadow-card-primary tabular-nums">
          <span className="text-[11px] font-bold uppercase tracking-wider text-info-ink block">
            Akses Sistem
          </span>
          <span className="font-display text-xl font-extrabold text-accent-primary mt-0.5 block">
            {admins.length}
          </span>
        </li>
      </ul>

      <div
        role="tablist"
        aria-label="Tab Konsol Pentadbir"
        className="flex flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none snap-x snap-mandatory sm:flex-wrap sm:overflow-visible border-b border-border-subtle pb-3"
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
              disabled={isProcessingBatch}
              aria-selected={isSelected}
              aria-controls={panelId}
              onClick={() => handleTabSelect(tab.id)}
              className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold snap-start shrink-0 whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 cursor-pointer tabular-nums inline-flex items-center gap-2 disabled:opacity-50 ${
                isSelected
                  ? "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs"
                  : "bg-surface text-ink hover:bg-accent-primary-soft border border-border-subtle"
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.badge === "number" && tab.badge > 0 && (
                <span
                  className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-[10px] font-extrabold bg-melaka-red text-white ${
                    isSelected
                      ? "ring-1 ring-white/50 dark:ring-[#0B1730]/40"
                      : ""
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === "MEMO" && (
        <div
          id={`${baseId}-panel-MEMO`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-MEMO`}
          className="space-y-4"
        >
          {batchProgress && (
            <div
              role="status"
              aria-live="polite"
              className={`px-4 py-3.5 rounded-xl border border-l-4 text-xs font-bold space-y-2 tabular-nums ${
                batchProgress.mode === "delete"
                  ? "bg-critical-soft border-critical/35 border-l-critical text-critical-ink"
                  : "bg-info-soft border-info/30 border-l-accent-primary text-info-ink"
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Loader2
                    className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{batchProgress.text}</span>
                </span>
                <span className="shrink-0 font-extrabold">{batchPercent}%</span>
              </div>
              <progress
                value={batchPercent}
                max={100}
                aria-label={`Kemajuan tindakan kalendar pukal: ${batchPercent}%`}
                className={`block h-2.5 w-full overflow-hidden rounded-full appearance-none bg-surface [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full ${
                  batchProgress.mode === "delete"
                    ? "[&::-webkit-progress-value]:bg-melaka-red [&::-moz-progress-bar]:bg-melaka-red"
                    : "[&::-webkit-progress-value]:bg-accent-primary [&::-moz-progress-bar]:bg-accent-primary"
                }`}
              />
            </div>
          )}

          <div className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden">
            <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
            <div className="p-4 border-b border-border-subtle bg-surface flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  disabled={isProcessingBatch}
                  aria-label="Cari rekod memo"
                  value={memoSearch}
                  onChange={(e) => {
                    setMemoSearch(e.target.value);
                    setMemoPage(1);
                  }}
                  placeholder="Cari rujukan, tajuk, sektor, PIC..."
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface-elevated text-xs font-medium text-ink placeholder:text-ink-muted/80 focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150 disabled:opacity-50"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={
                    isMemoActionsLocked ||
                    !dbConnected ||
                    unsyncedCalendarMemos.length === 0
                  }
                  onClick={handleBatchSyncCalendar}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-400 dark:hover:bg-emerald-300 text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed tabular-nums"
                >
                  <RefreshCw
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Segerak Kalendar</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-white/20 dark:bg-[#0B1730]/15 text-[10px] font-extrabold">
                    {unsyncedCalendarMemos.length}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={
                    isMemoActionsLocked ||
                    !dbConnected ||
                    deletableCalendarMemos.length === 0
                  }
                  onClick={handleBatchDeleteCalendar}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-melaka-red hover:bg-[#990000] text-white shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed tabular-nums"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Padam Kalendar</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold">
                    {deletableCalendarMemos.length}
                  </span>
                </button>

                <span className="font-mono text-[11px] font-bold text-info-ink bg-info-soft border border-info/30 rounded-md px-2 py-1 tabular-nums">
                  {filteredMemos.length} REKOD
                </span>
              </div>
            </div>

            {pagedMemos.length === 0 ? (
              <EmptyState
                icon={FileSpreadsheet}
                title="Tiada rekod memo dijumpai."
                description="Cuba ubah kata kunci carian."
              />
            ) : (
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-left border-collapse min-w-[980px]">
                  <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                    <tr>
                      <th
                        className="px-2 py-1.5 w-20"
                        aria-sort={getAriaSort(memoSort, "id")}
                      >
                        <button
                          type="button"
                          onClick={() => toggleMemoSort("id")}
                          className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                        >
                          <span>ID</span>
                          <SortIndicator sortState={memoSort} column="id" />
                        </button>
                      </th>
                      <th
                        className="px-2 py-1.5 min-w-[240px]"
                        aria-sort={getAriaSort(memoSort, "no_rujukan")}
                      >
                        <button
                          type="button"
                          onClick={() => toggleMemoSort("no_rujukan")}
                          className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                        >
                          <span>Rujukan &amp; Tajuk Surat</span>
                          <SortIndicator
                            sortState={memoSort}
                            column="no_rujukan"
                          />
                        </button>
                      </th>
                      <th
                        className="px-2 py-1.5 w-36"
                        aria-sort={getAriaSort(memoSort, "tarikh_terima")}
                      >
                        <button
                          type="button"
                          onClick={() => toggleMemoSort("tarikh_terima")}
                          className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                        >
                          <span>Tarikh &amp; Masa</span>
                          <SortIndicator
                            sortState={memoSort}
                            column="tarikh_terima"
                          />
                        </button>
                      </th>
                      <th className="px-2.5 py-2.5 w-48">Sektor / Unit</th>
                      <th className="px-2.5 py-2.5 w-44 text-center">
                        Tindakan Kalendar
                      </th>
                      <th className="px-2.5 py-2.5 w-36 text-center">
                        Tindakan
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-xs divide-y divide-border-subtle tabular-nums">
                    {pagedMemos.map((memo) => {
                      const rawCalId = String(
                        memo.calendar_event_id || "",
                      ).trim();
                      const hasCalendar = Boolean(rawCalId);
                      const isRowCalSyncing =
                        busyRowKey === `cal-sync-${memo.id}`;
                      const isRowCalDeleting =
                        busyRowKey === `cal-del-${memo.id}`;
                      const isRowDeleting = busyRowKey === `memo-${memo.id}`;

                      return (
                        <tr
                          key={memo.id}
                          className="hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150 align-top"
                        >
                          <td className="px-2.5 py-2.5 font-mono text-ink-muted tabular-nums">
                            #{memo.id}
                          </td>
                          <td className="px-2.5 py-2.5 max-w-md space-y-1">
                            <div className="font-mono font-bold text-ink break-words tabular-nums">
                              {memo.no_rujukan || "TIADA"}
                            </div>
                            <div className="text-[11px] font-semibold text-ink break-words">
                              {memo.tajuk_program || "-"}
                            </div>
                            <div className="text-[11px] text-ink-muted break-words">
                              PIC: {memo.nama_penerima || "-"}
                            </div>
                            {isSafeHttpUrl(memo.file_url) && (
                              <a
                                href={memo.file_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-info-ink hover:text-accent-primary hover:underline motion-safe:transition-colors motion-safe:duration-150"
                              >
                                <span>Dokumen</span>
                                <ExternalLink
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                              </a>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 tabular-nums">
                            <div className="font-bold text-ink">
                              {formatDateMY(memo.tarikh_terima)}
                            </div>
                            <div className="font-mono text-[11px] font-bold text-accent-primary mt-0.5 tabular-nums">
                              {memo.masa_rekod || "-"}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5">
                            <div className="font-semibold text-ink break-words">
                              {stripSektorCode(memo.sektor) || "-"}
                            </div>
                            <div className="text-[11px] text-ink-muted break-words">
                              {memo.unit || "-"}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 text-center">
                            {hasCalendar ? (
                              <button
                                type="button"
                                disabled={isMemoActionsLocked || !dbConnected}
                                onClick={() => handleRemoveSingleCalendar(memo)}
                                title={
                                  rawCalId.startsWith("RESOLVED")
                                    ? "Rekod RESOLVED — kosongkan ID tanpa memadam acara luaran"
                                    : "Padam acara daripada Google Calendar"
                                }
                                className="min-h-[44px] w-full px-2.5 py-2 rounded-lg text-[11px] font-bold bg-critical-soft hover:bg-melaka-red text-critical-ink hover:text-white border border-critical/35 inline-flex items-center justify-center gap-1 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {isRowCalDeleting ? (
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
                                <span>Padam Kalendar</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isMemoActionsLocked || !dbConnected}
                                onClick={() => handleSyncSingleCalendar(memo)}
                                className="min-h-[44px] w-full px-2.5 py-2 rounded-lg text-[11px] font-bold bg-success-soft hover:bg-emerald-700 text-success-ink hover:text-white dark:hover:bg-emerald-400 dark:hover:text-[#0B1730] border border-success/35 inline-flex items-center justify-center gap-1 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {isRowCalSyncing ? (
                                  <Loader2
                                    className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none shrink-0"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <RefreshCw
                                    className="w-3.5 h-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>Segerak Kalendar</span>
                              </button>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isMemoActionsLocked}
                                onClick={() => {
                                  setEditingMemo(memo);
                                  setMemoModalOpen(true);
                                }}
                                aria-label={`Sunting memo ${memo.id}`}
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-info-soft hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40"
                              >
                                <Pencil
                                  className="w-4 h-4"
                                  aria-hidden="true"
                                />
                              </button>
                              <button
                                type="button"
                                disabled={isMemoActionsLocked}
                                onClick={() => handleDeleteMemo(memo)}
                                aria-label={`Padam memo ${memo.id}`}
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-critical-soft hover:bg-melaka-red text-critical-ink hover:text-white border border-critical/35 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40"
                              >
                                {isRowDeleting ? (
                                  <Loader2
                                    className="w-4 h-4 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Trash2
                                    className="w-4 h-4"
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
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
              currentPage={safeMemoPage}
              totalItems={filteredMemos.length}
              pageSize={MEMO_PAGE_SIZE}
              onPageChange={setMemoPage}
              itemLabel="memo"
              disabled={isProcessingBatch}
            />
          </div>
        </div>
      )}

      {activeTab === "PEGAWAI" && (
        <div
          id={`${baseId}-panel-PEGAWAI`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-PEGAWAI`}
          className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden"
        >
          <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
          <div className="p-4 border-b border-border-subtle bg-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-accent-primary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-xl border border-border-strong bg-surface-elevated text-xs font-medium text-ink placeholder:text-ink-muted/80 focus:outline-none focus:ring-2 focus:ring-accent-primary motion-safe:transition-colors motion-safe:duration-150"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setEditingPegawai(null);
                setPegawaiModalOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer self-start sm:self-auto"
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
                <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                  <tr>
                    <th
                      className="px-2 py-1.5"
                      aria-sort={getAriaSort(pegawaiSort, "nama")}
                    >
                      <button
                        type="button"
                        onClick={() => togglePegawaiSort("nama")}
                        className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                      >
                        <span>Nama Pegawai</span>
                        <SortIndicator sortState={pegawaiSort} column="nama" />
                      </button>
                    </th>
                    <th
                      className="px-2 py-1.5"
                      aria-sort={getAriaSort(pegawaiSort, "sektor")}
                    >
                      <button
                        type="button"
                        onClick={() => togglePegawaiSort("sektor")}
                        className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                      >
                        <span>Sektor / Unit</span>
                        <SortIndicator
                          sortState={pegawaiSort}
                          column="sektor"
                        />
                      </button>
                    </th>
                    <th
                      className="px-2 py-1.5"
                      aria-sort={getAriaSort(pegawaiSort, "emel_rasmi")}
                    >
                      <button
                        type="button"
                        onClick={() => togglePegawaiSort("emel_rasmi")}
                        className="min-h-[44px] w-full px-1 inline-flex items-center gap-1 uppercase hover:text-accent-primary motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                      >
                        <span>Emel Rasmi</span>
                        <SortIndicator
                          sortState={pegawaiSort}
                          column="emel_rasmi"
                        />
                      </button>
                    </th>
                    <th className="px-2.5 py-2.5 text-center w-36">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="text-xs divide-y divide-border-subtle">
                  {pagedPegawai.map((p) => {
                    const isBusy = busyRowKey === `pegawai-${p.id}`;
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150"
                      >
                        <td className="px-2.5 py-2.5 font-bold text-ink">
                          {p.nama}
                        </td>
                        <td className="px-2.5 py-2.5">
                          <div className="font-semibold text-ink">
                            {stripSektorCode(p.sektor) || "-"}
                          </div>
                          <div className="text-[11px] text-ink-muted">
                            {p.unit || "-"}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-[11px] text-ink-muted">
                          {p.emel_rasmi}
                        </td>
                        <td className="px-2.5 py-2.5 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPegawai(p);
                                setPegawaiModalOpen(true);
                              }}
                              aria-label={`Sunting pegawai ${p.nama}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-info-soft hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={busyRowKey !== null}
                              onClick={() => handleDeletePegawai(p)}
                              aria-label={`Padam pegawai ${p.nama}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-critical-soft hover:bg-melaka-red text-critical-ink hover:text-white border border-critical/35 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2
                                  className="w-4 h-4 animate-spin motion-reduce:animate-none"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Trash2
                                  className="w-4 h-4"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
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
            currentPage={safePegawaiPage}
            totalItems={filteredPegawai.length}
            pageSize={PEGAWAI_PAGE_SIZE}
            onPageChange={setPegawaiPage}
            itemLabel="pegawai"
          />
        </div>
      )}

      {activeTab === "SISTEM" && (
        <div
          id={`${baseId}-panel-SISTEM`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-SISTEM`}
          className="space-y-5"
        >
          <div className="bg-surface-elevated rounded-2xl border border-border-subtle shadow-card-primary overflow-hidden">
            <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
            <div className="p-4 border-b border-border-subtle bg-surface flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-display text-xs font-bold text-ink">
                <KeyRound
                  className="w-4 h-4 text-accent-primary"
                  aria-hidden="true"
                />
                <span>Senarai Akses Staf &amp; Pentadbir</span>
              </div>

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => setAddAdminOpen(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Tambah Akses Sistem</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[660px]">
                <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
                  <tr>
                    <th className="px-2.5 py-2.5 w-32">ID Pentadbir</th>
                    <th className="px-2.5 py-2.5">Emel Pengguna</th>
                    <th className="px-2.5 py-2.5 w-44">Peranan</th>
                    <th className="px-2.5 py-2.5 text-center w-36">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="text-xs divide-y divide-border-subtle tabular-nums">
                  {admins.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="p-6 text-center text-xs text-ink-muted italic"
                      >
                        Tiada rekod akses pentadbir dipaparkan.
                      </td>
                    </tr>
                  ) : (
                    admins.map((adm) => {
                      const isSelf =
                        normalizeEmail(adm.email) ===
                        normalizeEmail(session?.email);
                      const isRowSuperAdmin =
                        normalizeRole(adm.role) === "SUPER ADMIN";
                      const canRevoke =
                        isSuperAdmin &&
                        !isSelf &&
                        !isRowSuperAdmin &&
                        Boolean(adm.id);
                      const isBusy = busyRowKey === `admin-${adm.id}`;

                      return (
                        <tr
                          key={adm.id ?? adm.email}
                          className="hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150"
                        >
                          <td className="px-2.5 py-2.5 font-mono text-ink-muted tabular-nums">
                            #{adm.id ?? "-"}
                          </td>
                          <td className="px-2.5 py-2.5 font-mono text-[11px] font-semibold text-ink break-all">
                            {adm.email}
                          </td>
                          <td className="px-2.5 py-2.5">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${getRoleBadgeClass(adm.role)}`}
                            >
                              {normalizeRole(adm.role) || "-"}
                            </span>
                          </td>
                          <td className="px-2.5 py-2.5 text-center">
                            {canRevoke ? (
                              <button
                                type="button"
                                disabled={busyRowKey !== null}
                                onClick={() => handleDeleteAdmin(adm)}
                                aria-label={`Gugurkan akses ${adm.email}`}
                                className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-critical-soft hover:bg-melaka-red text-critical-ink hover:text-white border border-critical/35 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer disabled:opacity-40"
                              >
                                {isBusy ? "Memproses..." : "Gugurkan"}
                              </button>
                            ) : (
                              <span className="text-[11px] font-semibold italic text-ink-muted">
                                {isSelf ? "Sesi Aktif" : "Tiada Tindakan"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 bg-surface-elevated rounded-2xl border border-border-subtle border-l-4 border-l-accent-primary p-5 space-y-4 shadow-card-primary min-w-0">
              <div>
                <h2 className="font-display text-sm font-extrabold text-ink uppercase tracking-wider">
                  Sandaran &amp; Pemulihan Data 1-to-1 (JSON)
                </h2>
                <p className="text-xs text-ink-muted mt-1 tabular-nums">
                  5 jadual • Skema aktif:{" "}
                  <span className="font-mono font-bold text-ink">
                    {getTargetSchema()}
                  </span>{" "}
                  • Terhad kepada SUPER ADMIN dengan sesi Auth aktif.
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
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Eksport Sandaran JSON</span>
                </button>

                <button
                  type="button"
                  disabled={!isSuperAdmin || isMigratingUi}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-melaka-yellow hover:bg-[#E5BC0E] text-melaka-blue border border-[#E5BC0E] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-2 cursor-pointer disabled:opacity-40"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" />
                  <span>Import &amp; Pulihkan JSON</span>
                </button>

                {isMigratingUi && (
                  <button
                    type="button"
                    onClick={abortMigration}
                    className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-melaka-red hover:bg-[#990000] text-white shadow-xs motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                  >
                    Batal Operasi
                  </button>
                )}
              </div>

              {migrationStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-xl border border-l-4 bg-surface p-3.5 text-xs space-y-1.5 ${
                    migrationStatus.type === "error"
                      ? "border-critical/35 border-l-critical"
                      : migrationStatus.type === "success"
                        ? "border-success/35 border-l-success"
                        : "border-border-subtle border-l-accent-primary"
                  }`}
                >
                  <p className="font-bold text-ink">{migrationStatus.title}</p>
                  {Array.isArray(migrationStatus.details) ? (
                    <ul className="space-y-1 text-ink-muted tabular-nums">
                      {migrationStatus.details.map((line, idx) => (
                        <li key={idx}>• {line}</li>
                      ))}
                    </ul>
                  ) : (
                    migrationStatus.details && (
                      <p className="text-ink-muted">
                        {migrationStatus.details}
                      </p>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-4 bg-card-tint-teal rounded-2xl border border-info/30 border-l-4 border-l-accent-secondary p-5 space-y-4 shadow-card-primary min-w-0 flex flex-col justify-between">
              <div>
                <h2 className="font-display text-sm font-extrabold text-ink uppercase tracking-wider">
                  Kamus Khas Ejaan
                </h2>
                <p className="text-xs text-ink-muted mt-1 tabular-nums">
                  Perkataan sah:{" "}
                  <strong className="font-mono text-ink">
                    {dictCounts.words}
                  </strong>{" "}
                  • Pembetulan:{" "}
                  <strong className="font-mono text-ink">
                    {dictCounts.typos}
                  </strong>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setDictModalOpen(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] shadow-xs motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center justify-center gap-1.5 cursor-pointer self-start"
              >
                <BookOpen className="w-4 h-4" aria-hidden="true" />
                <span>Urus Kamus Khas</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {hasVisitedEjaan && (
        <div
          id={`${baseId}-panel-EJAAN`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-EJAAN`}
          hidden={activeTab !== "EJAAN"}
        >
          <AdminSpellcheckTab
            session={session}
            memos={safeMemos}
            dbConnected={dbConnected}
            embedded={true}
            isActive={activeTab === "EJAAN"}
            onRefresh={triggerRefresh}
            onPatchMemos={onPatchMemos}
            onIssueCountChange={handleSpellcheckCounts}
          />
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
            const nextWords = getCustomWordRows().length;
            const nextTypos = getCustomCorrectionRows().length;
            setDictCounts((prev) =>
              prev.words === nextWords && prev.typos === nextTypos
                ? prev
                : { words: nextWords, typos: nextTypos },
            );
          }
        }}
      />
    </section>
  );
}

export default AdminPage;
