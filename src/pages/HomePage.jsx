import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  FilePlus2,
  ShieldCheck,
  Users
} from 'lucide-react';
import {
  canAccessTab,
  isManagerUser,
  isPerakamUser,
  isSystemAdminUser
} from '../lib/auth.js';

function MenuCard({
  title,
  description,
  icon: Icon,
  accentClass,
  iconWrapClass,
  badgeText,
  onClick
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group text-left w-full bg-white dark:bg-slate-900 rounded-2xl p-6 sm:p-7 border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-lg transition-all cursor-pointer flex flex-col justify-between gap-5 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${accentClass}`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 motion-reduce:group-hover:scale-100 ${iconWrapClass}`}
          >
            <Icon className="w-7 h-7" aria-hidden="true" />
          </div>
          {badgeText && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {badgeText}
            </span>
          )}
        </div>
        <div>
          <h2 className="text-lg font-extrabold text-slate-800 dark:text-slate-100 tracking-tight group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
            {title}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 pt-2 border-t border-slate-100 dark:border-slate-800">
        <span>Buka Modul</span>
        <ArrowRight
          className="w-4 h-4 transition-transform group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0"
          aria-hidden="true"
        />
      </div>
    </button>
  );
}

export function HomePage({
  session = null,
  onNavigate,
  onOpenLogin,
  onLogout,
  memoCount = 0,
  pegawaiCount = 0
}) {
  const isAdmin = isSystemAdminUser(session);
  const isManager = isManagerUser(session);
  const isPerakam = isPerakamUser(session);
  const hasStaffSession = Boolean(session?.email && session?.role);

  const handleSelectTab = (tabName) => {
    if (typeof onNavigate === 'function') {
      onNavigate(tabName);
    }
  };

  const cards = [];

  if (!hasStaffSession) {
    cards.push(
      {
        key: 'daftar',
        title: 'Daftar Surat / Memo',
        description:
          'Pendaftaran surat rasmi baharu, muat naik salinan PDF/imej ke Google Drive, dan semakan ejaan BM/EN masa nyata.',
        icon: FilePlus2,
        accentClass: 'hover:border-indigo-300 dark:hover:border-indigo-700',
        iconWrapClass:
          'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-400',
        badgeText: 'Pendaftaran',
        onClick: () => handleSelectTab('daftar')
      },
      {
        key: 'analisis',
        title: 'Semakan & Analisis',
        description:
          'Semak status rekod memo, tapis mengikut sektor/unit, dan pantau ringkasan agihan tugasan secara langsung.',
        icon: BarChart3,
        accentClass: 'hover:border-emerald-300 dark:hover:border-emerald-700',
        iconWrapClass:
          'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400',
        badgeText: 'Analitik',
        onClick: () => handleSelectTab('analisis')
      },
      {
        key: 'kalendar',
        title: 'Kalendar Pengesahan',
        description:
          'Lihat jadual tarikh terima surat, acara kalendar berkaitan, dan status maklum balas penerimaan.',
        icon: CalendarDays,
        accentClass: 'hover:border-amber-300 dark:hover:border-amber-700',
        iconWrapClass:
          'bg-amber-50 text-amber-600 dark:bg-amber-950/70 dark:text-amber-400',
        badgeText: 'Jadual',
        onClick: () => handleSelectTab('kalendar')
      }
    );
  } else {
    if (canAccessTab('daftar', session)) {
      cards.push({
        key: 'daftar',
        title: 'Daftar Surat / Memo',
        description:
          'Daftarkan surat baharu dengan semakan ejaan automatik dan agihan penerima rentas sektor.',
        icon: FilePlus2,
        accentClass: 'hover:border-indigo-300 dark:hover:border-indigo-700',
        iconWrapClass:
          'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/70 dark:text-indigo-400',
        badgeText: isPerakam ? 'Mod Perakam' : 'Operasi',
        onClick: () => handleSelectTab('daftar')
      });
    }

    if (canAccessTab('tppd', session)) {
      cards.push({
        key: 'tppd',
        title: 'Panel Delegasi & Pengurusan',
        description:
          'Tugaskan PIC secara tunggal atau pukal, pantau memo belum diagih, dan hantar notifikasi e-mel delegasi.',
        icon: Users,
        accentClass: 'hover:border-emerald-300 dark:hover:border-emerald-700',
        iconWrapClass:
          'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400',
        badgeText: isManager ? session.role : 'Delegasi',
        onClick: () => handleSelectTab('tppd')
      });
    }

    if (canAccessTab('admin', session)) {
      cards.push({
        key: 'admin',
        title: 'Konsol Pentadbir Sistem',
        description:
          'Urus rekod memo, direktori pegawai, akses pengguna, kamus khas, serta sandaran & pemulihan JSON.',
        icon: ShieldCheck,
        accentClass: 'hover:border-purple-300 dark:hover:border-purple-700',
        iconWrapClass:
          'bg-purple-50 text-purple-600 dark:bg-purple-950/70 dark:text-purple-400',
        badgeText: session.role,
        onClick: () => handleSelectTab('admin')
      });
    }

    cards.push(
      {
        key: 'analisis',
        title: 'Semakan & Analisis',
        description:
          'Lihat statistik agihan memo, carian rujukan pantas, dan pecahan rekod mengikut sektor.',
        icon: BarChart3,
        accentClass: 'hover:border-sky-300 dark:hover:border-sky-700',
        iconWrapClass:
          'bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400',
        badgeText: 'Analitik',
        onClick: () => handleSelectTab('analisis')
      },
      {
        key: 'kalendar',
        title: 'Kalendar Pengesahan',
        description:
          'Semak garis masa penerimaan memo dan acara kalendar yang telah dijadualkan.',
        icon: CalendarDays,
        accentClass: 'hover:border-amber-300 dark:hover:border-amber-700',
        iconWrapClass:
          'bg-amber-50 text-amber-600 dark:bg-amber-950/70 dark:text-amber-400',
        badgeText: 'Jadual',
        onClick: () => handleSelectTab('kalendar')
      }
    );
  }

  return (
    <section className="p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Menu Utama Memo@AG
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight mt-0.5">
            {hasStaffSession
              ? `Sesi Aktif: ${session.email}`
              : 'Portal Pengurusan & Edaran Memo Rasmi'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            {hasStaffSession
              ? `Peranan: ${session.role}${session.managerSektor ? ` • ${session.managerSektor}` : ''}`
              : 'Pilih modul di bawah untuk mendaftar surat, menyemak analisis, atau melihat kalendar.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs tabular-nums">
            <span className="text-slate-500 dark:text-slate-400 block">Rekod Memo</span>
            <span className="font-extrabold text-slate-800 dark:text-slate-100 text-sm">
              {Number(memoCount) || 0}
            </span>
          </div>
          {isAdmin && (
            <div className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs tabular-nums">
              <span className="text-slate-500 dark:text-slate-400 block">Pegawai</span>
              <span className="font-extrabold text-slate-800 dark:text-slate-100 text-sm">
                {Number(pegawaiCount) || 0}
              </span>
            </div>
          )}
          {hasStaffSession ? (
            typeof onLogout === 'function' && (
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-950 dark:text-red-300 border border-red-200 dark:border-red-800 transition-colors cursor-pointer"
              >
                Log Keluar
              </button>
            )
          ) : (
            typeof onOpenLogin === 'function' && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                Log Masuk Staf
              </button>
            )
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {cards.map((card) => (
          <MenuCard
            key={card.key}
            title={card.title}
            description={card.description}
            icon={card.icon}
            accentClass={card.accentClass}
            iconWrapClass={card.iconWrapClass}
            badgeText={card.badgeText}
            onClick={card.onClick}
          />
        ))}
      </div>
    </section>
  );
}

export default HomePage;