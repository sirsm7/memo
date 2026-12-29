import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  FilePlus2,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  canAccessTab,
  isManagerUser,
  isPerakamUser,
  isSystemAdminUser,
} from "../lib/auth.js";

const CARD_TONES = Object.freeze({
  indigo: {
    card: "bg-card-tint-indigo border-accent-primary/30 hover:border-accent-primary",
    icon: "bg-accent-primary text-white dark:text-[#0B1730] shadow-xs",
    titleHover: "group-hover:text-accent-primary",
    action: "text-info-ink",
    divider: "border-accent-primary/20",
    badge: "bg-surface-elevated text-info-ink border-info/30",
  },
  amber: {
    card: "bg-card-tint-amber border-warning/35 hover:border-[#E5BC0E]",
    icon: "bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] shadow-xs",
    titleHover: "group-hover:text-warning-ink",
    action: "text-warning-ink",
    divider: "border-warning/25",
    badge: "bg-surface-elevated text-warning-ink border-warning/35",
  },
  emerald: {
    card: "bg-card-tint-emerald border-success/30 hover:border-success",
    icon: "bg-emerald-700 text-white dark:bg-emerald-400 dark:text-[#0B1730] shadow-xs",
    titleHover: "group-hover:text-success-ink",
    action: "text-success-ink",
    divider: "border-success/25",
    badge: "bg-surface-elevated text-success-ink border-success/30",
  },
  teal: {
    card: "bg-card-tint-teal border-info/30 hover:border-accent-primary",
    icon: "bg-hero-end text-white dark:bg-accent-primary dark:text-[#0B1730] shadow-xs",
    titleHover: "group-hover:text-accent-primary",
    action: "text-info-ink",
    divider: "border-info/20",
    badge: "bg-surface-elevated text-info-ink border-info/30",
  },
  elevated: {
    card: "bg-surface-elevated border-border-subtle hover:border-accent-primary",
    icon: "bg-info-soft text-info border border-info/25",
    titleHover: "group-hover:text-accent-primary",
    action: "text-info-ink",
    divider: "border-border-subtle",
    badge: "bg-surface text-ink-muted border-border-subtle",
  },
});

function MenuCard({
  code = "",
  title,
  description,
  icon: Icon,
  featured = false,
  tone = "elevated",
  badgeText,
  badgeCount = 0,
  badgeCountLabel = "",
  spanClass = "",
  onClick,
}) {
  const safeBadgeCount = Math.max(0, Number(badgeCount) || 0);
  const style = CARD_TONES[tone] || CARD_TONES.elevated;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group text-left w-full h-full min-h-[44px] min-w-0 rounded-2xl p-5 sm:p-6 border shadow-card-primary hover:shadow-card-accent motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.99] cursor-pointer flex flex-col justify-between gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated ${
        style.card
      } ${featured ? "border-l-4 border-l-accent-primary" : ""} ${spanClass}`}
    >
      <div className="space-y-4 min-w-0">
        <div className="flex items-start justify-between gap-3 min-h-[48px] min-w-0">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:scale-105 ${style.icon}`}
          >
            <Icon className="w-6 h-6" aria-hidden="true" />
          </div>
          {(safeBadgeCount > 0 || badgeText) && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
              {safeBadgeCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[22px] h-6 px-2.5 rounded-full text-[11px] font-extrabold bg-melaka-red text-white tabular-nums whitespace-nowrap shrink-0">
                  {badgeCountLabel
                    ? `${safeBadgeCount} ${badgeCountLabel}`
                    : safeBadgeCount}
                </span>
              )}
              {badgeText && (
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap ${style.badge}`}
                >
                  {badgeText}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1.5 min-w-0">
          <h2
            className={`font-display text-base sm:text-lg font-extrabold text-ink tracking-tight motion-safe:transition-colors motion-safe:duration-150 leading-snug break-words ${style.titleHover}`}
          >
            {title}
          </h2>
          <p className="text-sm text-ink-muted leading-relaxed break-words">
            {description}
          </p>
        </div>
      </div>

      <div
        className={`flex items-center justify-between gap-2 pt-3 border-t min-w-0 ${style.divider}`}
      >
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold ${style.action}`}
        >
          <span>Buka Modul</span>
          <ArrowRight
            className="w-4 h-4 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-1"
            aria-hidden="true"
          />
        </span>
        {code && (
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted tabular-nums shrink-0">
            MODUL {code}
          </span>
        )}
      </div>
    </button>
  );
}

function resolveBentoSpan(totalCards, index) {
  if (totalCards === 2) {
    return "md:col-span-6";
  }
  if (totalCards === 3) {
    return index === 0
      ? "md:col-span-2 lg:col-span-7 lg:row-span-2"
      : "md:col-span-1 lg:col-span-5";
  }
  if (totalCards === 4) {
    if (index === 0) return "md:col-span-1 lg:col-span-7";
    if (index === 1) return "md:col-span-1 lg:col-span-5";
    return "md:col-span-1 lg:col-span-6";
  }
  if (totalCards === 5) {
    if (index === 0) return "md:col-span-2 lg:col-span-7";
    if (index === 1) return "md:col-span-1 lg:col-span-5";
    return "md:col-span-1 lg:col-span-4";
  }
  return "md:col-span-1 lg:col-span-4";
}

export function HomePage({
  session = null,
  onNavigate,
  memoCount = 0,
  pegawaiCount = 0,
  pendingDelegationCount = 0,
}) {
  const isAdmin = isSystemAdminUser(session);
  const isManager = isManagerUser(session);
  const isPerakam = isPerakamUser(session);
  const hasStaffSession = Boolean(session?.email && session?.role);
  const canAccessDelegation = Boolean(
    hasStaffSession && canAccessTab("tppd", session),
  );
  const safePendingDelegationCount = Math.max(
    0,
    Number(pendingDelegationCount) || 0,
  );

  const handleSelectTab = (tabName) => {
    if (typeof onNavigate === "function") {
      onNavigate(tabName);
    }
  };

  const cards = [];

  if (!hasStaffSession) {
    cards.push(
      {
        key: "analisis",
        tone: "teal",
        title: "Semakan & Analisis",
        description:
          "Semak status rekod memo, tapis mengikut sektor/unit, dan pantau ringkasan agihan tugasan secara langsung.",
        icon: BarChart3,
        badgeText: "Analitik",
        onClick: () => handleSelectTab("analisis"),
      },
      {
        key: "kalendar",
        tone: "elevated",
        title: "Kalendar Pengesahan",
        description:
          "Lihat jadual tarikh terima surat, acara kalendar berkaitan, dan status maklum balas penerimaan.",
        icon: CalendarDays,
        badgeText: "Jadual",
        onClick: () => handleSelectTab("kalendar"),
      },
    );
  } else {
    if (canAccessTab("admin", session)) {
      cards.push({
        key: "admin",
        tone: "indigo",
        title: "Konsol Pentadbir Sistem",
        description:
          "Urus rekod memo, direktori pegawai, akses pengguna, kamus khas, serta sandaran & pemulihan JSON.",
        icon: ShieldCheck,
        badgeText: session.role,
        onClick: () => handleSelectTab("admin"),
      });
    }

    if (canAccessTab("tppd", session)) {
      cards.push({
        key: "tppd",
        tone: "amber",
        title: "Panel Delegasi & Pengurusan",
        description:
          "Tugaskan PIC secara tunggal atau pukal, pantau memo belum diagih, dan hantar notifikasi e-mel delegasi.",
        icon: Users,
        badgeText: isManager ? session.role : "Delegasi",
        badgeCount: safePendingDelegationCount,
        badgeCountLabel: "belum diagih",
        onClick: () => handleSelectTab("tppd"),
      });
    }

    if (canAccessTab("daftar", session)) {
      cards.push({
        key: "daftar",
        tone: "emerald",
        title: "Daftar Surat / Memo",
        description:
          "Daftarkan surat baharu dengan semakan ejaan dwibahasa automatik dan agihan penerima rentas sektor.",
        icon: FilePlus2,
        badgeText: isPerakam ? "Mod Perakam" : "Operasi",
        onClick: () => handleSelectTab("daftar"),
      });
    }

    cards.push(
      {
        key: "analisis",
        tone: "teal",
        title: "Semakan & Analisis",
        description:
          "Lihat statistik agihan memo, carian rujukan pantas, dan pecahan rekod mengikut sektor.",
        icon: BarChart3,
        badgeText: "Analitik",
        onClick: () => handleSelectTab("analisis"),
      },
      {
        key: "kalendar",
        tone: "elevated",
        title: "Kalendar Pengesahan",
        description:
          "Semak garis masa penerimaan memo dan acara kalendar yang telah dijadualkan.",
        icon: CalendarDays,
        badgeText: "Jadual",
        onClick: () => handleSelectTab("kalendar"),
      },
    );
  }

  const gridClass =
    cards.length === 2
      ? "grid grid-cols-1 md:grid-cols-12 auto-rows-fr gap-4"
      : "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 auto-rows-fr gap-4";

  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="rounded-2xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end text-white border border-melaka-blue/40 dark:border-border-subtle shadow-card-accent overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 p-5 sm:p-6">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-melaka-yellow">
                Menu Utama Memo@AG
              </p>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] uppercase">
                {hasStaffSession ? session.role : "AWAM"}
              </span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white tracking-tight break-words">
              {hasStaffSession ? (
                <>
                  Sesi Aktif:{" "}
                  <span className="font-mono text-base sm:text-xl font-bold break-all text-[#F1F5F9]">
                    {session.email}
                  </span>
                </>
              ) : (
                "Portal Pengurusan & Edaran Memo Rasmi"
              )}
            </h1>
            <p className="text-sm text-[#E5ECFA]">
              {hasStaffSession
                ? `Peranan: ${session.role}${session.managerSektor ? ` • ${session.managerSektor}` : ""}`
                : "Pilih modul di bawah untuk menyemak analisis atau melihat kalendar."}
            </p>
          </div>

          <ul
            aria-label="Ringkasan statistik sistem"
            className="flex items-stretch gap-2.5 overflow-x-auto scrollbar-none snap-x snap-mandatory lg:overflow-visible shrink-0"
          >
            <li className="snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 tabular-nums">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#DBE6FA] block">
                Rekod Memo
              </span>
              <span className="font-display font-extrabold text-white text-lg leading-tight mt-0.5 block">
                {Number(memoCount) || 0}
              </span>
            </li>
            {canAccessDelegation && (
              <li
                className={`snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl border tabular-nums ${
                  safePendingDelegationCount > 0
                    ? "bg-melaka-yellow text-melaka-blue border-[#E5BC0E] shadow-xs"
                    : "bg-white/10 border-white/20 text-white"
                }`}
              >
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider block ${
                    safePendingDelegationCount > 0
                      ? "text-melaka-blue"
                      : "text-[#DBE6FA]"
                  }`}
                >
                  Belum Diagih
                </span>
                <span
                  className={`font-display font-extrabold text-lg leading-tight mt-0.5 block ${
                    safePendingDelegationCount > 0
                      ? "text-melaka-blue"
                      : "text-white"
                  }`}
                >
                  {safePendingDelegationCount}
                </span>
              </li>
            )}
            {isAdmin && (
              <li className="snap-start shrink-0 min-w-[116px] px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/20 tabular-nums">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#DBE6FA] block">
                  Pegawai
                </span>
                <span className="font-display font-extrabold text-white text-lg leading-tight mt-0.5 block">
                  {Number(pegawaiCount) || 0}
                </span>
              </li>
            )}
          </ul>
        </div>
      </div>

      <div className={gridClass}>
        {cards.map((card, idx) => (
          <MenuCard
            key={card.key}
            code={String(idx + 1).padStart(2, "0")}
            title={card.title}
            description={card.description}
            icon={card.icon}
            featured={hasStaffSession && idx === 0}
            tone={card.tone}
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
