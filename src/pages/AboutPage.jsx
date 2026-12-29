import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Database,
  FilePlus2,
  HelpCircle,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  WifiOff,
} from "lucide-react";

const WORKFLOW_CARDS = Object.freeze([
  {
    step: "01",
    title: "Pendaftaran Surat",
    Icon: FilePlus2,
    cardClass: "bg-card-tint-emerald border-success/30 hover:border-success",
    stepClass:
      "bg-emerald-700 text-white dark:bg-emerald-400 dark:text-[#0B1730]",
    iconWrapClass: "bg-surface-elevated text-success border border-success/30",
    dotClass: "bg-success",
    points: [
      "Aliran 3 langkah terkunci; Langkah 2 & 3 dibuka selepas fail sah dimuat naik.",
      "Had 10MB (DOC, DOCX, PDF, JPG, PNG, WEBP) dengan semakan format di pelayan.",
      "Masa rekod dijana mengikut zon waktu Malaysia serta semakan ejaan BM & EN.",
      "Auto-kolaborasi TPPD apabila penerima pengurusan tulen melibatkan TPPD.",
    ],
  },
  {
    step: "02",
    title: "Delegasi & Agihan PIC",
    Icon: ClipboardList,
    cardClass: "bg-card-tint-amber border-warning/35 hover:border-[#E5BC0E]",
    stepClass: "bg-melaka-yellow text-melaka-blue border border-[#E5BC0E]",
    iconWrapClass:
      "bg-surface-elevated text-warning-ink border border-warning/35",
    dotClass: "bg-warning",
    points: [
      "Penugasan PIC tunggal atau pukal terus daripada Panel Delegasi.",
      "Skop disahkan di pelayan: TPPD, Ketua Sektor, Ketua Unit, atau global.",
      "Tanda Pukal (Nama Asal) dan auto-pilih PIC asal khas untuk SUPER ADMIN.",
      "E-mel pengesahan delegasi kendiri dihantar apabila mengagih kepada diri sendiri.",
    ],
  },
  {
    step: "03",
    title: "Semakan & Analisis",
    Icon: BarChart3,
    cardClass:
      "bg-card-tint-indigo border-accent-primary/30 hover:border-accent-primary",
    stepClass: "bg-accent-primary text-white dark:text-[#0B1730]",
    iconWrapClass:
      "bg-surface-elevated text-accent-primary border border-accent-primary/25",
    dotClass: "bg-accent-primary",
    points: [
      "4 kad KPI berstrata: Jumlah, Hari Ini, Menunggu (TPPD/KS/KU) & Sektor Teraktif.",
      "Penapis berangkai status, sektor, unit, bulan, tarikh & julat tarikh.",
      "Carta pecahan rekod mengikut sektor dan eksport CSV dengan perlindungan formula.",
      "Sunting rekod & ganti fail dokumen (fail lama dikekalkan sebagai audit trail).",
    ],
  },
  {
    step: "04",
    title: "Kalendar & RSVP",
    Icon: CalendarDays,
    cardClass: "bg-card-tint-teal border-info/30 hover:border-accent-primary",
    stepClass:
      "bg-hero-end text-white dark:bg-accent-primary dark:text-[#0B1730]",
    iconWrapClass: "bg-surface-elevated text-info-ink border border-info/25",
    dotClass: "bg-info",
    points: [
      "Dwi-tab paparan: Kalendar Rasmi (Google Calendar) & Grid Rekod Dalaman.",
      "Diselaraskan mengikut zon masa rasmi Asia/Kuala_Lumpur untuk semua jadual.",
      "Jemputan e-mel RSVP & acara kalendar dijana melalui proksi pelayan selamat.",
      "Penapis sektor dan lencana status penyegerakan pada paparan bulanan.",
    ],
  },
]);

const ACCESS_MATRIX = Object.freeze([
  {
    role: "Awam",
    badgeClass: "bg-neutral-soft text-neutral-ink border-border-strong",
    semakan: "Baca sahaja, carta, eksport CSV & kalendar",
    daftar: "Tiada akses",
    delegasi: "Tiada akses",
    pentadbir: "Tiada akses",
  },
  {
    role: "Perakam",
    badgeClass: "bg-warning-soft text-warning-ink border-warning/40",
    semakan: "Akses penuh + eksport CSV & kalendar",
    daftar: "Daftar surat baharu; edit, ganti fail & padam memo di Analisis",
    delegasi: "Tiada akses",
    pentadbir: "Tiada akses",
  },
  {
    role: "TPPD",
    badgeClass: "bg-card-tint-teal text-info-ink border-info/30",
    semakan: "Baca sahaja, carta, eksport CSV & kalendar",
    daftar: "Tiada akses",
    delegasi:
      "Surat unit TPPD berkaitan; carian & agihan PIC rentas sektor (global)",
    pentadbir: "Tiada akses",
  },
  {
    role: "Ketua Sektor / Ketua Unit",
    badgeClass: "bg-info-soft text-info-ink border-info/30",
    semakan: "Baca sahaja, carta, eksport CSV & kalendar",
    daftar: "Tiada akses",
    delegasi: "Surat & pemilihan PIC terhad kepada sektor/unit seliaan sendiri",
    pentadbir: "Tiada akses",
  },
  {
    role: "Admin",
    badgeClass: "bg-hero-end text-white border-hero-end",
    semakan: "Akses penuh + eksport CSV & kalendar",
    daftar: "Daftar surat; edit, ganti fail & padam memo di Analisis",
    delegasi: "Skop global (tunggal/pukal merentas semua sektor)",
    pentadbir: "Urus memo, kalendar pukal, pegawai, audit Tajuk & Kamus Khas",
  },
  {
    role: "Super Admin",
    badgeClass:
      "bg-accent-primary text-white dark:text-[#0B1730] border-accent-primary",
    semakan: "Akses penuh + eksport CSV & kalendar",
    daftar: "Daftar surat (ejaan Pengirim); edit, ganti fail & padam memo",
    delegasi: "Skop global + Tanda Pukal (Nama Asal) & auto-pilih PIC asal",
    pentadbir:
      "Semua fungsi Admin + audit Pengirim, akses & sandaran JSON 5 jadual",
  },
]);

const FEATURE_CARDS = Object.freeze([
  {
    title: "Audit Linguistik BM/EN & Kamus Khas",
    description:
      "Semakan ejaan dwibahasa masa nyata, autolengkap, pengecualian nama pegawai, imbasan pukal, serta Kamus Khas berpusat melalui proksi pelayan.",
    iconWrapClass: "bg-info-soft text-info border border-info/30",
    Icon: Sparkles,
  },
  {
    title: "Supabase Realtime & Cache IndexedDB",
    description:
      "Kemas kini masa nyata merentas pengguna bersama cache tempatan IndexedDB (TTL 30 minit, mod SWR & sandaran memori) untuk paparan pantas.",
    iconWrapClass: "bg-success-soft text-success border border-success/30",
    Icon: Database,
  },
  {
    title: "Mod Cerah/Gelap & PWA Boleh Pasang",
    description:
      "Palet Bendera Melaka 60-30-10 (#002B7F, #FCD117, #C30000) bersama mod gelap berlapis, sokongan pengurangan animasi, dan PWA boleh dipasang pada mudah alih serta desktop.",
    iconWrapClass: "bg-melaka-yellow text-melaka-blue border border-[#E5BC0E]",
    Icon: RefreshCw,
  },
  {
    title: "Pengesahan Dwi-Lapis & Sesi Selamat",
    description:
      "Akses SUPER ADMIN diasingkan pada allowlist rasmi, manakala 5 peranan staf menggunakan cookie sesi HttpOnly, pengesahan Turnstile & tetapan semula emel.",
    iconWrapClass:
      "bg-accent-primary-soft text-accent-primary border border-accent-primary/30",
    Icon: Lock,
  },
  {
    title: "Proksi Pelayan HMAC-SHA256 & Audit",
    description:
      "Semua 7 tindakan Google Workspace dan 18 operasi tulis staf diproksikan melalui pelayan dengan tandatangan HMAC-SHA256, nonce sekali guna & log audit.",
    iconWrapClass: "bg-warning-soft text-warning-ink border border-warning/35",
    Icon: ShieldCheck,
  },
  {
    title: "CSP Gred A+ & Skrin Penyelenggaraan",
    description:
      "Polisi keselamatan ketat tanpa skrip sebaris atau panggilan luaran terus dari pelayar, konfigurasi melalui /api/config, serta kunci tulis luar talian.",
    iconWrapClass: "bg-critical-soft text-critical border border-critical/30",
    Icon: WifiOff,
  },
]);

const STACK_PILLS = Object.freeze([
  "PostgreSQL & Realtime",
  "Proksi HMAC-SHA256",
  "Cloudflare Turnstile",
  "Enjin Ejaan BM & EN",
  "Sandaran JSON 5 Jadual",
]);

const FAQ_ITEMS = Object.freeze([
  {
    question: "Mengapa Langkah 2 dan Langkah 3 pada Daftar Surat terkunci?",
    answer:
      "Langkah 2 (pilihan penerima) dan Langkah 3 (butiran surat) dikunci sehingga salinan dokumen berjaya dimuat naik ke Google Drive pada Langkah 1. Ini memastikan setiap rekod mempunyai pautan dokumen sah dan membolehkan sistem menjana Masa Mula Tindakan secara automatik.",
  },
  {
    question: 'Apakah maksud status "Menunggu Pengurusan"?',
    answer:
      "Status ini menandakan surat ditujukan kepada barisan pengurusan (TPPD, Ketua Sektor, atau Ketua Unit) dan belum diagihkan kepada PIC pelaksana. Status bertukar kepada Selesai Diagih sebaik pengurusan menetapkan PIC dalam Panel Delegasi.",
  },
  {
    question: "Apa yang berlaku apabila fail dokumen diganti di Analisis?",
    answer:
      "Fail baharu dimuat naik ke Google Drive dan dikemaskini pada rekod semasa simpanan, manakala fail lama dikekalkan sebagai audit trail. Sistem menghantar e-mel makluman [KEMASKINI] kepada penerima sedia ada dan menyelaraskan deskripsi acara kalendar tanpa mencipta acara baharu.",
  },
  {
    question: "Bagaimana jika staf terlupa kata laluan?",
    answer:
      "Staf bukan SUPER ADMIN boleh memohon pautan tetapan semula kata laluan sekali guna (sah selama 20 minit) melalui e-mel rasmi berdaftar selepas melengkapkan semakan keselamatan Turnstile. Semua sesi lama ditamatkan secara automatik selepas kata laluan dikemaskini.",
  },
  {
    question: "Mengapa skrin luar talian atau penyelenggaraan dipaparkan?",
    answer:
      "Memo@AG memerlukan sambungan langsung ke pangkalan data bagi menjamin ketepatan rekod. Jika rangkaian terputus atau pelayan sedang diselenggara, semua operasi tulis dan log masuk dikunci sementara. Klik Semak Semula Sambungan apabila talian kembali pulih.",
  },
]);

export function AboutPage({ onBack = null }) {
  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-accent-primary">
            Maklumat Sistem
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
            Tentang Memo@AG
          </h1>
        </div>
        {typeof onBack === "function" && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Kembali ke Menu</span>
          </button>
        )}
      </div>

      <article className="rounded-2xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end text-white border border-melaka-blue/40 dark:border-border-subtle shadow-card-accent overflow-hidden">
        <div aria-hidden="true" className="melaka-ribbon h-1 w-full" />
        <div className="p-5 sm:p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-melaka-yellow">
              Objektif &amp; Latar Belakang
            </h2>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-mono font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] tabular-nums">
              v2.0
            </span>
          </div>
          <p className="text-sm text-white/95 leading-relaxed">
            Memo@AG ialah aplikasi web tunggal (Single Page Application, SPA)
            untuk memperkemas pendaftaran, agihan, pemantauan, dan semakan surat
            serta memo rasmi rentas sektor di Pejabat Pendidikan Daerah (PPD)
            Alor Gajah.
          </p>
          <p className="text-sm text-[#E5ECFA] leading-relaxed">
            Seni bina sistem menggabungkan pangkalan data berpusat, pengesahan
            pelayan dwi-lapis, enjin ejaan dwibahasa (BM &amp; EN), serta
            integrasi Google Workspace (Drive, Calendar &amp; notifikasi e-mel)
            yang diproksikan sepenuhnya melalui pelayan bertandatangan
            HMAC-SHA256.
          </p>
          <ul
            aria-label="Ringkasan seni bina sistem"
            className="flex items-center gap-2 overflow-x-auto scrollbar-none snap-x snap-mandatory pt-1 pb-1"
          >
            {STACK_PILLS.map((label) => (
              <li
                key={label}
                className="snap-start shrink-0 px-3 py-1 rounded-full text-[11px] font-bold bg-white/10 text-white border border-white/20 tabular-nums whitespace-nowrap"
              >
                {label}
              </li>
            ))}
          </ul>
        </div>
      </article>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-ink">
            Aliran Kerja 4 Teras Operasi
          </h2>
          <span className="text-xs font-mono font-semibold text-ink-muted tabular-nums">
            04 MODUL
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
          {WORKFLOW_CARDS.map((card) => {
            const Icon = card.Icon;
            return (
              <article
                key={card.step}
                className={`min-w-0 row-span-3 grid grid-rows-subgrid border rounded-2xl p-5 shadow-card-primary motion-safe:transition-colors motion-safe:duration-150 ${card.cardClass}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center justify-center h-8 px-2.5 rounded-lg text-xs font-mono font-extrabold tabular-nums ${card.stepClass}`}
                  >
                    {card.step}
                  </span>
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${card.iconWrapClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <h3 className="font-display text-sm font-extrabold text-ink leading-snug self-start">
                  {card.title}
                </h3>
                <ul className="space-y-1.5 text-xs text-ink-muted leading-relaxed tabular-nums">
                  {card.points.map((point) => (
                    <li key={point} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${card.dotClass}`}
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

      <section className="bg-surface-elevated border border-border-subtle rounded-2xl shadow-card-primary overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-border-subtle bg-surface flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-ink inline-flex items-center gap-2">
            <Users
              className="w-4 h-4 text-accent-primary shrink-0"
              aria-hidden="true"
            />
            <span>Matriks Tahap Akses Pengguna</span>
          </h2>
          <span className="text-xs font-mono font-semibold text-ink-muted tabular-nums">
            06 PERANAN
          </span>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left border-collapse min-w-[740px]">
            <thead className="bg-surface text-ink-muted text-[11px] uppercase tracking-wider font-bold border-b border-border-subtle">
              <tr>
                <th className="p-3 w-48">Peranan</th>
                <th className="p-3">Semakan, Analisis &amp; Kalendar</th>
                <th className="p-3">Daftar &amp; Urus Rekod Memo</th>
                <th className="p-3">Delegasi &amp; Agihan PIC</th>
                <th className="p-3">Pentadbir, Ejaan &amp; Sandaran</th>
              </tr>
            </thead>
            <tbody className="text-xs divide-y divide-border-subtle">
              {ACCESS_MATRIX.map((row) => (
                <tr
                  key={row.role}
                  className="hover:bg-accent-primary-soft/50 motion-safe:transition-colors motion-safe:duration-150 align-top"
                >
                  <td className="p-3">
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${row.badgeClass}`}
                    >
                      {row.role}
                    </span>
                  </td>
                  <td className="p-3 text-ink-muted leading-relaxed">
                    {row.semakan}
                  </td>
                  <td className="p-3 text-ink-muted leading-relaxed">
                    {row.daftar}
                  </td>
                  <td className="p-3 text-ink-muted leading-relaxed">
                    {row.delegasi}
                  </td>
                  <td className="p-3 text-ink-muted leading-relaxed tabular-nums">
                    {row.pentadbir}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-ink">
            Ciri Pintar, Ketahanan &amp; Keselamatan
          </h2>
          <span className="text-xs font-mono font-semibold text-ink-muted tabular-nums">
            06 TERAS
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {FEATURE_CARDS.map((item) => {
            const Icon = item.Icon;
            return (
              <article
                key={item.title}
                className="min-w-0 bg-surface border border-border-subtle rounded-2xl p-4 sm:p-5 space-y-2 shadow-card-primary hover:border-accent-primary/60 motion-safe:transition-colors motion-safe:duration-150"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.iconWrapClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <h3 className="font-display text-sm font-extrabold text-ink leading-snug">
                    {item.title}
                  </h3>
                </div>
                <p className="text-xs sm:text-sm text-ink-muted leading-relaxed tabular-nums">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-7 bg-surface border border-border-subtle rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-ink">
            Soalan Lazim Ringkas
          </h2>
          <div className="space-y-2.5">
            {FAQ_ITEMS.map((item) => (
              <details
                key={item.question}
                className="group rounded-xl bg-surface-elevated border border-border-subtle shadow-xs overflow-hidden"
              >
                <summary className="min-h-[44px] px-4 py-3 text-xs sm:text-sm font-bold text-ink flex items-center justify-between gap-3 cursor-pointer list-none hover:bg-accent-primary-soft/60 motion-safe:transition-colors motion-safe:duration-150 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{item.question}</span>
                  <ChevronRight
                    className="w-4 h-4 text-accent-primary shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-90"
                    aria-hidden="true"
                  />
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-border-subtle text-xs sm:text-sm text-ink-muted leading-relaxed tabular-nums">
                  {item.answer}
                </div>
              </details>
            ))}
          </div>
        </section>

        <article className="lg:col-span-5 bg-surface-elevated border border-border-subtle border-l-4 border-l-accent-primary rounded-2xl p-5 sm:p-6 space-y-4 shadow-card-primary flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-accent-primary text-white dark:text-[#0B1730] flex items-center justify-center shrink-0 shadow-xs">
                <HelpCircle className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-accent-primary">
                  Bantuan Sistem
                </p>
                <h2 className="font-display text-xs font-extrabold uppercase tracking-wider text-ink">
                  Sokongan &amp; Bantuan Teknikal
                </h2>
              </div>
            </div>
            <p className="text-sm text-ink-muted leading-relaxed">
              Sebarang isu teknikal, pelarasan akaun staf, pengemaskinian
              direktori pegawai, atau penyegerakan kalendar boleh dirujuk terus
              kepada pasukan penyelenggaraan sistem.
            </p>
          </div>
          <div className="rounded-xl bg-surface border border-border-subtle p-4 space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Unit Penyelenggaraan
            </p>
            <p className="font-display text-sm font-extrabold text-ink">
              Sektor Pengurusan (USTP) PPD Alor Gajah
            </p>
            <p className="text-xs font-mono text-ink-muted">memo.tech4ag.my</p>
          </div>
        </article>
      </div>
    </section>
  );
}

export default AboutPage;
