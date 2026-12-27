import { useId, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  RefreshCw,
  RotateCcw
} from 'lucide-react';
import { EmptyState } from '../components/UiPrimitives.jsx';
import {
  formatDateMY,
  getTodayIsoMY,
  isDeletableCalendarEventId,
  isSafeHttpUrl,
  stripSektorCode
} from '../lib/formatters.js';

const MONTH_NAMES_MY = Object.freeze([
  'Januari',
  'Februari',
  'Mac',
  'April',
  'Mei',
  'Jun',
  'Julai',
  'Ogos',
  'September',
  'Oktober',
  'November',
  'Disember'
]);

const WEEKDAY_NAMES_MY = Object.freeze([
  'Isn',
  'Sel',
  'Rab',
  'Kha',
  'Jum',
  'Sab',
  'Aha'
]);

const GOOGLE_CALENDAR_EMBED_URL =
  'https://calendar.google.com/calendar/embed?src=c_f0a44fa5b697d8af04d01f229b28ecb766cb9dd1f5d0c9d287aec3f164524888%40group.calendar.google.com&ctz=Asia%2FKuala_Lumpur';

function toIsoDateParts(rawValue) {
  const clean = String(rawValue || '').split('T')[0].trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { iso: clean, year, month, day };
}

function buildIsoDate(year, monthIndex, day) {
  const yyyy = String(year).padStart(4, '0');
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function CalendarPage({
  memos = [],
  refreshKey = 0,
  onBack = null,
  onSelectMemo = null
}) {
  const reactId = useId();
  const baseId = reactId.replace(/:/g, '');
  const rasmiTabId = `${baseId}-tab-rasmi`;
  const dalamanTabId = `${baseId}-tab-dalaman`;
  const rasmiPanelId = `${baseId}-panel-rasmi`;
  const dalamanPanelId = `${baseId}-panel-dalaman`;

  const todayIso = useMemo(() => getTodayIsoMY(), [refreshKey]);

  const initialCursor = useMemo(() => {
    const list = Array.isArray(memos) ? memos.filter(Boolean) : [];
    for (let i = 0; i < list.length; i += 1) {
      const parts = toIsoDateParts(list[i]?.tarikh_terima);
      if (parts) {
        return { year: parts.year, monthIndex: parts.month - 1 };
      }
    }
    const fallbackParts = toIsoDateParts(todayIso);
    if (fallbackParts) {
      return { year: fallbackParts.year, monthIndex: fallbackParts.month - 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), monthIndex: now.getMonth() };
  }, [memos, todayIso]);

  const [activeViewTab, setActiveViewTab] = useState('RASMI');
  const [localRefreshCount, setLocalRefreshCount] = useState(0);
  const [cursor, setCursor] = useState(initialCursor);
  const [selectedDateIso, setSelectedDateIso] = useState('');
  const [sektorFilter, setSektorFilter] = useState('');

  const safeMemos = useMemo(
    () => (Array.isArray(memos) ? memos.filter(Boolean) : []),
    [memos]
  );

  const sektorOptions = useMemo(() => {
    const setSektor = new Set();
    safeMemos.forEach((m) => {
      if (m.sektor) setSektor.add(String(m.sektor).trim());
    });
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [safeMemos]);

  const filteredMemos = useMemo(() => {
    if (!sektorFilter) return safeMemos;
    return safeMemos.filter(
      (m) => String(m.sektor || '').trim() === sektorFilter
    );
  }, [safeMemos, sektorFilter]);

  const memosByDate = useMemo(() => {
    const map = new Map();
    filteredMemos.forEach((m) => {
      const parts = toIsoDateParts(m.tarikh_terima);
      if (!parts) return;
      const bucket = map.get(parts.iso) || [];
      bucket.push(m);
      map.set(parts.iso, bucket);
    });
    return map;
  }, [filteredMemos]);

  const calendarCells = useMemo(() => {
    const { year, monthIndex } = cursor;
    const firstWeekdayMondayBased = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekdayMondayBased; i += 1) {
      cells.push({ key: `pad-${i}`, isPad: true });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = buildIsoDate(year, monthIndex, day);
      const dayMemos = memosByDate.get(iso) || [];
      cells.push({
        key: iso,
        isPad: false,
        day,
        iso,
        isToday: iso === todayIso,
        count: dayMemos.length,
        hasCalendarEvent: dayMemos.some((m) =>
          isDeletableCalendarEventId(m.calendar_event_id)
        )
      });
    }

    return cells;
  }, [cursor, memosByDate, todayIso]);

  const monthSummary = useMemo(() => {
    const prefix = `${String(cursor.year).padStart(4, '0')}-${String(
      cursor.monthIndex + 1
    ).padStart(2, '0')}-`;
    let total = 0;
    let synced = 0;
    filteredMemos.forEach((m) => {
      const parts = toIsoDateParts(m.tarikh_terima);
      if (!parts || !parts.iso.startsWith(prefix)) return;
      total += 1;
      if (isDeletableCalendarEventId(m.calendar_event_id)) {
        synced += 1;
      }
    });
    return {
      total,
      synced,
      unsynced: Math.max(0, total - synced)
    };
  }, [cursor, filteredMemos]);

  const selectedMemos = useMemo(() => {
    if (selectedDateIso) {
      return [...(memosByDate.get(selectedDateIso) || [])].sort((a, b) =>
        String(a?.masa_rekod || '').localeCompare(String(b?.masa_rekod || ''))
      );
    }
    const prefix = `${String(cursor.year).padStart(4, '0')}-${String(
      cursor.monthIndex + 1
    ).padStart(2, '0')}-`;
    return filteredMemos
      .filter((m) => {
        const parts = toIsoDateParts(m.tarikh_terima);
        return parts && parts.iso.startsWith(prefix);
      })
      .sort((a, b) => {
        const dateA = String(a?.tarikh_terima || '').split('T')[0].trim();
        const dateB = String(b?.tarikh_terima || '').split('T')[0].trim();
        if (dateA !== dateB) {
          return dateB.localeCompare(dateA);
        }
        return String(b?.masa_rekod || '').localeCompare(String(a?.masa_rekod || ''));
      });
  }, [selectedDateIso, memosByDate, cursor, filteredMemos]);

  const shiftMonth = (delta) => {
    setSelectedDateIso('');
    setCursor((prev) => {
      const nextDate = new Date(prev.year, prev.monthIndex + delta, 1);
      return {
        year: nextDate.getFullYear(),
        monthIndex: nextDate.getMonth()
      };
    });
  };

  const resetToToday = () => {
    const parts = toIsoDateParts(getTodayIsoMY());
    setSelectedDateIso('');
    if (parts) {
      setCursor({ year: parts.year, monthIndex: parts.month - 1 });
      return;
    }
    const now = new Date();
    setCursor({ year: now.getFullYear(), monthIndex: now.getMonth() });
  };

  return (
    <section className="p-5 sm:p-8 space-y-5 fade-in-panel">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Jadual &amp; Pengesahan
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-100 tracking-tight">
            Kalendar Pengesahan Memo
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeViewTab === 'RASMI' ? (
            <button
              type="button"
              onClick={() => setLocalRefreshCount((prev) => prev + 1)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 shadow-xs inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Segar Semula Kalendar</span>
            </button>
          ) : (
            <select
              aria-label="Tapis kalendar mengikut sektor"
              value={sektorFilter}
              onChange={(e) => {
                setSektorFilter(e.target.value);
                setSelectedDateIso('');
              }}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 dark:focus:ring-teal-400 motion-safe:transition-colors motion-safe:duration-150"
            >
              <option value="">Semua Sektor</option>
              {sektorOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}

          {typeof onBack === 'function' && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Menu Utama</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Mod paparan kalendar"
        className="flex flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none snap-x snap-mandatory sm:flex-wrap sm:overflow-visible border-b border-slate-200 dark:border-slate-800 pb-3"
      >
        <button
          id={rasmiTabId}
          type="button"
          role="tab"
          aria-selected={activeViewTab === 'RASMI'}
          aria-controls={rasmiPanelId}
          onClick={() => setActiveViewTab('RASMI')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold snap-start shrink-0 whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 cursor-pointer inline-flex items-center gap-2 ${
            activeViewTab === 'RASMI'
              ? 'bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950 shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <CalendarDays className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Kalendar Rasmi (RSVP)</span>
        </button>

        <button
          id={dalamanTabId}
          type="button"
          role="tab"
          aria-selected={activeViewTab === 'DALAMAN'}
          aria-controls={dalamanPanelId}
          onClick={() => setActiveViewTab('DALAMAN')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold snap-start shrink-0 whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 cursor-pointer inline-flex items-center gap-2 tabular-nums ${
            activeViewTab === 'DALAMAN'
              ? 'bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950 shadow-xs'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Grid Rekod Dalaman ({safeMemos.length})</span>
        </button>
      </div>

      {activeViewTab === 'RASMI' && (
        <div
          id={rasmiPanelId}
          role="tabpanel"
          aria-labelledby={rasmiTabId}
          className="bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 sm:p-4 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-semibold">
              Paparan langsung Google Calendar rasmi PPD Alor Gajah{' '}
              <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 ml-1">
                Asia/Kuala_Lumpur
              </span>
            </span>
            <a
              href={GOOGLE_CALENDAR_EMBED_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3 py-1.5 rounded-lg font-bold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] inline-flex items-center gap-1.5"
            >
              <span>Buka Tab Baharu</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </a>
          </div>
          <div className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white">
            <iframe
              key={`${refreshKey}-${localRefreshCount}`}
              src={GOOGLE_CALENDAR_EMBED_URL}
              title="Kalendar Rasmi Memo@AG (RSVP)"
              loading="lazy"
              className="w-full h-[600px] sm:h-[700px] border-0 block bg-white"
            />
          </div>
        </div>
      )}

      {activeViewTab === 'DALAMAN' && (
      <div
        id={dalamanPanelId}
        role="tabpanel"
        aria-labelledby={dalamanTabId}
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4 min-w-0">
          <div className="space-y-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarDays
                  className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0"
                  aria-hidden="true"
                />
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100 tabular-nums truncate">
                  {MONTH_NAMES_MY[cursor.monthIndex]} {cursor.year}
                </h2>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={resetToToday}
                  className="min-h-[44px] px-3 py-2 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Hari Ini</span>
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  aria-label="Bulan sebelumnya"
                  className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  aria-label="Bulan seterusnya"
                  className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800">
                {monthSummary.total} memo
              </span>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {monthSummary.synced} kalendar
              </span>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  monthSummary.unsynced > 0
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {monthSummary.unsynced} belum segerak
              </span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase pb-1">
            {WEEKDAY_NAMES_MY.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 tabular-nums">
            {calendarCells.map((cell) => {
              if (cell.isPad) {
                return (
                  <div
                    key={cell.key}
                    className="h-16 rounded-xl bg-slate-50/70 dark:bg-slate-800/20"
                  />
                );
              }

              const isSelected = selectedDateIso === cell.iso;
              const cellLabel = `${cell.day} ${MONTH_NAMES_MY[cursor.monthIndex]} ${cursor.year}${cell.count > 0 ? `, ${cell.count} memo` : ''}${cell.isToday ? ', hari ini' : ''}`;

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() =>
                    setSelectedDateIso((prev) => (prev === cell.iso ? '' : cell.iso))
                  }
                  aria-pressed={isSelected}
                  aria-label={cellLabel}
                  className={`h-16 rounded-xl border p-1 sm:p-1.5 flex flex-col justify-between text-left motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer ${
                    isSelected
                      ? 'border-teal-700 bg-teal-50 dark:border-teal-400 dark:bg-teal-950/60 ring-2 ring-teal-700 dark:ring-teal-400'
                      : cell.count > 0
                        ? 'border-teal-200 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/25 hover:bg-teal-50 dark:hover:bg-teal-950/45'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  } ${cell.isToday && !isSelected ? 'ring-1 ring-teal-700/50 dark:ring-teal-400/50' : ''}`}
                >
                  <span className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`font-mono text-xs font-bold leading-none ${
                        cell.isToday
                          ? 'text-teal-700 dark:text-teal-400 underline underline-offset-2'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {cell.day}
                    </span>
                  </span>
                  {cell.count > 0 && (
                    <span className="inline-flex items-center gap-1 self-start px-1 sm:px-1.5 py-0.5 rounded-md font-mono text-[10px] font-extrabold bg-teal-700 text-white dark:bg-teal-400 dark:text-slate-950 leading-none">
                      {cell.count}
                      {cell.hasCalendarEvent && (
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-emerald-300 dark:bg-emerald-700 shrink-0"
                        />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
                {selectedDateIso
                  ? `Rekod Tarikh ${formatDateMY(selectedDateIso)}`
                  : `Semua Rekod ${MONTH_NAMES_MY[cursor.monthIndex]} ${cursor.year}`}
              </h2>
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {selectedMemos.length} rekod dipaparkan
              </p>
            </div>
            {selectedDateIso && (
              <button
                type="button"
                onClick={() => setSelectedDateIso('')}
                className="min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shrink-0 motion-safe:transition-colors motion-safe:duration-150 motion-safe:active:scale-[0.98] cursor-pointer"
              >
                Papar Bulan
              </button>
            )}
          </div>

          {selectedMemos.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="Tiada memo pada tarikh/bulan ini."
              description="Pilih tarikh bertanda pada kalendar atau tukar bulan."
            />
          ) : (
            <div className="space-y-2.5 max-h-[520px] overflow-y-auto custom-scrollbar pr-1">
              {selectedMemos.map((memo) => {
                const hasEvent = isDeletableCalendarEventId(memo.calendar_event_id);
                const canSelect = typeof onSelectMemo === 'function';
                const refLabel = memo.no_rujukan || `memo #${memo.id}`;
                const cardBody = (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <span className="font-bold text-teal-700 dark:text-teal-400 break-words">
                        {memo.no_rujukan || 'TIADA RUJUKAN'}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 shrink-0">
                        {!selectedDateIso && memo.tarikh_terima && (
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {formatDateMY(memo.tarikh_terima)}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{memo.masa_rekod || '08:00'}</span>
                        </span>
                      </span>
                    </div>
                    <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100 leading-snug break-words">
                      {memo.tajuk_program || '-'}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span className="break-words">
                        {stripSektorCode(memo.sektor) || '-'} • {memo.unit || 'Belum ditetapkan'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${
                          hasEvent
                            ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {hasEvent ? 'Kalendar Aktif' : 'Belum Segerak'}
                      </span>
                    </div>
                  </>
                );

                return (
                  <article
                    key={memo.id}
                    className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 p-3.5 space-y-2 ${
                      canSelect
                        ? 'hover:border-teal-300 dark:hover:border-teal-700 motion-safe:transition-colors motion-safe:duration-150'
                        : ''
                    }`}
                  >
                    {canSelect ? (
                      <button
                        type="button"
                        onClick={() => onSelectMemo(memo)}
                        aria-label={`Lihat butiran ${refLabel}`}
                        className="w-full min-h-[44px] text-left space-y-1.5 rounded-lg cursor-pointer"
                      >
                        {cardBody}
                      </button>
                    ) : (
                      <div className="space-y-1.5">{cardBody}</div>
                    )}
                    {isSafeHttpUrl(memo.file_url) && (
                      <a
                        href={memo.file_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1 text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline motion-safe:transition-colors motion-safe:duration-150"
                      >
                        <span>Buka Salinan Dokumen</span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
      )}
    </section>
  );
}

export default CalendarPage;