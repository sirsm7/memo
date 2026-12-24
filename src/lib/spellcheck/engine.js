import {
  ALL_DICT_WORDS,
  BM_SET,
  COMMON_TYPO_MAP,
  EN_SET,
  MALAYSIAN_GIVEN_NAMES,
  PERSON_MULTI_TITLES,
  PERSON_RELATION_MARKERS,
  PERSON_SINGLE_TITLES,
  PERSON_STOP_WORDS,
  WHITELIST_TERMS
} from './dictionaries.js';

const MAX_TITLE_CACHE_SIZE = 3000;
const MAX_SELECTIVE_INVALIDATION_CHANGES = 50;

const BM_SUFFIXES = Object.freeze(['NYA', 'KAH', 'LAH', 'TAH', 'KAN', 'AN', 'I']);

const BM_PREFIXES = Object.freeze([
  'MEMPER', 'DIPER', 'KEBER', 'MENGE', 'PENGE',
  'MENG', 'MENY', 'MEM', 'MEN', 'ME',
  'PENG', 'PENY', 'PEM', 'PEN', 'PE',
  'PER', 'BER', 'BEL', 'BE', 'TER', 'TE', 'DI', 'KE', 'SE'
]);

const EN_PREFIXES = Object.freeze([
  'INTER', 'MULTI', 'MICRO', 'POST', 'PRE', 'NON', 'SUB', 'RE', 'UN', 'CO'
]);

const HYPHEN_PREFIXES = Object.freeze([
  'E', 'PRA', 'PASCA', 'SUB', 'ANTI', 'NON', 'PRE',
  'POST', 'CO', 'INTER', 'MULTI', 'RE', 'UN', 'MICRO'
]);

const EN_SUFFIX_RULES = Object.freeze([
  { suf: 'IES', rep: 'Y' },
  { suf: 'IED', rep: 'Y' },
  { suf: 'ING', rep: '' },
  { suf: 'ING', rep: 'E' },
  { suf: 'ED', rep: '' },
  { suf: 'ED', rep: 'E' },
  { suf: 'ES', rep: '' },
  { suf: 'S', rep: '' },
  { suf: 'ATION', rep: '' },
  { suf: 'ATION', rep: 'E' },
  { suf: 'ATION', rep: 'ATE' },
  { suf: 'TION', rep: 'TE' },
  { suf: 'TION', rep: 'T' },
  { suf: 'TION', rep: '' },
  { suf: 'SION', rep: 'DE' },
  { suf: 'SION', rep: 'D' },
  { suf: 'SION', rep: 'S' },
  { suf: 'MENT', rep: '' },
  { suf: 'MENT', rep: 'E' },
  { suf: 'INESS', rep: 'Y' },
  { suf: 'NESS', rep: '' },
  { suf: 'ILITY', rep: 'LE' },
  { suf: 'ILITY', rep: 'BLE' },
  { suf: 'ITY', rep: '' },
  { suf: 'ITY', rep: 'E' },
  { suf: 'IAL', rep: 'Y' },
  { suf: 'IAL', rep: '' },
  { suf: 'IAL', rep: 'E' },
  { suf: 'AL', rep: '' },
  { suf: 'AL', rep: 'E' },
  { suf: 'ILY', rep: 'Y' },
  { suf: 'LY', rep: '' },
  { suf: 'LY', rep: 'E' },
  { suf: 'ABLE', rep: '' },
  { suf: 'ABLE', rep: 'E' },
  { suf: 'IBLE', rep: '' },
  { suf: 'IBLE', rep: 'E' },
  { suf: 'ER', rep: '' },
  { suf: 'ER', rep: 'E' },
  { suf: 'OR', rep: '' },
  { suf: 'OR', rep: 'E' },
  { suf: 'ATIVE', rep: '' },
  { suf: 'ATIVE', rep: 'E' },
  { suf: 'ATIVE', rep: 'ATE' },
  { suf: 'IVE', rep: '' },
  { suf: 'IVE', rep: 'E' },
  { suf: 'ICAL', rep: '' },
  { suf: 'ICAL', rep: 'E' },
  { suf: 'ICAL', rep: 'Y' },
  { suf: 'ICAL', rep: 'IC' },
  { suf: 'IC', rep: '' },
  { suf: 'IC', rep: 'E' },
  { suf: 'IC', rep: 'Y' },
  { suf: 'IOUS', rep: 'Y' },
  { suf: 'IOUS', rep: 'ION' },
  { suf: 'IOUS', rep: 'E' },
  { suf: 'OUS', rep: '' },
  { suf: 'OUS', rep: 'E' },
  { suf: 'OUS', rep: 'Y' },
  { suf: 'IFUL', rep: 'Y' },
  { suf: 'FUL', rep: '' },
  { suf: 'FUL', rep: 'E' },
  { suf: 'ILESS', rep: 'Y' },
  { suf: 'LESS', rep: '' },
  { suf: 'LESS', rep: 'E' },
  { suf: 'IST', rep: '' },
  { suf: 'IST', rep: 'E' },
  { suf: 'IST', rep: 'Y' },
  { suf: 'ISM', rep: '' },
  { suf: 'ISM', rep: 'E' },
  { suf: 'ISM', rep: 'Y' },
  { suf: 'IARY', rep: 'Y' },
  { suf: 'ARY', rep: '' },
  { suf: 'ARY', rep: 'E' },
  { suf: 'ARY', rep: 'ATE' },
  { suf: 'ORY', rep: '' },
  { suf: 'ORY', rep: 'E' },
  { suf: 'ORY', rep: 'ATE' },
  { suf: 'ANT', rep: '' },
  { suf: 'ANT', rep: 'E' },
  { suf: 'ANT', rep: 'ATE' },
  { suf: 'ENT', rep: '' },
  { suf: 'ENT', rep: 'E' },
  { suf: 'ANCE', rep: '' },
  { suf: 'ANCE', rep: 'E' },
  { suf: 'ANCE', rep: 'ANT' },
  { suf: 'ENCE', rep: '' },
  { suf: 'ENCE', rep: 'E' },
  { suf: 'ENCE', rep: 'ENT' },
  { suf: 'IZATION', rep: '' },
  { suf: 'IZATION', rep: 'E' },
  { suf: 'IZATION', rep: 'Y' },
  { suf: 'ISATION', rep: '' },
  { suf: 'ISATION', rep: 'E' },
  { suf: 'ISATION', rep: 'Y' },
  { suf: 'IZE', rep: '' },
  { suf: 'IZE', rep: 'E' },
  { suf: 'IZE', rep: 'Y' },
  { suf: 'ISE', rep: '' },
  { suf: 'ISE', rep: 'E' },
  { suf: 'ISE', rep: 'Y' }
]);

const ALL_DICT_SET = new Set(ALL_DICT_WORDS);

function buildLengthBuckets(wordsIterable) {
  const buckets = new Map();
  const seen = new Set();
  for (const rawWord of wordsIterable) {
    if (!rawWord || seen.has(rawWord)) continue;
    seen.add(rawWord);
    const len = rawWord.length;
    let bucket = buckets.get(len);
    if (!bucket) {
      bucket = [];
      buckets.set(len, bucket);
    }
    bucket.push(rawWord);
  }
  return buckets;
}

function buildCustomOnlyBuckets(wordsSet) {
  const buckets = new Map();
  wordsSet.forEach((word) => {
    if (!word || ALL_DICT_SET.has(word)) return;
    const len = word.length;
    let bucket = buckets.get(len);
    if (!bucket) {
      bucket = [];
      buckets.set(len, bucket);
    }
    bucket.push(word);
  });
  return buckets;
}

const BASE_DICT_BUCKETS = buildLengthBuckets(ALL_DICT_WORDS);

let activeCustomDictWords = new Set();
let activeCustomOnlyBuckets = new Map();
let activeCustomTypoMap = new Map();
let cachedSortedPhraseEntries = [];

let lastOfficerListRef = null;
let cachedOfficerNameTokens = new Set();

const titleAnalysisCache = new Map();

function hasCommonTypo(word) {
  return Object.prototype.hasOwnProperty.call(COMMON_TYPO_MAP, word);
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTermMatcher(term) {
  const clean = normalizeSpellPhrase(term);
  if (!clean) return null;
  const parts = clean.split(' ').map(escapeRegExp);
  return new RegExp(
    `(^|[^A-ZÀ-ÖØ-Þ0-9])(${parts.join('\\s+')})(?=$|[^A-ZÀ-ÖØ-Þ0-9])`,
    'i'
  );
}

function isPotentialSuggestionMatch(issueWord, candidateWord) {
  if (!issueWord || !candidateWord) return false;
  const maxDist = issueWord.length <= 4 ? 1 : 2;
  if (Math.abs(candidateWord.length - issueWord.length) > maxDist) return false;
  if (
    candidateWord[0] !== issueWord[0] &&
    candidateWord[candidateWord.length - 1] !== issueWord[issueWord.length - 1]
  ) {
    return false;
  }
  return damerauLevenshtein(issueWord, candidateWord) <= maxDist;
}

function invalidateCacheForDiff({
  addedWords = [],
  removedWords = [],
  changedTypos = [],
  removedTypos = []
}) {
  if (titleAnalysisCache.size === 0) {
    return;
  }
  const totalChanges =
    addedWords.length +
    removedWords.length +
    changedTypos.length +
    removedTypos.length;
  if (totalChanges === 0) {
    return;
  }
  if (totalChanges > MAX_SELECTIVE_INVALIDATION_CHANGES) {
    titleAnalysisCache.clear();
    return;
  }

  const alwaysInvalidateMatchers = [];
  const removedWordSet = new Set();

  for (let i = 0; i < removedWords.length; i += 1) {
    const word = removedWords[i];
    removedWordSet.add(word);
    const matcher = buildTermMatcher(word);
    if (matcher) alwaysInvalidateMatchers.push(matcher);
  }

  for (let i = 0; i < changedTypos.length; i += 1) {
    const matcher = buildTermMatcher(changedTypos[i][0]);
    if (matcher) alwaysInvalidateMatchers.push(matcher);
  }

  for (let i = 0; i < removedTypos.length; i += 1) {
    const matcher = buildTermMatcher(removedTypos[i]);
    if (matcher) alwaysInvalidateMatchers.push(matcher);
  }

  const addedWordChecks = [];
  for (let i = 0; i < addedWords.length; i += 1) {
    const word = addedWords[i];
    if (!word) continue;
    addedWordChecks.push({
      word,
      matcher: buildTermMatcher(word)
    });
  }

  for (const [key, entry] of titleAnalysisCache.entries()) {
    const normalizedText = entry.normalizedText;
    let shouldDelete = false;

    for (let i = 0; i < alwaysInvalidateMatchers.length; i += 1) {
      if (alwaysInvalidateMatchers[i].test(normalizedText)) {
        shouldDelete = true;
        break;
      }
    }

    if (!shouldDelete && entry.issues.length > 0) {
      if (removedWordSet.size > 0) {
        for (let i = 0; i < entry.issues.length && !shouldDelete; i += 1) {
          const suggestions = entry.issues[i].suggestions;
          if (!Array.isArray(suggestions)) continue;
          for (let j = 0; j < suggestions.length; j += 1) {
            if (removedWordSet.has(suggestions[j].word)) {
              shouldDelete = true;
              break;
            }
          }
        }
      }

      if (!shouldDelete && addedWordChecks.length > 0) {
        for (let i = 0; i < addedWordChecks.length && !shouldDelete; i += 1) {
          const check = addedWordChecks[i];
          if (check.matcher && check.matcher.test(normalizedText)) {
            shouldDelete = true;
            break;
          }
          for (let j = 0; j < entry.issues.length; j += 1) {
            const issueWord = entry.issues[j].word;
            if (
              issueWord === check.word ||
              isPotentialSuggestionMatch(issueWord, check.word)
            ) {
              shouldDelete = true;
              break;
            }
          }
        }
      }
    }

    if (shouldDelete) {
      titleAnalysisCache.delete(key);
    }
  }
}

function invalidateCacheForOfficerTokens(addedTokens, removedTokens) {
  if (titleAnalysisCache.size === 0) {
    return;
  }
  if (addedTokens.length + removedTokens.length > MAX_SELECTIVE_INVALIDATION_CHANGES) {
    titleAnalysisCache.clear();
    return;
  }

  const addedMatchers = addedTokens.map(buildTermMatcher).filter(Boolean);
  const removedMatchers = removedTokens.map(buildTermMatcher).filter(Boolean);
  if (addedMatchers.length === 0 && removedMatchers.length === 0) {
    return;
  }

  for (const [key, entry] of titleAnalysisCache.entries()) {
    const normalizedText = entry.normalizedText;
    let shouldDelete = false;

    for (let i = 0; i < removedMatchers.length; i += 1) {
      if (removedMatchers[i].test(normalizedText)) {
        shouldDelete = true;
        break;
      }
    }

    if (!shouldDelete && entry.issues.length > 0) {
      for (let i = 0; i < addedMatchers.length; i += 1) {
        if (addedMatchers[i].test(normalizedText)) {
          shouldDelete = true;
          break;
        }
      }
    }

    if (shouldDelete) {
      titleAnalysisCache.delete(key);
    }
  }
}

function buildSortedPhraseEntries(typoMap) {
  const entries = [];
  if (!typoMap || typeof typoMap.forEach !== 'function') {
    return entries;
  }
  typoMap.forEach((kataBetul, kataSalah) => {
    if (typeof kataSalah === 'string' && kataSalah.includes(' ')) {
      entries.push({ kata_salah: kataSalah, kata_betul: kataBetul });
    }
  });
  entries.sort(
    (a, b) =>
      b.kata_salah.length - a.kata_salah.length ||
      a.kata_salah.localeCompare(b.kata_salah)
  );
  return entries;
}

export function normalizeSpellApostrophes(text) {
  return String(text || '').replace(/[\u2018\u2019\u02BC]/g, "'");
}

export function normalizeSpellPhrase(text) {
  return normalizeSpellApostrophes(text).replace(/\s+/g, ' ').trim().toUpperCase();
}

export function clearAnalysisCache() {
  titleAnalysisCache.clear();
}

export function setSpellcheckCustomData({ words, typoMap } = {}) {
  const addedWords = [];
  const removedWords = [];
  const changedTypos = [];
  const removedTypos = [];
  let hasChanged = false;

  if (words instanceof Set || Array.isArray(words)) {
    const nextWords =
      words instanceof Set
        ? words
        : new Set(words.map(normalizeSpellPhrase).filter(Boolean));

    nextWords.forEach((word) => {
      if (!activeCustomDictWords.has(word)) {
        addedWords.push(word);
      }
    });
    activeCustomDictWords.forEach((word) => {
      if (!nextWords.has(word)) {
        removedWords.push(word);
      }
    });

    if (addedWords.length > 0 || removedWords.length > 0) {
      activeCustomDictWords = new Set(nextWords);
      if (
        removedWords.length === 0 &&
        addedWords.length <= MAX_SELECTIVE_INVALIDATION_CHANGES
      ) {
        for (let i = 0; i < addedWords.length; i += 1) {
          const word = addedWords[i];
          if (!word || ALL_DICT_SET.has(word)) continue;
          let bucket = activeCustomOnlyBuckets.get(word.length);
          if (!bucket) {
            bucket = [];
            activeCustomOnlyBuckets.set(word.length, bucket);
          }
          bucket.push(word);
        }
      } else {
        activeCustomOnlyBuckets = buildCustomOnlyBuckets(activeCustomDictWords);
      }
      hasChanged = true;
    }
  }

  if (typoMap instanceof Map) {
    for (const [key, value] of typoMap.entries()) {
      if (!activeCustomTypoMap.has(key) || activeCustomTypoMap.get(key) !== value) {
        changedTypos.push([key, value]);
      }
    }
    for (const key of activeCustomTypoMap.keys()) {
      if (!typoMap.has(key)) {
        removedTypos.push(key);
      }
    }

    if (changedTypos.length > 0 || removedTypos.length > 0) {
      activeCustomTypoMap = new Map(typoMap);
      cachedSortedPhraseEntries = buildSortedPhraseEntries(activeCustomTypoMap);
      hasChanged = true;
    }
  }

  if (!hasChanged) {
    return false;
  }

  invalidateCacheForDiff({
    addedWords,
    removedWords,
    changedTypos,
    removedTypos
  });
  return true;
}

export function setOfficerNames(pegawaiList) {
  const list = Array.isArray(pegawaiList) ? pegawaiList : [];
  if (list === lastOfficerListRef) {
    return cachedOfficerNameTokens;
  }
  lastOfficerListRef = list;

  const nextTokens = new Set();
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    const rawName =
      typeof entry === 'string'
        ? entry
        : String(entry?.nama || entry?.name || entry?.nama_pegawai || '');
    if (!rawName) continue;
    const parts = rawName.toUpperCase().split(/[^A-ZÀ-ÖØ-Þ]+/).filter(Boolean);
    for (let j = 0; j < parts.length; j += 1) {
      const tok = parts[j];
      if (
        tok.length >= 2 &&
        !PERSON_RELATION_MARKERS.has(tok) &&
        !PERSON_SINGLE_TITLES.has(tok)
      ) {
        nextTokens.add(tok);
      }
    }
  }

  const addedTokens = [];
  const removedTokens = [];
  nextTokens.forEach((tok) => {
    if (!cachedOfficerNameTokens.has(tok)) {
      addedTokens.push(tok);
    }
  });
  cachedOfficerNameTokens.forEach((tok) => {
    if (!nextTokens.has(tok)) {
      removedTokens.push(tok);
    }
  });

  if (addedTokens.length > 0 || removedTokens.length > 0) {
    cachedOfficerNameTokens = nextTokens;
    invalidateCacheForOfficerTokens(addedTokens, removedTokens);
  }

  return cachedOfficerNameTokens;
}

export function getOfficerNameTokens() {
  return cachedOfficerNameTokens;
}

export function isRomanNumeral(word) {
  return /^(?=[MDCLXVI])M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(
    String(word || '')
  );
}

export function isValidMalayWord(word) {
  if (!word) return false;
  if (BM_SET.has(word)) return true;

  const candidates = new Set([word]);

  for (let i = 0; i < BM_SUFFIXES.length; i += 1) {
    const suf = BM_SUFFIXES[i];
    if (word.length > suf.length + 2 && word.endsWith(suf)) {
      candidates.add(word.slice(0, -suf.length));
    }
  }

  const expanded = new Set(candidates);
  candidates.forEach((cand) => {
    for (let i = 0; i < BM_PREFIXES.length; i += 1) {
      const pre = BM_PREFIXES[i];
      if (cand.length > pre.length + 2 && cand.startsWith(pre)) {
        const stem = cand.slice(pre.length);
        expanded.add(stem);
        if (pre === 'MENG' || pre === 'PENG') {
          expanded.add(`K${stem}`);
        } else if (pre === 'MENY' || pre === 'PENY') {
          expanded.add(`S${stem}`);
        } else if (pre === 'MEM' || pre === 'PEM') {
          expanded.add(`P${stem}`);
        } else if (pre === 'MEN' || pre === 'PEN') {
          expanded.add(`T${stem}`);
        }
      }
    }
  });

  for (const item of expanded) {
    if (BM_SET.has(item)) return true;
  }
  return false;
}

export function buildEnglishSpellingVariants(word) {
  const variants = new Set([word]);

  if (word.includes('IS')) {
    variants.add(word.replace(/ISATION(S?)$/, 'IZATION$1'));
    variants.add(word.replace(/ISE([DS]?)$/, 'IZE$1'));
    variants.add(word.replace(/ISING$/, 'IZING'));
    variants.add(word.replace(/ISER(S?)$/, 'IZER$1'));
  }

  if (word.includes('OUR')) {
    variants.add(word.replace(/OUR(S?|ED|ING|FUL|ABLE|ITE|AL)$/, 'OR$1'));
  }

  if (/RE(S?)$/.test(word) && word.length > 4) {
    variants.add(word.replace(/RE(S?)$/, 'ER$1'));
  }

  if (word.includes('LL')) {
    variants.add(word.replace(/LL(ING|ED|ER|OR|ERS|ORS)$/, 'L$1'));
  }

  return variants;
}

export function isValidEnglishWord(word, depth = 0) {
  if (!word || depth > 2) return false;
  if (EN_SET.has(word)) return true;

  const variants = buildEnglishSpellingVariants(word);
  for (const v of variants) {
    if (EN_SET.has(v)) return true;
  }

  for (const v of variants) {
    for (let i = 0; i < EN_SUFFIX_RULES.length; i += 1) {
      const rule = EN_SUFFIX_RULES[i];
      if (v.length > rule.suf.length + 2 && v.endsWith(rule.suf)) {
        const rawStem = v.slice(0, -rule.suf.length);
        const stem = rawStem + rule.rep;
        if (EN_SET.has(stem)) return true;
        if (
          (rule.suf === 'ING' ||
            rule.suf === 'ED' ||
            rule.suf === 'ER' ||
            rule.suf === 'OR' ||
            rule.suf === 'AL') &&
          rawStem.length >= 4 &&
          rawStem[rawStem.length - 1] === rawStem[rawStem.length - 2] &&
          EN_SET.has(rawStem.slice(0, -1))
        ) {
          return true;
        }
      }
    }

    if (depth < 2) {
      for (let p = 0; p < EN_PREFIXES.length; p += 1) {
        const pre = EN_PREFIXES[p];
        if (v.length > pre.length + 2 && v.startsWith(pre)) {
          const rest = v.slice(pre.length);
          if (isValidEnglishWord(rest, depth + 1)) return true;
          if (
            rest.startsWith('-') &&
            rest.length > 3 &&
            isValidEnglishWord(rest.slice(1), depth + 1)
          ) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

export function isAcronymToken(rawToken, contextInfo = null, customTypoMapOverride = null) {
  const token = normalizeSpellApostrophes(rawToken).trim();
  if (!token) return false;
  const upper = token.toUpperCase();
  const typoMap = customTypoMapOverride || activeCustomTypoMap;

  if (hasCommonTypo(upper) || typoMap.has(upper)) return false;

  if (/^(?:[A-Za-z]\.){2,}[A-Za-z]?$/.test(token)) {
    return true;
  }

  if (
    /^[ei][A-Z]{2,}[A-Za-z0-9]*$/.test(token) ||
    /^[a-z]{1,2}[A-Z]{2,}[A-Za-z0-9]*$/.test(token)
  ) {
    return true;
  }

  if (contextInfo && contextInfo.preserveOriginalCase && !contextInfo.isMostlyCapsLock) {
    if (!/^[A-Za-zÀ-ÖØ-öø-ÿ0-9.-]+$/.test(token)) {
      return false;
    }
    const lettersOnly = token.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
    if (
      lettersOnly.length >= 2 &&
      lettersOnly.length <= 12 &&
      lettersOnly === lettersOnly.toUpperCase() &&
      /[A-Z]/.test(lettersOnly)
    ) {
      return true;
    }
  }

  return false;
}

export function isBuiltInDictionaryWord(rawWord) {
  const rawNormalized = normalizeSpellApostrophes(rawWord).replace(/\s+/g, ' ').trim();
  const upper = rawNormalized.toUpperCase();
  if (!upper) return false;
  if (upper.length <= 1) return true;
  if (/\d/.test(upper)) return true;
  if (isRomanNumeral(upper)) return true;
  if (WHITELIST_TERMS.has(upper)) return true;
  if (PERSON_RELATION_MARKERS.has(upper) || PERSON_SINGLE_TITLES.has(upper)) return true;
  if (cachedOfficerNameTokens.has(upper)) return true;
  if (MALAYSIAN_GIVEN_NAMES.has(upper)) return true;
  if (hasCommonTypo(upper)) return false;
  if (isAcronymToken(rawNormalized, null, new Map())) return true;
  if (isValidMalayWord(upper)) return true;
  if (isValidEnglishWord(upper)) return true;
  return false;
}

export function isKnownWord(
  rawWord,
  customDictOverride = null,
  contextInfo = null,
  customTypoMapOverride = null
) {
  if (!rawWord) return true;
  const upper = normalizeSpellApostrophes(rawWord).toUpperCase();
  const customDict = customDictOverride || activeCustomDictWords;
  const typoMap = customTypoMapOverride || activeCustomTypoMap;

  if (upper.length <= 1) return true;
  if (/\d/.test(upper)) return true;
  if (isRomanNumeral(upper)) return true;
  if (WHITELIST_TERMS.has(upper)) return true;
  if (PERSON_RELATION_MARKERS.has(upper) || PERSON_SINGLE_TITLES.has(upper)) return true;
  if (customDict && customDict.has(upper)) return true;
  if (cachedOfficerNameTokens.has(upper)) return true;
  if (MALAYSIAN_GIVEN_NAMES.has(upper)) return true;

  if (hasCommonTypo(upper) || typoMap.has(upper)) return false;
  if (isAcronymToken(rawWord, contextInfo, typoMap)) return true;

  const normalizedRaw = normalizeSpellApostrophes(rawWord);
  if (normalizedRaw.includes('-')) {
    const parts = normalizedRaw.split('-').filter(Boolean);
    if (parts.length > 1) {
      if (HYPHEN_PREFIXES.includes(parts[0].toUpperCase())) {
        return isKnownWord(parts.slice(1).join('-'), customDict, contextInfo, typoMap);
      }
      return parts.every((part) => isKnownWord(part, customDict, contextInfo, typoMap));
    }
  }

  if (isValidMalayWord(upper)) return true;
  if (isValidEnglishWord(upper)) return true;

  return false;
}

export function damerauLevenshtein(a, b) {
  const lenA = a.length;
  const lenB = b.length;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  const dp = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i += 1) dp[i][0] = i;
  for (let j = 0; j <= lenB; j += 1) dp[0][j] = j;

  for (let i = 1; i <= lenA; i += 1) {
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[lenA][lenB];
}

export function detectProbableLanguage(word, customTypoMapOverride = null) {
  const typoMap = customTypoMapOverride || activeCustomTypoMap;
  const mappedTarget = typoMap.get(word) || (hasCommonTypo(word) ? COMMON_TYPO_MAP[word] : null);
  if (mappedTarget) {
    if (BM_SET.has(mappedTarget) && !EN_SET.has(mappedTarget)) return 'BM';
    if (EN_SET.has(mappedTarget) && !BM_SET.has(mappedTarget)) return 'EN';
  }
  if (/(TION|SION|MENT|NESS|ITY|ABLE|IBLE|ING|SH|TH|PH|WH|OUGH|IGHT)$/.test(word)) {
    return 'EN';
  }
  if (/^(MENG|MENY|PENG|PENY|BER|TER|PER|DI|KE)/.test(word) || /(KAN|NYA)$/.test(word)) {
    return 'BM';
  }
  return 'BM/EN';
}

export function getSuggestionsForWord(word, customDictOverride = null, customTypoMapOverride = null) {
  const upper = normalizeSpellApostrophes(word).toUpperCase();
  const customDict = customDictOverride || activeCustomDictWords;
  const typoMap = customTypoMapOverride || activeCustomTypoMap;
  const results = [];
  const seen = new Set();

  if (typoMap.has(upper)) {
    const learnedMapped = typoMap.get(upper);
    results.push({ word: learnedMapped, distance: 1, confidence: 'HIGH' });
    seen.add(learnedMapped);
  }

  if (hasCommonTypo(upper)) {
    const mapped = COMMON_TYPO_MAP[upper];
    if (!seen.has(mapped)) {
      results.push({ word: mapped, distance: 1, confidence: 'HIGH' });
      seen.add(mapped);
    }
  }

  const maxDist = upper.length <= 4 ? 1 : 2;
  const minLen = Math.max(1, upper.length - maxDist);
  const maxLen = upper.length + maxDist;
  const scored = [];

  const evaluateCandidate = (candidate) => {
    if (seen.has(candidate)) return;
    if (
      candidate[0] !== upper[0] &&
      candidate[candidate.length - 1] !== upper[upper.length - 1]
    ) {
      return;
    }
    const dist = damerauLevenshtein(upper, candidate);
    if (dist <= maxDist) {
      const prefixBonus = candidate[0] === upper[0] ? 0 : 0.25;
      scored.push({ word: candidate, distance: dist, score: dist + prefixBonus });
    }
  };

  for (let len = minLen; len <= maxLen; len += 1) {
    const baseBucket = BASE_DICT_BUCKETS.get(len);
    if (baseBucket) {
      for (let i = 0; i < baseBucket.length; i += 1) {
        evaluateCandidate(baseBucket[i]);
      }
    }
    if (customDict === activeCustomDictWords) {
      const customBucket = activeCustomOnlyBuckets.get(len);
      if (customBucket) {
        for (let i = 0; i < customBucket.length; i += 1) {
          evaluateCandidate(customBucket[i]);
        }
      }
    }
  }

  if (customDict && customDict !== activeCustomDictWords && customDict.size > 0) {
    customDict.forEach((candidate) => {
      if (
        !ALL_DICT_SET.has(candidate) &&
        candidate.length >= minLen &&
        candidate.length <= maxLen
      ) {
        evaluateCandidate(candidate);
      }
    });
  }

  scored.sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));

  for (let i = 0; i < scored.length && results.length < 3; i += 1) {
    const item = scored[i];
    const isHigh = results.length === 0 && item.distance === 1 && scored.length === 1;
    results.push({
      word: item.word,
      distance: item.distance,
      confidence: isHigh ? 'HIGH' : 'MEDIUM'
    });
  }

  return results;
}

function isNameCandidateToken(tokObj, officerTokens) {
  if (!tokObj) return false;
  const clean = tokObj.cleanAlpha;
  if (!clean || clean.length < 2) return false;
  if (/\d/.test(clean)) return false;
  if (PERSON_STOP_WORDS.has(clean)) return false;
  if (
    hasCommonTypo(clean) &&
    !officerTokens.has(clean) &&
    !MALAYSIAN_GIVEN_NAMES.has(clean)
  ) {
    return false;
  }
  return /^[A-ZÀ-ÖØ-Þ]+(?:[-'\u2018\u2019\u02BC][A-ZÀ-ÖØ-Þ]+)*$/.test(clean);
}

function hasHardDelimiterBetween(rawText, prevEnd, nextStart) {
  if (nextStart <= prevEnd) return false;
  const gap = rawText.slice(prevEnd, nextStart);
  return /[,;:()[\]\n/]/.test(gap) || /\s-\s/.test(gap);
}

function cloneIssues(issues) {
  return issues.map((item) => ({
    ...item,
    suggestions: Array.isArray(item.suggestions)
      ? item.suggestions.map((sug) => ({ ...sug }))
      : []
  }));
}

export function analyzeTitleSpelling(titleText, customDictOverride = null, options = {}) {
  const raw = String(titleText || '');
  if (!raw.trim()) return [];

  const activeDict = customDictOverride || activeCustomDictWords;
  const activeTypoMap = options.customTypoMap || activeCustomTypoMap;
  const preserveOriginalCase = Boolean(options.preserveOriginalCase);
  const useMemoCache =
    !options.ignoreCache &&
    activeDict === activeCustomDictWords &&
    activeTypoMap === activeCustomTypoMap;

  const cacheKey = useMemoCache
    ? `${preserveOriginalCase ? 1 : 0}|${raw}`
    : '';

  if (useMemoCache && titleAnalysisCache.has(cacheKey)) {
    return cloneIssues(titleAnalysisCache.get(cacheKey).issues);
  }

  const rawWords = raw.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{4,}/g) || [];
  const upperWordCount = rawWords.filter((word) => word === word.toUpperCase()).length;
  const isMostlyCapsLock = rawWords.length >= 2 && upperWordCount / rawWords.length >= 0.75;
  const contextInfo = {
    preserveOriginalCase,
    isMostlyCapsLock
  };

  const tokenRegex =
    /[A-Za-zÀ-ÖØ-öø-ÿ0-9]+(?:[-./'\u2018\u2019\u02BC=_+*@#$%^~`\\|!?<>&]+[A-Za-zÀ-ÖØ-öø-ÿ0-9]+)*\.?/g;
  const tokens = [];
  let match;

  while ((match = tokenRegex.exec(raw)) !== null) {
    let tokText = match[0];
    let tokEnd = match.index + tokText.length;
    const dotCount = (tokText.match(/\./g) || []).length;

    if (dotCount === 1 && tokText.endsWith('.')) {
      const baseNoDot = tokText.slice(0, -1);
      const upperBase = baseNoDot.toUpperCase();
      if (
        !PERSON_SINGLE_TITLES.has(upperBase) &&
        !PERSON_RELATION_MARKERS.has(upperBase) &&
        !WHITELIST_TERMS.has(upperBase)
      ) {
        tokText = baseNoDot;
        tokEnd = match.index + baseNoDot.length;
      }
    }

    const cleanAlpha = normalizeSpellApostrophes(tokText)
      .toUpperCase()
      .replace(/^\.+|\.+$/g, '');
    tokens.push({
      raw: tokText,
      upper: normalizeSpellApostrophes(tokText).toUpperCase(),
      cleanAlpha,
      start: match.index,
      end: tokEnd
    });
  }

  const excludedPersonIndices = new Set();

  for (let i = 0; i < tokens.length; i += 1) {
    const curr = tokens[i];
    const clean = curr.cleanAlpha;

    if (PERSON_RELATION_MARKERS.has(clean)) {
      excludedPersonIndices.add(i);

      let backCount = 0;
      for (let b = i - 1; b >= 0 && backCount < 4; b -= 1) {
        if (hasHardDelimiterBetween(raw, tokens[b].end, tokens[b + 1].start)) break;
        if (PERSON_SINGLE_TITLES.has(tokens[b].cleanAlpha)) {
          excludedPersonIndices.add(b);
          break;
        }
        if (!isNameCandidateToken(tokens[b], cachedOfficerNameTokens)) break;
        excludedPersonIndices.add(b);
        backCount += 1;
      }

      let fwdCount = 0;
      for (let f = i + 1; f < tokens.length && fwdCount < 4; f += 1) {
        if (hasHardDelimiterBetween(raw, tokens[f - 1].end, tokens[f].start)) break;
        if (!isNameCandidateToken(tokens[f], cachedOfficerNameTokens)) break;
        excludedPersonIndices.add(f);
        fwdCount += 1;
      }
      continue;
    }

    let titleEndIdx = -1;
    if (i + 1 < tokens.length && !hasHardDelimiterBetween(raw, curr.end, tokens[i + 1].start)) {
      const pairPhrase = `${clean} ${tokens[i + 1].cleanAlpha}`;
      if (PERSON_MULTI_TITLES.has(pairPhrase)) {
        excludedPersonIndices.add(i);
        excludedPersonIndices.add(i + 1);
        titleEndIdx = i + 1;
      }
    }

    if (titleEndIdx === -1 && PERSON_SINGLE_TITLES.has(clean)) {
      excludedPersonIndices.add(i);
      titleEndIdx = i;
    }

    if (titleEndIdx !== -1) {
      let allowedRemaining = 5;
      for (let k = titleEndIdx + 1; k < tokens.length && allowedRemaining > 0; k += 1) {
        if (hasHardDelimiterBetween(raw, tokens[k - 1].end, tokens[k].start)) break;
        const nextTok = tokens[k];
        const nextClean = nextTok.cleanAlpha;

        if (PERSON_RELATION_MARKERS.has(nextClean)) {
          excludedPersonIndices.add(k);
          allowedRemaining = Math.max(allowedRemaining, 3);
          continue;
        }
        if (PERSON_SINGLE_TITLES.has(nextClean)) {
          excludedPersonIndices.add(k);
          continue;
        }
        if (!isNameCandidateToken(nextTok, cachedOfficerNameTokens)) break;
        excludedPersonIndices.add(k);
        allowedRemaining -= 1;
      }
    }
  }

  const issues = [];
  const phraseEntries =
    activeTypoMap === activeCustomTypoMap
      ? cachedSortedPhraseEntries
      : buildSortedPhraseEntries(activeTypoMap);

  for (let p = 0; p < phraseEntries.length; p += 1) {
    const entry = phraseEntries[p];
    const escapedParts = entry.kata_salah
      .split(' ')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const phrasePattern = new RegExp(
      `(^|[^A-Za-zÀ-ÖØ-öø-ÿ0-9])(${escapedParts.join('\\s+')})(?=$|[^A-Za-zÀ-ÖØ-öø-ÿ0-9])`,
      'gi'
    );
    let pMatch;
    while ((pMatch = phrasePattern.exec(raw)) !== null) {
      const prefixLen = pMatch[1] ? pMatch[1].length : 0;
      const matchStart = pMatch.index + prefixLen;
      const matchEnd = matchStart + pMatch[2].length;
      const overlapsExisting = issues.some(
        (existing) => !(matchEnd <= existing.start || matchStart >= existing.end)
      );
      if (!overlapsExisting) {
        issues.push({
          word: entry.kata_salah,
          start: matchStart,
          end: matchEnd,
          lang: detectProbableLanguage(entry.kata_betul, activeTypoMap),
          suggestions: [{ word: entry.kata_betul, distance: 1, confidence: 'HIGH' }],
          isPhrase: true
        });
      }
    }
  }

  for (let i = 0; i < tokens.length; i += 1) {
    if (excludedPersonIndices.has(i)) continue;
    const item = tokens[i];
    const token = item.raw;

    const coveredByPhrase = issues.some(
      (existing) => item.start >= existing.start && item.end <= existing.end
    );
    if (coveredByPhrase) continue;

    if (
      token.includes('@') &&
      /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(item.cleanAlpha)
    ) {
      continue;
    }
    const originalTokenTrimmed = normalizeSpellApostrophes(token).replace(/^\.+|\.+$/g, '');
    const tokenForKnownCheck = originalTokenTrimmed || item.cleanAlpha || token;

    if (token.includes('/')) {
      if (/\d/.test(token) || PERSON_RELATION_MARKERS.has(item.cleanAlpha)) continue;
      const slashParts = tokenForKnownCheck.split('/').filter(Boolean);
      if (
        slashParts.length > 1 &&
        slashParts.every((part) => isKnownWord(part, activeDict, contextInfo, activeTypoMap))
      ) {
        continue;
      }
    }
    if (token.includes('&')) {
      const ampParts = tokenForKnownCheck.split('&').filter(Boolean);
      if (
        ampParts.length > 1 &&
        ampParts.every((part) => isKnownWord(part, activeDict, contextInfo, activeTypoMap))
      ) {
        continue;
      }
    }
    if (token.includes('.')) {
      if (isAcronymToken(token, contextInfo, activeTypoMap) || /^[A-Za-z0-9.-]+$/.test(token)) {
        continue;
      }
    }

    if (!isKnownWord(tokenForKnownCheck, activeDict, contextInfo, activeTypoMap)) {
      const upperToken = (item.cleanAlpha || token).toUpperCase();
      issues.push({
        word: upperToken,
        start: item.start,
        end: item.end,
        lang: detectProbableLanguage(upperToken, activeTypoMap),
        suggestions: getSuggestionsForWord(upperToken, activeDict, activeTypoMap)
      });
    }
  }

  issues.sort((a, b) => a.start - b.start);

  if (useMemoCache) {
    if (titleAnalysisCache.size >= MAX_TITLE_CACHE_SIZE) {
      const oldestKey = titleAnalysisCache.keys().next().value;
      if (oldestKey !== undefined) {
        titleAnalysisCache.delete(oldestKey);
      }
    }
    titleAnalysisCache.set(cacheKey, {
      normalizedText: normalizeSpellPhrase(raw),
      issues: cloneIssues(issues)
    });
  }

  return issues;
}

export function getWordCompletionSuggestions(rawPrefix, limit = 6, overrides = {}) {
  const cleaned = normalizeSpellApostrophes(rawPrefix).trim().toUpperCase();
  if (cleaned.length < 2 || /[^A-Za-zÀ-ÖØ-öø-ÿ0-9'-]/.test(cleaned)) {
    return [];
  }

  const activeDict = overrides.customDict || activeCustomDictWords;
  const activeTypoMap = overrides.customTypoMap || activeCustomTypoMap;
  const maxItems = Math.max(1, Math.min(Number(limit) || 6, 12));
  const results = [];
  const seen = new Set();

  const pushCandidate = (word, priority) => {
    const clean = String(word || '').trim().toUpperCase();
    if (!clean || seen.has(clean) || clean === cleaned || !clean.startsWith(cleaned)) {
      return;
    }
    if (hasCommonTypo(clean) || activeTypoMap.has(clean)) {
      return;
    }
    seen.add(clean);
    results.push({ word: clean, priority });
  };

  activeDict.forEach((word) => pushCandidate(word, 1));
  activeTypoMap.forEach((target) => {
    if (typeof target === 'string' && !target.includes(' ')) {
      pushCandidate(target, 1);
    }
  });
  WHITELIST_TERMS.forEach((word) => pushCandidate(word, 2));
  for (let i = 0; i < ALL_DICT_WORDS.length; i += 1) {
    pushCandidate(ALL_DICT_WORDS[i], 3);
  }

  results.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.word.length - b.word.length ||
      a.word.localeCompare(b.word)
  );
  return results.slice(0, maxItems).map((item) => item.word);
}

export function getActiveWordContextAtCursor(rawText, caretPosition) {
  const text = String(rawText || '');
  const caretPos =
    typeof caretPosition === 'number' && Number.isFinite(caretPosition)
      ? Math.max(0, Math.min(caretPosition, text.length))
      : text.length;
  const wordCharRegex = /[A-Za-zÀ-ÖØ-öø-ÿ0-9\-./'\u2018\u2019\u02BC=_+*@#$%^~`\\|!?<>&]/;
  const alnumRegex = /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/;
  let start = caretPos;
  let end = caretPos;

  while (start > 0 && wordCharRegex.test(text[start - 1])) {
    start -= 1;
  }
  while (end < text.length && wordCharRegex.test(text[end])) {
    end += 1;
  }

  while (start < end && !alnumRegex.test(text[start])) {
    start += 1;
  }
  while (end > start && !alnumRegex.test(text[end - 1])) {
    end -= 1;
  }

  if (start >= end || caretPos < start || caretPos > end) {
    return {
      word: '',
      upperWord: '',
      start: caretPos,
      end: caretPos,
      caretPos
    };
  }

  const word = text.slice(start, end);
  return {
    word,
    upperWord: normalizeSpellApostrophes(word).toUpperCase(),
    start,
    end,
    caretPos
  };
}

export function splitTextByIssues(text, issues) {
  const raw = String(text || '');
  if (!raw || !Array.isArray(issues) || issues.length === 0) {
    return [{ text: raw, isIssue: false, issue: null, key: 'seg-0' }];
  }

  const segments = [];
  let cursor = 0;

  issues.forEach((issue, idx) => {
    if (!issue || typeof issue.start !== 'number' || typeof issue.end !== 'number') {
      return;
    }
    if (issue.start < cursor || issue.end <= issue.start || issue.start >= raw.length) {
      return;
    }
    const safeEnd = Math.min(issue.end, raw.length);
    if (issue.start > cursor) {
      segments.push({
        text: raw.slice(cursor, issue.start),
        isIssue: false,
        issue: null,
        key: `txt-${cursor}`
      });
    }
    segments.push({
      text: raw.slice(issue.start, safeEnd),
      isIssue: true,
      issue,
      key: `iss-${idx}-${issue.start}`
    });
    cursor = safeEnd;
  });

  if (cursor < raw.length) {
    segments.push({
      text: raw.slice(cursor),
      isIssue: false,
      issue: null,
      key: `txt-${cursor}`
    });
  }

  return segments;
}

function toNormalizedWordSet(input) {
  const out = new Set();
  if (!input) return out;
  if (typeof input === 'string') {
    const clean = normalizeSpellPhrase(input);
    if (clean) out.add(clean);
    return out;
  }
  if (input instanceof Set || Array.isArray(input)) {
    input.forEach((item) => {
      const clean = normalizeSpellPhrase(item);
      if (clean) out.add(clean);
    });
  }
  return out;
}

function isKnownCompoundToken(token, dictSet) {
  if (token.includes('/')) {
    const parts = token.split('/').filter(Boolean);
    return parts.length > 1 && parts.every((part) => isKnownWord(part, dictSet));
  }
  if (token.includes('&')) {
    const parts = token.split('&').filter(Boolean);
    return parts.length > 1 && parts.every((part) => isKnownWord(part, dictSet));
  }
  if (token.includes('-')) {
    return isKnownWord(token, dictSet);
  }
  return false;
}

export function doesTextMatchAnyTerm(rawText, terms) {
  const normalizedText = normalizeSpellPhrase(rawText);
  if (!normalizedText) return false;
  const termSet = toNormalizedWordSet(terms);
  for (const term of termSet) {
    const matcher = buildTermMatcher(term);
    if (matcher && matcher.test(normalizedText)) {
      return true;
    }
  }
  return false;
}

export function applyValidWordsToScanResults(results, validWords) {
  if (!Array.isArray(results) || results.length === 0) {
    return results;
  }
  const validSet = toNormalizedWordSet(validWords);
  if (validSet.size === 0) {
    return results;
  }

  const previewDict = new Set(activeCustomDictWords);
  validSet.forEach((word) => previewDict.add(word));
  const wordMatchers = [];
  validSet.forEach((word) => {
    const matcher = buildTermMatcher(word);
    if (matcher) wordMatchers.push(matcher);
  });

  let anyChanged = false;
  const nextResults = [];

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    if (!item || !Array.isArray(item.issues) || item.issues.length === 0) {
      nextResults.push(item);
      continue;
    }

    let itemChanged = false;
    const nextIssues = [];

    for (let j = 0; j < item.issues.length; j += 1) {
      const iss = item.issues[j];
      const cleanIssueWord = normalizeSpellPhrase(iss?.word);
      if (!cleanIssueWord) {
        nextIssues.push(iss);
        continue;
      }

      const isDirectValid = validSet.has(cleanIssueWord);
      let isCompoundValid = false;
      if (
        !isDirectValid &&
        (cleanIssueWord.includes('-') ||
          cleanIssueWord.includes('/') ||
          cleanIssueWord.includes('&'))
      ) {
        const mayMatch = wordMatchers.some((matcher) => matcher.test(cleanIssueWord));
        if (mayMatch) {
          isCompoundValid = isKnownCompoundToken(cleanIssueWord, previewDict);
        }
      }

      if (isDirectValid || isCompoundValid) {
        itemChanged = true;
      } else {
        nextIssues.push(iss);
      }
    }

    if (!itemChanged) {
      nextResults.push(item);
      continue;
    }

    anyChanged = true;
    if (nextIssues.length === 0) {
      continue;
    }

    const hasHighConfidence = nextIssues.some(
      (iss) =>
        Array.isArray(iss.suggestions) &&
        iss.suggestions.length > 0 &&
        iss.suggestions[0].confidence === 'HIGH'
    );
    nextResults.push({
      ...item,
      issues: nextIssues,
      hasHighConfidence
    });
  }

  return anyChanged ? nextResults : results;
}

export function applyCorrectionToScanResults(
  results,
  rawWrong,
  rawRight,
  options = {}
) {
  if (!Array.isArray(results) || results.length === 0) {
    return results;
  }
  const cleanWrong = normalizeSpellPhrase(rawWrong);
  const cleanRight = normalizeSpellPhrase(rawRight);
  const excludeMemoId =
    options && options.excludeMemoId !== undefined && options.excludeMemoId !== null
      ? String(options.excludeMemoId)
      : null;
  const validSet = toNormalizedWordSet(options?.extraValidWords);
  if (cleanWrong) {
    validSet.delete(cleanWrong);
  }

  const previewDict =
    validSet.size > 0
      ? new Set([...activeCustomDictWords, ...validSet])
      : activeCustomDictWords;
  const validMatchers = [];
  validSet.forEach((word) => {
    const matcher = buildTermMatcher(word);
    if (matcher) validMatchers.push(matcher);
  });

  const targetLang =
    cleanWrong && cleanRight
      ? detectProbableLanguage(cleanWrong, new Map([[cleanWrong, cleanRight]]))
      : null;
  let anyChanged = false;
  const nextResults = [];

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    if (!item || !Array.isArray(item.issues) || item.issues.length === 0) {
      nextResults.push(item);
      continue;
    }
    if (excludeMemoId !== null && String(item.memo?.id) === excludeMemoId) {
      nextResults.push(item);
      continue;
    }

    let itemChanged = false;
    const nextIssues = [];

    for (let j = 0; j < item.issues.length; j += 1) {
      const iss = item.issues[j];
      const cleanIssueWord = normalizeSpellPhrase(iss?.word);
      if (!cleanIssueWord) {
        nextIssues.push(iss);
        continue;
      }

      if (cleanWrong && cleanRight && cleanWrong !== cleanRight && cleanIssueWord === cleanWrong) {
        const existingSug = Array.isArray(iss.suggestions) ? iss.suggestions : [];
        const alreadyTopHigh =
          existingSug.length > 0 &&
          normalizeSpellPhrase(existingSug[0]?.word) === cleanRight &&
          existingSug[0]?.confidence === 'HIGH' &&
          iss.lang === targetLang;
        if (alreadyTopHigh) {
          nextIssues.push(iss);
        } else {
          const others = existingSug.filter(
            (sug) => normalizeSpellPhrase(sug?.word) !== cleanRight
          );
          nextIssues.push({
            ...iss,
            lang: targetLang || iss.lang,
            suggestions: [
              { word: cleanRight, distance: 1, confidence: 'HIGH' },
              ...others
            ].slice(0, 3)
          });
          itemChanged = true;
        }
        continue;
      }

      if (validSet.size > 0) {
        const isDirectValid = validSet.has(cleanIssueWord);
        let isCompoundValid = false;
        if (
          !isDirectValid &&
          (cleanIssueWord.includes('-') ||
            cleanIssueWord.includes('/') ||
            cleanIssueWord.includes('&'))
        ) {
          const mayMatch = validMatchers.some((matcher) => matcher.test(cleanIssueWord));
          if (mayMatch) {
            isCompoundValid = isKnownCompoundToken(cleanIssueWord, previewDict);
          }
        }
        if (isDirectValid || isCompoundValid) {
          itemChanged = true;
          continue;
        }
      }

      nextIssues.push(iss);
    }

    if (!itemChanged) {
      nextResults.push(item);
      continue;
    }

    anyChanged = true;
    if (nextIssues.length === 0) {
      continue;
    }

    const hasHighConfidence = nextIssues.some(
      (iss) =>
        Array.isArray(iss.suggestions) &&
        iss.suggestions.length > 0 &&
        iss.suggestions[0].confidence === 'HIGH'
    );
    nextResults.push({
      ...item,
      issues: nextIssues,
      hasHighConfidence
    });
  }

  return anyChanged ? nextResults : results;
}