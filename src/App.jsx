import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Database,
  FilePlus2,
  HelpCircle,
  Home,
  Info,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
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
  isSuperAdminUser,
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
import {
  formatDateMY,
  isPendingManagerMemo,
  normalizeEmail,
  normalizeRole,
  sortRecords,
  stripSektorCode
} from './lib/formatters.js';
import { CacheService } from './lib/idb-cache.js';
import { RealtimeService } from './lib/realtime.js';
import {
  ensureSpellcheckReady,
  scanMemosForSpelling,
  stopSpellcheckRealtime,
  subscribeSpellcheckUpdates,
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

function areRowsShallowEqual(rowA, rowB) {
  if (rowA === rowB) return true;
  if (!rowA || !rowB || typeof rowA !== 'object' || typeof rowB !== 'object') {
    return false;
  }
  const keysA = Object.keys(rowA);
  const keysB = Object.keys(rowB);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(rowB, key) || rowA[key] !== rowB[key]) {
      return false;
    }
  }
  return true;
}

function areRowListsEqual(prevRows, nextRows) {
  if (prevRows === nextRows) return true;
  if (!Array.isArray(prevRows) || !Array.isArray(nextRows)) return false;
  if (prevRows.length !== nextRows.length) return false;
  for (let i = 0; i < prevRows.length; i += 1) {
    if (!areRowsShallowEqual(prevRows[i], nextRows[i])) {
      return false;
    }
  }
  return true;
}

function applyLocalRowPatch(prevRows, incomingRows, orderCol, ascending, sanitizeFn = null) {
  const incomingList = (Array.isArray(incomingRows) ? incomingRows : [incomingRows]).filter(
    (item) => item && item.id !== undefined && item.id !== null
  );
  if (incomingList.length === 0) {
    return prevRows;
  }

  const nextRows = Array.isArray(prevRows) ? [...prevRows] : [];
  const indexById = new Map();
  for (let i = 0; i < nextRows.length; i += 1) {
    const existing = nextRows[i];
    if (existing && existing.id !== undefined && existing.id !== null) {
      indexById.set(String(existing.id), i);
    }
  }

  let needsSort = false;
  let changed = false;

  for (let i = 0; i < incomingList.length; i += 1) {
    const rawItem = incomingList[i];
    const cleanItem = typeof sanitizeFn === 'function' ? sanitizeFn(rawItem) : rawItem;
    const key = String(cleanItem.id);
    if (indexById.has(key)) {
      const idx = indexById.get(key);
      const existing = nextRows[idx];
      const merged =
        existing && typeof existing === 'object' ? { ...existing, ...cleanItem } : cleanItem;
      if (areRowsShallowEqual(existing, merged)) {
        continue;
      }
      if (orderCol && existing && existing[orderCol] !== merged[orderCol]) {
        needsSort = true;
      }
      nextRows[idx] = merged;
      changed = true;
    } else {
      indexById.set(key, nextRows.length);
      nextRows.push(cleanItem);
      needsSort = true;
      changed = true;
    }
  }

  if (!changed) {
    return prevRows;
  }

  return needsSort ? sortRecords(nextRows, orderCol, ascending) : nextRows;
}

function removeLocalRowById(prevRows, targetId) {
  if (targetId === undefined || targetId === null) {
    return prevRows;
  }
  if (!Array.isArray(prevRows) || prevRows.length === 0) {
    return prevRows;
  }
  const key = String(targetId);
  const nextRows = prevRows.filter(
    (item) => !(item && item.id !== undefined && item.id !== null && String(item.id) === key)
  );
  return nextRows.length === prevRows.length ? prevRows : nextRows;
}

function AboutView({ onBack }) {
  const workflowCards = [
    {
      step: '1',
      title: 'Pendaftaran Surat',
      badgeClass: 'bg-teal-700 text-white dark:bg-teal-600',
      iconWrapClass: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
      borderAccentClass: 'hover:border-teal-300/80 dark:hover:border-teal-700',
      Icon: FilePlus2,
      points: [
        'Aliran 3 langkah terkunci; Langkah 2 & 3 dibuka selepas fail sah dimuat naik.',
        'Had muat naik 10MB (DOC, DOCX, PDF, JPG, PNG, WEBP) ke Google Drive.',
        'Masa rekod dijana automatik serta semakan ejaan masa nyata (BM & EN).',
        'Auto-kolaborasi TPPD apabila penerima pengurusan tulen melibatkan TPPD.'
      ]
    },
    {
      step: '2',
      title: 'Delegasi & Agihan PIC',
      badgeClass: 'bg-emerald-600 text-white dark:bg-emerald-600',
      iconWrapClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
      borderAccentClass: 'hover:border-emerald-300/80 dark:hover:border-emerald-700',
      Icon: ClipboardList,
      points: [
        'Penugasan PIC secara tunggal atau pukal terus daripada Panel Delegasi.',
        'Skop peranan: TPPD (carian global), Ketua Sektor/Unit (skop sektor), Pentadbir (global).',
        'Tanda Pukal (Nama Asal) dan auto-pilih PIC asal khas untuk SUPER ADMIN.',
        'E-mel pengesahan delegasi kendiri dihantar apabila mengagih kepada diri sendiri.'
      ]
    },
    {
      step: '3',
      title: 'Semakan & Analisis',
      badgeClass: 'bg-sky-700 text-white dark:bg-sky-600',
      iconWrapClass: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
      borderAccentClass: 'hover:border-sky-300/80 dark:hover:border-sky-700',
      Icon: BarChart3,
      points: [
        '4 kad KPI: Jumlah, Hari Ini, Menunggu (pecahan TPPD/KS/KU) & Sektor Teraktif.',
        'Penapis berangkai status, sektor, unit, bulan, tarikh & julat tarikh.',
        'Carta pecahan rekod mengikut sektor dan eksport laporan CSV pantas.',
        'Sunting rekod & ganti fail dokumen (fail lama dikekalkan sebagai audit trail).'
      ]
    },
    {
      step: '4',
      title: 'Kalendar & RSVP',
      badgeClass: 'bg-amber-600 text-white dark:bg-amber-600',
      iconWrapClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
      borderAccentClass: 'hover:border-amber-300/80 dark:hover:border-amber-700',
      Icon: CalendarDays,
      points: [
        '2 tab paparan: Kalendar Rasmi (Google Calendar) & Grid Rekod Dalaman bulanan.',
        'Mengikut zon masa rasmi Asia/Kuala_Lumpur untuk semua rekod dan jadual.',
        'Jemputan e-mel RSVP & acara kalendar dijana automatik semasa pendaftaran.',
        'Penapis sektor dan lencana status penyegerakan pada paparan bulanan.'
      ]
    }
  ];

  const accessMatrix = [
    {
      role: 'Awam',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
      semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
      daftar: 'Tiada akses',
      delegasi: 'Tiada akses',
      pentadbir: 'Tiada akses'
    },
    {
      role: 'Perakam',
      badgeClass: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-800',
      semakan: 'Akses penuh + eksport CSV & kalendar',
      daftar: 'Daftar surat baharu; edit, ganti fail & padam memo di Analisis',
      delegasi: 'Tiada akses',
      pentadbir: 'Tiada akses'
    },
    {
      role: 'TPPD',
      badgeClass: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/70 dark:text-teal-200 dark:border-teal-800',
      semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
      daftar: 'Tiada akses',
      delegasi: 'Surat unit TPPD berkaitan; carian & agihan PIC rentas sektor (global)',
      pentadbir: 'Tiada akses'
    },
    {
      role: 'Ketua Sektor / Ketua Unit',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800',
      semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
      daftar: 'Tiada akses',
      delegasi: 'Surat & pemilihan PIC terhad kepada sektor/unit seliaan sendiri',
      pentadbir: 'Tiada akses'
    },
    {
      role: 'Admin',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800',
      semakan: 'Akses penuh + eksport CSV & kalendar',
      daftar: 'Daftar surat; edit, ganti fail & padam memo di Analisis',
      delegasi: 'Skop global (tunggal/pukal merentas semua sektor)',
      pentadbir: 'Urus memo, segerak/padam kalendar pukal, pegawai, audit Tajuk & Kamus Khas'
    },
    {
      role: 'Super Admin',
      badgeClass: 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/70 dark:text-purple-200 dark:border-purple-800',
      semakan: 'Akses penuh + eksport CSV & kalendar',
      daftar: 'Daftar surat (ejaan Pengirim); edit, ganti fail & padam memo',
      delegasi: 'Skop global + Tanda Pukal (Nama Asal) & auto-pilih PIC asal',
      pentadbir: 'Semua fungsi Admin + audit Pengirim, urus akses & sandaran JSON 1-ke-1'
    }
  ];

  const featureCards = [
    {
      title: 'Audit Linguistik BM/EN & Kamus Khas',
      description: 'Semakan ejaan masa nyata dwibahasa, autolengkap, pengecualian nama pegawai/akronim, imbasan pukal, serta Kamus Khas berpusat merentas pengguna.',
      iconWrapClass: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
      Icon: Sparkles
    },
    {
      title: 'Supabase Realtime & Cache IndexedDB',
      description: 'Kemas kini rekod dan kamus berlaku secara masa nyata dengan cache tempatan IndexedDB (TTL 30 minit, mod SWR & sandaran memori) untuk paparan pantas.',
      iconWrapClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
      Icon: Database
    },
    {
      title: 'Mod Cerah/Gelap & PWA Boleh Pasang',
      description: 'Reka letak mod cerah berlapis 60-30-10 dengan suis mod gelap manual serta sokongan Progressive Web App (PWA) boleh dipasang pada mudah alih dan desktop.',
      iconWrapClass: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
      Icon: RefreshCw
    },
    {
      title: 'Sesi sessionStorage Terkawal',
      description: 'Sesi staf disimpan sementara dalam sessionStorage dengan pengesahan semula pelayan dan diasingkan daripada storan legasi bagi mengurangkan risiko pendedahan.',
      iconWrapClass: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300',
      Icon: Lock
    },
    {
      title: 'Skrin Penyelenggaraan Automatik',
      description: 'Apabila internet atau sambungan pangkalan data Supabase terputus, skrin penyelenggaraan aktif secara automatik dan mengunci operasi tulis sehingga pulih.',
      iconWrapClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
      Icon: WifiOff
    },
    {
      title: 'Pematuhan CSP & Integriti Web',
      description: 'Polisi Content Security Policy (CSP) ketat tanpa inline script atau style, validasi pautan dokumen selamat, serta konfigurasi awam dimuat melalui /api/config.',
      iconWrapClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
      Icon: ShieldCheck
    }
  ];

  const faqItems = [
    {
      question: 'Mengapa Langkah 2 dan Langkah 3 pada Daftar Surat terkunci?',
      answer: 'Langkah 2 (pilihan penerima) dan Langkah 3 (butiran surat) dikunci sehingga salinan dokumen berjaya dimuat naik ke Google Drive pada Langkah 1. Ini memastikan setiap rekod mempunyai pautan dokumen sah dan membolehkan sistem menjana Masa Mula Tindakan secara automatik.'
    },
    {
      question: 'Apakah maksud status "Menunggu Pengurusan"?',
      answer: 'Status ini menandakan surat ditujukan kepada barisan pengurusan (TPPD, Ketua Sektor, atau Ketua Unit) dan belum diagihkan kepada PIC pelaksana. Status bertukar kepada Selesai Diagih sebaik pengurusan menetapkan PIC dalam Panel Delegasi.'
    },
    {
      question: 'Apa yang berlaku apabila fail dokumen diganti di Analisis?',
      answer: 'Fail baharu dimuat naik ke Google Drive dan dikemaskini pada rekod semasa simpanan, manakala fail lama dikekalkan sebagai audit trail. Sistem menghantar e-mel makluman [KEMASKINI] kepada penerima sedia ada dan menyelaraskan deskripsi acara kalendar tanpa mencipta acara kalendar baharu.'
    },
    {
      question: 'Mengapa skrin luar talian atau penyelenggaraan dipaparkan?',
      answer: 'Memo@AG memerlukan sambungan langsung ke pangkalan data Supabase bagi menjamin ketepatan rekod. Jika rangkaian terputus atau pelayan sedang diselenggara, semua operasi tulis dan log masuk dikunci sementara. Klik Semak Semula Sambungan apabila talian kembali pulih.'
    }
  ];

  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
            Maklumat Sistem
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
            Tentang Memo@AG
          </h1>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 transition-colors duration-150 active:scale-[0.98] motion-reduce:active:scale-100 motion-reduce:transition-none cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Kembali ke Menu</span>
        </button>
      </div>

      <article className="bg-gradient-to-br from-teal-50/70 via-slate-50 to-white dark:from-slate-800/85 dark:via-slate-800/60 dark:to-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-2xl p-5 sm:p-6 space-y-3 shadow-xs">
        <h2 className="text-sm font-extrabold uppercase tracking-wider text-teal-800 dark:text-teal-300">
          Objektif &amp; Latar Belakang
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Memo@AG ialah aplikasi web tunggal (Single Page Application, SPA) yang dibangunkan bagi memperkemas pendaftaran, agihan, pemantauan, dan semakan surat serta memo rasmi rentas sektor di Pejabat Pendidikan Daerah (PPD) Alor Gajah.
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Sistem ini menggabungkan pangkalan data berpusat Supabase dengan automasi Google Workspace melalui Google Apps Script (Google Drive untuk simpanan salinan dokumen, Google Calendar untuk penjadualan tindakan, serta e-mel jemputan RSVP dan notifikasi delegasi/kemaskini) berserta enjin ejaan dwibahasa (BM &amp; EN).
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1 tabular-nums">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 shadow-xs">
            Supabase PostgreSQL &amp; Realtime
          </span>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shadow-xs">
            Google Workspace (Drive, Calendar &amp; RSVP)
          </span>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-xs">
            Enjin Ejaan Dwibahasa BM &amp; EN
          </span>
        </div>
      </article>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Aliran Kerja 4 Teras Operasi
          </h2>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            4 Modul Utama
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {workflowCards.map((card) => {
            const Icon = card.Icon;
            return (
              <article
                key={card.step}
                className={`min-w-0 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-xs hover:shadow-md transition-shadow duration-150 motion-reduce:transition-none flex flex-col gap-3 ${card.borderAccentClass}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`w-8 h-8 rounded-full text-sm font-extrabold flex items-center justify-center shrink-0 tabular-nums ${card.badgeClass}`}
                  >
                    {card.step}
                  </span>
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.iconWrapClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <h3 className="text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug">
                  {card.title}
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed tabular-nums">
                  {card.points.map((point) => (
                    <li key={point} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-teal-600 dark:bg-teal-400 mt-1.5 shrink-0"
                      />
                      <span className="min-w-0">{point}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100 inline-flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700 dark:text-teal-300 shrink-0" aria-hidden="true" />
            <span>Matriks Tahap Akses Pengguna</span>
          </h2>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            6 Peranan Sistem
          </span>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="p-3 w-48">Peranan</th>
                <th className="p-3">Semakan, Analisis &amp; Kalendar</th>
                <th className="p-3">Daftar &amp; Urus Rekod Memo</th>
                <th className="p-3">Delegasi &amp; Agihan PIC</th>
                <th className="p-3">Pentadbir, Ejaan &amp; Sandaran</th>
              </tr>
            </thead>
            <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800">
              {accessMatrix.map((row) => (
                <tr
                  key={row.role}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors duration-150 motion-reduce:transition-none align-top"
                >
                  <td className="p-3">
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${row.badgeClass}`}
                    >
                      {row.role}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {row.semakan}
                  </td>
                  <td className="p-3 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {row.daftar}
                  </td>
                  <td className="p-3 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {row.delegasi}
                  </td>
                  <td className="p-3 text-slate-600 dark:text-slate-300 leading-relaxed tabular-nums">
                    {row.pentadbir}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
          Ciri Pintar, Ketahanan &amp; Keselamatan
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {featureCards.map((item) => {
            const Icon = item.Icon;
            return (
              <article
                key={item.title}
                className="min-w-0 bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl p-4 sm:p-5 space-y-2 shadow-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.iconWrapClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <h3 className="text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug">
                    {item.title}
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed tabular-nums">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700 rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Soalan Lazim Ringkas
          </h2>
          <div className="space-y-2.5">
            {faqItems.map((item) => (
              <details
                key={item.question}
                className="group rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 shadow-xs overflow-hidden"
              >
                <summary className="min-h-[44px] px-4 py-3 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center justify-between gap-3 cursor-pointer list-none hover:bg-teal-50/60 dark:hover:bg-slate-800/80 transition-colors duration-150 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{item.question}</span>
                  <ChevronRight
                    className="w-4 h-4 text-teal-700 dark:text-teal-300 shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed tabular-nums">
                  {item.answer}
                </div>
              </details>
            ))}
          </div>
        </section>

        <article className="lg:col-span-5 bg-gradient-to-br from-teal-50/80 via-white to-slate-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-900 border border-teal-200/80 dark:border-slate-700 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-teal-700 text-white dark:bg-teal-600 flex items-center justify-center shrink-0 shadow-xs">
                <HelpCircle className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                  Bantuan Sistem
                </p>
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                  Sokongan &amp; Bantuan Teknikal
                </h2>
              </div>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Sebarang isu teknikal, pelarasan akaun staf, pengemaskinian direktori pegawai, atau penyegerakan kalendar boleh dirujuk terus kepada pasukan penyelenggaraan sistem.
            </p>
          </div>
          <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 p-4 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Unit Penyelenggaraan
            </p>
            <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 mt-1">
              Sektor Pengurusan (USTP) PPD Alor Gajah
            </p>
          </div>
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

  const [adminSection, setAdminSection] = useState('MEMO');
  const [calendarRefreshKey, setCalendarRefreshKey] = useState(0);
  const [spellcheckIssueCount, setSpellcheckIssueCount] = useState(0);
  const [spellDictVersion, setSpellDictVersion] = useState(0);

  const [loginOpen, setLoginOpen] = useState(false);
  const [loginInfoMessage, setLoginInfoMessage] = useState('');
  const [pendingDelegasiRedirect, setPendingDelegasiRedirect] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const mountedRef = useRef(true);
  const sessionRef = useRef(null);
  const fetchSeqRef = useRef(0);
  const spellScanSeqRef = useRef(0);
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

  const handleCalendarChanged = useCallback(() => {
    if (!mountedRef.current) return;
    setCalendarRefreshKey((prev) => prev + 1);
  }, []);

  const handleSpellcheckCountChange = useCallback((counts) => {
    if (!mountedRef.current) return;
    setSpellcheckIssueCount(Number(counts?.total) || 0);
  }, []);

  const handlePatchMemos = useCallback((rows) => {
    const incomingList = (Array.isArray(rows) ? rows : [rows]).filter(
      (item) => item && item.id !== undefined && item.id !== null
    );
    if (incomingList.length === 0 || !mountedRef.current) {
      return;
    }
    setMemos((prev) => applyLocalRowPatch(prev, incomingList, 'created_at', false));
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
        'created_at',
        false,
        (data) => {
          if (!mountedRef.current || seq !== fetchSeqRef.current) {
            return;
          }
          if (Array.isArray(data)) {
            setMemos((prev) => (areRowListsEqual(prev, data) ? prev : data));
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
            setPegawaiList((prev) => (areRowListsEqual(prev, data) ? prev : data));
          }
        }
      );

      const adminTask = (async () => {
        if (
          !isSystemAdminUser(activeSess) ||
          typeof client.rpc !== 'function'
        ) {
          if (mountedRef.current && seq === fetchSeqRef.current) {
            setAdmins((prev) => (prev.length === 0 ? prev : []));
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
          const cleanCachedAdmins = cachedAdmins.map(sanitizeAdminRow);
          setAdmins((prev) =>
            areRowListsEqual(prev, cleanCachedAdmins) ? prev : cleanCachedAdmins
          );
        }

        const adminRes = await client.rpc('get_admin_list');
        if (!mountedRef.current || seq !== fetchSeqRef.current) {
          return;
        }

        if (!adminRes.error && Array.isArray(adminRes.data)) {
          const cleanAdmins = adminRes.data.map(sanitizeAdminRow);
          setAdmins((prev) => (areRowListsEqual(prev, cleanAdmins) ? prev : cleanAdmins));
          CacheService.setAll('memo_admin', cleanAdmins).catch(() => {});
        } else if (String(adminRes.error?.code || '') === '42501') {
          setAdmins((prev) => (prev.length === 0 ? prev : []));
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
      spellScanSeqRef.current += 1;
      clearPendingRealtimeRefresh();
      setSession(null);
      setAdmins([]);
      setAdminSection('MEMO');
      setSpellcheckIssueCount(0);
      setActiveTab('utama');
      CacheService.clearStore('memo_admin').catch(() => {});
      stopSpellcheckRealtime();
      showInfo('Sesi staf telah tamat. Sila log masuk semula.');
    });

    const unsubRealtime = RealtimeService.subscribe((eventDetail) => {
      if (!mountedRef.current || !eventDetail) return;
      const { table, eventType, payload } = eventDetail;
      if (!table || !eventType || !payload) {
        scheduleDatasetsRefresh(450);
        return;
      }

      if (table === 'memo_admin' && !isSystemAdminUser(sessionRef.current)) {
        return;
      }

      if (eventType === 'INSERT' || eventType === 'UPDATE') {
        const newRecord = payload.new;
        if (!newRecord || newRecord.id === undefined || newRecord.id === null) {
          scheduleDatasetsRefresh(450);
          return;
        }
        if (table === 'memo_rekod') {
          setMemos((prev) =>
            applyLocalRowPatch(prev, newRecord, 'created_at', false)
          );
          return;
        }
        if (table === 'memo_pegawai') {
          setPegawaiList((prev) =>
            applyLocalRowPatch(prev, newRecord, 'nama', true)
          );
          return;
        }
        if (table === 'memo_admin') {
          setAdmins((prev) =>
            applyLocalRowPatch(prev, newRecord, 'id', true, sanitizeAdminRow)
          );
          return;
        }
      } else if (eventType === 'DELETE') {
        const targetId =
          payload.old && payload.old.id !== undefined
            ? payload.old.id
            : payload.id ?? null;
        if (targetId === null || targetId === undefined) {
          scheduleDatasetsRefresh(450);
          return;
        }
        if (table === 'memo_rekod') {
          setMemos((prev) => removeLocalRowById(prev, targetId));
          return;
        }
        if (table === 'memo_pegawai') {
          setPegawaiList((prev) => removeLocalRowById(prev, targetId));
          return;
        }
        if (table === 'memo_admin') {
          setAdmins((prev) => removeLocalRowById(prev, targetId));
          return;
        }
      }

      scheduleDatasetsRefresh(450);
    });

    const unsubSync = RealtimeService.subscribeSync(() => {
      if (!mountedRef.current) return;
      scheduleDatasetsRefresh(300);
    });

    return () => {
      cancelled = true;
      spellScanSeqRef.current += 1;
      clearPendingRealtimeRefresh();
      unsubDb();
      unsubSession();
      unsubRealtime();
      unsubSync();
      RealtimeService.stop();
      stopSpellcheckRealtime();
    };
  }, [clearPendingRealtimeRefresh, loadAllDatasets, scheduleDatasetsRefresh, showInfo]);

  useEffect(() => {
    syncSpellcheckOfficerNames(pegawaiList);
  }, [pegawaiList]);

  useEffect(() => {
    if (!isSystemAdminUser(session)) {
      return undefined;
    }
    const unsubscribe = subscribeSpellcheckUpdates((detail) => {
      if (mountedRef.current && detail?.engineChanged !== false) {
        setSpellDictVersion((prev) => prev + 1);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [session]);

  useEffect(() => {
    if (
      !isSystemAdminUser(session) ||
      !dbState.connected ||
      !isDbConnected() ||
      activeTab === 'admin'
    ) {
      return undefined;
    }

    spellScanSeqRef.current += 1;
    const seq = spellScanSeqRef.current;
    const includeDari = isSuperAdminUser(session);

    const timerId = window.setTimeout(async () => {
      try {
        await ensureSpellcheckReady({
          forceReload: false,
          withRealtime: true,
          session
        });
        if (!mountedRef.current || spellScanSeqRef.current !== seq) {
          return;
        }
        const scanRes = await scanMemosForSpelling(memos, {
          includeDari,
          shouldCancel: () => !mountedRef.current || spellScanSeqRef.current !== seq
        });
        if (!scanRes || !mountedRef.current || spellScanSeqRef.current !== seq) {
          return;
        }
        const tajukCount = Array.isArray(scanRes.tajuk) ? scanRes.tajuk.length : 0;
        const dariCount =
          includeDari && Array.isArray(scanRes.dari) ? scanRes.dari.length : 0;
        setSpellcheckIssueCount(tajukCount + dariCount);
      } catch {
        return;
      }
    }, 300);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [session, dbState.connected, memos, activeTab, spellDictVersion]);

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
    if (!dbState.connected) {
      return;
    }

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

    if (tabName === 'ejaan') {
      setAdminSection('EJAAN');
      setActiveTab('admin');
      return;
    }

    if (tabName === 'admin') {
      setAdminSection('MEMO');
      setActiveTab('admin');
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
    if (targetTab === 'admin') {
      setAdminSection('MEMO');
    }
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
    spellScanSeqRef.current += 1;
    clearPendingRealtimeRefresh();
    stopSpellcheckRealtime();
    await logoutStaff();
    await CacheService.clearStore('memo_admin').catch(() => {});
    if (!mountedRef.current) return;
    setSession(null);
    setAdmins([]);
    setAdminSection('MEMO');
    setSpellcheckIssueCount(0);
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

  const pendingDelegationCount = useMemo(() => {
    if (!session || !canAccessTab('tppd', session)) {
      return 0;
    }
    const list = Array.isArray(memos) ? memos.filter(Boolean) : [];
    if (isSystemAdminUser(session)) {
      return list.filter((m) => isPendingManagerMemo(m)).length;
    }
    const normalizedRole = normalizeRole(session?.role);
    const managerUnit = String(session?.managerUnit || '').trim();
    if (normalizedRole === 'TPPD') {
      const activeSessionEmail = normalizeEmail(session?.email);
      if (!managerUnit || !activeSessionEmail) {
        return 0;
      }
      return list.filter((m) => {
        if (!isPendingManagerMemo(m)) return false;
        const unitMatch = String(m.unit || '').trim() === managerUnit;
        const emailMatch = String(m.emel_penerima || '')
          .toLowerCase()
          .includes(activeSessionEmail);
        return unitMatch && emailMatch;
      }).length;
    }
    const managerSektor = String(session?.managerSektor || '').trim();
    if (!managerSektor || !managerUnit) {
      return 0;
    }
    return list.filter(
      (m) =>
        isPendingManagerMemo(m) &&
        String(m.sektor || '').trim() === managerSektor &&
        String(m.unit || '').trim() === managerUnit
    ).length;
  }, [memos, session]);

  const navItems = useMemo(() => {
    const items = [{ key: 'utama', label: 'Utama', icon: Home }];

    if (session && canAccessTab('daftar', session)) {
      items.push({ key: 'daftar', label: 'Daftar Surat', icon: FilePlus2 });
    }

    items.push(
      { key: 'analisis', label: 'Analisis', icon: BarChart3 },
      { key: 'kalendar', label: 'Kalendar', icon: CalendarDays }
    );

    if (session && canAccessTab('tppd', session)) {
      items.push({
        key: 'tppd',
        label: 'Delegasi',
        icon: ClipboardList,
        badge: pendingDelegationCount,
        badgeClass: 'bg-amber-700 text-white'
      });
    }
    if (session && canAccessTab('admin', session)) {
      items.push({ key: 'admin', label: 'Pentadbir', icon: ShieldCheck });
      items.push({
        key: 'ejaan',
        label: 'Semak Ejaan',
        icon: BookOpen,
        badge: spellcheckIssueCount
      });
    }

    items.push({ key: 'about', label: 'Tentang', icon: Info });
    return items;
  }, [session, pendingDelegationCount, spellcheckIssueCount]);

  const showSyncBar =
    dbState.initialized && dbState.connected && isLoadingData && memos.length === 0;

  return (
    <div className="min-h-dvh bg-canvas dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col">
      <header className="bg-gradient-to-r from-teal-50/50 via-white to-white dark:from-slate-900 dark:via-slate-900 dark:to-slate-900 border-b border-slate-200/80 dark:border-slate-800 sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={!dbState.connected}
            onClick={() => handleNavigate('utama')}
            className="min-h-[44px] text-left flex items-center gap-3 cursor-pointer disabled:cursor-default group shrink-0 min-w-0"
          >
            {logoError ? (
              <span
                role="img"
                aria-label="Fail logo PPD Alor Gajah gagal dimuat"
                title="Fail /assets/icoppdag.png gagal dimuat"
                className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-dashed border-amber-400 dark:border-amber-600 text-amber-800 dark:text-amber-200 flex items-center justify-center text-xs font-extrabold tracking-tight shrink-0"
              >
                AG
              </span>
            ) : (
              <span className="w-11 h-11 rounded-xl bg-white dark:bg-slate-100 border border-slate-200/80 dark:border-slate-600 shadow-xs flex items-center justify-center p-1 shrink-0">
                <img
                  src="/assets/icoppdag.png"
                  alt="Logo PPD Alor Gajah"
                  onError={() => setLogoError(true)}
                  className="w-full h-full object-contain rounded-md"
                />
              </span>
            )}
            <div className="min-w-0">
              <span className="block text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white group-hover:text-teal-700 dark:group-hover:text-teal-300 group-disabled:group-hover:text-slate-900 dark:group-disabled:group-hover:text-white transition-colors duration-150 leading-tight">
                Memo@AG
              </span>
              <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-snug max-w-[260px] sm:max-w-xs">
                Platform pengurusan memo dan surat rasmi rentas sektor.
              </span>
            </div>
          </button>

          {dbState.connected && (
            <nav
              aria-label="Navigasi utama"
              className="flex flex-wrap items-center gap-1.5 min-w-0"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.key === 'ejaan'
                    ? activeTab === 'admin' && adminSection === 'EJAAN'
                    : item.key === 'admin'
                      ? activeTab === 'admin' && adminSection !== 'EJAAN'
                      : activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-label={item.label}
                    title={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleNavigate(item.key)}
                    className={`min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer ${
                      isActive
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-teal-50 hover:text-teal-800 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-teal-200'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline">{item.label}</span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span
                        className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                          item.badgeClass || 'bg-red-600 text-white'
                        } ${isActive ? 'ring-1 ring-white/40' : ''}`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}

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

            {dbState.connected &&
              (session ? (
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
                  className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white shadow-xs inline-flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
                >
                  <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Log Masuk</span>
                </button>
              ))}
          </div>
        </div>
      </header>

      <main
        aria-busy={isLoadingData || undefined}
        className="flex-1 max-w-7xl w-full mx-auto bg-white dark:bg-slate-900 sm:my-6 sm:rounded-2xl border-y sm:border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden"
      >
        {showSyncBar && (
          <div
            role="status"
            aria-live="polite"
            className="bg-teal-50/80 dark:bg-teal-950/40 border-b border-teal-100 dark:border-teal-900 px-4 sm:px-6 py-2 flex items-center gap-2 text-xs font-semibold text-teal-800 dark:text-teal-300"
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
        ) : !dbState.connected ? (
          <DbMaintenanceScreen
            reason={dbState.reason}
            onRetry={handleRetryDb}
            isRetrying={isRetryingDb}
          />
        ) : activeTab === 'utama' ? (
          <HomePage
            session={session}
            onNavigate={handleNavigate}
            memoCount={memos.length}
            pegawaiCount={pegawaiList.length}
            pendingDelegationCount={pendingDelegationCount}
          />
        ) : activeTab === 'daftar' ? (
          <RegisterPage
            session={session}
            pegawaiList={pegawaiList}
            dbConnected={dbState.connected}
            onBack={() => setActiveTab('utama')}
            onRegistered={() => {
              handleCalendarChanged();
              loadAllDatasets(sessionRef.current);
            }}
          />
        ) : activeTab === 'analisis' ? (
          <AnalyticsPage
            session={session}
            memos={memos}
            pegawaiList={pegawaiList}
            dbConnected={dbState.connected}
            onBack={() => setActiveTab('utama')}
            onSelectMemo={handleSelectMemoFromView}
            onRefresh={() => loadAllDatasets(sessionRef.current)}
          />
        ) : activeTab === 'kalendar' ? (
          <CalendarPage
            memos={memos}
            refreshKey={calendarRefreshKey}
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
        ) : activeTab === 'admin' || activeTab === 'ejaan' ? (
          <AdminPage
            session={session}
            memos={memos}
            pegawaiList={pegawaiList}
            admins={admins}
            dbConnected={dbState.connected}
            activeSection={activeTab === 'ejaan' ? 'EJAAN' : adminSection}
            onSectionChange={(nextSec) => {
              setAdminSection(nextSec);
              setActiveTab('admin');
            }}
            onBack={() => setActiveTab('utama')}
            onRefresh={() => loadAllDatasets(sessionRef.current)}
            onPatchMemos={handlePatchMemos}
            onCalendarChanged={handleCalendarChanged}
            onSpellcheckCountChange={handleSpellcheckCountChange}
          />
        ) : activeTab === 'about' ? (
          <AboutView onBack={() => setActiveTab('utama')} />
        ) : (
          <HomePage
            session={session}
            onNavigate={handleNavigate}
            memoCount={memos.length}
            pegawaiCount={pegawaiList.length}
            pendingDelegationCount={pendingDelegationCount}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 py-4 text-center text-xs font-medium text-slate-500 dark:text-slate-400">
        Hakcipta terpelihara USTP © Pejabat Pendidikan Daerah Alor Gajah {new Date().getFullYear()}.
      </footer>

      <LoginModal
        open={loginOpen && dbState.connected}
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