import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { sanitizeText } from '../common/security.util';
import { fromPaise } from '../common/money.util';
import {
  normalizeUnicodeSearchText,
  resolveBackendCategoryIds,
} from './category-taxonomy.util';

interface MultilingualAliasEntry {
  canonical: string;
  aliases: string[];
}

@Injectable()
export class CatalogService {
  private readonly aliasEntries: MultilingualAliasEntry[] = [];

  constructor(private readonly prisma: PrismaService) {
    const aliasCandidates = [
      path.resolve(__dirname, '../../prisma/data/multilingualAliases.json'),
      path.resolve(process.cwd(), 'prisma/data/multilingualAliases.json'),
      path.resolve(__dirname, '../../../src/data/multilingualAliases.json'),
      path.resolve(process.cwd(), '../src/data/multilingualAliases.json'),
      path.resolve(process.cwd(), 'src/data/multilingualAliases.json'),
    ];
    const aliasPath = aliasCandidates.find((p) => fs.existsSync(p));
    if (aliasPath) {
      try {
        const raw = JSON.parse(fs.readFileSync(aliasPath, 'utf8'));
        if (Array.isArray(raw)) {
          this.aliasEntries = raw.map((item: any) => ({
            canonical: String(item?.canonical || ''),
            aliases: [
              ...(Array.isArray(item?.aliases) ? item.aliases : []),
              ...(Array.isArray(item?.english) ? item.english : []),
              ...(Array.isArray(item?.telugu) ? item.telugu : []),
              ...(Array.isArray(item?.hindi) ? item.hindi : []),
              ...(Array.isArray(item?.transliteration) ? item.transliteration : []),
            ]
              .map(String)
              .filter(Boolean),
          }));
        } else if (raw && typeof raw === 'object') {
          this.aliasEntries = Object.entries(raw).map(([canonical, aliases]) => ({
            canonical,
            aliases: Array.isArray(aliases) ? aliases.map(String) : [],
          }));
        }
      } catch {
        this.aliasEntries = [];
      }
    }
  }

  private expandQueryTokens(rawQuery: string): {
    normalized: string;
    tokenExpansions: string[][];
    allExpandedTerms: string[];
  } {
    const normalized = normalizeUnicodeSearchText(rawQuery);
    if (!normalized) {
      return { normalized: '', tokenExpansions: [], allExpandedTerms: [] };
    }

    const tokens = normalized.split(' ').filter(Boolean);
    const allExpanded = new Set<string>([normalized, ...tokens]);
    const tokenExpansions: string[][] = tokens.map((tok) => {
      const variants = new Set<string>([tok]);
      for (const entry of this.aliasEntries) {
        const canonicalNorm = normalizeUnicodeSearchText(entry.canonical);
        const terms = [canonicalNorm, ...entry.aliases.map(normalizeUnicodeSearchText)].filter(Boolean);
        const matched = terms.some((term) => {
          if (term === tok || term === normalized) return true;
          if (tok.length >= 3 && term.split(' ').some((w) => w.startsWith(tok))) return true;
          return false;
        });
        if (matched && canonicalNorm) {
          variants.add(canonicalNorm);
          allExpanded.add(canonicalNorm);
        }
      }
      return Array.from(variants);
    });

    return {
      normalized,
      tokenExpansions,
      allExpandedTerms: Array.from(allExpanded),
    };
  }

  private buildTermOrClause(term: string): any[] {
    return [
      { name: { contains: term, mode: 'insensitive' } },
      { brand: { contains: term, mode: 'insensitive' } },
      { description: { contains: term, mode: 'insensitive' } },
      { categoryId: { contains: term, mode: 'insensitive' } },
      { category: { name: { contains: term, mode: 'insensitive' } } },
      { subcategory: { name: { contains: term, mode: 'insensitive' } } },
      { variants: { some: { isActive: true, OR: [{ weightLabel: { contains: term, mode: 'insensitive' } }, { sku: { contains: term, mode: 'insensitive' } }] } } },
    ];
  }

  private buildSearchAndClauses(rawQuery: string): { andClauses: any[]; expandedTerms: string[] } {
    const { normalized, tokenExpansions, allExpandedTerms } = this.expandQueryTokens(rawQuery);
    if (!normalized) return { andClauses: [], expandedTerms: [] };

    const meaningfulExpansions = tokenExpansions.filter((group) => group.some((t) => t.length >= 2));
    const activeGroups = meaningfulExpansions.length > 0 ? meaningfulExpansions : tokenExpansions;

    // Require every token group to match across product fields (with canonical synonym OR per token),
    // or full normalized query phrase to match directly.
    const perTokenAnd = activeGroups.map((group) => ({
      OR: group.flatMap((term) => this.buildTermOrClause(term)),
    }));

    return {
      andClauses: [
        {
          OR: [
            { AND: perTokenAnd },
            ...(activeGroups.length > 1 ? this.buildTermOrClause(normalized) : []),
          ],
        },
      ],
      expandedTerms: allExpandedTerms,
    };
  }

  private productMatchesTokensInMemory(
    p: any,
    normalized: string,
    tokenExpansions: string[][]
  ): number {
    const nameNorm = normalizeUnicodeSearchText(p.name);
    const brandNorm = normalizeUnicodeSearchText(p.brand || '');
    const catNameNorm = normalizeUnicodeSearchText(p.category?.name || p.categoryId || '');
    const subNameNorm = normalizeUnicodeSearchText(p.subcategory?.name || '');
    const descNorm = normalizeUnicodeSearchText(p.description || '');
    const variantsNorm = normalizeUnicodeSearchText(
      (p.variants || []).map((v: any) => `${v.weightLabel || ''} ${v.sku || ''}`).join(' ')
    );
    const fullBlob = `${nameNorm} ${brandNorm} ${catNameNorm} ${subNameNorm} ${descNorm} ${variantsNorm}`;

    const meaningful = tokenExpansions.filter((g) => g.some((t) => t.length >= 2));
    const groups = meaningful.length > 0 ? meaningful : tokenExpansions;

    const allMatched = groups.every((group) =>
      group.some((term) => fullBlob.includes(term))
    );
    if (!allMatched && !fullBlob.includes(normalized)) return 0;

    let score = 0;
    if (nameNorm === normalized) score = 120;
    else if (nameNorm.startsWith(normalized)) score = 95;
    else if (nameNorm.includes(normalized)) score = 75;
    else if (brandNorm.includes(normalized)) score = 65;
    else if (catNameNorm.includes(normalized) || subNameNorm.includes(normalized)) score = 50;
    else score = 35;

    for (const group of groups) {
      for (const term of group) {
        if (nameNorm.includes(term)) score += 12;
        else if (brandNorm.includes(term) || catNameNorm.includes(term) || subNameNorm.includes(term)) score += 6;
      }
    }
    return score;
  }

  async listCategories() {
    return this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: { displayOrder: 'asc' },
      include: { subcategories: { where: { isActive: true } } },
    });
  }

  async listProducts(query: {
    categoryId?: string;
    category?: string;
    department?: string;
    departmentId?: string;
    subcategory?: string;
    subcategoryId?: string;
    q?: string;
    collectionSlug?: string;
    minPricePaise?: number;
    maxPricePaise?: number;
    inStockOnly?: boolean;
    sort?: string;
    limit?: number;
    offset?: number;
  }) {
    const limit = Math.min(100, Math.max(1, Number(query.limit || 40)));
    const offset = Math.max(0, Number(query.offset || 0));

    const andConditions: any[] = [];
    const where: any = { isActive: true };

    const rawCatOrDept =
      query.categoryId || query.category || query.departmentId || query.department;
    if (rawCatOrDept) {
      const resolved = resolveBackendCategoryIds(rawCatOrDept);
      if (!resolved.isAll) {
        where.categoryId = { in: resolved.categoryIds };
      }
    }

    if (query.subcategoryId) {
      where.subcategoryId = query.subcategoryId;
    } else if (query.subcategory && query.subcategory.trim().toLowerCase() !== 'all') {
      const subClean = sanitizeText(query.subcategory, 80);
      if (subClean) {
        andConditions.push({
          OR: [
            { subcategory: { name: { contains: subClean, mode: 'insensitive' } } },
            { name: { contains: subClean, mode: 'insensitive' } },
            { description: { contains: subClean, mode: 'insensitive' } },
          ],
        });
      }
    }

    if (query.collectionSlug) {
      where.requiresPrescription = false;
      where.collectionSlugs = { has: query.collectionSlug };
    }

    if (query.q && sanitizeText(query.q, 120)) {
      const cleanQ = sanitizeText(query.q, 120);
      const { andClauses } = this.buildSearchAndClauses(cleanQ);
      andConditions.push(...andClauses);
    }

    const minP = Number.isFinite(query.minPricePaise) ? Number(query.minPricePaise) : undefined;
    const maxP = Number.isFinite(query.maxPricePaise) ? Number(query.maxPricePaise) : undefined;
    const priceFilter: any = {};
    if (minP !== undefined && minP >= 0) priceFilter.gte = minP;
    if (maxP !== undefined && maxP > 0) priceFilter.lte = maxP;

    const variantWhere: any = {
      isActive: true,
      ...(Object.keys(priceFilter).length > 0 ? { pricePaise: priceFilter } : {}),
      ...(query.inStockOnly
        ? { inventories: { some: { stockAvailable: { gt: 0 } } } }
        : {}),
    };

    if (Object.keys(priceFilter).length > 0 || query.inStockOnly) {
      where.variants = { some: variantWhere };
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const orderBy: any[] =
      query.sort === 'newest'
        ? [{ createdAt: 'desc' }, { id: 'asc' }]
        : [{ name: 'asc' }, { id: 'asc' }];

    const needsPostPageSortOrFilter =
      query.sort === 'price_asc' || query.sort === 'price_desc' || Boolean(query.inStockOnly);

    const items = await this.prisma.product.findMany({
      where,
      orderBy,
      take: needsPostPageSortOrFilter ? 500 : limit,
      skip: needsPostPageSortOrFilter ? 0 : offset,
      include: {
        category: true,
        subcategory: true,
        variants: {
          where: variantWhere,
          include: { inventories: true },
        },
      },
    });

    let result = items;
    if (query.inStockOnly) {
      result = result.filter((p) =>
        p.variants.some((v) =>
          v.inventories.some((inv) => inv.stockAvailable - inv.stockReserved > 0)
        )
      );
    }

    if (query.sort === 'price_asc' || query.sort === 'price_desc') {
      result.sort((a, b) => {
        const pa = a.variants[0]?.pricePaise ?? 0;
        const pb = b.variants[0]?.pricePaise ?? 0;
        return query.sort === 'price_asc' ? pa - pb : pb - pa;
      });
    }

    if (needsPostPageSortOrFilter) {
      return result.slice(offset, offset + limit);
    }
    return result;
  }

  async getProductById(productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        category: true,
        subcategory: true,
        variants: { where: { isActive: true }, include: { inventories: true } },
      },
    });
    if (!product || !product.isActive) throw new NotFoundException('Product not found.');
    return product;
  }

  /**
   * Centralized Unit Price + Verified Nutrition comparison.
   * Refuses automated comparison for Prescription/Pharmacy items.
   */
  async compareProduct(productId: string) {
    const target = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { variants: { where: { isActive: true } } },
    });
    if (!target || !target.isActive) throw new NotFoundException('Product not found.');
    if (target.requiresPrescription) {
      return {
        targetId: target.id,
        comparisonAllowed: false,
        reason: 'Automated comparison is disabled for prescription medicines.',
        rows: [],
      };
    }

    const peers = await this.prisma.product.findMany({
      where: {
        isActive: true,
        requiresPrescription: false,
        categoryId: target.categoryId,
      },
      take: 8,
      include: { variants: { where: { isActive: true } } },
    });

    const rows = peers
      .map((p) => {
        const v = p.variants[0];
        if (!v) return null;
        const unitRatePaise =
          v.baseUnitQty && v.baseUnitQty > 0
            ? Math.round((v.pricePaise / v.baseUnitQty) * 100)
            : v.pricePaise;
        return {
          productId: p.id,
          name: p.name,
          brand: p.brand || 'QuickMart',
          weightLabel: v.weightLabel,
          priceRupees: fromPaise(v.pricePaise),
          unitRatePer100OrPcPaise: unitRatePaise,
          verifiedNutrition: p.verifiedNutrition || null,
        };
      })
      .filter(Boolean);

    return { targetId: target.id, comparisonAllowed: true, rows };
  }

  async search(
    rawQuery: string,
    options?: {
      barcode?: string;
      categoryId?: string;
      department?: string;
      limit?: number;
      offset?: number;
    }
  ) {
    const barcode = options?.barcode;
    if (barcode) {
      const cleanBarcode = sanitizeText(barcode, 40);
      const exactVariant = await this.prisma.productVariant.findUnique({
        where: { barcode: cleanBarcode },
        include: { product: true, inventories: true },
      });
      return {
        mode: 'barcode',
        exactMatch: exactVariant || null,
        results: exactVariant ? [exactVariant.product] : [],
      };
    }

    const cleanQ = sanitizeText(rawQuery, 120);
    if (!cleanQ) throw new BadRequestException('Search query q or barcode is required.');

    const limit = Math.min(100, Math.max(1, Number(options?.limit || 30)));
    const offset = Math.max(0, Number(options?.offset || 0));

    const where: any = { isActive: true };
    const catFilter = options?.categoryId || options?.department;
    const resolvedCat = catFilter ? resolveBackendCategoryIds(catFilter) : null;
    if (resolvedCat && !resolvedCat.isAll) {
      where.categoryId = { in: resolvedCat.categoryIds };
    }

    const { normalized, tokenExpansions, allExpandedTerms } = this.expandQueryTokens(cleanQ);
    const { andClauses } = this.buildSearchAndClauses(cleanQ);
    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const candidates = await this.prisma.product.findMany({
      where,
      take: Math.min(200, limit + offset + 50),
      include: {
        category: true,
        subcategory: true,
        variants: { where: { isActive: true }, include: { inventories: true } },
      },
    });

    const scored = candidates
      .map((p) => ({
        product: p,
        score: this.productMatchesTokensInMemory(p, normalized, tokenExpansions),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.product.name.localeCompare(b.product.name);
      });

    const sliced = scored.slice(offset, offset + limit).map((item) => item.product);

    return {
      mode: 'search',
      expandedTerms: allExpandedTerms,
      categoryFilter: resolvedCat && !resolvedCat.isAll ? resolvedCat.requested : 'all',
      count: scored.length,
      results: sliced,
    };
  }

  async listActiveCoupons() {
    const coupons = await this.prisma.coupon.findMany({
      where: {
        isActive: true,
        expiresAt: { gt: new Date() },
      },
      orderBy: { code: 'asc' },
    });

    return coupons.map((c) => ({
      code: c.code,
      discountType: c.discountType === 'fixed' ? 'fixed' : 'percentage',
      discountValue: c.discountValue,
      minOrderValue: Math.round(c.minOrderPaise / 100),
      maxDiscount: Math.round(c.maxDiscPaise / 100),
      expiryDate: c.expiresAt.toISOString(),
      usageLimit: c.usageLimit,
      usedCount: c.usedCount,
      isActive: c.isActive,
      isTestCoupon: c.isTestCoupon,
      description: c.description || '',
    }));
  }
}
