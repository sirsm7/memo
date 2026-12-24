import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  FilePlus2,
  Home,
  Info,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff
} from 'lucide-react';
import { DialogProvider, useDialog } from './components/DialogModal.jsx';
import { LoginModal } from './components/LoginModal.jsx';
import { ToastProvider, useToast } from './components/ToastProvider.jsx';
import {
  DbInitialSkeleton,
  DbMaintenanceScreen,
  THEME_STORAGE_KEY,
  ThemeToggle
} from './components/UiPrimitives.jsx';
import { AdminPage } from './pages/AdminPage.jsx';
import { AdminSpellcheckTab } from './pages/AdminSpellcheckTab.jsx';
import { AnalyticsPage } from './pages/AnalyticsPage.jsx';
import { CalendarPage } from './pages/CalendarPage.jsx';
import { DelegationPage } from './pages/DelegationPage.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { RegisterPage } from './pages/RegisterPage.jsx';
import {
  canAccessTab,
  clearUrlQueryParams,
  getDefaultTabForSession,
  getWelcomeMessage,
  hasDelegasiUrlAction,
  isSystemAdminUser,
  logoutStaff,
  restoreStaffSession,
  subscribeSessionInvalidated
} from './lib/auth.js';
import {
  getEnvReady,
  getSupabase,
  isDbConnected,
  reloadAppConfig,
  subscribeDbStatus,
  verifyDatabaseConnection
} from './lib/config.js';
import { formatDateMY, stripSektorCode } from './lib/formatters.js';
import { CacheService } from './lib/idb-cache.js';
import { RealtimeService } from './lib/realtime.js';
import {
  ensureSpellcheckReady,
  stopSpellcheckRealtime,
  syncSpellcheckOfficerNames
} from './lib/spellcheck/service.js';

function readInitialTheme() {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    }
  } catch {
    return 'light';
  }
  return 'light';
}

function applyThemeToDom(nextTheme) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    }
  } catch {
    return;
  }
}

function sanitizeAdminRow(item) {
  return {
    id: item?.id ?? null,
    email: item?.email || '',
    role: item?.role || '',
    created_at: item?.created_at ?? null
  };
}

function AboutView({ onBack }) {
  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Maklumat Sistem
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Tentang Memo@AG
          </h1>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kembali ke Menu</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <article className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-2.5">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Tujuan Portal
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Memo@AG ialah platform pengurusan, pendaftaran, agihan, dan semakan memo serta surat rasmi rentas sektor bagi Pejabat Pendidikan Daerah (PPD) Alor Gajah.
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Semua aliran kerja utama seperti semakan ejaan dwibahasa (BM &amp; EN), penugasan Pegawai Penerima (PIC), notifikasi e-mel, dan rekod kalendar diselaraskan secara berpusat.
          </p>
        </article>

        <article className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-2.5">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Tahap Akses Pengguna
          </h2>
          <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              <strong className="text-slate-800 dark:text-slate-100">Awam:</strong> Semakan status memo, analisis pecahan sektor, dan paparan kalendar.
            </li>
            <li>
              <strong className="text-slate-800 dark:text-slate-100">Perakam:</strong> Pendaftaran surat baharu, muat naik salinan dokumen, dan bantuan ejaan masa nyata.
            </li>
            <li>
              <strong className="text-slate-800 dark:text-slate-100">TPPD / Ketua Sektor / Ketua Unit:</strong> Delegasi dan penetapan PIC tunggal atau pukal.
            </li>
            <li>
              <strong className="text-slate-800 dark:text-slate-100">Admin / Super Admin:</strong> Pengurusan direktori pegawai, kawalan akses, kamus khas, imbasan ejaan pukal, dan sandaran data.
            </li>
          </ul>
        </article>
      </div>
    </section>
  );
}

function MemoAppShell() {
  const { showAlert } = useDialog();
  const { showError, showInfo, showSuccess } = useToast();

  const [theme, setTheme] = useState(readInitialTheme);
  const [activeTab, setActiveTab] = useState('utama');
  const [session, setSession] = useState(null);

  const [dbState, setDbState] = useState(() => ({
    initialized: false,
    connected: false,
    reason: ''
  }));
  const [isRetryingDb, setIsRetryingDb] = useState(false);

  const [memos, setMemos] = useState([]);
  const [pegawaiList, setPegawaiList] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  const [loginOpen, setLoginOpen] = useState(false);
  const [loginInfoMessage, setLoginInfoMessage] = useState('');
  const [pendingDelegasiRedirect, setPendingDelegasiRedirect] = useState(false);

  const mountedRef = useRef(true);
  const sessionRef = useRef(null);
  const fetchSeqRef = useRef(0);
  const realtimeRefreshTimerRef = useRef(null);

  sessionRef.current = session;

  useEffect(() => {
    mountedRef.current = true;
    applyThemeToDom(theme);
    return () => {
      mountedRef.current = false;
    };
  }, [theme]);

  const handleToggleTheme = useCallback((nextTheme) => {
    setTheme(nextTheme);
  }, []);

  const clearPendingRealtimeRefresh = useCallback(() => {
    if (realtimeRefreshTimerRef.current !== null) {
      window.clearTimeout(realtimeRefreshTimerRef.current);
      realtimeRefreshTimerRef.current = null;
    }
  }, []);

  const loadAllDatasets = useCallback(async (currentSession) => {
    fetchSeqRef.current += 1;
    const seq = fetchSeqRef.current;

    if (mountedRef.current) {
      setIsLoadingData(true);
    }

    try {
      await getEnvReady();
      const client = getSupabase();
      if (!isDbConnected() || !client || typeof client.from !== 'function') {
        return;
      }

      const activeSess =
        currentSession === undefined ? sessionRef.current : currentSession;

      const memoTask = CacheService.fetchSWR(
        'memo_rekod',
        'id',
        false,
        (data) => {
          if (!mountedRef.current || seq !== fetchSeqRef.current) {
            return;
          }
          if (Array.isArray(data)) {
            setMemos(data);
          }
        }
      );

      const pegawaiTask = CacheService.fetchSWR(
        'memo_pegawai',
        'nama',
        true,
        (data) => {
          if (!mountedRef.current || seq !== fetchSeqRef.current) {
            return;
          }
          if (Array.isArray(data)) {
            setPegawaiList(data);
            syncSpellcheckOfficerNames(data);
          }
        }
      );

      const adminTask = (async () => {
        if (
          !isSystemAdminUser(activeSess) ||
          activeSess?.isSupabaseAuthSession !== true ||
          typeof client.rpc !== 'function'
        ) {
          if (mountedRef.current && seq === fetchSeqRef.current) {
            setAdmins([]);
          }
          return;
        }

        const cachedAdmins = await CacheService.getAll('memo_admin', 'id', true).catch(
          () => []
        );
        if (
          mountedRef.current &&
          seq === fetchSeqRef.current &&
          Array.isArray(cachedAdmins) &&
          cachedAdmins.length > 0
        ) {
          setAdmins(cachedAdmins.map(sanitizeAdminRow));
        }

        const adminRes = await client.rpc('get_admin_list');
        if (!mountedRef.current || seq !== fetchSeqRef.current) {
          return;
        }

        if (!adminRes.error && Array.isArray(adminRes.data)) {
          const cleanAdmins = adminRes.data.map(sanitizeAdminRow);
          setAdmins(cleanAdmins);
          CacheService.setAll('memo_admin', cleanAdmins).catch(() => {});
        } else if (String(adminRes.error?.code || '') === '42501') {
          setAdmins([]);
          CacheService.clearStore('memo_admin').catch(() => {});
        }
      })();

      await Promise.all([memoTask, pegawaiTask, adminTask]);
    } catch {
      return;
    } finally {
      if (mountedRef.current && seq === fetchSeqRef.current) {
        setIsLoadingData(false);
      }
    }
  }, []);

  const scheduleDatasetsRefresh = useCallback(
    (delayMs = 450) => {
      if (realtimeRefreshTimerRef.current !== null) {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      realtimeRefreshTimerRef.current = window.setTimeout(() => {
        realtimeRefreshTimerRef.current = null;
        if (!mountedRef.current || !isDbConnected()) {
          return;
        }
        loadAllDatasets(sessionRef.current).catch(() => {});
      }, delayMs);
    },
    [loadAllDatasets]
  );

  useEffect(() => {
    let cancelled = false;
    const urlWantsDelegasi = hasDelegasiUrlAction();
    if (urlWantsDelegasi) {
      clearUrlQueryParams();
    }

    const bootstrap = async () => {
      try {
        await getEnvReady();
        const isAlive = isDbConnected()
          ? true
          : await verifyDatabaseConnection({
              timeoutMs: 10000,
              silent: true
            });
        if (cancelled || !mountedRef.current) return;

        setDbState({
          initialized: true,
          connected: Boolean(isAlive),
          reason: isAlive
            ? ''
            : 'Status: Tiada sambungan langsung ke pelayan pangkalan data.'
        });

        if (!isAlive) {
          return;
        }

        const restored = await restoreStaffSession();
        if (cancelled || !mountedRef.current) return;

        if (restored) {
          setSession(restored);
          if (urlWantsDelegasi && canAccessTab('tppd', restored)) {
            setActiveTab('tppd');
          } else {
            setActiveTab(getDefaultTabForSession(restored));
          }
          await loadAllDatasets(restored);
          RealtimeService.start();
          if (isSystemAdminUser(restored)) {
            ensureSpellcheckReady({ withRealtime: true, session: restored }).catch(
              () => {}
            );
          }
        } else {
          await loadAllDatasets(null);
          RealtimeService.start();
          if (urlWantsDelegasi) {
            setPendingDelegasiRedirect(true);
            setLoginInfoMessage(
              'Sila log masuk untuk meneruskan ke Panel Delegasi Memo.'
            );
            setLoginOpen(true);
          }
        }
      } catch (err) {
        if (cancelled || !mountedRef.current) return;
        setDbState({
          initialized: true,
          connected: false,
          reason: err?.message || 'Gagal menyambung ke pangkalan data.'
        });
      }
    };

    bootstrap();

    const unsubDb = subscribeDbStatus((detail) => {
      if (!mountedRef.current) return;
      const connected = Boolean(detail?.connected);
      setDbState({
        initialized: true,
        connected,
        reason: connected
          ? ''
          : detail?.reason || 'Tiada sambungan langsung ke pangkalan data.'
      });
    });

    const unsubSession = subscribeSessionInvalidated(() => {
      if (!mountedRef.current) return;
      fetchSeqRef.current += 1;
      clearPendingRealtimeRefresh();
      setSession(null);
      setAdmins([]);
      setActiveTab('utama');
      CacheService.clearStore('memo_admin').catch(() => {});
      stopSpellcheckRealtime();
      showInfo('Sesi staf telah tamat. Sila log masuk semula.');
    });

    const unsubRealtime = RealtimeService.subscribe((eventDetail) => {
      if (!mountedRef.current) return;
      if (
        eventDetail?.table === 'memo_admin' &&
        (!isSystemAdminUser(sessionRef.current) ||
          sessionRef.current?.isSupabaseAuthSession !== true)
      ) {
        return;
      }
      scheduleDatasetsRefresh(450);
    });

    const unsubSync = RealtimeService.subscribeSync(() => {
      if (!mountedRef.current) return;
      scheduleDatasetsRefresh(300);
    });

    return () => {
      cancelled = true;
      clearPendingRealtimeRefresh();
      unsubDb();
      unsubSession();
      unsubRealtime();
      unsubSync();
      RealtimeService.stop();
      stopSpellcheckRealtime();
    };
  }, [clearPendingRealtimeRefresh, loadAllDatasets, scheduleDatasetsRefresh, showInfo]);

  const handleRetryDb = async () => {
    if (isRetryingDb) return;
    setIsRetryingDb(true);
    try {
      if (!getSupabase()) {
        await reloadAppConfig();
      } else {
        await verifyDatabaseConnection({
          timeoutMs: 10000,
          silent: false
        });
      }
      if (!mountedRef.current) return;
      const connected = isDbConnected();
      setDbState({
        initialized: true,
        connected,
        reason: connected
          ? ''
          : 'Status: Tiada sambungan langsung ke pelayan pangkalan data.'
      });
      if (connected) {
        let activeSession = sessionRef.current;
        if (!activeSession) {
          const restored = await restoreStaffSession();
          if (restored && mountedRef.current) {
            activeSession = restored;
            setSession(restored);
          }
        }
        await loadAllDatasets(activeSession);
        RealtimeService.start();
        if (isSystemAdminUser(activeSession)) {
          ensureSpellcheckReady({ withRealtime: true, session: activeSession }).catch(
            () => {}
          );
        }
        showSuccess('Sambungan pangkalan data berjaya dipulihkan.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const reason = err?.message || 'Gagal menyambung ke pangkalan data.';
      setDbState({
        initialized: true,
        connected: false,
        reason
      });
      showError(reason);
    } finally {
      if (mountedRef.current) setIsRetryingDb(false);
    }
  };

  const handleNavigate = (tabName) => {
    if (
      tabName === 'utama' ||
      tabName === 'analisis' ||
      tabName === 'kalendar' ||
      tabName === 'about'
    ) {
      setActiveTab(tabName);
      return;
    }

    if (!session) {
      setLoginInfoMessage('Sila log masuk menggunakan akaun staf untuk membuka modul ini.');
      setLoginOpen(true);
      return;
    }

    if (!canAccessTab(tabName, session)) {
      showError('Akses Ditolak: Peranan akaun anda tidak dibenarkan membuka modul ini.');
      return;
    }

    setActiveTab(tabName);
  };

  const handleLoginSuccess = async (nextSession) => {
    setSession(nextSession);
    const shouldGoDelegasi = pendingDelegasiRedirect && canAccessTab('tppd', nextSession);
    setPendingDelegasiRedirect(false);
    setLoginInfoMessage('');

    const targetTab = shouldGoDelegasi
      ? 'tppd'
      : getDefaultTabForSession(nextSession);
    setActiveTab(targetTab);

    const welcome = getWelcomeMessage(nextSession);
    if (welcome) {
      showSuccess(welcome);
    }

    await loadAllDatasets(nextSession);
    RealtimeService.start();
    if (isSystemAdminUser(nextSession)) {
      ensureSpellcheckReady({ withRealtime: true, session: nextSession }).catch(
        () => {}
      );
    }
  };

  const handleLogout = async () => {
    fetchSeqRef.current += 1;
    clearPendingRealtimeRefresh();
    stopSpellcheckRealtime();
    await logoutStaff();
    await CacheService.clearStore('memo_admin').catch(() => {});
    if (!mountedRef.current) return;
    setSession(null);
    setAdmins([]);
    setPendingDelegasiRedirect(false);
    setActiveTab('utama');
    showInfo('Anda telah log keluar daripada sesi staf.');
  };

  const handleSelectMemoFromView = async (memo) => {
    if (!memo) return;
    await showAlert({
      tone: 'info',
      title: memo.no_rujukan || `Rekod Memo #${memo.id}`,
      message: memo.tajuk_program || '-',
      details: [
        `Daripada: ${memo.dari || '-'}`,
        `Sektor / Unit: ${stripSektorCode(memo.sektor) || '-'} / ${memo.unit || 'Belum ditetapkan'}`,
        `Tarikh Surat: ${formatDateMY(memo.tarikh_surat)}`,
        `Tarikh Terima: ${formatDateMY(memo.tarikh_terima)} (${memo.masa_rekod || '08:00'})`,
        `Penerima: ${memo.nama_penerima || 'Belum ditetapkan'}`
      ]
    });
  };

  const navItems = useMemo(() => {
    const items = [
      { key: 'utama', label: 'Utama', icon: Home },
      { key: 'daftar', label: 'Daftar Surat', icon: FilePlus2 },
      { key: 'analisis', label: 'Analisis', icon: BarChart3 },
      { key: 'kalendar', label: 'Kalendar', icon: CalendarDays }
    ];

    if (session && canAccessTab('tppd', session)) {
      items.push({ key: 'tppd', label: 'Delegasi', icon: ClipboardList });
    }
    if (session && canAccessTab('admin', session)) {
      items.push({ key: 'admin', label: 'Pentadbir', icon: ShieldCheck });
      items.push({ key: 'ejaan', label: 'Semak Ejaan', icon: BookOpen });
    }

    items.push({ key: 'about', label: 'Tentang', icon: Info });
    return items;
  }, [session]);

  const showOfflineBanner =
    dbState.initialized && !dbState.connected && activeTab === 'utama';
  const showSyncBar =
    dbState.initialized && dbState.connected && isLoadingData && memos.length === 0;

  return (
    <div className="min-h-dvh bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleNavigate('utama')}
            className="min-h-[44px] text-left flex items-center gap-3 cursor-pointer group shrink-0"
          >
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white font-extrabold flex items-center justify-center shadow-sm">
              AG
            </div>
            <div>
              <span className="block text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                Memo@AG
              </span>
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                PPD Alor Gajah
              </span>
            </div>
          </button>

          <nav
            aria-label="Navigasi utama"
            className="flex flex-wrap items-center gap-1.5 min-w-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-label={item.label}
                  title={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNavigate(item.key)}
                  className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="hidden md:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                dbState.connected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
              }`}
            >
              {dbState.connected ? (
                <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{dbState.connected ? 'DB Aktif' : 'Luar Talian'}</span>
            </span>

            <ThemeToggle theme={theme} onToggle={handleToggleTheme} />

            {session ? (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Log keluar"
                className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-950 dark:text-red-300 border border-red-200 dark:border-red-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Keluar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setLoginInfoMessage('');
                  setLoginOpen(true);
                }}
                className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Log Masuk</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        aria-busy={isLoadingData || undefined}
        className="flex-1 max-w-7xl w-full mx-auto bg-white dark:bg-slate-900 sm:my-6 sm:rounded-2xl border-y sm:border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden"
      >
        {showOfflineBanner && (
          <div
            role="alert"
            aria-live="assertive"
            className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-amber-900 dark:text-amber-200"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="break-words">
                {dbState.reason || 'Tiada sambungan langsung ke pangkalan data.'}
              </span>
            </span>
            <button
              type="button"
              onClick={handleRetryDb}
              disabled={isRetryingDb}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRetryingDb ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden="true"
              />
              <span>{isRetryingDb ? 'Menyemak...' : 'Semak Semula'}</span>
            </button>
          </div>
        )}

        {showSyncBar && (
          <div
            role="status"
            aria-live="polite"
            className="bg-indigo-50/80 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900 px-4 sm:px-6 py-2 flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300"
          >
            <Loader2
              className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none shrink-0"
              aria-hidden="true"
            />
            <span>Menyegerakkan rekod terkini...</span>
          </div>
        )}

        {!dbState.initialized ? (
          <DbInitialSkeleton />
        ) : !dbState.connected && activeTab !== 'utama' && activeTab !== 'about' ? (
          <DbMaintenanceScreen
            reason={dbState.reason}
            onRetry={handleRetryDb}
            isRetrying={isRetryingDb}
          />
        ) : activeTab === 'utama' ? (
          <HomePage
            session={session}
            onNavigate={handleNavigate}
            onOpenLogin={() => {
              setLoginInfoMessage('');
              setLoginOpen(true);
            }}
            onLogout={handleLogout}
            memoCount={memos.length}
            pegawaiCount={pegawaiList.length}
          />
        ) : activeTab === 'daftar' ? (
          <RegisterPage
            session={session}
            pegawaiList={pegawaiList}
            dbConnected={dbState.connected}
            onBack={() => setActiveTab('utama')}
            onRegistered={() => loadAllDatasets(sessionRef.current)}
          />
        ) : activeTab === 'analisis' ? (
          <AnalyticsPage
            memos={memos}
            onBack={() => setActiveTab('utama')}
            onSelectMemo={handleSelectMemoFromView}
          />
        ) : activeTab === 'kalendar' ? (
          <CalendarPage
            memos={memos}
            onBack={() => setActiveTab('utama')}
            onSelectMemo={handleSelectMemoFromView}
          />
        ) : activeTab === 'tppd' ? (
          <DelegationPage
            session={session}
            memos={memos}
            pegawaiList={pegawaiList}
            dbConnected={dbState.connected}
            onRefresh={() => loadAllDatasets(sessionRef.current)}
          />
        ) : activeTab === 'admin' ? (
          <AdminPage
            session={session}
            memos={memos}
            pegawaiList={pegawaiList}
            admins={admins}
            dbConnected={dbState.connected}
            onBack={() => setActiveTab('utama')}
            onRefresh={() => loadAllDatasets(sessionRef.current)}
            onOpenSpellcheck={() => setActiveTab('ejaan')}
          />
        ) : activeTab === 'ejaan' ? (
          <AdminSpellcheckTab
            session={session}
            memos={memos}
            dbConnected={dbState.connected}
            onBack={() => setActiveTab('admin')}
            onRefresh={() => loadAllDatasets(sessionRef.current)}
          />
        ) : activeTab === 'about' ? (
          <AboutView onBack={() => setActiveTab('utama')} />
        ) : (
          <HomePage
            session={session}
            onNavigate={handleNavigate}
            onOpenLogin={() => {
              setLoginInfoMessage('');
              setLoginOpen(true);
            }}
            onLogout={handleLogout}
            memoCount={memos.length}
            pegawaiCount={pegawaiList.length}
          />
        )}
      </main>

      <LoginModal
        open={loginOpen}
        onClose={() => {
          setLoginOpen(false);
          setPendingDelegasiRedirect(false);
          setLoginInfoMessage('');
        }}
        onSuccess={handleLoginSuccess}
        dbConnected={dbState.connected}
        infoMessage={loginInfoMessage}
      />
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <DialogProvider>
        <MemoAppShell />
      </DialogProvider>
    </ToastProvider>
  );
}

export default App;