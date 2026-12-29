import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";

export const THEME_STORAGE_KEY = "memo_ag_theme";

const EMPTY_TONE_STYLES = Object.freeze({
  default: {
    iconWrap:
      "bg-accent-primary-soft text-accent-primary border border-accent-primary/20",
    title: "text-ink",
    DefaultIcon: Inbox,
  },
  success: {
    iconWrap: "bg-success-soft text-success border border-success/25",
    title: "text-success-ink",
    DefaultIcon: CheckCircle2,
  },
  warning: {
    iconWrap: "bg-warning-soft text-warning border border-warning/30",
    title: "text-warning-ink",
    DefaultIcon: AlertTriangle,
  },
  danger: {
    iconWrap: "bg-critical-soft text-critical border border-critical/25",
    title: "text-critical-ink",
    DefaultIcon: AlertTriangle,
  },
});

function readInitialTheme() {
  if (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  ) {
    return "dark";
  }
  return "light";
}

function persistThemePreference(nextTheme) {
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", nextTheme === "dark");
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    }
  } catch {
    return;
  }
}

function runWithViewTransition(updateFn) {
  if (
    typeof document === "undefined" ||
    typeof document.startViewTransition !== "function" ||
    (typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  ) {
    updateFn();
    return;
  }
  try {
    document.startViewTransition(updateFn);
  } catch {
    updateFn();
  }
}

export function Skeleton({ className = "" }) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-pulse rounded-lg bg-[#D5E0F2] dark:bg-[#243B66] ${className}`}
    />
  );
}

export function DbInitialSkeleton() {
  return (
    <div
      aria-live="polite"
      aria-busy="true"
      className="bg-canvas p-6 sm:p-10 min-h-[460px] border-t border-border-subtle"
    >
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-10 flex flex-col items-center gap-3">
          <Skeleton className="h-7 w-72 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full opacity-80" />
        </div>
        <div className="flex flex-wrap justify-center gap-6">
          <div className="flex-1 min-w-[260px] max-w-[340px] bg-surface-elevated p-8 rounded-2xl shadow-card-primary border border-border-subtle h-60 flex flex-col items-center justify-center gap-4">
            <Skeleton className="w-16 h-16 rounded-full" />
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-4/5" />
          </div>
          <div className="flex-1 min-w-[260px] max-w-[340px] bg-surface-elevated p-8 rounded-2xl shadow-card-primary border border-border-subtle h-60 flex flex-col items-center justify-center gap-4">
            <Skeleton className="w-16 h-16 rounded-full" />
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
          </div>
        </div>
        <div className="mt-8 flex items-center justify-center gap-2.5 text-xs font-semibold text-ink-muted">
          <span className="loader" aria-hidden="true" />
          <span>Menyediakan sambungan sistem...</span>
        </div>
      </div>
    </div>
  );
}

export function DbMaintenanceScreen({
  reason = "",
  onRetry,
  isRetrying = false,
}) {
  const displayReason = isRetrying
    ? "Sedang menguji sambungan langsung ke pangkalan data..."
    : String(reason || "").trim() ||
      "Status: Tiada sambungan langsung ke pelayan pangkalan data.";

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="bg-canvas p-6 sm:p-12 min-h-[460px] flex items-center justify-center border-t border-border-subtle"
    >
      <div className="max-w-xl w-full bg-surface-elevated rounded-2xl shadow-card-primary border border-warning/40 overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1.5 w-full" />
        <div className="p-6 sm:p-10 text-center">
          <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-warning-soft text-warning border border-warning/30 flex items-center justify-center">
            <AlertTriangle className="w-8 h-8" aria-hidden="true" />
          </div>
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-warning-soft text-warning-ink border border-warning/35 mb-4">
            Gangguan Sambungan Pangkalan Data
          </span>
          <h3 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-3">
            Sistem Tergendala &amp; Dalam Proses Kemaskini
          </h3>
          <p className="text-sm sm:text-base text-ink-muted leading-relaxed mb-4">
            Harap maaf. Sambungan langsung ke pangkalan data utama sedang
            tergendala atau dalam proses penyelenggaraan dan kemaskini.
          </p>
          <div className="bg-critical-soft border border-critical/30 rounded-xl p-4 mb-5 text-left">
            <p className="text-xs sm:text-sm font-semibold text-critical-ink leading-relaxed">
              Semua urusan pendaftaran memo/surat, muat naik dokumen, log masuk
              pentadbir, dan semakan rekod tidak akan berfungsi selagi mana
              tiada sambungan langsung pada pangkalan data.
            </p>
          </div>
          <p className="text-xs font-mono text-ink-muted bg-surface border border-border-subtle px-3 py-2 rounded-lg mb-6 break-words">
            {displayReason}
          </p>
          <button
            type="button"
            onClick={onRetry}
            disabled={isRetrying || typeof onRetry !== "function"}
            className="min-h-[44px] px-6 py-3 bg-accent-primary hover:bg-accent-primary-hover disabled:opacity-60 disabled:cursor-not-allowed text-white dark:text-[#0B1730] text-sm font-bold rounded-xl shadow-sm motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${isRetrying ? "animate-spin motion-reduce:animate-none" : ""}`}
              aria-hidden="true"
            />
            <span>
              {isRetrying ? "Menyemak Sambungan..." : "Semak Semula Sambungan"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon = null,
  title = "Tiada rekod dijumpai.",
  description = "",
  action = null,
  tone = "default",
  className = "",
}) {
  const toneStyle = EMPTY_TONE_STYLES[tone] || EMPTY_TONE_STYLES.default;
  const ResolvedIcon = icon || toneStyle.DefaultIcon;

  return (
    <div
      className={`flex flex-col items-center justify-center text-center px-4 py-10 ${className}`}
    >
      <div
        className={`w-12 h-12 rounded-full flex items-center justify-center mb-3 ${toneStyle.iconWrap}`}
      >
        <ResolvedIcon className="w-6 h-6" aria-hidden="true" />
      </div>
      <p className={`font-display text-sm font-bold ${toneStyle.title}`}>
        {title}
      </p>
      {description && (
        <p className="text-xs text-ink-muted mt-1 max-w-md leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PaginationBar({
  currentPage = 1,
  totalItems = 0,
  pageSize = 20,
  onPageChange,
  itemLabel = "rekod",
  disabled = false,
  className = "",
}) {
  const safeTotal = Math.max(0, Number(totalItems) || 0);
  if (safeTotal === 0) {
    return null;
  }

  const safeSize = Number(pageSize) > 0 ? Number(pageSize) : 20;
  const totalPages = Math.ceil(safeTotal / safeSize) || 1;
  const safePage = Math.min(Math.max(1, Number(currentPage) || 1), totalPages);
  const startRecord = (safePage - 1) * safeSize + 1;
  const endRecord = Math.min(safePage * safeSize, safeTotal);

  const isPrevDisabled = disabled || safePage <= 1;
  const isNextDisabled = disabled || safePage >= totalPages;

  const handleGoTo = (targetPage) => {
    if (disabled || typeof onPageChange !== "function") {
      return;
    }
    if (targetPage < 1 || targetPage > totalPages || targetPage === safePage) {
      return;
    }
    onPageChange(targetPage);
  };

  return (
    <nav
      aria-label={`Navigasi halaman ${itemLabel}`}
      className={`p-3 bg-surface border-t border-border-subtle flex flex-col sm:flex-row items-center justify-between gap-3 text-xs ${className}`}
    >
      <p className="text-ink-muted font-medium text-center sm:text-left tabular-nums">
        Menunjukkan <span className="font-bold text-ink">{startRecord}</span>
        {" - "}
        <span className="font-bold text-ink">{endRecord}</span>
        {" daripada "}
        <span className="font-bold text-ink">{safeTotal}</span>
        {` ${itemLabel} (Halaman `}
        <span className="font-bold text-accent-primary">{safePage}</span>
        {`/${totalPages})`}
      </p>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => handleGoTo(safePage - 1)}
          disabled={isPrevDisabled}
          aria-label="Halaman sebelumnya"
          className="min-h-[44px] px-3.5 py-2 rounded-lg border border-border-strong font-semibold text-ink bg-surface-elevated hover:bg-accent-primary-soft hover:border-accent-primary/40 motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center gap-1 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-surface-elevated disabled:hover:border-border-strong cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>Sebelumnya</span>
        </button>
        <button
          type="button"
          onClick={() => handleGoTo(safePage + 1)}
          disabled={isNextDisabled}
          aria-label="Halaman seterusnya"
          className="min-h-[44px] px-3.5 py-2 rounded-lg border border-border-strong font-semibold text-ink bg-surface-elevated hover:bg-accent-primary-soft hover:border-accent-primary/40 motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center gap-1 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-surface-elevated disabled:hover:border-border-strong cursor-pointer"
        >
          <span>Seterusnya</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

export function ThemeToggle({ theme = null, onToggle = null, className = "" }) {
  const [internalTheme, setInternalTheme] = useState(readInitialTheme);
  const isControlled = theme === "light" || theme === "dark";
  const activeTheme = isControlled ? theme : internalTheme;
  const isDark = activeTheme === "dark";

  const handleToggle = () => {
    const nextTheme = isDark ? "light" : "dark";
    runWithViewTransition(() => {
      if (typeof onToggle === "function") {
        onToggle(nextTheme);
      } else {
        persistThemePreference(nextTheme);
        setInternalTheme(nextTheme);
      }
    });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-pressed={isDark}
      aria-label={isDark ? "Tukar ke mod cerah" : "Tukar ke mod gelap"}
      title={isDark ? "Mod Cerah" : "Mod Gelap"}
      className={`min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-bold text-ink-muted hover:text-accent-primary hover:bg-accent-primary-soft motion-safe:transition-colors motion-safe:duration-150 bg-surface-elevated rounded-full shadow-sm border border-border-subtle inline-flex items-center justify-center gap-1.5 cursor-pointer ${className}`}
    >
      {isDark ? (
        <Sun className="w-4 h-4 text-[#FCD117]" aria-hidden="true" />
      ) : (
        <Moon className="w-4 h-4 text-accent-primary" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">{isDark ? "Cerah" : "Gelap"}</span>
    </button>
  );
}
