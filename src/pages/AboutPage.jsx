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
  WifiOff
} from 'lucide-react';

const WORKFLOW_CARDS = Object.freeze([
  {
    step: '01',
    title: 'Pendaftaran Surat',
    Icon: FilePlus2,
    points: [
      'Aliran 3 langkah terkunci; Langkah 2 & 3 dibuka selepas fail sah dimuat naik.',
      'Had 10MB (DOC, DOCX, PDF, JPG, PNG, WEBP) dengan semakan format di pelayan.',
      'Masa rekod dijana mengikut zon waktu Malaysia serta semakan ejaan BM & EN.',
      'Auto-kolaborasi TPPD apabila penerima pengurusan tulen melibatkan TPPD.'
    ]
  },
  {
    step: '02',
    title: 'Delegasi & Agihan PIC',
    Icon: ClipboardList,
    points: [
      'Penugasan PIC tunggal atau pukal terus daripada Panel Delegasi.',
      'Skop disahkan di pelayan: TPPD, Ketua Sektor, Ketua Unit, atau global.',
      'Tanda Pukal (Nama Asal) dan auto-pilih PIC asal khas untuk SUPER ADMIN.',
      'E-mel pengesahan delegasi kendiri dihantar apabila mengagih kepada diri sendiri.'
    ]
  },
  {
    step: '03',
    title: 'Semakan & Analisis',
    Icon: BarChart3,
    points: [
      '4 kad KPI berstrata: Jumlah, Hari Ini, Menunggu (TPPD/KS/KU) & Sektor Teraktif.',
      'Penapis berangkai status, sektor, unit, bulan, tarikh & julat tarikh.',
      'Carta pecahan rekod mengikut sektor dan eksport CSV dengan perlindungan formula.',
      'Sunting rekod & ganti fail dokumen (fail lama dikekalkan sebagai audit trail).'
    ]
  },
  {
    step: '04',
    title: 'Kalendar & RSVP',
    Icon: CalendarDays,
    points: [
      'Dwi-tab paparan: Kalendar Rasmi (Google Calendar) & Grid Rekod Dalaman.',
      'Diselaraskan mengikut zon masa rasmi Asia/Kuala_Lumpur untuk semua jadual.',
      'Jemputan e-mel RSVP & acara kalendar dijana melalui proksi pelayan selamat.',
      'Penapis sektor dan lencana status penyegerakan pada paparan bulanan.'
    ]
  }
]);

const ACCESS_MATRIX = Object.freeze([
  {
    role: 'Awam',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
    semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
    daftar: 'Tiada akses',
    delegasi: 'Tiada akses',
    pentadbir: 'Tiada akses'
  },
  {
    role: 'Perakam',
    badgeClass:
      'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800',
    semakan: 'Akses penuh + eksport CSV & kalendar',
    daftar: 'Daftar surat baharu; edit, ganti fail & padam memo di Analisis',
    delegasi: 'Tiada akses',
    pentadbir: 'Tiada akses'
  },
  {
    role: 'TPPD',
    badgeClass:
      'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
    daftar: 'Tiada akses',
    delegasi: 'Surat unit TPPD berkaitan; carian & agihan PIC rentas sektor (global)',
    pentadbir: 'Tiada akses'
  },
  {
    role: 'Ketua Sektor / Ketua Unit',
    badgeClass:
      'bg-teal-50 text-teal-900 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
    semakan: 'Baca sahaja, carta, eksport CSV & kalendar',
    daftar: 'Tiada akses',
    delegasi: 'Surat & pemilihan PIC terhad kepada sektor/unit seliaan sendiri',
    pentadbir: 'Tiada akses'
  },
  {
    role: 'Admin',
    badgeClass:
      'bg-slate-100 text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600',
    semakan: 'Akses penuh + eksport CSV & kalendar',
    daftar: 'Daftar surat; edit, ganti fail & padam memo di Analisis',
    delegasi: 'Skop global (tunggal/pukal merentas semua sektor)',
    pentadbir: 'Urus memo, kalendar pukal, pegawai, audit Tajuk & Kamus Khas'
  },
  {
    role: 'Super Admin',
    badgeClass:
      'bg-teal-700 text-white border-teal-700 dark:bg-teal-400 dark:text-slate-950 dark:border-teal-400',
    semakan: 'Akses penuh + eksport CSV & kalendar',
    daftar: 'Daftar surat (ejaan Pengirim); edit, ganti fail & padam memo',
    delegasi: 'Skop global + Tanda Pukal (Nama Asal) & auto-pilih PIC asal',
    pentadbir: 'Semua fungsi Admin + audit Pengirim, akses & sandaran JSON 5 jadual'
  }
]);

const FEATURE_CARDS = Object.freeze([
  {
    title: 'Audit Linguistik BM/EN & Kamus Khas',
    description:
      'Semakan ejaan dwibahasa masa nyata, autolengkap, pengecualian nama pegawai, imbasan pukal, serta Kamus Khas berpusat melalui proksi pelayan.',
    Icon: Sparkles
  },
  {
    title: 'Supabase Realtime & Cache IndexedDB',
    description:
      'Kemas kini masa nyata merentas pengguna bersama cache tempatan IndexedDB (TTL 30 minit, mod SWR & sandaran memori) untuk paparan pantas.',
    Icon: Database
  },
  {
    title: 'Mod Cerah/Gelap & PWA Boleh Pasang',
    description:
      'Palet Neutral Crisp Slate 60-30-10 bersama mod gelap berlapis, sokongan pengurangan animasi, dan PWA boleh dipasang pada mudah alih serta desktop.',
    Icon: RefreshCw
  },
  {
    title: 'Pengesahan Dwi-Lapis & Sesi Selamat',
    description:
      'Akses SUPER ADMIN diasingkan pada allowlist rasmi, manakala 5 peranan staf menggunakan cookie sesi HttpOnly, pengesahan Turnstile & tetapan semula emel.',
    Icon: Lock
  },
  {
    title: 'Proksi Pelayan HMAC-SHA256 & Audit',
    description:
      'Semua 7 tindakan Google Workspace dan 18 operasi tulis staf diproksikan melalui pelayan dengan tandatangan HMAC-SHA256, nonce sekali guna & log audit.',
    Icon: ShieldCheck
  },
  {
    title: 'CSP Gred A+ & Skrin Penyelenggaraan',
    description:
      'Polisi keselamatan ketat tanpa skrip sebaris atau panggilan luaran terus dari pelayar, konfigurasi melalui /api/config, serta kunci tulis luar talian.',
    Icon: WifiOff
  }
]);

const STACK_PILLS = Object.freeze([
  'PostgreSQL & Realtime',
  'Proksi HMAC-SHA256',
  'Cloudflare Turnstile',
  'Enjin Ejaan BM & EN',
  'Sandaran JSON 5 Jadual'
]);

const FAQ_ITEMS = Object.freeze([
  {
    question: 'Mengapa Langkah 2 dan Langkah 3 pada Daftar Surat terkunci?',
    answer:
      'Langkah 2 (pilihan penerima) dan Langkah 3 (butiran surat) dikunci sehingga salinan dokumen berjaya dimuat naik ke Google Drive pada Langkah 1. Ini memastikan setiap rekod mempunyai pautan dokumen sah dan membolehkan sistem menjana Masa Mula Tindakan secara automatik.'
  },
  {
    question: 'Apakah maksud status "Menunggu Pengurusan"?',
    answer:
      'Status ini menandakan surat ditujukan kepada barisan pengurusan (TPPD, Ketua Sektor, atau Ketua Unit) dan belum diagihkan kepada PIC pelaksana. Status bertukar kepada Selesai Diagih sebaik pengurusan menetapkan PIC dalam Panel Delegasi.'
  },
  {
    question: 'Apa yang berlaku apabila fail dokumen diganti di Analisis?',
    answer:
      'Fail baharu dimuat naik ke Google Drive dan dikemaskini pada rekod semasa simpanan, manakala fail lama dikekalkan sebagai audit trail. Sistem menghantar e-mel makluman [KEMASKINI] kepada penerima sedia ada dan menyelaraskan deskripsi acara kalendar tanpa mencipta acara baharu.'
  },
  {
    question: 'Bagaimana jika staf terlupa kata laluan?',
    answer:
      'Staf bukan SUPER ADMIN boleh memohon pautan tetapan semula kata laluan sekali guna (sah selama 20 minit) melalui e-mel rasmi berdaftar selepas melengkapkan semakan keselamatan Turnstile. Semua sesi lama ditamatkan secara automatik selepas kata laluan dikemaskini.'
  },
  {
    question: 'Mengapa skrin luar talian atau penyelenggaraan dipaparkan?',
    answer:
      'Memo@AG memerlukan sambungan langsung ke pangkalan data bagi menjamin ketepatan rekod. Jika rangkaian terputus atau pelayan sedang diselenggara, semua operasi tulis dan log masuk dikunci sementara. Klik Semak Semula Sambungan apabila talian kembali pulih.'
  }
]);

export function AboutPage({ onBack = null }) {
  return (
    <section className="p-5 sm:p-8 space-y-6 fade-in-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Maklumat Sistem
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">
            Tentang Memo@AG
          </h1>
        </div>
        {typeof onBack === 'function' && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-2 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Kembali ke Menu</span>
          </button>
        )}
      </div>

      <article className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Objektif &amp; Latar Belakang
          </h2>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 tabular-nums">
            v2.0
          </span>
        </div>
        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          Memo@AG ialah aplikasi web tunggal (Single Page Application, SPA) untuk
          memperkemas pendaftaran, agihan, pemantauan, dan semakan surat serta memo rasmi
          rentas sektor di Pejabat Pendidikan Daerah (PPD) Alor Gajah.
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Seni bina sistem menggabungkan pangkalan data berpusat, pengesahan pelayan
          dwi-lapis, enjin ejaan dwibahasa (BM &amp; EN), serta integrasi Google Workspace
          (Drive, Calendar &amp; notifikasi e-mel) yang diproksikan sepenuhnya melalui
          pelayan bertandatangan HMAC-SHA256.
        </p>
        <ul
          aria-label="Ringkasan seni bina sistem"
          className="flex items-center gap-2 overflow-x-auto scrollbar-none snap-x snap-mandatory pt-1 pb-1"
        >
          {STACK_PILLS.map((label) => (
            <li
              key={label}
              className="snap-start shrink-0 px-3 py-1 rounded-full text-[11px] font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 tabular-nums whitespace-nowrap"
            >
              {label}
            </li>
          ))}
        </ul>
      </article>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Aliran Kerja 4 Teras Operasi
          </h2>
          <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            04 MODUL
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
          {WORKFLOW_CARDS.map((card) => {
            const Icon = card.Icon;
            return (
              <article
                key={card.step}
                className="min-w-0 row-span-3 grid grid-rows-subgrid bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs hover:border-teal-300 dark:hover:border-teal-700 motion-safe:transition-colors motion-safe:duration-150"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center justify-center h-8 px-2.5 rounded-lg text-xs font-mono font-extrabold bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950 tabular-nums">
                    {card.step}
                  </span>
                  <span className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 border border-teal-200/80 dark:border-teal-800/80 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 leading-snug self-start">
                  {card.title}
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed tabular-nums">
                  {card.points.map((point) => (
                    <li key={point} className="flex items-start gap-2">
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-teal-700 dark:bg-teal-400 mt-1.5 shrink-0"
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

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100 inline-flex items-center gap-2">
            <Users
              className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
              aria-hidden="true"
            />
            <span>Matriks Tahap Akses Pengguna</span>
          </h2>
          <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            06 PERANAN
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
              {ACCESS_MATRIX.map((row) => (
                <tr
                  key={row.role}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 motion-safe:transition-colors motion-safe:duration-150 align-top"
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Ciri Pintar, Ketahanan &amp; Keselamatan
          </h2>
          <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            06 TERAS
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {FEATURE_CARDS.map((item) => {
            const Icon = item.Icon;
            return (
              <article
                key={item.title}
                className="min-w-0 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-2 shadow-xs hover:border-teal-300/80 dark:hover:border-teal-700/80 motion-safe:transition-colors motion-safe:duration-150"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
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
        <section className="lg:col-span-7 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
            Soalan Lazim Ringkas
          </h2>
          <div className="space-y-2.5">
            {FAQ_ITEMS.map((item) => (
              <details
                key={item.question}
                className="group rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xs overflow-hidden"
              >
                <summary className="min-h-[44px] px-4 py-3 text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-3 cursor-pointer list-none hover:bg-teal-50/60 dark:hover:bg-slate-800/80 motion-safe:transition-colors motion-safe:duration-150 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">{item.question}</span>
                  <ChevronRight
                    className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-90"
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

        <article className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs">
                <HelpCircle className="w-5 h-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                  Bantuan Sistem
                </p>
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                  Sokongan &amp; Bantuan Teknikal
                </h2>
              </div>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Sebarang isu teknikal, pelarasan akaun staf, pengemaskinian direktori
              pegawai, atau penyegerakan kalendar boleh dirujuk terus kepada pasukan
              penyelenggaraan sistem.
            </p>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Unit Penyelenggaraan
            </p>
            <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              Sektor Pengurusan (USTP) PPD Alor Gajah
            </p>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
              memo.tech4ag.my
            </p>
          </div>
        </article>
      </div>
    </section>
  );
}

export default AboutPage;