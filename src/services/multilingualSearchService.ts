import aliasesData from '../data/multilingualAliases.json';
import { Category, Product } from '../types';
import { matchesProductCategory } from './categoryFilterService';

export interface MultilingualAliasEntry {
  canonical: string;
  english: string[];
  telugu: string[];
  hindi: string[];
  transliteration: string[];
  categories: string[];
}

export const MULTILINGUAL_ALIASES: MultilingualAliasEntry[] =
  aliasesData as MultilingualAliasEntry[];

const editDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 99;
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
};

/**
 * Lightweight English singularization so plural queries ("biscuits", "tomatoes", "apples")
 * match both singular and plural product names.
 */
export const stemEnglishToken = (tok: string): string => {
  if (!/^[a-z]+$/.test(tok)) return tok;
  if (tok.length >= 5 && tok.endsWith('ies')) return `${tok.slice(0, -3)}y`;
  if (tok.length >= 5 && tok.endsWith('oes')) return tok.slice(0, -2);
  if (
    tok.length >= 4 &&
    tok.endsWith('s') &&
    !tok.endsWith('ss') &&
    !tok.endsWith('us') &&
    !tok.endsWith('is')
  ) {
    return tok.slice(0, -1);
  }
  return tok;
};

/**
 * Normalize Unicode text (supports English, Telugu, Hindi, and transliterations)
 * while preserving Indic combining marks (\p{M}) and joining apostrophes ("Lay's" -> "lays").
 */
export const normalizeSearchText = (text: string): string => {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export interface ExpandedMultilingualQuery {
  raw: string;
  normalized: string;
  tokens: string[];
  expandedTerms: string[];
  tokenExpansionGroups: string[][];
  matchedCanonicalConcepts: string[];
  matchedCategories: string[];
}

const blobMatchesTerm = (
  blobWords: string[],
  rawBlob: string,
  term: string
): boolean => {
  if (!term) return false;
  if (term.includes(' ')) {
    return rawBlob.includes(term);
  }
  if (blobWords.some((w) => w.startsWith(term))) {
    return true;
  }
  // Allow mid-word substring matches only for longer specific queries (5+ chars)
  return term.length >= 5 && rawBlob.includes(term);
};

/**
 * Expand an English, Telugu, Hindi, transliterated, or mixed-language search query
 * into canonical product & category search concepts without over-expanding modifier tokens.
 */
export const expandMultilingualQuery = (rawQuery: string): ExpandedMultilingualQuery => {
  const normalized = normalizeSearchText(rawQuery);
  if (!normalized) {
    return {
      raw: rawQuery,
      normalized: '',
      tokens: [],
      expandedTerms: [],
      tokenExpansionGroups: [],
      matchedCanonicalConcepts: [],
      matchedCategories: [],
    };
  }

  const tokens = normalized.split(' ').filter(Boolean);
  const expandedSet = new Set<string>([normalized, ...tokens]);
  const matchedCanonicals = new Set<string>();
  const matchedCategories = new Set<string>();

  const expandSingleToken = (tok: string): Set<string> => {
    const stem = stemEnglishToken(tok);
    const group = new Set<string>([tok]);
    if (stem !== tok) {
      group.add(stem);
      expandedSet.add(stem);
    }

    for (const entry of MULTILINGUAL_ALIASES) {
      const canonicalNorm = normalizeSearchText(entry.canonical);
      const allTerms = [
        canonicalNorm,
        ...entry.english,
        ...entry.telugu,
        ...entry.hindi,
        ...entry.transliteration,
      ]
        .map(normalizeSearchText)
        .filter(Boolean);

      // Single-token matching compares only against single-word alias terms
      // so modifier words like "basmati" do not expand to generic "rice".
      const isMatched = allTerms.some((term) => {
        if (term.includes(' ')) return false;
        if (term === tok || term === stem) return true;
        if (
          tok.length >= 5 &&
          term.length >= 5 &&
          tok[0] === term[0] &&
          editDistance(tok, term) <= 1
        ) {
          return true;
        }
        return false;
      });

      if (isMatched) {
        matchedCanonicals.add(entry.canonical);
        if (canonicalNorm) {
          group.add(canonicalNorm);
          expandedSet.add(canonicalNorm);
          const cStem = stemEnglishToken(canonicalNorm);
          if (cStem !== canonicalNorm) {
            group.add(cStem);
            expandedSet.add(cStem);
          }
        }
        entry.english.forEach((e) => {
          const ne = normalizeSearchText(e);
          if (ne && !ne.includes(' ')) {
            group.add(ne);
            expandedSet.add(ne);
          }
        });
        entry.categories.forEach((c) => matchedCategories.add(c));
      }
    }
    return group;
  };

  let tokenExpansionGroups: string[][] = tokens.map((tok) =>
    Array.from(expandSingleToken(tok))
  );

  // Full-phrase multilingual alias match (e.g., "బాస్మతి బియ్యం", "coriander leaves")
  let hasNonAsciiPhraseMatch = false;
  if (tokens.length > 1) {
    for (const entry of MULTILINGUAL_ALIASES) {
      const canonicalNorm = normalizeSearchText(entry.canonical);
      const allTerms = [
        canonicalNorm,
        ...entry.english,
        ...entry.telugu,
        ...entry.hindi,
        ...entry.transliteration,
      ]
        .map(normalizeSearchText)
        .filter(Boolean);
      if (allTerms.some((term) => term === normalized)) {
        matchedCanonicals.add(entry.canonical);
        if (canonicalNorm) expandedSet.add(canonicalNorm);
        entry.english.forEach((e) => expandedSet.add(normalizeSearchText(e)));
        entry.categories.forEach((c) => matchedCategories.add(c));
        // If user typed a multi-word non-ASCII phrase (e.g. Telugu/Hindi), map phrase to canonical
        if (/[^\x00-\x7F]/.test(normalized) && canonicalNorm) {
          hasNonAsciiPhraseMatch = true;
          tokenExpansionGroups = [[canonicalNorm, ...entry.english.map(normalizeSearchText).filter(Boolean)]];
        }
      }
    }
  }

  if (hasNonAsciiPhraseMatch) {
    return {
      raw: rawQuery,
      normalized,
      tokens,
      expandedTerms: Array.from(expandedSet).filter(Boolean),
      tokenExpansionGroups,
      matchedCanonicalConcepts: Array.from(matchedCanonicals),
      matchedCategories: Array.from(matchedCategories),
    };
  }

  return {
    raw: rawQuery,
    normalized,
    tokens,
    expandedTerms: Array.from(expandedSet).filter(Boolean),
    tokenExpansionGroups,
    matchedCanonicalConcepts: Array.from(matchedCanonicals),
    matchedCategories: Array.from(matchedCategories),
  };
};

export interface RankedSearchResult {
  product: Product;
  score: number;
  matchedVia?: string;
}

/**
 * Search existing QuickMart products across English, Telugu, Hindi, transliterations,
 * brands, categories, subcategories, tags, and variants.
 * Enforces category-intent ranking (e.g. "milk" -> Dairy Milk before Cadbury Chocolates,
 * "chicken" -> Fresh Chicken before Dog Food, "Basmati Rice" -> Basmati Rice #1).
 */
export const searchProductsMultilingual = (
  products: Product[],
  rawQuery: string,
  categories?: Category[]
): RankedSearchResult[] => {
  const expanded = expandMultilingualQuery(rawQuery);
  if (!expanded.normalized) return [];

  const categoryNameById = new Map<string, string>();
  if (categories) {
    for (const c of categories) {
      categoryNameById.set(c.id, normalizeSearchText(c.name));
    }
  }

  const meaningfulGroups = expanded.tokenExpansionGroups.filter((g) =>
    g.some((t) => t.length >= 2)
  );
  const activeGroups =
    meaningfulGroups.length > 0 ? meaningfulGroups : expanded.tokenExpansionGroups;

  const queryWantsCandyOrPet = /chocolat|cadbury|silk|candy|bar|dog|pet|pedigree|chew/i.test(
    expanded.normalized
  );

  const ranked: RankedSearchResult[] = [];
  const seenIds = new Set<string>();

  for (const p of products) {
    if (seenIds.has(p.id)) continue;

    const nameNorm = normalizeSearchText(p.name);
    const brandNorm = normalizeSearchText(p.brand || '');
    const subNorm = normalizeSearchText(p.subcategory || '');
    const catRawNorm = normalizeSearchText(String(p.category || '').replace(/-/g, ' '));
    const catDisplayNorm = categoryNameById.get(p.category) || '';
    const catNorm = `${catRawNorm} ${catDisplayNorm}`.trim();
    const descNorm = normalizeSearchText(p.description || '');
    const tagsNorm = (p.tags || []).map(normalizeSearchText).join(' ');
    const flavourNorm = normalizeSearchText(p.flavour || '');
    const sizeNorm = normalizeSearchText(p.weightOrSize || p.unit || '');
    const variantsNorm = normalizeSearchText(
      (p.variants || [])
        .map((v) => `${v.name || ''} ${v.size || ''} ${v.sku || ''}`)
        .join(' ')
    );

    const searchableBlob = `${nameNorm} ${brandNorm} ${subNorm} ${catNorm} ${tagsNorm} ${flavourNorm} ${sizeNorm} ${variantsNorm} ${descNorm}`;
    const blobWords = searchableBlob.split(' ').filter(Boolean);

    const phraseMatches = expanded.normalized.includes(' ')
      ? searchableBlob.includes(expanded.normalized)
      : blobMatchesTerm(blobWords, searchableBlob, expanded.normalized);
    const allTokensMatch = activeGroups.every((group) =>
      group.some((term) => blobMatchesTerm(blobWords, searchableBlob, term))
    );

    if (!phraseMatches && !allTokensMatch) {
      continue;
    }

    let score = 0;
    let matchedVia: string | undefined;

    if (nameNorm === expanded.normalized) {
      score = 135;
      matchedVia = 'Exact name';
    } else if (nameNorm.startsWith(expanded.normalized)) {
      score = 110;
      matchedVia = 'Name match';
    } else if (nameNorm.includes(expanded.normalized)) {
      score = expanded.tokens.length > 1 ? 120 : 88;
      matchedVia = 'Name match';
    } else if (brandNorm && (brandNorm === expanded.normalized || brandNorm.includes(expanded.normalized))) {
      score = 82;
      matchedVia = 'Brand match';
    } else if (subNorm.includes(expanded.normalized) || catNorm.includes(expanded.normalized)) {
      score = 65;
      matchedVia = 'Category match';
    } else if (
      tagsNorm.includes(expanded.normalized) ||
      flavourNorm.includes(expanded.normalized) ||
      sizeNorm.includes(expanded.normalized) ||
      variantsNorm.includes(expanded.normalized) ||
      descNorm.includes(expanded.normalized)
    ) {
      score = 42;
      matchedVia = 'Keyword match';
    }

    for (const concept of expanded.matchedCanonicalConcepts) {
      const conceptNorm = normalizeSearchText(concept);
      if (!conceptNorm) continue;
      if (nameNorm === conceptNorm) {
        score = Math.max(score, 125);
        matchedVia = `Multilingual (${concept})`;
      } else if (subNorm === conceptNorm || subNorm.startsWith(conceptNorm)) {
        score = Math.max(score, 108);
        matchedVia = `Multilingual (${concept})`;
      } else if (nameNorm.includes(conceptNorm)) {
        score = Math.max(score, 92);
        matchedVia = `Multilingual (${concept})`;
      } else if (subNorm.includes(conceptNorm) || catNorm.includes(conceptNorm) || tagsNorm.includes(conceptNorm)) {
        score = Math.max(score, 60);
        matchedVia = `Multilingual (${concept})`;
      }
    }

    if (score === 0) {
      for (const group of activeGroups) {
        for (const term of group) {
          if (!term) continue;
          if (nameNorm.includes(term)) score = Math.max(score, 74);
          else if (brandNorm.includes(term)) score = Math.max(score, 68);
          else if (subNorm.includes(term) || catNorm.includes(term)) score = Math.max(score, 54);
          else if (searchableBlob.includes(term)) score = Math.max(score, 32);
        }
      }
      matchedVia = matchedVia || 'Keyword match';
    }

    // Multi-token boost when all query tokens hit high-signal fields
    if (expanded.tokens.length > 1) {
      let tokenHits = 0;
      for (const group of activeGroups) {
        if (
          group.some(
            (term) =>
              nameNorm.includes(term) ||
              brandNorm.includes(term) ||
              subNorm.includes(term) ||
              catNorm.includes(term)
          )
        ) {
          tokenHits += 1;
        }
      }
      score += tokenHits * 15;
    }

    // Category-intent ranking boost (pushes Dairy Milk above Chocolate Bar, Fresh Chicken above Dog Food)
    if (expanded.matchedCategories.length > 0) {
      const matchesIntentCategory = expanded.matchedCategories.some((catId) =>
        matchesProductCategory(p, catId)
      );
      if (matchesIntentCategory) {
        score += 55;
      } else if (
        !queryWantsCandyOrPet &&
        (p.category === 'snacks' ||
          p.category === 'snacks-munchies' ||
          p.category === 'pet-supplies' ||
          p.category === 'pet-care')
      ) {
        score -= 30;
      }
    }

    // Exact subcategory match boost (e.g. searching "Milk" -> subcategory "Milk" before "Buttermilk")
    if (subNorm === expanded.normalized || expanded.matchedCanonicalConcepts.some((c) => subNorm === normalizeSearchText(c))) {
      score += 35;
    }

    if (score > 0) {
      if (p.inStock && (p.stockCount ?? 0) > 0) score += 5;
      seenIds.add(p.id);
      ranked.push({ product: p, score, matchedVia });
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.product.reviewsCount || 0) - (a.product.reviewsCount || 0);
  });

  return ranked;
};

/**
 * Strip only multilingual suggestion annotation suffixes like " (పాలు / दूध)",
 * preserving genuine product names such as "Fresh Red Apple (Shimla)".
 */
export const cleanSuggestionQuery = (suggestion: string): string => {
  const trimmed = String(suggestion || '').trim();
  const match = trimmed.match(/^(.*)\s+\(([^)]+)\)$/);
  if (!match) return trimmed;
  const [, prefix, paren] = match;
  const hasNonAsciiOrSlash = /[^\x00-\x7F]|\/|telugu|hindi/i.test(paren);
  if (hasNonAsciiOrSlash) {
    return prefix.trim();
  }
  return trimmed;
};

/**
 * Return multilingual autocomplete suggestions for the search bar dropdown.
 */
export const getMultilingualSuggestions = (rawQuery: string, limit = 6): string[] => {
  const expanded = expandMultilingualQuery(rawQuery);
  if (!expanded.normalized) return [];

  const suggestions: string[] = [];
  for (const entry of MULTILINGUAL_ALIASES) {
    if (expanded.matchedCanonicalConcepts.includes(entry.canonical)) {
      const displayTitle = entry.canonical
        .split(' ')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
      const tel = entry.telugu?.[0] || '';
      const hin = entry.hindi?.[0] || '';
      if (tel || hin) {
        suggestions.push(`${displayTitle} (${[tel, hin].filter(Boolean).join(' / ')})`);
      } else {
        suggestions.push(displayTitle);
      }
    }
    if (suggestions.length >= limit) break;
  }
  return suggestions;
};
