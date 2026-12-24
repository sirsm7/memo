import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  X
} from 'lucide-react';

const SIZE_CLASSES = Object.freeze({
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl'
});

const BUTTON_VARIANTS = Object.freeze({
  primary: 'bg-teal-700 hover:bg-teal-800 text-white',
  success: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  warning: 'bg-amber-600 hover:bg-amber-700 text-white',
  danger: 'bg-red-600 hover:bg-red-700 text-white'
});

const TONE_META = Object.freeze({
  info: {
    Icon: Info,
    defaultTitle: 'Makluman',
    iconWrap: 'bg-teal-100 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300',
    buttonVariant: 'primary'
  },
  success: {
    Icon: CheckCircle2,
    defaultTitle: 'Berjaya',
    iconWrap: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400',
    buttonVariant: 'success'
  },
  warning: {
    Icon: AlertTriangle,
    defaultTitle: 'Perhatian',
    iconWrap: 'bg-amber-100 text-amber-600 dark:bg-amber-950/70 dark:text-amber-400',
    buttonVariant: 'warning'
  },
  danger: {
    Icon: AlertCircle,
    defaultTitle: 'Ralat Sistem',
    iconWrap: 'bg-red-100 text-red-600 dark:bg-red-950/70 dark:text-red-400',
    buttonVariant: 'danger'
  },
  question: {
    Icon: HelpCircle,
    defaultTitle: 'Pengesahan',
    iconWrap: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-400',
    buttonVariant: 'success'
  }
});

const DialogContext = createContext(null);

function resolveTone(rawTone, kind) {
  const clean = String(rawTone || '').trim().toLowerCase();
  if (clean === 'error') {
    return 'danger';
  }
  if (Object.prototype.hasOwnProperty.call(TONE_META, clean)) {
    return clean;
  }
  return kind === 'confirm' ? 'warning' : 'info';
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
    input && typeof input === 'object' && !Array.isArray(input)
      ? input
      : { ...(extra || {}), message: String(input || '') };
  const tone = resolveTone(base.tone, kind);
  const meta = TONE_META[tone];
  const confirmVariant =
    base.confirmVariant && Object.prototype.hasOwnProperty.call(BUTTON_VARIANTS, base.confirmVariant)
      ? base.confirmVariant
      : meta.buttonVariant;

  return {
    kind,
    title: base.title
      ? String(base.title)
      : kind === 'confirm'
        ? 'Pengesahan'
        : meta.defaultTitle,
    message: base.message ? String(base.message) : '',
    details: Array.isArray(base.details)
      ? base.details.map((line) => String(line || '')).filter(Boolean)
      : [],
    tone,
    confirmText: base.confirmText
      ? String(base.confirmText)
      : kind === 'confirm'
        ? 'Ya, Teruskan'
        : 'Tutup',
    cancelText: base.cancelText ? String(base.cancelText) : 'Batal',
    confirmVariant
  };
}

export function DialogModal({
  open,
  onClose,
  title,
  subtitle = '',
  size = 'lg',
  headerVariant = 'default',
  showCloseButton = true,
  closeOnBackdrop = true,
  disableClose = false,
  footer = null,
  bodyClassName = 'p-6',
  id,
  children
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
      if (!dialogEl.open && typeof dialogEl.showModal === 'function') {
        dialogEl.showModal();
      }
      return;
    }

    if (dialogEl.open && typeof dialogEl.close === 'function') {
      closingProgrammaticallyRef.current = true;
      dialogEl.close();
      closingProgrammaticallyRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    const dialogEl = dialogRef.current;
    return () => {
      if (dialogEl && dialogEl.open && typeof dialogEl.close === 'function') {
        closingProgrammaticallyRef.current = true;
        dialogEl.close();
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (disableClose) {
      return;
    }
    if (typeof onClose === 'function') {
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
    if (open && !disableClose && typeof onClose === 'function') {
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
  const isBrandHeader = headerVariant === 'brand';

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
      className={`w-[calc(100vw-2rem)] ${sizeClass} rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-2xl p-0 overflow-hidden`}
    >
      <div className="flex flex-col max-h-[calc(100dvh-2rem)]">
        {(title || showCloseButton) && (
          <header
            className={
              isBrandHeader
                ? 'relative bg-teal-700 dark:bg-teal-800 text-white px-6 py-5 text-center shrink-0'
                : 'bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 px-5 py-3.5 flex items-center justify-between gap-3 shrink-0'
            }
          >
            <div className={isBrandHeader ? 'px-10' : 'min-w-0 flex-1'}>
              {title && (
                <h3
                  id={titleId}
                  className={
                    isBrandHeader
                      ? 'text-xl font-bold text-white tracking-tight'
                      : 'text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 leading-snug break-words'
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
                      ? 'text-teal-100 text-sm mt-1'
                      : 'text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed'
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
                    ? 'absolute top-2.5 right-2.5 min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-teal-100 hover:text-white hover:bg-teal-800/60 dark:hover:bg-teal-700/70 transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
                    : 'min-h-[44px] min-w-[44px] -my-1.5 -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-slate-700 transition-colors duration-150 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed'
                }
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </header>
        )}

        <div className={`min-h-0 flex-1 overflow-y-auto custom-scrollbar ${bodyClassName}`}>
          {children}
        </div>

        {footer && (
          <footer className="bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200 dark:border-slate-700 px-5 py-3.5 shrink-0">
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
  const toneMeta = request ? TONE_META[request.tone] || TONE_META.info : TONE_META.info;
  const StatusIcon = toneMeta.Icon;

  useEffect(() => {
    if (!request) {
      return undefined;
    }
    const frameId = window.requestAnimationFrame(() => {
      if (request.kind === 'confirm' && request.tone === 'danger' && cancelBtnRef.current) {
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

  const isConfirm = request.kind === 'confirm';
  const confirmClass = BUTTON_VARIANTS[request.confirmVariant] || BUTTON_VARIANTS.primary;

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
        <h3 className="text-lg font-extrabold text-slate-800 dark:text-slate-100 tracking-tight mb-2">
          {request.title}
        </h3>
        {request.message && (
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line break-words">
            {request.message}
          </p>
        )}
        {request.details.length > 0 && (
          <ul className="mt-4 w-full text-left text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            {request.details.map((line, index) => (
              <li key={`${request.id}-${index}`} className="break-words leading-snug">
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
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
            >
              {request.cancelText}
            </button>
          )}
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => onResolve(true)}
            className={`${isConfirm ? 'flex-1' : 'min-w-[140px]'} min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold shadow-sm transition-colors cursor-pointer ${confirmClass}`}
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
      current.resolve(current.kind === 'confirm' ? Boolean(confirmed) : undefined);
    },
    [advanceQueue]
  );

  const showConfirm = useCallback(
    (input, extra) =>
      new Promise((resolve) => {
        seqRef.current += 1;
        const normalized = normalizeDialogOptions('confirm', input, extra);
        enqueueDialog({
          ...normalized,
          id: `dialog-${seqRef.current}`,
          resolve
        });
      }),
    [enqueueDialog]
  );

  const showAlert = useCallback(
    (input, extra) =>
      new Promise((resolve) => {
        seqRef.current += 1;
        const normalized = normalizeDialogOptions('alert', input, extra);
        enqueueDialog({
          ...normalized,
          id: `dialog-${seqRef.current}`,
          resolve
        });
      }),
    [enqueueDialog]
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
        item.resolve(item.kind === 'confirm' ? false : undefined);
      });
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      showConfirm,
      showAlert
    }),
    [showConfirm, showAlert]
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
    throw new Error('useDialog mesti digunakan di dalam DialogProvider.');
  }
  return ctx;
}

export default DialogModal;