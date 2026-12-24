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
  badgeCount = 0,
  badgeCountLabel = '',
  onClick
}) {
  const safeBadgeCount = Math.max(0, Number(badgeCount) || 0);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group text-left w-full bg-white dark:bg-slate-900 rounded-2xl p-6 sm:p-7 border border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-lg transition-all duration-150 cursor-pointer flex flex-col justify-between gap-5 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 ${accentClass}`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 motion-reduce:group-hover:scale-100 ${iconWrapClass}`}
          >
            <Icon className="w-7 h-7" aria-hidden="true" />
          </div>
          {(safeBadgeCount > 0 || badgeText) && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
              {safeBadgeCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[22px] h-6 px-2.5 rounded-full text-[11px] font-extrabold bg-amber-700 text-white tabular-nums whitespace-nowrap shrink-0">
                  {badgeCountLabel
                    ? `${safeBadgeCount} ${badgeCountLabel}`
                    : safeBadgeCount}
                </span>
              )}
              {badgeText && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                  {badgeText}
                </span>
              )}
            </div>
          )}
        </div>
        <div>
          <h2 className="text-lg font-extrabold text-slate-800 dark:text-slate-100 tracking-tight group-hover:text-teal-700 dark:group-hover:text-teal-300 transition-colors duration-150">
            {title}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
            {description}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 text-xs font-bold text-teal-700 dark:text-teal-300 pt-2 border-t border-slate-100 dark:border-slate-800">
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
  memoCount = 0,
  pegawaiCount = 0,
  pendingDelegationCount = 0
}) {
  const isAdmin = isSystemAdminUser(session);
  const isManager = isManagerUser(session);
  const isPerakam = isPerakamUser(session);
  const hasStaffSession = Boolean(session?.email && session?.role);
  const safePendingDelegationCount = Math.max(
    0,
    Number(pendingDelegationCount) || 0
  );

  const handleSelectTab = (tabName) => {
    if (typeof onNavigate === 'function') {
      onNavigate(tabName);
    }
  };

  const cards = [];

  if (!hasStaffSession) {
    cards.push(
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
    if (session && canAccessTab('daftar', session)) {
      cards.push({
        key: 'daftar',
        title: 'Daftar Surat / Memo',
        description:
          'Daftarkan surat baharu dengan semakan ejaan automatik dan agihan penerima rentas sektor.',
        icon: FilePlus2,
        accentClass: 'hover:border-teal-300 dark:hover:border-teal-700',
        iconWrapClass:
          'bg-teal-50 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300',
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
        badgeCount: safePendingDelegationCount,
        badgeCountLabel: 'belum diagih',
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-gradient-to-r from-teal-50/60 via-slate-50 to-white dark:from-slate-800/80 dark:via-slate-800/60 dark:to-slate-800/60 border border-slate-200/80 dark:border-slate-700 rounded-2xl p-5">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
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
              : 'Pilih modul di bawah untuk menyemak analisis atau melihat kalendar.'}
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
          
        </div>
      </div>

      <div
        className={`grid grid-cols-1 md:grid-cols-2 gap-5 ${cards.length === 2 ? '' : 'lg:grid-cols-3'}`}
      >
        {cards.map((card) => (
          <MenuCard
            key={card.key}
            title={card.title}
            description={card.description}
            icon={card.icon}
            accentClass={card.accentClass}
            iconWrapClass={card.iconWrapClass}
            badgeText={card.badgeText}
            badgeCount={card.badgeCount}
            badgeCountLabel={card.badgeCountLabel}
            onClick={card.onClick}
          />
        ))}
      </div>
    </section>
  );
}

export default HomePage;