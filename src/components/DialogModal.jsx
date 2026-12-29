import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  X,
} from "lucide-react";

const SIZE_CLASSES = Object.freeze({
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "3xl": "max-w-3xl",
  "4xl": "max-w-4xl",
});

const BUTTON_VARIANTS = Object.freeze({
  primary:
    "bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730]",
  success:
    "bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-400 dark:hover:bg-emerald-300 dark:text-[#0B1730]",
  warning:
    "bg-melaka-yellow hover:bg-[#E5BC0E] text-melaka-blue border border-[#E5BC0E] dark:bg-melaka-yellow dark:hover:bg-[#FDE047] dark:text-melaka-blue",
  danger: "bg-melaka-red hover:bg-[#990000] text-white",
});

const TONE_META = Object.freeze({
  info: {
    Icon: Info,
    defaultTitle: "Makluman",
    iconWrap: "bg-info-soft text-info border border-info/25",
    buttonVariant: "primary",
  },
  success: {
    Icon: CheckCircle2,
    defaultTitle: "Berjaya",
    iconWrap: "bg-success-soft text-success border border-success/25",
    buttonVariant: "success",
  },
  warning: {
    Icon: AlertTriangle,
    defaultTitle: "Perhatian",
    iconWrap: "bg-warning-soft text-warning border border-warning/35",
    buttonVariant: "warning",
  },
  danger: {
    Icon: AlertCircle,
    defaultTitle: "Ralat Sistem",
    iconWrap: "bg-critical-soft text-critical border border-critical/25",
    buttonVariant: "danger",
  },
  question: {
    Icon: HelpCircle,
    defaultTitle: "Pengesahan",
    iconWrap: "bg-success-soft text-success border border-success/25",
    buttonVariant: "success",
  },
});

const DialogContext = createContext(null);

function resolveTone(rawTone, kind) {
  const clean = String(rawTone || "")
    .trim()
    .toLowerCase();
  if (clean === "error") {
    return "danger";
  }
  if (Object.prototype.hasOwnProperty.call(TONE_META, clean)) {
    return clean;
  }
  return kind === "confirm" ? "warning" : "info";
}

function isBackdropHit(dialogEl, event) {
  if (!dialogEl || event.target !== dialogEl) {
    return false;
  }
  if (event.clientX === 0 && event.clientY === 0) {
    return false;
  }
  const rect = dialogEl.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

function normalizeDialogOptions(kind, input, extra) {
  const base =
    input && typeof input === "object" && !Array.isArray(input)
      ? input
      : { ...(extra || {}), message: String(input || "") };
  const tone = resolveTone(base.tone, kind);
  const meta = TONE_META[tone];
  const confirmVariant =
    base.confirmVariant &&
    Object.prototype.hasOwnProperty.call(BUTTON_VARIANTS, base.confirmVariant)
      ? base.confirmVariant
      : meta.buttonVariant;

  return {
    kind,
    title: base.title
      ? String(base.title)
      : kind === "confirm"
        ? "Pengesahan"
        : meta.defaultTitle,
    message: base.message ? String(base.message) : "",
    details: Array.isArray(base.details)
      ? base.details.map((line) => String(line || "")).filter(Boolean)
      : [],
    tone,
    confirmText: base.confirmText
      ? String(base.confirmText)
      : kind === "confirm"
        ? "Ya, Teruskan"
        : "Tutup",
    cancelText: base.cancelText ? String(base.cancelText) : "Batal",
    confirmVariant,
  };
}

export function DialogModal({
  open,
  onClose,
  title,
  subtitle = "",
  size = "lg",
  headerVariant = "default",
  showCloseButton = true,
  closeOnBackdrop = true,
  disableClose = false,
  footer = null,
  bodyClassName = "p-6",
  id,
  children,
}) {
  const dialogRef = useRef(null);
  const pointerDownOnBackdropRef = useRef(false);
  const closingProgrammaticallyRef = useRef(false);
  const titleId = useId();
  const subtitleId = useId();

  useEffect(() => {
    const dialogEl = dialogRef.current;
    if (!dialogEl) {
      return;
    }

    if (open) {
      closingProgrammaticallyRef.current = false;
      if (!dialogEl.open && typeof dialogEl.showModal === "function") {
        dialogEl.showModal();
      }
      return;
    }

    if (dialogEl.open && typeof dialogEl.close === "function") {
      closingProgrammaticallyRef.current = true;
      dialogEl.close();
      closingProgrammaticallyRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    const dialogEl = dialogRef.current;
    return () => {
      if (dialogEl && dialogEl.open && typeof dialogEl.close === "function") {
        closingProgrammaticallyRef.current = true;
        dialogEl.close();
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (disableClose) {
      return;
    }
    if (typeof onClose === "function") {
      onClose();
    }
  }, [disableClose, onClose]);

  const handleCancel = (event) => {
    event.preventDefault();
    requestClose();
  };

  const handleNativeClose = () => {
    if (closingProgrammaticallyRef.current) {
      closingProgrammaticallyRef.current = false;
      return;
    }
    if (open && !disableClose && typeof onClose === "function") {
      onClose();
    }
  };

  const handlePointerDown = (event) => {
    pointerDownOnBackdropRef.current = isBackdropHit(dialogRef.current, event);
  };

  const handleClick = (event) => {
    const startedOnBackdrop = pointerDownOnBackdropRef.current;
    pointerDownOnBackdropRef.current = false;
    if (!closeOnBackdrop || disableClose || !startedOnBackdrop) {
      return;
    }
    if (isBackdropHit(dialogRef.current, event)) {
      requestClose();
    }
  };

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.lg;
  const isBrandHeader = headerVariant === "brand";

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={subtitle ? subtitleId : undefined}
      onCancel={handleCancel}
      onClose={handleNativeClose}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      className={`w-[calc(100vw-2rem)] ${sizeClass} rounded-2xl border border-border-subtle bg-surface-elevated text-ink shadow-2xl p-0 overflow-hidden`}
    >
      <div className="flex flex-col max-h-[calc(100dvh-2rem)]">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full shrink-0" />
        {(title || showCloseButton) && (
          <header
            className={
              isBrandHeader
                ? "relative bg-melaka-blue dark:bg-[#102F73] text-white px-6 py-5 text-center shrink-0"
                : "bg-surface border-b border-border-subtle px-5 py-3.5 flex items-center justify-between gap-3 shrink-0"
            }
          >
            <div className={isBrandHeader ? "px-10" : "min-w-0 flex-1"}>
              {title && (
                <h3
                  id={titleId}
                  className={
                    isBrandHeader
                      ? "font-display text-xl font-bold text-white tracking-tight"
                      : "font-display text-base sm:text-lg font-bold text-ink leading-snug break-words"
                  }
                >
                  {title}
                </h3>
              )}
              {subtitle && (
                <p
                  id={subtitleId}
                  className={
                    isBrandHeader
                      ? "text-[#E5ECFA] text-sm mt-1"
                      : "text-xs text-ink-muted mt-0.5 leading-relaxed"
                  }
                >
                  {subtitle}
                </p>
              )}
            </div>
            {showCloseButton && (
              <button
                type="button"
                onClick={requestClose}
                disabled={disableClose}
                aria-label="Tutup dialog"
                className={
                  isBrandHeader
                    ? "absolute top-2.5 right-2.5 min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-melaka-yellow hover:text-white hover:bg-white/15 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    : "min-h-[44px] min-w-[44px] -my-1.5 -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:text-critical hover:bg-critical-soft motion-safe:transition-colors motion-safe:duration-150 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                }
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </header>
        )}

        <div
          className={`min-h-0 flex-1 overflow-y-auto custom-scrollbar ${bodyClassName}`}
        >
          {children}
        </div>

        {footer && (
          <footer className="bg-surface border-t border-border-subtle px-5 py-3.5 shrink-0">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

function SystemDialogPrompt({ request, onResolve }) {
  const cancelBtnRef = useRef(null);
  const confirmBtnRef = useRef(null);
  const toneMeta = request
    ? TONE_META[request.tone] || TONE_META.info
    : TONE_META.info;
  const StatusIcon = toneMeta.Icon;

  useEffect(() => {
    if (!request) {
      return undefined;
    }
    const frameId = window.requestAnimationFrame(() => {
      if (
        request.kind === "confirm" &&
        request.tone === "danger" &&
        cancelBtnRef.current
      ) {
        cancelBtnRef.current.focus();
      } else if (confirmBtnRef.current) {
        confirmBtnRef.current.focus();
      }
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [request]);

  if (!request) {
    return null;
  }

  const isConfirm = request.kind === "confirm";
  const confirmClass =
    BUTTON_VARIANTS[request.confirmVariant] || BUTTON_VARIANTS.primary;

  return (
    <DialogModal
      open={Boolean(request)}
      onClose={() => onResolve(false)}
      title=""
      size="md"
      showCloseButton={false}
      closeOnBackdrop={true}
      bodyClassName="p-6 text-center"
    >
      <div className="flex flex-col items-center">
        <div
          className={`w-14 h-14 rounded-full flex items-center justify-center mb-4 ${toneMeta.iconWrap}`}
        >
          <StatusIcon className="w-7 h-7" aria-hidden="true" />
        </div>
        <h3 className="font-display text-lg font-extrabold text-ink tracking-tight mb-2">
          {request.title}
        </h3>
        {request.message && (
          <p className="text-sm text-ink-muted leading-relaxed whitespace-pre-line break-words">
            {request.message}
          </p>
        )}
        {request.details.length > 0 && (
          <ul className="mt-4 w-full text-left text-xs font-medium text-ink bg-surface border border-border-subtle rounded-xl p-3.5 space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            {request.details.map((line, index) => (
              <li
                key={`${request.id}-${index}`}
                className="break-words leading-snug"
              >
                • {line}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6 w-full flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
          {isConfirm && (
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={() => onResolve(false)}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
            >
              {request.cancelText}
            </button>
          )}
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => onResolve(true)}
            className={`${isConfirm ? "flex-1" : "min-w-[140px]"} min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold shadow-sm motion-safe:transition-colors motion-safe:duration-150 cursor-pointer ${confirmClass}`}
          >
            {request.confirmText}
          </button>
        </div>
      </div>
    </DialogModal>
  );
}

export function DialogProvider({ children }) {
  const [activeDialog, setActiveDialog] = useState(null);
  const activeDialogRef = useRef(null);
  const queueRef = useRef([]);
  const seqRef = useRef(0);

  const advanceQueue = useCallback(() => {
    const next = queueRef.current.shift() || null;
    activeDialogRef.current = next;
    setActiveDialog(next);
  }, []);

  const enqueueDialog = useCallback((entry) => {
    if (!activeDialogRef.current) {
      activeDialogRef.current = entry;
      setActiveDialog(entry);
      return;
    }
    queueRef.current.push(entry);
  }, []);

  const settleActive = useCallback(
    (confirmed) => {
      const current = activeDialogRef.current;
      if (!current) {
        return;
      }
      advanceQueue();
      current.resolve(
        current.kind === "confirm" ? Boolean(confirmed) : undefined,
      );
    },
    [advanceQueue],
  );

  const showConfirm = useCallback(
    (input, extra) =>
      new Promise((resolve) => {
        seqRef.current += 1;
        const normalized = normalizeDialogOptions("confirm", input, extra);
        enqueueDialog({
          ...normalized,
          id: `dialog-${seqRef.current}`,
          resolve,
        });
      }),
    [enqueueDialog],
  );

  const showAlert = useCallback(
    (input, extra) =>
      new Promise((resolve) => {
        seqRef.current += 1;
        const normalized = normalizeDialogOptions("alert", input, extra);
        enqueueDialog({
          ...normalized,
          id: `dialog-${seqRef.current}`,
          resolve,
        });
      }),
    [enqueueDialog],
  );

  useEffect(() => {
    return () => {
      const pending = [];
      if (activeDialogRef.current) {
        pending.push(activeDialogRef.current);
        activeDialogRef.current = null;
      }
      if (queueRef.current.length > 0) {
        pending.push(...queueRef.current);
        queueRef.current = [];
      }
      pending.forEach((item) => {
        item.resolve(item.kind === "confirm" ? false : undefined);
      });
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      showConfirm,
      showAlert,
    }),
    [showConfirm, showAlert],
  );

  return (
    <DialogContext.Provider value={contextValue}>
      {children}
      <SystemDialogPrompt request={activeDialog} onResolve={settleActive} />
    </DialogContext.Provider>
  );
}

export function useDialog() {
  const ctx = useContext(DialogContext);
  if (!ctx) {
    throw new Error("useDialog mesti digunakan di dalam DialogProvider.");
  }
  return ctx;
}

export default DialogModal;
