import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Info, Loader2, LogIn } from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { loginStaff } from '../lib/auth.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginModal({
  open,
  onClose,
  onSuccess,
  dbConnected = true,
  infoMessage = ''
}) {
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const emailInputId = `${baseId}-email`;
  const passwordInputId = `${baseId}-password`;
  const errorBoxId = `${baseId}-error`;
  const emailInputRef = useRef(null);
  const mountedRef = useRef(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    setEmail('');
    setPassword('');
    setShowPassword(false);
    setErrorMessage('');

    const frameId = window.requestAnimationFrame(() => {
      emailInputRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open]);

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
    setPassword('');
    setShowPassword(false);
    setErrorMessage('');
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (!dbConnected) {
      setErrorMessage(
        'Sistem sedang tergendala. Urusan log masuk tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.'
      );
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setErrorMessage('Sila masukkan alamat emel yang sah.');
      emailInputRef.current?.focus();
      return;
    }

    if (!cleanPassword) {
      setErrorMessage('Sila masukkan kata laluan anda.');
      return;
    }

    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const session = await loginStaff(cleanEmail, cleanPassword);
      if (!mountedRef.current) {
        return;
      }
      setPassword('');
      setShowPassword(false);
      if (typeof onSuccess === 'function') {
        onSuccess(session);
      }
      if (typeof onClose === 'function') {
        onClose();
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setErrorMessage(err?.message || 'Ralat tidak diketahui.');
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <DialogModal
      id="modalLoginAdmin"
      open={open}
      onClose={handleClose}
      title="Log Masuk Pentadbir"
      subtitle="Akses terhad untuk penyelenggaraan sistem."
      size="md"
      headerVariant="brand"
      disableClose={isSubmitting}
      bodyClassName="p-6"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {infoMessage && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-xl p-3 leading-relaxed"
          >
            <Info
              className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{infoMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            id={errorBoxId}
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 text-xs font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl p-3 leading-relaxed"
          >
            <AlertCircle
              className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{errorMessage}</span>
          </div>
        )}

        <div>
          <label
            htmlFor={emailInputId}
            className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
          >
            Alamat Emel <span className="text-red-500">*</span>
          </label>
          <input
            ref={emailInputRef}
            id={emailInputId}
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (errorMessage) {
                setErrorMessage('');
              }
            }}
            autoComplete="email"
            required
            disabled={isSubmitting}
            aria-invalid={Boolean(errorMessage) || undefined}
            aria-describedby={errorMessage ? errorBoxId : undefined}
            placeholder="contoh@moe.gov.my"
            className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
          />
        </div>

        <div>
          <label
            htmlFor={passwordInputId}
            className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider mb-1.5"
          >
            Kata Laluan <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              id={passwordInputId}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (errorMessage) {
                  setErrorMessage('');
                }
              }}
              autoComplete="current-password"
              required
              disabled={isSubmitting}
              aria-invalid={Boolean(errorMessage) || undefined}
              aria-describedby={errorMessage ? errorBoxId : undefined}
              placeholder="Masukkan kata laluan"
              className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={isSubmitting}
              aria-label={showPassword ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan'}
              aria-pressed={showPassword}
              className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-300 transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="pt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="flex-1 min-h-[44px] px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex-1 min-h-[44px] px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm rounded-xl shadow-sm transition-colors duration-150 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <>
                <Loader2
                  className="w-4 h-4 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Sahkan...</span>
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Log Masuk</span>
              </>
            )}
          </button>
        </div>
      </form>
    </DialogModal>
  );
}

export default LoginModal;