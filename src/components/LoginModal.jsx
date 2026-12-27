import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserCheck
} from 'lucide-react';
import { DialogModal } from './DialogModal.jsx';
import { loginStaff } from '../lib/auth.js';
import {
  removeTurnstileWidget,
  renderTurnstileWidget,
  resetTurnstileWidget
} from '../lib/turnstile.js';
import {
  confirmPasswordReset,
  isValidEmailAddress,
  isValidHexToken,
  isValidLoginPasswordBytes,
  isValidPasswordBytes,
  requestPasswordReset
} from '../lib/user-auth.js';

function readDomTheme() {
  if (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark')
  ) {
    return 'dark';
  }
  return 'light';
}

function getUtf8ByteCount(value) {
  if (typeof value !== 'string' || !value) {
    return 0;
  }
  return new TextEncoder().encode(value).length;
}

const VIEW_META = Object.freeze({
  login: Object.freeze({
    title: 'Log Masuk Memo@AG',
    subtitle: 'Akses berbeza bagi staf operasi dan pentadbir utama.'
  }),
  forgot: Object.freeze({
    title: 'Lupa Kata Laluan',
    subtitle: 'Tetapan semula melalui e-mel untuk akaun staf bukan SUPER ADMIN.'
  }),
  reset: Object.freeze({
    title: 'Tetapkan Kata Laluan Baharu',
    subtitle: 'Pautan sekali guna disahkan; sesi lama akan ditamatkan selepas simpan.'
  })
});

const SECURITY_POINTS = Object.freeze([
  {
    code: '01',
    label: 'Dwi-Auth',
    text: 'Cookie sesi HttpOnly bagi staf; allowlist rasmi bagi SUPER ADMIN.'
  },
  {
    code: '02',
    label: 'Turnstile',
    text: 'Pengesahan cabaran Cloudflare di pelayan bagi setiap log masuk.'
  },
  {
    code: '03',
    label: 'Audit',
    text: 'Semua operasi tulis staf dan e-mel diproksikan secara selamat.'
  }
]);

export function LoginModal({
  open,
  onClose,
  onSuccess,
  dbConnected = true,
  infoMessage = '',
  initialResetToken = '',
  onResetComplete = null
}) {
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const emailInputId = `${baseId}-email`;
  const passwordInputId = `${baseId}-password`;
  const newPasswordInputId = `${baseId}-new-password`;
  const confirmPasswordInputId = `${baseId}-confirm-password`;
  const errorBoxId = `${baseId}-error`;
  const statusBoxId = `${baseId}-status`;

  const emailInputRef = useRef(null);
  const newPasswordInputRef = useRef(null);
  const turnstileContainerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const mountedRef = useRef(true);
  const wasOpenRef = useRef(false);
  const prevResetTokenRef = useRef('');

  const [view, setView] = useState('login');
  const [loginMode, setLoginMode] = useState('staff');
  const [activeResetToken, setActiveResetToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileStatus, setTurnstileStatus] = useState('idle');
  const [turnstileError, setTurnstileError] = useState('');
  const [turnstileReloadKey, setTurnstileReloadKey] = useState(0);

  const needsTurnstile = Boolean(
    open && dbConnected && (view === 'login' || view === 'forgot')
  );

  const consumeTurnstileForRetry = useCallback(() => {
    setTurnstileToken('');
    setTurnstileError('');
    if (widgetIdRef.current !== null && resetTurnstileWidget(widgetIdRef.current)) {
      setTurnstileStatus('loading');
      return;
    }
    setTurnstileStatus('loading');
    setTurnstileReloadKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (widgetIdRef.current !== null) {
        removeTurnstileWidget(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      prevResetTokenRef.current = '';
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setErrorMessage('');
      setSuccessMessage('');
      setTurnstileToken('');
      setTurnstileError('');
      setTurnstileStatus('idle');
      return undefined;
    }

    const hasValidPropToken = isValidHexToken(initialResetToken);
    const justOpened = !wasOpenRef.current;
    const receivedNewToken =
      hasValidPropToken && initialResetToken !== prevResetTokenRef.current;

    wasOpenRef.current = true;
    prevResetTokenRef.current = initialResetToken;

    if (!justOpened && !receivedNewToken) {
      return undefined;
    }

    setEmail('');
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    setTurnstileToken('');
    setTurnstileError('');

    if (hasValidPropToken) {
      setView('reset');
      setActiveResetToken(initialResetToken.trim());
    } else {
      setView('login');
      setLoginMode('staff');
      setActiveResetToken('');
    }

    const frameId = window.requestAnimationFrame(() => {
      if (hasValidPropToken) {
        newPasswordInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [open, initialResetToken]);

  useEffect(() => {
    if (!needsTurnstile) {
      if (widgetIdRef.current !== null) {
        removeTurnstileWidget(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      setTurnstileToken('');
      setTurnstileError('');
      setTurnstileStatus('idle');
      return undefined;
    }

    const container = turnstileContainerRef.current;
    if (!container) {
      return undefined;
    }

    let cancelled = false;
    setTurnstileToken('');
    setTurnstileError('');
    setTurnstileStatus('loading');

    const turnstileAction = view === 'forgot' ? 'forgot_password' : 'login';

    renderTurnstileWidget(container, {
      theme: readDomTheme(),
      size: 'flexible',
      action: turnstileAction,
      shouldCancel: () => cancelled || !mountedRef.current,
      onToken: (token) => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setTurnstileToken(token);
        setTurnstileError('');
        setTurnstileStatus('ready');
      },
      onExpired: () => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setTurnstileToken('');
        setTurnstileStatus('expired');
        setTurnstileError(
          'Pengesahan keselamatan tamat tempoh. Sila sahkan semula.'
        );
      },
      onError: () => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setTurnstileToken('');
        setTurnstileStatus('error');
        setTurnstileError(
          'Pengesahan keselamatan gagal dimuatkan. Sila cuba muat semula.'
        );
      },
      onTimeout: () => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setTurnstileToken('');
        setTurnstileStatus('expired');
        setTurnstileError(
          'Pengesahan keselamatan tamat masa. Sila sahkan semula.'
        );
      }
    })
      .then((widgetId) => {
        if (cancelled || !mountedRef.current) {
          if (widgetId !== null && widgetId !== undefined) {
            removeTurnstileWidget(widgetId);
          }
          return;
        }
        widgetIdRef.current = widgetId;
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) {
          return;
        }
        setTurnstileToken('');
        setTurnstileStatus('error');
        setTurnstileError(
          err?.message || 'Widget Cloudflare Turnstile gagal dimuatkan.'
        );
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null) {
        removeTurnstileWidget(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [needsTurnstile, view, turnstileReloadKey]);

  const handleClose = () => {
    if (isSubmitting) {
      return;
    }
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    setTurnstileToken('');
    setTurnstileError('');
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleSwitchMode = (nextMode) => {
    if (isSubmitting || nextMode === loginMode) {
      return;
    }
    setLoginMode(nextMode);
    setPassword('');
    setShowPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    if (turnstileToken || turnstileStatus === 'expired' || turnstileStatus === 'error') {
      consumeTurnstileForRetry();
    }
  };

  const handleSwitchView = (nextView) => {
    if (isSubmitting || nextView === view) {
      return;
    }
    setView(nextView);
    setPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setErrorMessage('');
    setSuccessMessage('');
    setTurnstileToken('');
    setTurnstileError('');
    window.requestAnimationFrame(() => {
      if (nextView === 'reset') {
        newPasswordInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    });
  };

  const handleRetryTurnstile = () => {
    if (isSubmitting) {
      return;
    }
    setTurnstileToken('');
    setTurnstileError('');
    setTurnstileStatus('loading');
    setTurnstileReloadKey((prev) => prev + 1);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (!dbConnected) {
      setErrorMessage(
        'Sistem sedang tergendala. Urusan pengesahan tidak berfungsi selagi tiada sambungan langsung pada pangkalan data.'
      );
      return;
    }

    if (view === 'reset') {
      if (!isValidHexToken(activeResetToken)) {
        setErrorMessage('Pautan tetapan semula tidak sah atau telah luput.');
        return;
      }
      if (!isValidPasswordBytes(newPassword)) {
        setErrorMessage(
          'Kata laluan baharu mesti di antara 8 hingga 72 bait UTF-8.'
        );
        newPasswordInputRef.current?.focus();
        return;
      }
      if (newPassword !== confirmPassword) {
        setErrorMessage('Pengesahan kata laluan baharu tidak sepadan.');
        return;
      }

      setErrorMessage('');
      setSuccessMessage('');
      setIsSubmitting(true);

      try {
        const res = await confirmPasswordReset(activeResetToken, newPassword);
        if (!mountedRef.current) {
          return;
        }
        if (!res.ok) {
          setErrorMessage(
            res.message || 'Pautan tetapan semula tidak sah atau telah luput.'
          );
          return;
        }
        setNewPassword('');
        setConfirmPassword('');
        setShowNewPassword(false);
        setShowConfirmPassword(false);
        setActiveResetToken('');
        setSuccessMessage(
          res.message ||
            'Kata laluan berjaya dikemaskini. Semua sesi lama telah ditamatkan.'
        );
        setView('login');
        setLoginMode('staff');
        if (typeof onResetComplete === 'function') {
          onResetComplete(res.message);
        }
        window.requestAnimationFrame(() => {
          emailInputRef.current?.focus();
        });
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        setErrorMessage(err?.message || 'Gagal mengemaskini kata laluan.');
      } finally {
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setErrorMessage('Sila masukkan alamat emel yang sah.');
      emailInputRef.current?.focus();
      return;
    }

    if (view === 'forgot') {
      if (!turnstileToken) {
        setErrorMessage(
          'Sila lengkapkan pengesahan keselamatan Cloudflare Turnstile.'
        );
        return;
      }

      setErrorMessage('');
      setSuccessMessage('');
      setIsSubmitting(true);

      try {
        const res = await requestPasswordReset(cleanEmail, turnstileToken);
        if (!mountedRef.current) {
          return;
        }
        consumeTurnstileForRetry();
        if (!res.ok) {
          setErrorMessage(
            res.message || 'Gagal menghantar permintaan tetapan semula.'
          );
          return;
        }
        setSuccessMessage(
          res.message ||
            'Jika emel ini berdaftar dan aktif, pautan tetapan semula telah dihantar.'
        );
      } catch (err) {
        if (!mountedRef.current) {
          return;
        }
        consumeTurnstileForRetry();
        setErrorMessage(
          err?.message || 'Gagal menghantar permintaan tetapan semula.'
        );
      } finally {
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
      return;
    }

    if (!password) {
      setErrorMessage('Sila masukkan kata laluan anda.');
      return;
    }

    if (!isValidLoginPasswordBytes(password)) {
      setErrorMessage('Emel atau kata laluan tidak sah.');
      return;
    }

    if (!turnstileToken) {
      setErrorMessage(
        'Sila lengkapkan pengesahan keselamatan Cloudflare Turnstile.'
      );
      return;
    }

    setErrorMessage('');
    setSuccessMessage('');
    setIsSubmitting(true);

    try {
      const session = await loginStaff(cleanEmail, password, {
        turnstileToken,
        loginMode
      });
      if (!mountedRef.current) {
        return;
      }
      setPassword('');
      setShowPassword(false);
      setTurnstileToken('');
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
      consumeTurnstileForRetry();
      setErrorMessage(err?.message || 'Emel atau kata laluan tidak sah.');
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const activeMeta = VIEW_META[view] || VIEW_META.login;
  const newPasswordByteCount = getUtf8ByteCount(newPassword);

  return (
    <DialogModal
      id="modalLoginAdmin"
      open={open}
      onClose={handleClose}
      title={activeMeta.title}
      subtitle={activeMeta.subtitle}
      size="3xl"
      headerVariant="default"
      disableClose={isSubmitting}
      bodyClassName="p-0"
    >
      <div className="grid grid-cols-1 md:grid-cols-12">
        <aside className="md:col-span-5 bg-slate-50 dark:bg-slate-950 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {logoError ? (
                <span
                  role="img"
                  aria-label="Logo PPD Alor Gajah"
                  className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-teal-700 dark:text-teal-400 flex items-center justify-center text-xs font-extrabold shrink-0"
                >
                  AG
                </span>
              ) : (
                <span className="w-11 h-11 rounded-xl bg-white dark:bg-slate-100 border border-slate-200 dark:border-slate-700 shadow-xs flex items-center justify-center p-1 shrink-0">
                  <img
                    src="/assets/icoppdag.png"
                    alt="Logo PPD Alor Gajah"
                    onError={() => setLogoError(true)}
                    className="w-full h-full object-contain rounded-md"
                  />
                </span>
              )}
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 tracking-tight leading-tight">
                  Memo@AG
                </p>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  memo.tech4ag.my
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                Portal Operasi Rasmi
              </p>
              <p className="text-base font-extrabold text-slate-900 dark:text-slate-100 leading-snug tracking-tight">
                Pengurusan &amp; edaran memo rentas sektor PPD Alor Gajah.
              </p>
            </div>

            <ul className="hidden md:block space-y-2.5 pt-1">
              {SECURITY_POINTS.map((item) => (
                <li
                  key={item.code}
                  className="flex items-start gap-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 shadow-xs"
                >
                  <span className="font-mono text-[10px] font-bold text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800/80 rounded-md px-1.5 py-0.5 tabular-nums shrink-0">
                    {item.code}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-800 dark:text-slate-100 leading-tight">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                      {item.text}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="hidden md:flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <ShieldCheck
                className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0"
                aria-hidden="true"
              />
              <span>Sesi Dilindungi</span>
            </span>
            <span className="font-mono tabular-nums">v2.0</span>
          </div>
        </aside>

        <div className="md:col-span-7 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {view === 'login' && (
              <div className="space-y-2">
                <div
                  role="group"
                  aria-label="Pilih mod log masuk"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <button
                    type="button"
                    disabled={isSubmitting}
                    aria-pressed={loginMode === 'staff'}
                    onClick={() => handleSwitchMode('staff')}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 ${
                      loginMode === 'staff'
                        ? 'bg-teal-700 text-white shadow-xs dark:bg-teal-400 dark:text-slate-950'
                        : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-700/70'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Staf</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    aria-pressed={loginMode === 'super_admin'}
                    onClick={() => handleSwitchMode('super_admin')}
                    className={`min-h-[44px] px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 ${
                      loginMode === 'super_admin'
                        ? 'bg-teal-700 text-white shadow-xs dark:bg-teal-400 dark:text-slate-950'
                        : 'text-slate-700 hover:bg-white/70 dark:text-slate-300 dark:hover:bg-slate-700/70'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Super Admin</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {loginMode === 'staff'
                    ? 'Untuk ADMIN, PERAKAM, TPPD, KETUA SEKTOR & KETUA UNIT.'
                    : 'Eksklusif bagi akaun allowlist SUPER ADMIN berdaftar.'}
                </p>
              </div>
            )}

            {successMessage && (
              <div
                id={statusBoxId}
                role="status"
                aria-live="polite"
                className="flex items-start gap-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 leading-relaxed"
              >
                <CheckCircle2
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{successMessage}</span>
              </div>
            )}

            {!successMessage && infoMessage && (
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

            {(view === 'login' || view === 'forgot') && (
              <div>
                <label
                  htmlFor={emailInputId}
                  className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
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
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
                />
              </div>
            )}

            {view === 'login' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor={passwordInputId}
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
                  >
                    Kata Laluan <span className="text-red-500">*</span>
                  </label>
                  {loginMode === 'staff' && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleSwitchView('forgot')}
                      className="text-xs font-bold text-teal-700 hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-300 hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Lupa kata laluan?
                    </button>
                  )}
                </div>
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
                    className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={isSubmitting}
                    aria-label={
                      showPassword ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan'
                    }
                    aria-pressed={showPassword}
                    className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-400 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {view === 'forgot' && (
              <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-3 leading-relaxed">
                Pautan tetapan semula sekali guna (sah selama 20 minit) akan dihantar ke
                emel rasmi jika akaun staf berdaftar dan aktif. Fungsi ini tidak
                dibenarkan bagi akaun SUPER ADMIN.
              </p>
            )}

            {view === 'reset' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor={newPasswordInputId}
                      className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider"
                    >
                      Kata Laluan Baharu <span className="text-red-500">*</span>
                    </label>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        newPasswordByteCount >= 8 && newPasswordByteCount <= 72
                          ? 'text-teal-700 dark:text-teal-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {newPasswordByteCount}/72 bait
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      ref={newPasswordInputRef}
                      id={newPasswordInputId}
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(event) => {
                        setNewPassword(event.target.value);
                        if (errorMessage) {
                          setErrorMessage('');
                        }
                      }}
                      autoComplete="new-password"
                      required
                      disabled={isSubmitting}
                      aria-invalid={Boolean(errorMessage) || undefined}
                      aria-describedby={errorMessage ? errorBoxId : undefined}
                      placeholder="Minimum 8 hingga 72 bait UTF-8"
                      className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      disabled={isSubmitting}
                      aria-label={
                        showNewPassword
                          ? 'Sembunyikan kata laluan baharu'
                          : 'Tunjuk kata laluan baharu'
                      }
                      aria-pressed={showNewPassword}
                      className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-400 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {showNewPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={confirmPasswordInputId}
                    className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1.5"
                  >
                    Sahkan Kata Laluan <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id={confirmPasswordInputId}
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(event) => {
                        setConfirmPassword(event.target.value);
                        if (errorMessage) {
                          setErrorMessage('');
                        }
                      }}
                      autoComplete="new-password"
                      required
                      disabled={isSubmitting}
                      aria-invalid={Boolean(errorMessage) || undefined}
                      aria-describedby={errorMessage ? errorBoxId : undefined}
                      placeholder="Ulang kata laluan baharu"
                      className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-600 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      disabled={isSubmitting}
                      aria-label={
                        showConfirmPassword
                          ? 'Sembunyikan pengesahan kata laluan'
                          : 'Tunjuk pengesahan kata laluan'
                      }
                      aria-pressed={showConfirmPassword}
                      className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-teal-700 dark:text-slate-400 dark:hover:text-teal-400 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(view === 'login' || view === 'forgot') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    <Lock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                    <span>Pengesahan Keselamatan</span>
                  </span>
                  {(turnstileStatus === 'error' || turnstileStatus === 'expired') && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleRetryTurnstile}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Muat Semula</span>
                    </button>
                  )}
                </div>

                <div className="min-h-[68px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-2 flex items-center justify-center overflow-hidden">
                  <div ref={turnstileContainerRef} className="w-full min-h-[65px]" />
                </div>

                {turnstileStatus === 'loading' && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                    <Loader2
                      className="w-3 h-3 animate-spin motion-reduce:animate-none shrink-0"
                      aria-hidden="true"
                    />
                    <span>Memuatkan widget Cloudflare Turnstile...</span>
                  </p>
                )}

                {turnstileError && (
                  <p
                    role="alert"
                    className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 leading-snug"
                  >
                    {turnstileError}
                  </p>
                )}
              </div>
            )}

            <div className="pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
              {view === 'login' ? (
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className="sm:flex-1 min-h-[44px] px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Batal
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSwitchView('login')}
                  disabled={isSubmitting}
                  className="sm:flex-1 min-h-[44px] px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 font-bold text-sm rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Kembali Log Masuk</span>
                </button>
              )}

              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  !dbConnected ||
                  ((view === 'login' || view === 'forgot') && !turnstileToken)
                }
                className="sm:flex-1 min-h-[44px] px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-slate-950 font-bold text-sm rounded-xl shadow-xs motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="w-4 h-4 animate-spin motion-reduce:animate-none shrink-0"
                      aria-hidden="true"
                    />
                    <span>Memproses...</span>
                  </>
                ) : view === 'forgot' ? (
                  <>
                    <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Hantar Pautan</span>
                  </>
                ) : view === 'reset' ? (
                  <>
                    <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Simpan Kata Laluan</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Log Masuk</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </DialogModal>
  );
}

export default LoginModal;