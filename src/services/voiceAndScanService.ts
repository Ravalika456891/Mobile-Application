import { Product } from '../types';
import { formatPaise, toPaise } from './billingService';
import { filterHealthyProducts, HealthyCollectionId } from './healthyService';
import { searchProductsMultilingual, normalizeSearchText } from './multilingualSearchService';
import {
  AlternativeRecommendation,
  getIntelligentProductAlternatives,
} from './recommendationEngine';

export interface PendingTechCapability {
  id: 'voice_stt' | 'handwritten_ocr' | 'visual_search' | 'generative_ai';
  title: string;
  status: 'pending_approval';
  currentFallback: string;
  approvalRequirement: string;
}

export const PHASE6B_CAPABILITIES: Record<
  'voice' | 'ocr' | 'visual' | 'assistant',
  PendingTechCapability
> = {
  voice: {
    id: 'voice_stt',
    title: 'Live Microphone Speech-to-Text',
    status: 'pending_approval',
    currentFallback:
      'Deterministic multilingual text-command parser (English, Telugu, Hindi & transliteration). You can also use your phone keyboard microphone dictation.',
    approvalRequirement:
      'Requires formally approved Speech-to-Text engine, OS microphone runtime permission, and audio privacy disclosure before live voice capture is enabled.',
  },
  ocr: {
    id: 'handwritten_ocr',
    title: 'Camera & Handwritten List OCR',
    status: 'pending_approval',
    currentFallback:
      'Structured multi-line shopping list parser (paste or type lists, merge duplicates, isolate unmatched items, save reusable lists).',
    approvalRequirement:
      'Requires formally approved OCR library/service, camera & media permission, and handwritten image retention policy.',
  },
  visual: {
    id: 'visual_search',
    title: 'Camera Visual / Product Packaging Search',
    status: 'pending_approval',
    currentFallback:
      'Deterministic barcode/SKU lookup + packaging label text/brand matcher with exact vs approximate labels.',
    approvalRequirement:
      'Requires formally approved Visual Recognition / Barcode Vision SDK and camera permission approval.',
  },
  assistant: {
    id: 'generative_ai',
    title: 'Generative AI / LLM Conversational Engine',
    status: 'pending_approval',
    currentFallback:
      'QuickMart Smart Assistant (deterministic rule-based engine reading verified local catalogue, cart, budget, kitchen & order data).',
    approvalRequirement:
      'Requires approved Generative AI provider/model, backend proxy architecture (no client API secrets), PII redaction, and cost guardrails.',
  },
};

export interface CapabilityAuditNotice {
  honestNotice: string;
}

export const isRxRestrictedProduct = (p: Product): boolean => {
  if (!p) return false;
  if ((p as any).prescriptionRequired || (p as any).isPrescriptionRequired) return true;
  const cat = String(p.category || '').toLowerCase();
  return cat === 'pharmacy' || cat === 'pharmacy-healthcare';
};

/**
 * Sanitize untrusted input before parsing: removes HTML/control chars and limits length,
 * while preserving Unicode Telugu, Hindi, numbers, currency and units.
 */
export const sanitizeUntrustedInput = (raw: string, maxLength = 800): string => {
  return String(raw || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .slice(0, maxLength)
    .trim();
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  single: 1,
  two: 2,
  couple: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  half: 0.5,
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  paanch: 5,
  oka: 1,
  okati: 1,
  rendu: 2,
  moodu: 3,
  naalugu: 4,
  aidu: 5,
  ఒక: 1,
  రెండు: 2,
  మూడు: 3,
  एक: 1,
  दो: 2,
  तीन: 3,
};

const extractQuantityAndUnit = (text: string): { quantity: number; unit: string; stripped: string } => {
  let working = text;
  let quantity = 1;
  let unit = 'unit';

  const unitMatch = working.match(
    /\b(\d+(?:\.\d+)?)\s*(kg|kilogram|kilograms|g|gm|grams|ml|l|litre|litres|liter|liters|pack|packs|packet|packets|bottle|bottles|pcs|pc|pieces)\b/i
  );
  if (unitMatch) {
    const parsed = parseFloat(unitMatch[1]);
    if (!Number.isNaN(parsed) && parsed > 0) quantity = Math.min(20, Math.max(1, Math.round(parsed)));
    unit = unitMatch[2].toLowerCase();
    working = working.replace(unitMatch[0], ' ');
  } else {
    const numMatch = working.match(/(?:^|\s)(\d+)(?:\s*x)?(?=\s|$)/i);
    if (numMatch) {
      const parsed = parseInt(numMatch[1], 10);
      if (!Number.isNaN(parsed) && parsed > 0 && parsed <= 50) {
        quantity = parsed;
        working = working.replace(numMatch[0], ' ');
      }
    } else {
      const tokens = working.toLowerCase().split(/\s+/);
      for (const t of tokens) {
        if (WORD_NUMBERS[t] !== undefined) {
          quantity = Math.max(1, Math.round(WORD_NUMBERS[t]));
          working = working.replace(new RegExp(`\\b${t}\\b`, 'i'), ' ');
          break;
        }
      }
    }
    const trailingUnit = working.match(
      /\b(kg|kilogram|kilograms|g|gm|grams|ml|l|litre|litres|liter|liters|pack|packs|packet|packets|bottle|bottles|pcs|pc|pieces)\b/i
    );
    if (trailingUnit) {
      unit = trailingUnit[1].toLowerCase();
      working = working.replace(trailingUnit[0], ' ');
    }
  }

  // Strip unit filler words when left behind
  working = working
    .replace(/\b(kilogram|kilograms|packets?|packs?|bottles?|pieces?|of|for|please|plz)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { quantity, unit, stripped: working };
};

export type VoiceCommandIntent =
  | 'add_to_list'
  | 'add_to_cart'
  | 'budget_search'
  | 'healthy_search'
  | 'cheaper_alternative'
  | 'previous_orders'
  | 'search';

export interface VoiceCommandResult {
  rawInput: string;
  sanitizedInput: string;
  intent: VoiceCommandIntent;
  extractedQuery: string;
  quantity: number;
  unit: string;
  maxBudgetRupees: number | null;
  healthyCollections: HealthyCollectionId[];
  matchedProducts: Product[];
  alternatives: AlternativeRecommendation[];
  confidence: 'exact' | 'approximate' | 'no_match';
  requiresConfirmation: boolean;
  confirmationPrompt: string | null;
  blockedReason: string | null;
  summary: string;
}

const HEALTHY_TRIGGER_MAP: Array<{ pattern: RegExp; id: HealthyCollectionId }> = [
  { pattern: /\b(high[\s-]?protein|protein)\b/i, id: 'high-protein' },
  { pattern: /\b(vegetarian|veg)\b/i, id: 'vegetarian' },
  { pattern: /\b(vegan|plant[\s-]?based)\b/i, id: 'vegan' },
  { pattern: /\b(low[\s-]?sugar|sugar[\s-]?free|no added sugar)\b/i, id: 'low-sugar' },
  { pattern: /\b(low[\s-]?cal|low[\s-]?calorie|diet)\b/i, id: 'low-calorie' },
  { pattern: /\b(organic)\b/i, id: 'organic' },
  { pattern: /\b(high[\s-]?fi(?:b|ber|bre)|whole[\s-]?grain)\b/i, id: 'high-fibre' },
  { pattern: /\b(gluten[\s-]?free)\b/i, id: 'gluten-free' },
];

export const parseVoiceOrTextCommand = (
  rawCommand: string,
  products: Product[]
): VoiceCommandResult => {
  const sanitized = sanitizeUntrustedInput(rawCommand, 300);
  if (!sanitized) {
    return {
      rawInput: rawCommand,
      sanitizedInput: '',
      intent: 'search',
      extractedQuery: '',
      quantity: 1,
      unit: 'unit',
      maxBudgetRupees: null,
      healthyCollections: [],
      matchedProducts: [],
      alternatives: [],
      confidence: 'no_match',
      requiresConfirmation: false,
      confirmationPrompt: null,
      blockedReason: null,
      summary: 'Enter or dictate a shopping command to begin.',
    };
  }

  const lower = sanitized.toLowerCase();

  // Safety guard: never run autonomous checkout/payment/delete/Rx diagnosis via voice
  if (/(pay now|place order automatically|checkout now|auto pay|cancel my order now|prescribe|diagnosis)/i.test(lower)) {
    return {
      rawInput: rawCommand,
      sanitizedInput: sanitized,
      intent: 'search',
      extractedQuery: sanitized,
      quantity: 1,
      unit: 'unit',
      maxBudgetRupees: null,
      healthyCollections: [],
      matchedProducts: [],
      alternatives: [],
      confidence: 'no_match',
      requiresConfirmation: false,
      confirmationPrompt: null,
      blockedReason:
        'For customer safety, payments, order placement, cancellations, and medical guidance require manual review and explicit confirmation.',
      summary: 'Action blocked by QuickMart safety guardrails.',
    };
  }

  // 1. Detect budget constraint (under ₹500, below 500, etc.)
  let maxBudgetRupees: number | null = null;
  const budgetMatch = lower.match(/(?:under|below|within|less than|max|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d+)/i);
  if (budgetMatch) {
    const val = parseInt(budgetMatch[1], 10);
    if (!Number.isNaN(val) && val > 0) maxBudgetRupees = val;
  }

  // 2. Detect healthy collections
  const healthyCollections: HealthyCollectionId[] = [];
  for (const h of HEALTHY_TRIGGER_MAP) {
    if (h.pattern.test(lower)) {
      healthyCollections.push(h.id);
    }
  }

  // 3. Determine intent
  let intent: VoiceCommandIntent = 'search';
  if (/(previous order|past order|last order|my orders|reorder|order history|పాత ఆర్డర్|पिछला ऑर्डर)/i.test(lower)) {
    intent = 'previous_orders';
  } else if (/(cheaper|low price|affordable|budget alternative|less price|substitute|చౌకైన|सस्ता)/i.test(lower)) {
    intent = 'cheaper_alternative';
  } else if (/(shopping list|to my list|to list|add to list|జాబితా|लिस्ट)/i.test(lower)) {
    intent = 'add_to_list';
  } else if (/(add to cart|put in cart|buy now|కార్ట్|कार्ट)/i.test(lower)) {
    intent = 'add_to_cart';
  } else if (maxBudgetRupees !== null) {
    intent = 'budget_search';
  } else if (healthyCollections.length > 0) {
    intent = 'healthy_search';
  }

  // 4. Clean command verbs to extract product terms
  let cleaned = sanitized
    .replace(
      /\b(find|show|search|get|give me|want|need|looking for|add|put|please|products?|items?|groceries|to my shopping list|to my list|to shopping list|to cart|cheaper|alternative|previous orders?|my)\b/gi,
      ' '
    )
    .replace(/\b(?:under|below|within|less than|max|upto|up to)\s*(?:₹|rs\.?|inr)?\s*\d+/gi, ' ')
    .replace(/₹\s*\d+/g, ' ')
    .replace(/\b(rs\.?|inr)\s*\d+/gi, ' ')
    .replace(/\b(high[\s-]?protein|vegetarian|vegan|low[\s-]?sugar|low[\s-]?calorie|organic|gluten[\s-]?free|high[\s-]?fibre|plant[\s-]?based)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const qtyInfo = extractQuantityAndUnit(cleaned);
  const queryTerm = qtyInfo.stripped;

  if (intent === 'previous_orders') {
    return {
      rawInput: rawCommand,
      sanitizedInput: sanitized,
      intent,
      extractedQuery: 'previous orders',
      quantity: 1,
      unit: 'unit',
      maxBudgetRupees: null,
      healthyCollections: [],
      matchedProducts: [],
      alternatives: [],
      confidence: 'exact',
      requiresConfirmation: false,
      confirmationPrompt: null,
      blockedReason: null,
      summary: 'Showing shortcut to Smart Reorder & Order History.',
    };
  }

  let matchedProducts: Product[] = [];
  let alternatives: AlternativeRecommendation[] = [];

  if (intent === 'healthy_search' && healthyCollections.length > 0) {
    matchedProducts = filterHealthyProducts({
      products,
      collections: healthyCollections,
      searchQuery: queryTerm && queryTerm.length > 1 && queryTerm !== sanitized ? queryTerm : '',
    }).slice(0, 12);
  } else if (intent === 'budget_search' && maxBudgetRupees !== null) {
    const termResults =
      queryTerm && queryTerm.length >= 2 && !/^(groceries|items|products?)$/i.test(queryTerm)
        ? searchProductsMultilingual(products, queryTerm).map((r) => r.product)
        : products;
    matchedProducts = termResults
      .filter((p) => p.price <= maxBudgetRupees! && p.inStock && (p.stockCount ?? 0) > 0 && !isRxRestrictedProduct(p))
      .sort((a, b) => a.price - b.price)
      .slice(0, 12);
  } else if (intent === 'cheaper_alternative') {
    const baseMatches = searchProductsMultilingual(products, queryTerm);
    const target = baseMatches[0]?.product;
    if (target) {
      if (isRxRestrictedProduct(target)) {
        return {
          rawInput: rawCommand,
          sanitizedInput: sanitized,
          intent,
          extractedQuery: queryTerm,
          quantity: qtyInfo.quantity,
          unit: qtyInfo.unit,
          maxBudgetRupees,
          healthyCollections,
          matchedProducts: [target],
          alternatives: [],
          confidence: 'approximate',
          requiresConfirmation: false,
          confirmationPrompt: null,
          blockedReason:
            'Automatic cheaper substitution for pharmacy / prescription products is disabled for safety.',
          summary: `Found ${target.name}; automated medicine substitution is blocked.`,
        };
      }
      alternatives = getIntelligentProductAlternatives({
        target,
        allProducts: products,
        limit: 5,
      });
      matchedProducts = [target, ...alternatives.map((a) => a.product)];
    }
  } else {
    matchedProducts = searchProductsMultilingual(products, queryTerm)
      .map((r) => r.product)
      .slice(0, 12);
  }

  const top = matchedProducts[0];
  const confidence: 'exact' | 'approximate' | 'no_match' =
    matchedProducts.length === 0
      ? 'no_match'
      : top && normalizeSearchText(top.name).includes(normalizeSearchText(queryTerm))
      ? 'exact'
      : 'approximate';

  const requiresConfirmation =
    (intent === 'add_to_cart' || intent === 'add_to_list') && matchedProducts.length > 0;
  const confirmationPrompt = requiresConfirmation
    ? intent === 'add_to_cart'
      ? `Confirm adding ${qtyInfo.quantity} × ${top.name} (${formatPaise(toPaise(top.price))}) to your Cart?`
      : `Confirm saving ${qtyInfo.quantity} × ${top.name} to a shopping list?`
    : null;

  let summary = '';
  if (matchedProducts.length === 0) {
    summary = `No matching QuickMart products found for "${sanitized}".`;
  } else if (intent === 'budget_search') {
    summary = `Found ${matchedProducts.length} in-stock item(s) under ₹${maxBudgetRupees}.`;
  } else if (intent === 'healthy_search') {
    summary = `Found ${matchedProducts.length} item(s) matching ${healthyCollections.join(', ')}.`;
  } else if (intent === 'cheaper_alternative') {
    summary =
      alternatives.length > 0
        ? `Showing ${alternatives.length} cheaper/verified alternative(s) for ${top.name}.`
        : `Found ${top.name}; no cheaper same-category alternative is currently lower in price.`;
  } else {
    summary = `Matched ${matchedProducts.length} item(s) for "${queryTerm}" (qty: ${qtyInfo.quantity}).`;
  }

  return {
    rawInput: rawCommand,
    sanitizedInput: sanitized,
    intent,
    extractedQuery: queryTerm,
    quantity: qtyInfo.quantity,
    unit: qtyInfo.unit,
    maxBudgetRupees,
    healthyCollections,
    matchedProducts,
    alternatives,
    confidence,
    requiresConfirmation,
    confirmationPrompt,
    blockedReason: null,
    summary,
  };
};

// ============================================================
// HANDWRITTEN / TEXT SHOPPING LIST PARSER
// ============================================================
export interface ParsedListMatchedItem {
  id: string;
  product: Product;
  quantity: number;
  unit?: string;
  sourceLines: string[];
  confidence: 'exact' | 'approximate';
  hasMultipleMatches?: boolean;
  candidateOptions?: Product[];
  inStock: boolean;
  rxBlocked: boolean;
}

export interface ParsedListUnmatchedItem {
  id: string;
  rawLine: string;
  normalizedLabel: string;
  quantity: number;
  unit: string;
  occurrences: number;
  reason: string;
}

export interface ParsedShoppingListResult {
  rawInput: string;
  matchedItems: ParsedListMatchedItem[];
  unmatchedItems: ParsedListUnmatchedItem[];
  mergedDuplicateCount: number;
  totalEstimatedPaise: number;
  totalLinesProcessed: number;
}

export const parseMultilineShoppingList = (
  rawText: string,
  products: Product[]
): ParsedShoppingListResult => {
  const sanitized = sanitizeUntrustedInput(rawText, 2500);
  if (!sanitized) {
    return {
      rawInput: rawText,
      matchedItems: [],
      unmatchedItems: [],
      mergedDuplicateCount: 0,
      totalEstimatedPaise: 0,
      totalLinesProcessed: 0,
    };
  }

  const rawLines = sanitized
    .split(/[\n,;]+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length > 0)
    .slice(0, 50);

  const matchedMap = new Map<string, ParsedListMatchedItem>();
  const unmatchedMap = new Map<string, ParsedListUnmatchedItem>();
  let mergedDuplicateCount = 0;

  for (const line of rawLines) {
    const qtyInfo = extractQuantityAndUnit(line);
    const term = qtyInfo.stripped || line;
    const normTerm = normalizeSearchText(term);
    if (!normTerm) continue;

    const searchHits = searchProductsMultilingual(products, term);
    const nonRxHits = searchHits.filter((h) => !isRxRestrictedProduct(h.product));
    const topHit = nonRxHits[0] || searchHits[0];

    // Threshold score >= 45 avoids forcing unrelated products on unknown text
    if (topHit && topHit.score >= 45 && !isRxRestrictedProduct(topHit.product)) {
      const p = topHit.product;
      const plausibleCandidates = nonRxHits
        .filter((h) => h.score >= Math.max(45, topHit.score - 25))
        .slice(0, 4)
        .map((h) => h.product);
      const hasMultipleMatches = plausibleCandidates.length > 1;
      const existing = matchedMap.get(p.id);
      if (existing) {
        existing.quantity += qtyInfo.quantity;
        existing.sourceLines.push(line);
        mergedDuplicateCount += 1;
      } else {
        matchedMap.set(p.id, {
          id: `matched_${p.id}`,
          product: p,
          quantity: qtyInfo.quantity,
          unit: qtyInfo.unit,
          sourceLines: [line],
          confidence: topHit.score >= 70 ? 'exact' : 'approximate',
          hasMultipleMatches,
          candidateOptions: plausibleCandidates,
          inStock: Boolean(p.inStock && (p.stockCount ?? 0) > 0),
          rxBlocked: false,
        });
      }
    } else if (topHit && isRxRestrictedProduct(topHit.product)) {
      unmatchedMap.set(normTerm, {
        id: `rx_excluded_${normTerm.replace(/\s+/g, '_')}`,
        rawLine: line,
        normalizedLabel: term,
        quantity: qtyInfo.quantity,
        unit: qtyInfo.unit,
        occurrences: 1,
        reason: 'Prescription/Pharmacy items cannot be auto-matched from pasted lists; use Pharmacy tab.',
      });
    } else {
      const existingUnmatched = unmatchedMap.get(normTerm);
      if (existingUnmatched) {
        existingUnmatched.quantity += qtyInfo.quantity;
        existingUnmatched.occurrences += 1;
        mergedDuplicateCount += 1;
      } else {
        unmatchedMap.set(normTerm, {
          id: `unmatched_${normTerm.replace(/\s+/g, '_')}`,
          rawLine: line,
          normalizedLabel: term,
          quantity: qtyInfo.quantity,
          unit: qtyInfo.unit,
          occurrences: 1,
          reason: 'No confident match in current QuickMart catalogue — kept isolated as custom item.',
        });
      }
    }
  }

  const matchedItems = Array.from(matchedMap.values());
  const unmatchedItems = Array.from(unmatchedMap.values());
  const totalEstimatedPaise = matchedItems.reduce(
    (sum, item) => sum + (item.inStock && !item.rxBlocked ? toPaise(item.product.price) * item.quantity : 0),
    0
  );

  return {
    rawInput: sanitized,
    matchedItems,
    unmatchedItems,
    mergedDuplicateCount,
    totalEstimatedPaise,
    totalLinesProcessed: rawLines.length,
  };
};

// ============================================================
// IMAGE / PACKAGING TEXT / BARCODE PRODUCT LOOKUP
// ============================================================
export interface BarcodeOrLabelMatchResult {
  query: string;
  exactMatches: Product[];
  approximateMatches: Product[];
  rxBlockedNotice: string | null;
  confidence: 'exact' | 'approximate' | 'no_match';
}

export const matchProductByBarcodeOrText = (
  rawQuery: string,
  products: Product[]
): BarcodeOrLabelMatchResult => {
  const cleaned = sanitizeUntrustedInput(rawQuery, 120);
  if (!cleaned) {
    return {
      query: '',
      exactMatches: [],
      approximateMatches: [],
      rxBlockedNotice: null,
      confidence: 'no_match',
    };
  }

  const norm = cleaned.toLowerCase();
  const exactMatches = products.filter((p) => {
    const idMatch = p.id.toLowerCase() === norm;
    const barcodeMatch = String((p as any).barcode || '').toLowerCase() === norm;
    const skuMatch = String((p as any).sku || '').toLowerCase() === norm;
    const nameMatch = p.name.toLowerCase() === norm;
    return idMatch || barcodeMatch || skuMatch || nameMatch;
  });

  if (exactMatches.length > 0) {
    const hasRx = exactMatches.some(isRxRestrictedProduct);
    return {
      query: cleaned,
      exactMatches,
      approximateMatches: [],
      rxBlockedNotice: hasRx
        ? 'Healthcare / Pharmacy product matched. Automated medicine alternatives or dosage advice are disabled — consult a licensed pharmacist.'
        : null,
      confidence: 'exact',
    };
  }

  const approx = searchProductsMultilingual(products, cleaned)
    .map((r) => r.product)
    .slice(0, 8);

  const hasRx = approx.some(isRxRestrictedProduct);

  return {
    query: cleaned,
    exactMatches: [],
    approximateMatches: approx,
    rxBlockedNotice: hasRx
      ? 'Healthcare / Pharmacy item detected in packaging results. Verify product strength & expiry manually; AI substitution is disabled.'
      : null,
    confidence: approx.length > 0 ? 'approximate' : 'no_match',
  };
};
