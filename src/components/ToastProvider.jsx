import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X
} from 'lucide-react';

const MAX_TOASTS = 5;

const DEFAULT_TITLES = Object.freeze({
  success: 'Berjaya',
  error: 'Ralat Sistem',
  warning: 'Perhatian',
  info: 'Makluman',
  loading: 'Sedang Memproses'
});

const DEFAULT_DURATIONS = Object.freeze({
  success: 3500,
  error: 6000,
  warning: 5000,
  info: 4000,
  loading: 0
});

const VARIANT_STYLES = Object.freeze({
  success: {
    container: 'border-emerald-200 border-l-emerald-600 dark:border-emerald-800/80 dark:border-l-emerald-400',
    icon: 'text-emerald-600 dark:text-emerald-400',
    title: 'text-emerald-800 dark:text-emerald-300',
    Icon: CheckCircle2
  },
  error: {
    container: 'border-red-200 border-l-red-600 dark:border-red-800/80 dark:border-l-red-400',
    icon: 'text-red-600 dark:text-red-400',
    title: 'text-red-800 dark:text-red-300',
    Icon: AlertCircle
  },
  warning: {
    container: 'border-amber-200 border-l-amber-500 dark:border-amber-800/80 dark:border-l-amber-400',
    icon: 'text-amber-600 dark:text-amber-400',
    title: 'text-amber-800 dark:text-amber-300',
    Icon: AlertTriangle
  },
  info: {
    container: 'border-indigo-200 border-l-indigo-600 dark:border-indigo-800/80 dark:border-l-indigo-400',
    icon: 'text-indigo-600 dark:text-indigo-400',
    title: 'text-indigo-800 dark:text-indigo-300',
    Icon: Info
  },
  loading: {
    container: 'border-indigo-200 border-l-indigo-600 dark:border-indigo-800/80 dark:border-l-indigo-400',
    icon: 'text-indigo-600 dark:text-indigo-400',
    title: 'text-indigo-800 dark:text-indigo-300',
    Icon: Loader2
  }
});

const ToastContext = createContext(null);

function normalizeType(rawType) {
  const clean = String(rawType || 'info').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(VARIANT_STYLES, clean)) {
    return clean;
  }
  return 'info';
}

function normalizeToastInput(input, typeOrOptions, fallbackId) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const type = normalizeType(input.type);
    const hasCustomTitle = Object.prototype.hasOwnProperty.call(input, 'title');
    return {
      id: input.id ? String(input.id) : fallbackId,
      type,
      title: hasCustomTitle ? String(input.title || '') : DEFAULT_TITLES[type],
      message: String(input.message || ''),
      duration:
        typeof input.duration === 'number' && Number.isFinite(input.duration)
          ? Math.max(0, input.duration)
          : DEFAULT_DURATIONS[type],
      dismissible:
        typeof input.dismissible === 'boolean' ? input.dismissible : type !== 'loading'
    };
  }

  const options =
    typeOrOptions && typeof typeOrOptions === 'object' && !Array.isArray(typeOrOptions)
      ? typeOrOptions
      : {};
  const rawType = typeof typeOrOptions === 'string' ? typeOrOptions : options.type;
  const type = normalizeType(rawType);
  const hasCustomTitle = Object.prototype.hasOwnProperty.call(options, 'title');

  return {
    id: options.id ? String(options.id) : fallbackId,
    type,
    title: hasCustomTitle ? String(options.title || '') : DEFAULT_TITLES[type],
    message: String(input || ''),
    duration:
      typeof options.duration === 'number' && Number.isFinite(options.duration)
        ? Math.max(0, options.duration)
        : DEFAULT_DURATIONS[type],
    dismissible:
      typeof options.dismissible === 'boolean' ? options.dismissible : type !== 'loading'
  };
}

function ToastItem({ toast, onDismiss }) {
  const variant = VARIANT_STYLES[toast.type] || VARIANT_STYLES.info;
  const StatusIcon = variant.Icon;
  const isUrgent = toast.type === 'error' || toast.type === 'warning';
  const isLoading = toast.type === 'loading';

  return (
    <div
      role={isUrgent ? 'alert' : 'status'}
      aria-atomic="true"
      className={`pointer-events-auto fade-in-panel w-full rounded-xl border border-l-4 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 shadow-lg p-3.5 flex items-start gap-3 ${variant.container}`}
    >
      <StatusIcon
        aria-hidden="true"
        className={`w-5 h-5 mt-0.5 shrink-0 ${variant.icon} ${isLoading ? 'animate-spin motion-reduce:animate-none' : ''}`}
      />
      <div className="min-w-0 flex-1">
        {toast.title && (
          <p className={`text-xs font-extrabold tracking-tight leading-snug ${variant.title}`}>
            {toast.title}
          </p>
        )}
        {toast.message && (
          <p className={`text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line break-words ${toast.title ? 'mt-0.5' : ''}`}>
            {toast.message}
          </p>
        )}
      </div>
      {toast.dismissible && (
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="Tutup notifikasi"
          className="min-h-[44px] min-w-[44px] -my-2 -mr-2 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const containerRef = useRef(null);
  const timersRef = useRef(new Map());
  const sequenceRef = useRef(0);

  const clearToastTimer = useCallback((id) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    timersRef.current.clear();
  }, []);

  const dismissToast = useCallback(
    (id) => {
      if (!id) return;
      clearToastTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearToastTimer]
  );

  const clearToasts = useCallback(() => {
    clearAllTimers();
    setToasts([]);
  }, [clearAllTimers]);

  const scheduleToastTimer = useCallback(
    (id, duration) => {
      clearToastTimer(id);
      if (typeof duration === 'number' && duration > 0) {
        const timerId = window.setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, duration);
        timersRef.current.set(id, timerId);
      }
    },
    [clearToastTimer]
  );

  const showToast = useCallback(
    (input, typeOrOptions) => {
      sequenceRef.current += 1;
      const fallbackId = `toast-${sequenceRef.current}`;
      const nextToast = normalizeToastInput(input, typeOrOptions, fallbackId);

      setToasts((prev) => {
        const withoutExisting = prev.filter((item) => item.id !== nextToast.id);
        const merged = [...withoutExisting, nextToast];
        if (merged.length > MAX_TOASTS) {
          return merged.slice(merged.length - MAX_TOASTS);
        }
        return merged;
      });

      scheduleToastTimer(nextToast.id, nextToast.duration);
      return nextToast.id;
    },
    [scheduleToastTimer]
  );

  const updateToast = useCallback(
    (id, patch = {}) => {
      if (!id || !patch || typeof patch !== 'object') {
        return;
      }

      let resolvedDuration = null;

      setToasts((prev) =>
        prev.map((item) => {
          if (item.id !== id) {
            return item;
          }
          const nextType = patch.type ? normalizeType(patch.type) : item.type;
          const hasCustomTitle = Object.prototype.hasOwnProperty.call(patch, 'title');
          const nextTitle = hasCustomTitle
            ? String(patch.title || '')
            : patch.type && nextType !== item.type
              ? DEFAULT_TITLES[nextType]
              : item.title;
          const nextMessage = Object.prototype.hasOwnProperty.call(patch, 'message')
            ? String(patch.message || '')
            : item.message;
          const nextDuration =
            typeof patch.duration === 'number' && Number.isFinite(patch.duration)
              ? Math.max(0, patch.duration)
              : patch.type && nextType !== item.type
                ? DEFAULT_DURATIONS[nextType]
                : item.duration;
          const nextDismissible =
            typeof patch.dismissible === 'boolean'
              ? patch.dismissible
              : patch.type && nextType !== item.type
                ? nextType !== 'loading'
                : item.dismissible;

          resolvedDuration = nextDuration;
          return {
            ...item,
            type: nextType,
            title: nextTitle,
            message: nextMessage,
            duration: nextDuration,
            dismissible: nextDismissible
          };
        })
      );

      if (resolvedDuration !== null) {
        scheduleToastTimer(id, resolvedDuration);
      }
    },
    [scheduleToastTimer]
  );

  const showSuccess = useCallback(
    (message, options) => showToast(message, { ...(options || {}), type: 'success' }),
    [showToast]
  );

  const showError = useCallback(
    (message, options) => showToast(message, { ...(options || {}), type: 'error' }),
    [showToast]
  );

  const showWarning = useCallback(
    (message, options) => showToast(message, { ...(options || {}), type: 'warning' }),
    [showToast]
  );

  const showInfo = useCallback(
    (message, options) => showToast(message, { ...(options || {}), type: 'info' }),
    [showToast]
  );

  const showLoading = useCallback(
    (message, options) =>
      showToast(message, {
        duration: 0,
        dismissible: false,
        ...(options || {}),
        type: 'loading'
      }),
    [showToast]
  );

  const hasToasts = toasts.length > 0;
  const latestToastId = hasToasts ? toasts[toasts.length - 1].id : '';

  useEffect(() => {
    const containerEl = containerRef.current;
    if (!containerEl || typeof containerEl.showPopover !== 'function') {
      return;
    }

    const supportsMatch = typeof containerEl.matches === 'function';
    const isOpen = supportsMatch && containerEl.matches(':popover-open');

    if (!hasToasts) {
      if (isOpen && typeof containerEl.hidePopover === 'function') {
        try {
          containerEl.hidePopover();
        } catch {
          return;
        }
      }
      return;
    }

    try {
      const hasOpenDialog =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('dialog[open]'));
      if (isOpen && hasOpenDialog && typeof containerEl.hidePopover === 'function') {
        containerEl.hidePopover();
      }
      if (!isOpen || (hasOpenDialog && typeof containerEl.hidePopover === 'function')) {
        containerEl.showPopover();
      }
    } catch {
      return;
    }
  }, [hasToasts, latestToastId]);

  useEffect(() => {
    const containerEl = containerRef.current;
    return () => {
      clearAllTimers();
      if (containerEl && typeof containerEl.hidePopover === 'function') {
        try {
          if (
            typeof containerEl.matches === 'function' &&
            containerEl.matches(':popover-open')
          ) {
            containerEl.hidePopover();
          }
        } catch {
          return;
        }
      }
    };
  }, [clearAllTimers]);

  const contextValue = useMemo(
    () => ({
      showToast,
      updateToast,
      dismissToast,
      clearToasts,
      showSuccess,
      showError,
      showWarning,
      showInfo,
      showLoading
    }),
    [
      showToast,
      updateToast,
      dismissToast,
      clearToasts,
      showSuccess,
      showError,
      showWarning,
      showInfo,
      showLoading
    ]
  );

  const urgentToasts = toasts.filter(
    (item) => item.type === 'error' || item.type === 'warning'
  );
  const politeToasts = toasts.filter(
    (item) => item.type !== 'error' && item.type !== 'warning'
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        ref={containerRef}
        popover="manual"
        aria-label="Notifikasi sistem"
        className={`pointer-events-none fixed top-4 right-4 bottom-auto left-auto z-[9999] m-0 w-[calc(100vw-2rem)] max-w-sm overflow-visible border-0 bg-transparent p-0 flex-col gap-2.5 ${hasToasts ? 'flex' : 'hidden'}`}
      >
        <div aria-live="assertive" aria-relevant="additions text" className="flex flex-col gap-2.5">
          {urgentToasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
          ))}
        </div>
        <div aria-live="polite" aria-relevant="additions text" className="flex flex-col gap-2.5">
          {politeToasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast mesti digunakan di dalam ToastProvider.');
  }
  return ctx;
}

export default ToastProvider;