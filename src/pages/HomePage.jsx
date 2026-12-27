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
  code = '',
  title,
  description,
  icon: Icon,
  featured = false,
  badgeText,
  badgeCount = 0,
  badgeCountLabel = '',
  spanClass = '',
  onClick
}) {
  const safeBadgeCount = Math.max(0, Number(badgeCount) || 0);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group text-left w-full h-full min-h-[44px] min-w-0 rounded-2xl p-5 sm:p-6 border shadow-xs hover:shadow-sm motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.99] cursor-pointer flex flex-col justify-between gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 dark:focus-visible:ring-teal-400 ${
        featured
          ? 'bg-slate-50 dark:bg-slate-800/50 border-teal-200 dark:border-teal-800/80 hover:border-teal-400 dark:hover:border-teal-500'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-teal-300 dark:hover:border-teal-700'
      } ${spanClass}`}
    >
      <div className="space-y-4 min-w-0">
        <div className="flex items-start justify-between gap-3 min-h-[48px] min-w-0">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 ${
              featured
                ? 'bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950 shadow-xs'
                : 'bg-teal-50 text-teal-700 border border-teal-200/80 dark:bg-teal-950/60 dark:text-teal-400 dark:border-teal-800/80'
            }`}
          >
            <Icon className="w-6 h-6" aria-hidden="true" />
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
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 whitespace-nowrap ${
                    featured
                      ? 'bg-white dark:bg-slate-900'
                      : 'bg-slate-50 dark:bg-slate-800/80'
                  }`}
                >
                  {badgeText}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1.5 min-w-0">
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 tracking-tight group-hover:text-teal-700 dark:group-hover:text-teal-400 motion-safe:transition-colors motion-safe:duration-150 leading-snug break-words">
            {title}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words">
            {description}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200/80 dark:border-slate-800 min-w-0">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-700 dark:text-teal-400">
          <span>Buka Modul</span>
          <ArrowRight
            className="w-4 h-4 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-1"
            aria-hidden="true"
          />
        </span>
        {code && (
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            MODUL {code}
          </span>
        )}
      </div>
    </button>
  );
}

function resolveBentoSpan(totalCards, index) {
  if (totalCards === 2) {
    return 'md:col-span-6';
  }
  if (totalCards === 3) {
    return index === 0
      ? 'md:col-span-2 lg:col-span-7 lg:row-span-2'
      : 'md:col-span-1 lg:col-span-5';
  }
  if (totalCards === 4) {
    if (index === 0) return 'md:col-span-1 lg:col-span-7';
    if (index === 1) return 'md:col-span-1 lg:col-span-5';
    return 'md:col-span-1 lg:col-span-6';
  }
  if (totalCards === 5) {
    if (index === 0) return 'md:col-span-2 lg:col-span-7';
    if (index === 1) return 'md:col-span-1 lg:col-span-5';
    return 'md:col-span-1 lg:col-span-4';
  }
  return 'md:col-span-1 lg:col-span-4';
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
  const canAccessDelegation = Boolean(hasStaffSession && canAccessTab('tppd', session));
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
        badgeText: 'Analitik',
        onClick: () => handleSelectTab('analisis')
      },
      {
        key: 'kalendar',
        title: 'Kalendar Pengesahan',
        description:
          'Lihat jadual tarikh terima surat, acara kalendar berkaitan, dan status maklum balas penerimaan.',
        icon: CalendarDays,
        badgeText: 'Jadual',
        onClick: () => handleSelectTab('kalendar')
      }
    );
  } else {
    if (canAccessTab('admin', session)) {
      cards.push({
        key: 'admin',
        title: 'Konsol Pentadbir Sistem',
        description:
          'Urus rekod memo, direktori pegawai, akses pengguna, kamus khas, serta sandaran & pemulihan JSON.',
        icon: ShieldCheck,
        badgeText: session.role,
        onClick: () => handleSelectTab('admin')
      });
    }

    if (canAccessTab('tppd', session)) {
      cards.push({
        key: 'tppd',
        title: 'Panel Delegasi & Pengurusan',
        description:
          'Tugaskan PIC secara tunggal atau pukal, pantau memo belum diagih, dan hantar notifikasi e-mel delegasi.',
        icon: Users,
        badgeText: isManager ? session.role : 'Delegasi',
        badgeCount: safePendingDelegationCount,
        badgeCountLabel: 'belum diagih',
        onClick: () => handleSelectTab('tppd')
      });
    }

    if (canAccessTab('daftar', session)) {
      cards.push({
        key: 'daftar',
        title: 'Daftar Surat / Memo',
        description:
          'Daftarkan surat baharu dengan semakan ejaan dwibahasa automatik dan agihan penerima rentas sektor.',
        icon: FilePlus2,
        badgeText: isPerakam ? 'Mod Perakam' : 'Operasi',
        onClick: () => handleSelectTab('daftar')
      });
    }

    cards.push(
      {
        key: 'analisis',
        title: 'Semakan & Analisis',
        description:
          'Lihat statistik agihan memo, carian rujukan pantas, dan pecahan rekod mengikut sektor.',
        icon: BarChart3,
        badgeText: 'Analitik',
        onClick: () => handleSelectTab('analisis')
      },
      {
        key: 'kalendar',
        title: 'Kalendar Pengesahan',
        description:
          'Semak garis masa penerimaan memo dan acara kalendar yang telah dijadualkan.',
        icon: CalendarDays,
        badgeText: 'Jadual',
        onClick: () => handleSelectTab('kalendar')
      }
    );
  }

  const gridClass =
    cards.length === 2
      ? 'grid grid-cols-1 md:grid-cols-12 auto-rows-fr gap-4'
      : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 auto-rows-fr gap-4';

  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl p-5 shadow-xs">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              Menu Utama Memo@AG
            </p>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md font-mono text-[10px] font-bold bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 uppercase">
              {hasStaffSession ? session.role : 'AWAM'}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight break-words">
            {hasStaffSession ? (
              <>
                Sesi Aktif:{' '}
                <span className="font-mono text-base sm:text-xl font-bold break-all">
                  {session.email}
                </span>
              </>
            ) : (
              'Portal Pengurusan & Edaran Memo Rasmi'
            )}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {hasStaffSession
              ? `Peranan: ${session.role}${session.managerSektor ? ` • ${session.managerSektor}` : ''}`
              : 'Pilih modul di bawah untuk menyemak analisis atau melihat kalendar.'}
          </p>
        </div>

        <ul
          aria-label="Ringkasan statistik sistem"
          className="flex items-stretch gap-2.5 overflow-x-auto scrollbar-none snap-x snap-mandatory lg:overflow-visible shrink-0"
        >
          <li className="snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 tabular-nums">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
              Rekod Memo
            </span>
            <span className="font-extrabold text-slate-900 dark:text-slate-100 text-lg leading-tight mt-0.5 block">
              {Number(memoCount) || 0}
            </span>
          </li>
          {canAccessDelegation && (
            <li
              className={`snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl border tabular-nums ${
                safePendingDelegationCount > 0
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase tracking-wider block ${
                  safePendingDelegationCount > 0
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Belum Diagih
              </span>
              <span
                className={`font-extrabold text-lg leading-tight mt-0.5 block ${
                  safePendingDelegationCount > 0
                    ? 'text-amber-900 dark:text-amber-100'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {safePendingDelegationCount}
              </span>
            </li>
          )}
          {isAdmin && (
            <li className="snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 tabular-nums">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                Pegawai
              </span>
              <span className="font-extrabold text-slate-900 dark:text-slate-100 text-lg leading-tight mt-0.5 block">
                {Number(pegawaiCount) || 0}
              </span>
            </li>
          )}
        </ul>
      </div>

      <div className={gridClass}>
        {cards.map((card, idx) => (
          <MenuCard
            key={card.key}
            code={String(idx + 1).padStart(2, '0')}
            title={card.title}
            description={card.description}
            icon={card.icon}
            featured={hasStaffSession && idx === 0}
            badgeText={card.badgeText}
            badgeCount={card.badgeCount}
            badgeCountLabel={card.badgeCountLabel}
            spanClass={resolveBentoSpan(cards.length, idx)}
            onClick={card.onClick}
          />
        ))}
      </div>
    </section>
  );
}

export default HomePage;