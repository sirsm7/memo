import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, Users, X } from "lucide-react";
import { normalizeEmail, stripSektorCode } from "../lib/formatters.js";

const MAX_SEARCH_RESULTS = 15;

export function RecipientPicker({
  pegawaiList = [],
  sektor = "",
  onSektorChange,
  unit = "",
  onUnitChange,
  selectedRecipients = [],
  onSelectedChange,
  allowedSektors = null,
  isGlobalScope = true,
  searchLabel = "Carian Pantas Pegawai",
  searchHint = "(Auto-lengkap Sektor & Unit)",
  searchPlaceholder = "",
  sektorLabel = "Sektor Utama",
  sektorPlaceholder = "-- PILIH SEKTOR --",
  unitLabel = "Unit",
  unitPlaceholder = "-- PILIH UNIT --",
  unitDisabledPlaceholder = "Pilih Sektor Dahulu",
  recipientsLabel = "Penerima Terpilih (Rentas Sektor)",
  emptyListText = "Sila Pilih Unit Atau Gunakan Carian Pantas Dahulu",
  emptyTagsText = "Belum ada penerima dipilih...",
  showEmailPreview = false,
  emailLabel = "Alamat Emel Penerima (Auto)",
  showSektorInRow = false,
  recipientListTitlePrefix = "",
  required = false,
  disabled = false,
  listHeightClass = "h-52",
  errorMessage = "",
  idPrefix = "",
}) {
  const reactId = useId();
  const baseId = idPrefix || `recipient-picker-${reactId.replace(/:/g, "")}`;
  const searchInputId = `${baseId}-search`;
  const listboxId = `${baseId}-listbox`;
  const sektorSelectId = `${baseId}-sektor`;
  const unitSelectId = `${baseId}-unit`;
  const emailTextareaId = `${baseId}-email`;

  const searchWrapperRef = useRef(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [activeOptionIdx, setActiveOptionIdx] = useState(-1);

  const safePegawaiList = useMemo(
    () => (Array.isArray(pegawaiList) ? pegawaiList.filter(Boolean) : []),
    [pegawaiList],
  );

  const allowedSektorSet = useMemo(() => {
    if (!Array.isArray(allowedSektors)) {
      return null;
    }
    return new Set(
      allowedSektors.map((item) => String(item || "").trim()).filter(Boolean),
    );
  }, [allowedSektors]);

  const scopedPegawaiList = useMemo(() => {
    if (!allowedSektorSet) {
      return safePegawaiList;
    }
    return safePegawaiList.filter((p) =>
      allowedSektorSet.has(String(p.sektor || "").trim()),
    );
  }, [safePegawaiList, allowedSektorSet]);

  const sektorOptions = useMemo(() => {
    if (allowedSektorSet) {
      return Array.from(allowedSektorSet).sort((a, b) => a.localeCompare(b));
    }
    const setSektor = new Set();
    safePegawaiList.forEach((p) => {
      if (p.sektor) {
        setSektor.add(p.sektor);
      }
    });
    return Array.from(setSektor).sort((a, b) => a.localeCompare(b));
  }, [safePegawaiList, allowedSektorSet]);

  const unitOptions = useMemo(() => {
    if (!sektor) {
      return [];
    }
    const setUnit = new Set();
    scopedPegawaiList.forEach((p) => {
      if (p.sektor === sektor && p.unit) {
        setUnit.add(p.unit);
      }
    });
    return Array.from(setUnit).sort((a, b) => a.localeCompare(b));
  }, [scopedPegawaiList, sektor]);

  const unitPegawaiList = useMemo(() => {
    if (!sektor || !unit) {
      return [];
    }
    return scopedPegawaiList
      .filter((p) => p.sektor === sektor && p.unit === unit && p.emel_rasmi)
      .sort((a, b) => String(a.nama || "").localeCompare(String(b.nama || "")));
  }, [scopedPegawaiList, sektor, unit]);

  const selectedEmailSet = useMemo(() => {
    const set = new Set();
    (Array.isArray(selectedRecipients) ? selectedRecipients : []).forEach(
      (item) => {
        const cleanEmail = normalizeEmail(item?.emel);
        if (cleanEmail) {
          set.add(cleanEmail);
        }
      },
    );
    return set;
  }, [selectedRecipients]);

  const searchResults = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    if (trimmed.length < 2) {
      return [];
    }
    return scopedPegawaiList
      .filter(
        (p) =>
          p.emel_rasmi &&
          ((p.nama && String(p.nama).toLowerCase().includes(trimmed)) ||
            (p.sektor && String(p.sektor).toLowerCase().includes(trimmed)) ||
            (p.unit && String(p.unit).toLowerCase().includes(trimmed))),
      )
      .slice(0, MAX_SEARCH_RESULTS);
  }, [scopedPegawaiList, searchQuery]);

  const emailPreviewValue = useMemo(
    () =>
      (Array.isArray(selectedRecipients) ? selectedRecipients : [])
        .map((item) => String(item?.emel || "").trim())
        .filter(Boolean)
        .join(", "),
    [selectedRecipients],
  );

  const allInUnitSelected = useMemo(() => {
    if (unitPegawaiList.length === 0) {
      return false;
    }
    return unitPegawaiList.every((p) =>
      selectedEmailSet.has(normalizeEmail(p.emel_rasmi)),
    );
  }, [unitPegawaiList, selectedEmailSet]);

  useEffect(() => {
    if (!isDropdownOpen) {
      return undefined;
    }
    const handleOutsideClick = (event) => {
      if (
        searchWrapperRef.current &&
        !searchWrapperRef.current.contains(event.target)
      ) {
        setIsDropdownOpen(false);
        setActiveOptionIdx(-1);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick, {
      passive: true,
    });
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [isDropdownOpen]);

  const addRecipient = (emel, nama) => {
    if (disabled || typeof onSelectedChange !== "function") {
      return;
    }
    const rawEmail = String(emel || "").trim();
    const key = normalizeEmail(rawEmail);
    if (!key || selectedEmailSet.has(key)) {
      return;
    }
    const nextList = [
      ...(Array.isArray(selectedRecipients) ? selectedRecipients : []),
      { emel: rawEmail, nama: String(nama || rawEmail).trim() },
    ];
    onSelectedChange(nextList);
  };

  const removeRecipient = (emel) => {
    if (disabled || typeof onSelectedChange !== "function") {
      return;
    }
    const targetKey = normalizeEmail(emel);
    const nextList = (
      Array.isArray(selectedRecipients) ? selectedRecipients : []
    ).filter((item) => normalizeEmail(item?.emel) !== targetKey);
    onSelectedChange(nextList);
  };

  const handleToggleRecipient = (pegawai, checked) => {
    if (checked) {
      addRecipient(pegawai.emel_rasmi, pegawai.nama);
    } else {
      removeRecipient(pegawai.emel_rasmi);
    }
  };

  const handleToggleAllInUnit = () => {
    if (
      disabled ||
      typeof onSelectedChange !== "function" ||
      unitPegawaiList.length === 0
    ) {
      return;
    }
    const unitEmailKeys = new Set(
      unitPegawaiList.map((p) => normalizeEmail(p.emel_rasmi)),
    );
    const currentList = Array.isArray(selectedRecipients)
      ? selectedRecipients
      : [];

    if (allInUnitSelected) {
      onSelectedChange(
        currentList.filter(
          (item) => !unitEmailKeys.has(normalizeEmail(item?.emel)),
        ),
      );
      return;
    }

    const nextList = [...currentList];
    const seen = new Set(selectedEmailSet);
    unitPegawaiList.forEach((p) => {
      const key = normalizeEmail(p.emel_rasmi);
      if (key && !seen.has(key)) {
        seen.add(key);
        nextList.push({
          emel: String(p.emel_rasmi).trim(),
          nama: String(p.nama || p.emel_rasmi).trim(),
        });
      }
    });
    onSelectedChange(nextList);
  };

  const handleSelectFromSearch = (pegawai) => {
    if (!pegawai || disabled) {
      return;
    }
    if (typeof onSektorChange === "function" && pegawai.sektor) {
      onSektorChange(pegawai.sektor);
    }
    if (typeof onUnitChange === "function" && pegawai.unit) {
      onUnitChange(pegawai.unit);
    }
    addRecipient(pegawai.emel_rasmi, pegawai.nama);
    setSearchQuery("");
    setIsDropdownOpen(false);
    setActiveOptionIdx(-1);
  };

  const handleSektorSelect = (event) => {
    const nextSektor = event.target.value;
    if (typeof onSektorChange === "function") {
      onSektorChange(nextSektor);
    }
    if (typeof onUnitChange === "function") {
      onUnitChange("");
    }
  };

  const handleUnitSelect = (event) => {
    if (typeof onUnitChange === "function") {
      onUnitChange(event.target.value);
    }
  };

  const handleSearchInputChange = (event) => {
    const value = event.target.value;
    setSearchQuery(value);
    setActiveOptionIdx(-1);
    setIsDropdownOpen(value.trim().length >= 2);
  };

  const handleSearchKeyDown = (event) => {
    if (event.key === "Escape") {
      setIsDropdownOpen(false);
      setActiveOptionIdx(-1);
      return;
    }
    if (!isDropdownOpen || searchResults.length === 0) {
      if (event.key === "Enter" && searchQuery.trim().length > 0) {
        event.preventDefault();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveOptionIdx((prev) => (prev + 1) % searchResults.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveOptionIdx((prev) =>
        prev <= 0 ? searchResults.length - 1 : prev - 1,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const targetIdx = activeOptionIdx >= 0 ? activeOptionIdx : 0;
      handleSelectFromSearch(searchResults[targetIdx]);
    }
  };

  const resolvedSearchPlaceholder =
    searchPlaceholder ||
    (isGlobalScope
      ? "Taip nama pegawai untuk carian pantas..."
      : "Taip nama pegawai seliaan anda...");

  const resolvedListTitle = recipientListTitlePrefix
    ? `${recipientListTitlePrefix} (${unit})`
    : isGlobalScope
      ? `Senarai Pegawai (${unit})`
      : `Pegawai Seliaan Anda (${unit})`;

  const showResultsPanel = isDropdownOpen && searchQuery.trim().length >= 2;
  const activeOptionId =
    showResultsPanel && activeOptionIdx >= 0 && searchResults[activeOptionIdx]
      ? `${baseId}-opt-${activeOptionIdx}`
      : undefined;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div
        ref={searchWrapperRef}
        className="col-span-1 md:col-span-2 relative z-30"
      >
        <label
          htmlFor={searchInputId}
          className="block text-xs font-bold text-ink uppercase tracking-wider mb-1.5"
        >
          {searchLabel}{" "}
          {searchHint && <span className="text-info-ink">{searchHint}</span>}
        </label>
        <div className="relative">
          <Search
            className="w-4 h-4 text-accent-primary absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id={searchInputId}
            type="text"
            value={searchQuery}
            onChange={handleSearchInputChange}
            onFocus={() => {
              if (searchQuery.trim().length >= 2) {
                setIsDropdownOpen(true);
              }
            }}
            onKeyDown={handleSearchKeyDown}
            disabled={disabled}
            autoComplete="off"
            role="combobox"
            aria-expanded={showResultsPanel}
            aria-controls={showResultsPanel ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            placeholder={resolvedSearchPlaceholder}
            className="w-full min-h-[44px] pl-10 pr-11 py-2.5 bg-accent-primary-soft border border-accent-primary/35 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent-primary focus:bg-surface-elevated motion-safe:transition-colors motion-safe:duration-150 text-sm font-semibold text-ink placeholder:text-ink-muted disabled:opacity-60 disabled:cursor-not-allowed"
          />
          {searchQuery && !disabled && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setIsDropdownOpen(false);
                setActiveOptionIdx(-1);
              }}
              aria-label="Kosongkan carian pegawai"
              className="absolute right-0 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface rounded-lg motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {showResultsPanel && (
          <div
            id={listboxId}
            role="listbox"
            aria-label="Cadangan carian pegawai"
            className="absolute z-50 w-full mt-1.5 bg-surface-elevated border border-border-strong rounded-xl shadow-card-accent max-h-60 overflow-y-auto custom-scrollbar"
          >
            {searchResults.length === 0 ? (
              <div className="p-3.5 text-sm text-ink-muted italic text-center font-medium">
                {isGlobalScope
                  ? "Tiada padanan rekod dijumpai..."
                  : "Tiada padanan di dalam sektor anda..."}
              </div>
            ) : (
              searchResults.map((p, idx) => {
                const isActive = idx === activeOptionIdx;
                const isAlreadySelected = selectedEmailSet.has(
                  normalizeEmail(p.emel_rasmi),
                );
                const subtitle = isGlobalScope
                  ? `${stripSektorCode(p.sektor)} - ${p.unit || ""}`
                  : p.unit || "";

                return (
                  <button
                    key={p.id ?? `${p.emel_rasmi}-${idx}`}
                    id={`${baseId}-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isAlreadySelected}
                    onMouseEnter={() => setActiveOptionIdx(idx)}
                    onClick={() => handleSelectFromSearch(p)}
                    className={`w-full min-h-[44px] text-left px-3.5 py-2.5 border-b last:border-b-0 border-border-subtle motion-safe:transition-colors motion-safe:duration-150 cursor-pointer flex items-center justify-between gap-2 ${
                      isActive
                        ? "bg-accent-primary-soft"
                        : "hover:bg-accent-primary-soft/70"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-ink truncate">
                        {p.nama}
                      </span>
                      <span className="block text-xs text-ink-muted font-medium mt-0.5 truncate">
                        {subtitle}
                      </span>
                    </span>
                    {isAlreadySelected && (
                      <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold bg-success-soft text-success-ink border border-success/30">
                        Dipilih
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      <div className="col-span-1 z-10 min-w-0">
        <label
          htmlFor={sektorSelectId}
          className="block text-xs font-bold text-ink uppercase tracking-wider mb-1.5"
        >
          {sektorLabel} {required && <span className="text-critical">*</span>}
        </label>
        <select
          id={sektorSelectId}
          value={sektor}
          onChange={handleSektorSelect}
          required={required}
          disabled={disabled}
          className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface border border-border-strong rounded-lg text-sm font-medium text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
        >
          <option value="">{sektorPlaceholder}</option>
          {sektorOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-1 z-10 min-w-0">
        <label
          htmlFor={unitSelectId}
          className="block text-xs font-bold text-ink uppercase tracking-wider mb-1.5"
        >
          {unitLabel} {required && <span className="text-critical">*</span>}
        </label>
        <select
          id={unitSelectId}
          value={unit}
          onChange={handleUnitSelect}
          required={required}
          disabled={disabled || !sektor}
          className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface border border-border-strong rounded-lg text-sm font-medium text-ink focus:bg-surface-elevated focus:outline-none focus:ring-2 focus:ring-accent-primary disabled:opacity-60 disabled:cursor-not-allowed motion-safe:transition-colors motion-safe:duration-150"
        >
          <option value="">
            {sektor ? unitPlaceholder : unitDisabledPlaceholder}
          </option>
          {unitOptions.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </div>

      <div className="col-span-1 md:col-span-2 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-xs font-bold text-ink uppercase tracking-wider">
            {recipientsLabel}{" "}
            {required && <span className="text-critical">*</span>}
          </span>
          {selectedRecipients.length > 0 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] tabular-nums whitespace-nowrap">
              {selectedRecipients.length} dipilih
            </span>
          )}
        </div>

        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-2.5 mb-3 min-h-[52px] p-2.5 bg-surface-elevated border border-border-strong rounded-lg shadow-xs focus-within:ring-2 focus-within:ring-accent-primary"
        >
          {selectedRecipients.length === 0 ? (
            <span className="text-sm text-ink-muted italic px-1">
              {emptyTagsText}
            </span>
          ) : (
            selectedRecipients.map((item) => (
              <span
                key={normalizeEmail(item.emel)}
                className="inline-flex items-center max-w-full bg-info-soft text-info-ink text-xs font-bold pl-3 pr-1 rounded-full border border-info/30 shadow-xs"
              >
                <span className="truncate py-1.5">{item.nama}</span>
                <button
                  type="button"
                  onClick={() => removeRecipient(item.emel)}
                  disabled={disabled}
                  aria-label={`Buang ${item.nama}`}
                  className="ml-1 min-h-[44px] min-w-[44px] -my-1 flex items-center justify-center rounded-full text-info-ink hover:text-critical-ink hover:bg-critical-soft motion-safe:transition-colors motion-safe:duration-150 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </span>
            ))
          )}
        </div>

        <div
          className={`w-full px-3 py-2 border border-border-strong rounded-lg bg-surface ${listHeightClass} overflow-y-auto custom-scrollbar shadow-inner`}
        >
          {sektor && unit ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-border-subtle sticky top-0 bg-surface z-10 pt-1">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-muted uppercase min-w-0">
                  <Users
                    className="w-3.5 h-3.5 text-accent-primary shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{resolvedListTitle}</span>
                </span>
                <button
                  type="button"
                  onClick={handleToggleAllInUnit}
                  disabled={disabled || unitPegawaiList.length === 0}
                  className="min-h-[44px] px-3 py-1.5 text-xs font-bold text-info-ink bg-info-soft hover:bg-accent-primary hover:text-white dark:hover:text-[#0B1730] border border-info/30 rounded-lg motion-safe:transition-colors motion-safe:duration-150 cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Pilih Semua / Batal
                </button>
              </div>

              {unitPegawaiList.length === 0 ? (
                <p className="text-sm text-ink-muted italic py-3 px-1">
                  Tiada pegawai berdaftar dalam unit ini.
                </p>
              ) : (
                <div className="space-y-1">
                  {unitPegawaiList.map((p, idx) => {
                    const isChecked = selectedEmailSet.has(
                      normalizeEmail(p.emel_rasmi),
                    );
                    const checkId = `${baseId}-chk-${idx}`;
                    return (
                      <label
                        key={p.id ?? `${p.emel_rasmi}-${idx}`}
                        htmlFor={checkId}
                        className={`min-h-[44px] flex items-center px-2.5 py-2 rounded-lg border motion-safe:transition-colors motion-safe:duration-150 cursor-pointer select-none ${
                          isChecked
                            ? "bg-accent-primary-soft border-accent-primary/35"
                            : "border-transparent hover:bg-surface-elevated hover:border-border-subtle"
                        } ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
                      >
                        <input
                          id={checkId}
                          type="checkbox"
                          checked={isChecked}
                          disabled={disabled}
                          onChange={(event) =>
                            handleToggleRecipient(p, event.target.checked)
                          }
                          className="w-4 h-4 accent-accent-primary rounded border-border-strong focus:ring-accent-primary cursor-pointer shrink-0"
                        />
                        <span className="ml-3 text-sm font-medium text-ink min-w-0 flex-1 break-words">
                          {p.nama}
                          {showSektorInRow && p.sektor && (
                            <span className="text-[11px] text-ink-muted ml-1.5 font-normal">
                              ({stripSektorCode(p.sektor)})
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="text-ink-muted italic text-sm py-3 px-1">
              {emptyListText}
            </div>
          )}
        </div>

        {errorMessage && (
          <p role="alert" className="mt-2 text-xs font-bold text-critical-ink">
            {errorMessage}
          </p>
        )}
      </div>

      {showEmailPreview && (
        <div className="col-span-1 md:col-span-2 min-w-0">
          <label
            htmlFor={emailTextareaId}
            className="block text-xs font-bold text-ink uppercase tracking-wider mb-1.5"
          >
            {emailLabel} {required && <span className="text-critical">*</span>}
          </label>
          <textarea
            id={emailTextareaId}
            readOnly
            rows={2}
            value={emailPreviewValue}
            placeholder="Emel penerima akan dijana secara automatik..."
            className="w-full px-3.5 py-2.5 border border-border-strong rounded-lg bg-surface text-ink-muted text-xs font-mono cursor-not-allowed custom-scrollbar focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}

export default RecipientPicker;
