import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Zap } from "lucide-react";
import {
  getActiveWordContextAtCursor,
  splitTextByIssues,
} from "../lib/spellcheck/engine.js";
import {
  analyzeSpellText,
  ensureSpellcheckReady,
  subscribeSpellcheckUpdates,
  suggestSpellCompletions,
} from "../lib/spellcheck/service.js";

const DEFAULT_DEBOUNCE_MS = 120;
const DEFAULT_COMPLETION_LIMIT = 8;

export function applySpellReplacement(
  rawText,
  startIdx,
  endIdx,
  replacementWord,
  appendSpace = false,
) {
  const source = String(rawText || "");
  const cleanWord = String(replacementWord || "")
    .trim()
    .toUpperCase();
  if (!source || !cleanWord) {
    return { text: source, caret: source.length };
  }

  const safeStart = Math.max(0, Math.min(Number(startIdx) || 0, source.length));
  const safeEnd = Math.max(
    safeStart,
    Math.min(Number(endIdx) || safeStart, source.length),
  );
  const afterText = source.slice(safeEnd);
  const suffixSpace = appendSpace && !/^\s/.test(afterText) ? " " : "";
  const collapsedPrefix = (
    source.slice(0, safeStart) +
    cleanWord +
    suffixSpace
  ).replace(/\s{2,}/g, " ");
  const collapsedAfter = afterText.replace(/\s{2,}/g, " ");
  const updatedText = (collapsedPrefix + collapsedAfter).replace(
    /\s{2,}/g,
    " ",
  );
  const nextCaret = Math.min(collapsedPrefix.length, updatedText.length);

  return { text: updatedText, caret: nextCaret };
}

export function SpellcheckAssistant({
  value = "",
  caretPos = null,
  isFocused = false,
  enabled = true,
  dbConnected = true,
  headerLabel = "Semakan Ejaan Masa Nyata (BM & EN)",
  ignoredWords = null,
  onIgnoreWord = null,
  onApplyReplacement,
  completionLimit = DEFAULT_COMPLETION_LIMIT,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  className = "",
}) {
  const initialText = String(value || "");
  const initialCaret =
    typeof caretPos === "number" ? caretPos : initialText.length;

  const prevTextRef = useRef(initialText);
  const [debouncedState, setDebouncedState] = useState({
    text: initialText,
    caret: initialCaret,
  });
  const [dictVersion, setDictVersion] = useState(0);
  const [internalIgnored, setInternalIgnored] = useState(() => new Set());

  const isControlledIgnored =
    ignoredWords instanceof Set || Array.isArray(ignoredWords);

  useEffect(() => {
    const unsubscribe = subscribeSpellcheckUpdates(() => {
      setDictVersion((prev) => prev + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!enabled || !dbConnected || !isFocused) {
      return;
    }
    ensureSpellcheckReady().catch(() => {});
  }, [enabled, dbConnected, isFocused]);

  useEffect(() => {
    if (!enabled || !dbConnected) {
      return undefined;
    }

    const nextText = String(value || "");
    const nextCaret = typeof caretPos === "number" ? caretPos : nextText.length;

    if (!nextText.trim()) {
      prevTextRef.current = nextText;
      setDebouncedState((prev) =>
        prev.text === nextText && prev.caret === 0
          ? prev
          : { text: nextText, caret: 0 },
      );
      if (!isControlledIgnored) {
        setInternalIgnored((prev) => (prev.size === 0 ? prev : new Set()));
      }
      return undefined;
    }

    if (nextText === prevTextRef.current) {
      setDebouncedState((prev) =>
        prev.text === nextText && prev.caret === nextCaret
          ? prev
          : { text: nextText, caret: nextCaret },
      );
      return undefined;
    }

    const timerId = window.setTimeout(() => {
      prevTextRef.current = nextText;
      setDebouncedState({ text: nextText, caret: nextCaret });
    }, debounceMs);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [value, caretPos, enabled, dbConnected, debounceMs, isControlledIgnored]);

  const ignoredSet = useMemo(() => {
    if (ignoredWords instanceof Set) {
      return ignoredWords;
    }
    if (Array.isArray(ignoredWords)) {
      return new Set(
        ignoredWords.map((item) =>
          String(item || "")
            .trim()
            .toUpperCase(),
        ),
      );
    }
    return internalIgnored;
  }, [ignoredWords, internalIgnored]);

  const analysis = useMemo(() => {
    if (!enabled || !dbConnected || !debouncedState.text.trim()) {
      return {
        activeCtx: { word: "", upperWord: "", start: 0, end: 0, caretPos: 0 },
        completionSuggestions: [],
        issues: [],
        previewSegments: [],
      };
    }

    const activeCtx = getActiveWordContextAtCursor(
      debouncedState.text,
      debouncedState.caret,
    );
    const completionSuggestions =
      isFocused && activeCtx.upperWord.length >= 2
        ? suggestSpellCompletions(activeCtx.upperWord, completionLimit)
        : [];

    const allIssues = analyzeSpellText(debouncedState.text, {
      preserveOriginalCase: false,
    });
    const isCaretAtWordEnd =
      isFocused &&
      activeCtx.caretPos === activeCtx.end &&
      activeCtx.upperWord.length >= 2;

    const filteredIssues = allIssues.filter((item) => {
      if (ignoredSet.has(item.word)) {
        return false;
      }
      if (
        isCaretAtWordEnd &&
        completionSuggestions.length > 0 &&
        item.start === activeCtx.start &&
        item.end === activeCtx.end
      ) {
        return false;
      }
      return true;
    });

    const previewSegments =
      filteredIssues.length > 0
        ? splitTextByIssues(debouncedState.text, filteredIssues)
        : [];

    return {
      activeCtx,
      completionSuggestions,
      issues: filteredIssues,
      previewSegments,
    };
  }, [
    enabled,
    dbConnected,
    debouncedState.text,
    debouncedState.caret,
    isFocused,
    completionLimit,
    ignoredSet,
    dictVersion,
  ]);

  const handleApply = (startIdx, endIdx, replacementWord, appendSpace) => {
    if (typeof onApplyReplacement !== "function") {
      return;
    }
    const baseText = debouncedState.text;
    const { text: updatedText, caret: nextCaret } = applySpellReplacement(
      baseText,
      startIdx,
      endIdx,
      replacementWord,
      appendSpace,
    );
    prevTextRef.current = updatedText;
    setDebouncedState({ text: updatedText, caret: nextCaret });
    onApplyReplacement(updatedText, nextCaret);
  };

  const handleIgnore = (word) => {
    const cleanWord = String(word || "")
      .trim()
      .toUpperCase();
    if (!cleanWord) {
      return;
    }
    if (typeof onIgnoreWord === "function") {
      onIgnoreWord(cleanWord);
    }
    if (!isControlledIgnored) {
      setInternalIgnored((prev) => {
        const next = new Set(prev);
        next.add(cleanWord);
        return next;
      });
    }
  };

  const preventInputBlur = (event) => {
    event.preventDefault();
  };

  const hasCompletions = analysis.completionSuggestions.length > 0;
  const hasIssues = analysis.issues.length > 0;
  const hasContent = enabled && dbConnected && (hasCompletions || hasIssues);

  return (
    <div
      aria-live="polite"
      className={`${hasContent ? "mt-2.5 space-y-2.5" : ""} ${className}`}
    >
      {hasContent && hasCompletions && (
        <section className="p-3 bg-info-soft border border-info/30 rounded-xl shadow-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-info-ink min-w-0">
              <Zap className="w-4 h-4 text-info shrink-0" aria-hidden="true" />
              <span className="truncate">
                Cadangan Perkataan (Klik untuk Isi Pantas)
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-melaka-yellow text-melaka-blue border border-[#E5BC0E] whitespace-nowrap tabular-nums">
              {analysis.activeCtx.upperWord}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {analysis.completionSuggestions.map((word) => (
              <button
                key={word}
                type="button"
                title={`Klik untuk lengkapkan "${analysis.activeCtx.upperWord}" kepada "${word}"`}
                onMouseDown={preventInputBlur}
                onClick={() =>
                  handleApply(
                    analysis.activeCtx.start,
                    analysis.activeCtx.end,
                    word,
                    true,
                  )
                }
                className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-surface-elevated hover:bg-accent-primary text-info-ink hover:text-white dark:hover:text-[#0B1730] border border-info/35 shadow-xs motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
              >
                {word}
              </button>
            ))}
          </div>
        </section>
      )}

      {hasContent && hasIssues && (
        <section className="p-3 bg-warning-soft border border-warning/40 border-l-4 border-l-accent-secondary rounded-xl shadow-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-warning-ink min-w-0">
              <AlertTriangle
                className="w-4 h-4 text-warning shrink-0"
                aria-hidden="true"
              />
              <span className="break-words">{headerLabel}</span>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-critical-soft text-critical-ink border border-critical/30 whitespace-nowrap tabular-nums">
              {analysis.issues.length} perkataan disyaki
            </span>
          </div>

          <div className="text-xs font-semibold text-ink bg-surface-elevated p-2.5 rounded-lg border border-warning/35 leading-relaxed break-words uppercase">
            {analysis.previewSegments.map((seg) =>
              seg.isIssue ? (
                <span
                  key={seg.key}
                  className="inline-block bg-critical-soft text-critical-ink font-extrabold px-1 py-0.5 rounded border border-critical/35 underline decoration-wavy decoration-critical mx-0.5"
                >
                  {seg.text}
                </span>
              ) : (
                <span key={seg.key}>{seg.text}</span>
              ),
            )}
          </div>

          <div className="flex flex-col gap-2">
            {analysis.issues.map((issue, idx) => (
              <div
                key={`${issue.word}-${issue.start}-${idx}`}
                className="flex flex-wrap items-center gap-1.5 bg-surface-elevated px-2.5 py-2 rounded-lg border border-border-subtle"
              >
                <span className="text-xs font-extrabold text-critical-ink mr-1">
                  {issue.word} ({issue.lang}):
                </span>

                {Array.isArray(issue.suggestions) &&
                issue.suggestions.length > 0 ? (
                  issue.suggestions.map((sug) => {
                    const isHigh = sug.confidence === "HIGH";
                    return (
                      <button
                        key={`${issue.start}-${sug.word}`}
                        type="button"
                        title={`Klik untuk betulkan "${issue.word}" kepada "${sug.word}"`}
                        onMouseDown={preventInputBlur}
                        onClick={() =>
                          handleApply(issue.start, issue.end, sug.word, false)
                        }
                        className={
                          isHigh
                            ? "min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-success-soft hover:bg-emerald-200 text-success-ink dark:hover:bg-[#134E41] border border-success/35 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                            : "min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold bg-info-soft hover:bg-[#D5E1F7] text-info-ink dark:hover:bg-[#1B3A78] border border-info/30 motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                        }
                      >
                        {sug.word}
                      </button>
                    );
                  })
                ) : (
                  <span className="text-[11px] italic text-ink-muted mr-1">
                    Tiada cadangan automatik
                  </span>
                )}

                <button
                  type="button"
                  title={`Abaikan "${issue.word}" untuk borang semasa`}
                  onMouseDown={preventInputBlur}
                  onClick={() => handleIgnore(issue.word)}
                  className="ml-auto min-h-[44px] px-3 py-1.5 rounded-lg text-[11px] font-bold bg-surface hover:bg-accent-primary-soft text-ink border border-border-strong motion-safe:transition-colors motion-safe:duration-150 cursor-pointer"
                >
                  Abaikan
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default SpellcheckAssistant;
