import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  FilePlus2,
  Home,
  LogIn,
  LogOut,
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
  getTargetSchema,
  isDbConnected,
  subscribeDbConnectionState,
  verifyDatabaseConnection
} from './lib/config.js';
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

  const loadAllDatasets = useCallback(async (currentSession = null) => {
    fetchSeqRef.current += 1;
    const seq = fetchSeqRef.current;

    if (mountedRef.current) {
      setIsLoadingData(true);
    }

    try {
      const [cachedMemos, cachedPegawai] = await Promise.all([
        CacheService.getAll('memo_rekod', 'id', false).catch(() => []),
        CacheService.getAll('memo_pegawai', 'nama', false).catch(() => [])
      ]);

      if (mountedRef.current && seq === fetchSeqRef.current) {
        if (Array.isArray(cachedMemos) && cachedMemos.length > 0) {
          setMemos(cachedMemos);
        }
        if (Array.isArray(cachedPegawai) && cachedPegawai.length > 0) {
          setPegawaiList(cachedPegawai);
          syncSpellcheckOfficerNames(cachedPegawai);
        }
      }

      await getEnvReady();
      const client = getSupabase();
      if (!isDbConnected() || !client || typeof client.from !== 'function') {
        return;
      }

      const [memoRes, pegawaiRes] = await Promise.all([
        client.from('memo_rekod').select('*').order('id', { ascending: false }),
        client.from('memo_pegawai').select('*').order('nama', { ascending: true })
      ]);

      if (!mountedRef.current || seq !== fetchSeqRef.current) {
        return;
      }

      if (!memoRes.error && Array.isArray(memoRes.data)) {
        setMemos(memoRes.data);
        CacheService.putAll('memo_rekod', memoRes.data).catch(() => {});
      }

      if (!pegawaiRes.error && Array.isArray(pegawaiRes.data)) {
        setPegawaiList(pegawaiRes.data);
        syncSpellcheckOfficerNames(pegawaiRes.data);
        CacheService.putAll('memo_pegawai', pegawaiRes.data).catch(() => {});
      }

      const activeSess = currentSession || sessionRef.current;
      if (isSystemAdminUser(activeSess) && typeof client.rpc === 'function') {
        const adminRes = await client.rpc('export_memo_admin_rows');
        if (
          mountedRef.current &&
          seq === fetchSeqRef.current &&
          !adminRes.error &&
          Array.isArray(adminRes.data)
        ) {
          setAdmins(adminRes.data);
          CacheService.putAll('memo_admin', adminRes.data).catch(() => {});
        }
      } else if (mountedRef.current && seq === fetchSeqRef.current) {
        setAdmins([]);
      }
    } finally {
      if (mountedRef.current && seq === fetchSeqRef.current) {
        setIsLoadingData(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const urlWantsDelegasi = hasDelegasiUrlAction();
    if (urlWantsDelegasi) {
      clearUrlQueryParams();
    }

    const bootstrap = async () => {
      try {
        await getEnvReady();
        const isAlive = await verifyDatabaseConnection({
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

    const unsubDb = subscribeDbConnectionState((detail) => {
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
      setSession(null);
      setAdmins([]);
      setActiveTab('utama');
      stopSpellcheckRealtime();
      showInfo('Sesi staf telah tamat. Sila log masuk semula.');
    });

    const unsubRealtime = RealtimeService.subscribe(() => {
      if (!mountedRef.current) return;
      loadAllDatasets(sessionRef.current).catch(() => {});
    });

    const unsubSync = RealtimeService.subscribeSync(() => {
      if (!mountedRef.current) return;
      loadAllDatasets(sessionRef.current).catch(() => {});
    });

    return () => {
      cancelled = true;
      unsubDb();
      unsubSession();
      unsubRealtime();
      unsubSync();
      RealtimeService.stop();
      stopSpellcheckRealtime();
    };
  }, [loadAllDatasets, showInfo]);

  const handleRetryDb = async () => {
    if (isRetryingDb) return;
    setIsRetryingDb(true);
    try {
      const isAlive = await verifyDatabaseConnection({
        timeoutMs: 10000,
        silent: false
      });
      if (!mountedRef.current) return;
      setDbState({
        initialized: true,
        connected: Boolean(isAlive),
        reason: isAlive
          ? ''
          : 'Status: Tiada sambungan langsung ke pelayan pangkalan data.'
      });
      if (isAlive) {
        await loadAllDatasets(sessionRef.current);
        RealtimeService.start();
        showSuccess('Sambungan pangkalan data berjaya dipulihkan.');
      }
    } finally {
      if (mountedRef.current) setIsRetryingDb(false);
    }
  };

  const handleNavigate = (tabName) => {
    if (tabName === 'utama' || tabName === 'analisis' || tabName === 'kalendar') {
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
    stopSpellcheckRealtime();
    await logoutStaff();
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
        `Sektor / Unit: ${memo.sektor || '-'} / ${memo.unit || 'Belum ditetapkan'}`,
        `Tarikh Terima: ${memo.tarikh_terima || '-'} (${memo.masa_rekod || '08:00'})`,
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
    return items;
  }, [session]);

  return (
    <div className="min-h-dvh bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleNavigate('utama')}
            className="text-left flex items-center gap-3 cursor-pointer group"
          >
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white font-extrabold flex items-center justify-center shadow-sm">
              AG
            </div>
            <div>
              <span className="block text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                Memo@AG
              </span>
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Skema: {getTargetSchema()}
              </span>
            </div>
          </button>

          <nav aria-label="Navigasi utama" className="flex flex-wrap items-center gap-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNavigate(item.key)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden md:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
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
                className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-950 dark:text-red-300 border border-red-200 dark:border-red-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Keluar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setLoginInfoMessage('');
                  setLoginOpen(true);
                }}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Log Masuk</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto bg-white dark:bg-slate-900 sm:my-6 sm:rounded-2xl border-y sm:border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {!dbState.initialized && isLoadingData ? (
          <DbInitialSkeleton />
        ) : !dbState.initialized ? (
          <DbInitialSkeleton />
        ) : !dbState.connected && activeTab !== 'utama' ? (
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