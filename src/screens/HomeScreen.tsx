import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  ActivityIndicator,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  useResponsiveLayout,
  computeCategoryGridLayout,
  CATEGORY_GRID_GAP,
} from '../hooks/useResponsiveLayout';
import { BannerCarousel } from '../components/BannerCarousel';
import { ProductCard } from '../components/ProductCard';
import {
  popularVegetables,
  VEGETABLE_SUBCATEGORIES,
  VegetableSubcategory,
  CATEGORIES,
} from '../data/products';
import {
  SNACK_SUBCATEGORIES,
  SNACK_BRANDS,
  SNACK_FLAVOURS,
  SNACK_PRICE_RANGES,
  SNACK_DIETARY_PREFERENCES,
  SNACK_SORT_OPTIONS,
} from '../data/snacks';
import { MASTER_DEPARTMENTS, MasterDepartmentId } from '../data/masterCatalog';
import { Product } from '../types';
import { resolveProductImageSource } from '../utils/imageRegistry';
import { searchProductsMultilingual } from '../services/multilingualSearchService';
import {
  isAllCategory,
  matchesProductCategory,
  matchesProductSubcategory,
  getEffectiveSubcategories,
  resolveCategoryMeta,
} from '../services/categoryFilterService';
import { isBackendConfigured, QuickMartBackendApi } from '../services/apiClient';

type VegSortOption = 'popular' | 'price-asc' | 'price-desc' | 'rating';
type HomeQuickFilter = 'all' | 'express' | 'deals' | 'under50' | 'topRated';

const CATEGORY_TILE_TINTS = [
  '#ECFDF5',
  '#EFF6FF',
  '#FEF3C7',
  '#FCE7F3',
  '#F3E8FF',
  '#ECFEFF',
];

export const HomeScreen: React.FC = () => {
  const {
    products,
    categories,
    selectedCategory,
    searchQuery,
    setSearchQuery,
    setSelectedCategory,
    setActiveTab,
    setSupportInitialTab,
    setPendingProductRequestQuery,
    recentlyViewed,
  } = useApp();

  const [filterVegOnly, setFilterVegOnly] = useState(false);
  const [filterFastDelivery, setFilterFastDelivery] = useState(false);
  const [visibleCatalogCount, setVisibleCatalogCount] = useState(20);
  const [deferredReady, setDeferredReady] = useState(false);
  const [showAllBestSellers, setShowAllBestSellers] = useState(false);
  const [homeQuickFilter, setHomeQuickFilter] = useState<HomeQuickFilter>('all');
  const [homeDepartment, setHomeDepartment] = useState<'all' | MasterDepartmentId>('all');
  const [homeGridLimit, setHomeGridLimit] = useState(12);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const mainScrollRef = useRef<ScrollView>(null);
  const essentialsSectionYRef = useRef(0);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetryTick, setSearchRetryTick] = useState(0);
  const [remoteMatchedProducts, setRemoteMatchedProducts] = useState<Product[] | null>(null);
  const searchReqSeqRef = useRef(0);
  const searchCacheRef = useRef<Map<string, Product[]>>(new Map());
  const homeDeptCacheRef = useRef<Map<string, Product[]>>(new Map());

  const { viewportWidth, contentWidth, isTablet, isDesktop, productColumns } =
    useResponsiveLayout();
  const effectiveWidth = measuredWidth > 0 ? measuredWidth : contentWidth;
  const horizontalPad = isTablet || isDesktop ? 16 : 12;
  const availableInnerWidth = Math.max(260, effectiveWidth - horizontalPad * 2);

  const categoryGrid = useMemo(
    () =>
      computeCategoryGridLayout(
        availableInnerWidth,
        viewportWidth,
        CATEGORY_GRID_GAP
      ),
    [availableInnerWidth, viewportWidth]
  );

  const gridCardWidth = useMemo(
    () =>
      Math.max(
        136,
        Math.floor(
          (availableInnerWidth - (productColumns - 1) * 10 - 0.5) /
            productColumns
        )
      ),
    [availableInnerWidth, productColumns]
  );

  const railCardWidth = isDesktop ? 188 : isTablet ? 174 : 158;

  // Dedicated Category Screen States (for all 16 categories)
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('All');
  const [categorySearchQuery, setCategorySearchQuery] = useState('');
  const [categorySortBy, setCategorySortBy] = useState('Popularity');

  useEffect(() => {
    const timer = setTimeout(() => setDeferredReady(true), 60);
    return () => clearTimeout(timer);
  }, []);

  // Dedicated Vegetables Screen States
  const [selectedVegSubcategory, setSelectedVegSubcategory] =
    useState<VegetableSubcategory>('All Vegetables');
  const [vegSearchQuery, setVegSearchQuery] = useState('');
  const [vegSortBy, setVegSortBy] = useState<VegSortOption>('popular');

  // Dedicated Snacks Screen States
  const [selectedSnackSubcategory, setSelectedSnackSubcategory] =
    useState<string>('All Snacks');
  const [snackSearchQuery, setSnackSearchQuery] = useState('');
  const [snackBrandFilter, setSnackBrandFilter] = useState('All Brands');
  const [snackPriceFilter, setSnackPriceFilter] = useState('All Prices');
  const [snackFlavourFilter, setSnackFlavourFilter] = useState('All Flavours');
  const [snackDietaryFilter, setSnackDietaryFilter] = useState('All');
  const [snackSortBy, setSnackSortBy] = useState('Popularity');

  useEffect(() => {
    setSelectedSubcategory('All');
    setCategorySearchQuery('');
    setCategorySortBy('Popularity');
    setVegSearchQuery('');
    setSelectedVegSubcategory('All Vegetables');
    setVegSortBy('popular');
    setSnackSearchQuery('');
    setSelectedSnackSubcategory('All Snacks');
    setSnackBrandFilter('All Brands');
    setSnackPriceFilter('All Prices');
    setSnackFlavourFilter('All Flavours');
    setSnackDietaryFilter('All');
    setSnackSortBy('Popularity');
    setFilterVegOnly(false);
    setFilterFastDelivery(false);
    setVisibleCatalogCount(20);
    setShowAllBestSellers(false);
    setHomeGridLimit(12);
  }, [selectedCategory]);

  useEffect(() => {
    setVisibleCatalogCount(20);
    setShowAllBestSellers(false);
    if (searchQuery.trim().length > 0) {
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [searchQuery]);

  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;

  // Clear home department and search caches whenever catalog refreshes from backend
  useEffect(() => {
    homeDeptCacheRef.current.clear();
    searchCacheRef.current.clear();
  }, [products]);

  const isSearching = searchQuery.trim().length > 0;

  // Debounced / cancellable backend search sync with separate category+query cache
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchReqSeqRef.current += 1;
      setSearchLoading(false);
      setSearchError(null);
      setRemoteMatchedProducts(null);
      return;
    }

    if (!isBackendConfigured()) {
      setSearchLoading(false);
      setSearchError(null);
      setRemoteMatchedProducts(null);
      return;
    }

    const cacheKey = `${selectedCategory}::${trimmed.toLowerCase()}`;
    const cached = searchCacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteMatchedProducts(cached);
      setSearchLoading(false);
      setSearchError(null);
      return;
    }

    const reqId = ++searchReqSeqRef.current;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setSearchLoading(true);
    setSearchError(null);

    const timer = setTimeout(() => {
      QuickMartBackendApi.searchCatalog(trimmed, {
        categoryId: !isAllCategory(selectedCategory) ? selectedCategory : undefined,
        limit: 40,
        signal: controller?.signal,
        timeoutMs: 2500,
      }).then((res) => {
        if (reqId !== searchReqSeqRef.current || res.aborted) return;
        setSearchLoading(false);
        if (!res.ok) {
          if (res.status === 0) {
            setSearchError(res.error || 'Unable to reach QuickMart search service.');
          }
          return;
        }
        const rawList = Array.isArray(res.data?.results) ? res.data.results : [];
        const currentCatalog = productsRef.current;
        const mapped: Product[] = rawList
          .map((rp: any) => currentCatalog.find((p) => p.id === rp.id))
          .filter(Boolean) as Product[];
        searchCacheRef.current.set(cacheKey, mapped);
        setRemoteMatchedProducts(mapped);
      });
    }, 120);

    return () => {
      clearTimeout(timer);
      controller?.abort();
    };
  }, [searchQuery, selectedCategory, searchRetryTick]);

  const displayCategories = useMemo(
    () => (categories && categories.length > 0 ? categories : CATEGORIES).filter((c) => c.id !== 'all'),
    [categories]
  );

  const homepageCategories = useMemo(() => {
    const count =
      categoryGrid.columns >= 6
        ? 12
        : categoryGrid.columns === 5
          ? 10
          : categoryGrid.columns === 4
            ? 8
            : categoryGrid.columns === 3
              ? 9
              : 6;
    return displayCategories.slice(0, Math.min(displayCategories.length, count));
  }, [displayCategories, categoryGrid.columns]);

  const hotDealsProducts = useMemo(
    () =>
      products
        .filter((p) => p.originalPrice && p.originalPrice > p.price && p.inStock !== false)
        .sort((a, b) => {
          const discA = (a.originalPrice! - a.price) / a.originalPrice!;
          const discB = (b.originalPrice! - b.price) / b.originalPrice!;
          return discB - discA;
        })
        .slice(0, 10),
    [products]
  );

  const bestSellersProducts = useMemo(
    () =>
      [...products]
        .sort((a, b) => (b.reviewsCount || 0) - (a.reviewsCount || 0)),
    [products]
  );

  const everydayEssentials = useMemo(() => {
    const cacheKey = `${homeDepartment}::${homeQuickFilter}`;
    const cached = homeDeptCacheRef.current.get(cacheKey);
    if (cached) return cached;

    const deptFiltered = isAllCategory(homeDepartment)
      ? bestSellersProducts
      : bestSellersProducts.filter((p) => matchesProductCategory(p, homeDepartment));

    let computed: Product[];
    switch (homeQuickFilter) {
      case 'express':
        computed = deptFiltered
          .filter((p) => (p.deliveryTimeMins || 10) <= 10 && p.inStock !== false)
          .sort(
            (a, b) =>
              (a.deliveryTimeMins || 10) - (b.deliveryTimeMins || 10) ||
              (b.reviewsCount || 0) - (a.reviewsCount || 0)
          );
        break;
      case 'deals':
        computed = [...deptFiltered]
          .filter((p) => p.originalPrice && p.originalPrice > p.price)
          .sort((a, b) => {
            const discA = (a.originalPrice! - a.price) / a.originalPrice!;
            const discB = (b.originalPrice! - b.price) / b.originalPrice!;
            return discB - discA;
          });
        break;
      case 'under50':
        computed = deptFiltered.filter((p) => p.price <= 50);
        break;
      case 'topRated':
        computed = [...deptFiltered]
          .filter((p) => (p.rating || 0) >= 4.7)
          .sort((a, b) => (b.rating || 0) - (a.rating || 0));
        break;
      case 'all':
      default:
        computed = deptFiltered;
        break;
    }

    homeDeptCacheRef.current.set(cacheKey, computed);
    return computed;
  }, [bestSellersProducts, homeQuickFilter, homeDepartment]);

  const currentCatVisual = useMemo(
    () => (categories && categories.length > 0 ? categories : CATEGORIES).find((c) => c.id === selectedCategory),
    [categories, selectedCategory]
  );

  const currentCatObj = useMemo(
    () => resolveCategoryMeta(selectedCategory, categories),
    [categories, selectedCategory]
  );

  const categoryBaseProducts = useMemo(() => {
    if (isAllCategory(selectedCategory)) return products;
    return products.filter((p) => matchesProductCategory(p, selectedCategory));
  }, [products, selectedCategory]);

  const currentSubcategories = useMemo(
    () => getEffectiveSubcategories(categoryBaseProducts, currentCatObj.subcategories),
    [categoryBaseProducts, currentCatObj.subcategories]
  );

  const trendingProducts = useMemo(
    () =>
      [...products]
        .filter((p) => p.id === '101' || (p.originalPrice && p.originalPrice > p.price) || p.rating >= 4.8)
        .sort((a, b) => (a.id === '101' ? -1 : b.id === '101' ? 1 : 0))
        .slice(0, 10),
    [products]
  );

  const featuredPicks = useMemo(
    () => products.filter((p) => p.tags?.some((t) => t.toLowerCase().includes('fresh') || t.toLowerCase().includes('best seller'))).slice(0, 10),
    [products]
  );

  // Recommended Products: Top rated products (>= 4.8)
  const recommendedProducts = useMemo(
    () => products.filter((p) => p.rating >= 4.8).slice(0, 8),
    [products]
  );

  // Popular Farm Fruits: Top 10 fruits (includes live Firestore Apple Doc 101 first)
  const popularFarmFruits = useMemo(
    () =>
      [...products]
        .filter(
          (p) =>
            p.id === '101' ||
            p.category === 'fruits' ||
            (p.category === 'fruits-vegetables' && p.subcategory.toLowerCase().includes('fruit'))
        )
        .sort((a, b) => (a.id === '101' ? -1 : b.id === '101' ? 1 : 0))
        .slice(0, 10),
    [products]
  );

  // General Category Products Filtered & Sorted (for any of the categories & departments)
  const categoryProducts = useMemo(() => {
    let list = [...categoryBaseProducts];

    // Subcategory filter (handles normalized synonyms cleanly)
    if (selectedSubcategory !== 'All') {
      list = list.filter((p) => matchesProductSubcategory(p, selectedSubcategory));
    }

    // In-category search filter
    if (categorySearchQuery.trim().length > 0) {
      const searchHits = searchProductsMultilingual(list, categorySearchQuery, categories).map(
        (r) => r.product
      );
      list = searchHits;
    }

    // Fast delivery filter
    if (filterFastDelivery) {
      list = list.filter((p) => p.deliveryTimeMins <= 10);
    }

    // Veg only filter
    if (filterVegOnly) {
      list = list.filter((p) => p.isVeg);
    }

    // Sorting
    const sorted = [...list];
    switch (categorySortBy) {
      case 'Price: Low to High':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'Price: High to Low':
        sorted.sort((a, b) => b.price - a.price);
        break;
      case 'Rating':
        sorted.sort((a, b) => b.rating - a.rating);
        break;
      case 'Discount':
        sorted.sort((a, b) => {
          const discA = a.originalPrice ? (a.originalPrice - a.price) / a.originalPrice : 0;
          const discB = b.originalPrice ? (b.originalPrice - b.price) / b.originalPrice : 0;
          return discB - discA;
        });
        break;
      case 'New Arrivals':
        sorted.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        break;
      case 'Popularity':
      default:
        sorted.sort((a, b) => b.reviewsCount - a.reviewsCount);
        break;
    }
    return sorted;
  }, [
    products,
    selectedCategory,
    selectedSubcategory,
    categorySearchQuery,
    filterFastDelivery,
    filterVegOnly,
    categorySortBy,
  ]);

  // Dedicated Vegetable Products List (All 60 items)
  const vegetableProducts = useMemo(() => {
    return products.filter((p) => {
      return (
        p.category === 'vegetables' ||
        (p.category === 'fruits-vegetables' &&
          !p.subcategory.toLowerCase().includes('fruit'))
      );
    });
  }, [products]);

  // Filtered & Sorted Vegetable List for Dedicated Vegetables View
  const processedVegetables = useMemo(() => {
    let list = vegetableProducts;

    // Subcategory filter
    if (selectedVegSubcategory !== 'All Vegetables') {
      list = list.filter((p) => p.subcategory === selectedVegSubcategory);
    }

    // In-category search filter
    if (vegSearchQuery.trim().length > 0) {
      const q = vegSearchQuery.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.subcategory.toLowerCase().includes(q) ||
          p.tags?.some((t) => t.toLowerCase().includes(q))
      );
    }

    // Fast delivery filter
    if (filterFastDelivery) {
      list = list.filter((p) => p.deliveryTimeMins <= 10);
    }

    // Sorting
    const sorted = [...list];
    switch (vegSortBy) {
      case 'price-asc':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        sorted.sort((a, b) => b.price - a.price);
        break;
      case 'rating':
        sorted.sort((a, b) => b.rating - a.rating);
        break;
      case 'popular':
      default:
        sorted.sort((a, b) => b.reviewsCount - a.reviewsCount);
        break;
    }
    return sorted;
  }, [
    vegetableProducts,
    selectedVegSubcategory,
    vegSearchQuery,
    filterFastDelivery,
    vegSortBy,
  ]);

  // Dedicated Snacks Products List (matches both legacy 'snacks' & canonical 'snacks-munchies')
  const snackProducts = useMemo(() => {
    return products.filter((p) => matchesProductCategory(p, 'snacks'));
  }, [products]);

  // Filtered & Sorted Snacks List for Dedicated Snacks View
  const processedSnacks = useMemo(() => {
    let list = snackProducts;

    // Subcategory filter
    if (selectedSnackSubcategory !== 'All Snacks') {
      list = list.filter(
        (p) => p.subcategory.toLowerCase() === selectedSnackSubcategory.toLowerCase()
      );
    }

    // In-category search filter
    if (snackSearchQuery.trim().length > 0) {
      const q = snackSearchQuery.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.subcategory.toLowerCase().includes(q) ||
          (p.brand && p.brand.toLowerCase().includes(q)) ||
          (p.flavour && p.flavour.toLowerCase().includes(q)) ||
          p.tags?.some((t) => t.toLowerCase().includes(q))
      );
    }

    // Brand filter
    if (snackBrandFilter !== 'All Brands') {
      list = list.filter(
        (p) => p.brand && p.brand.toLowerCase() === snackBrandFilter.toLowerCase()
      );
    }

    // Price filter
    if (snackPriceFilter === 'Under ₹10') {
      list = list.filter((p) => p.price <= 10);
    } else if (snackPriceFilter === '₹10–₹50') {
      list = list.filter((p) => p.price >= 10 && p.price <= 50);
    } else if (snackPriceFilter === '₹50–₹100') {
      list = list.filter((p) => p.price > 50 && p.price <= 100);
    } else if (snackPriceFilter === '₹100–₹200') {
      list = list.filter((p) => p.price > 100 && p.price <= 200);
    } else if (snackPriceFilter === 'Above ₹200') {
      list = list.filter((p) => p.price > 200);
    }

    // Flavour filter
    if (snackFlavourFilter !== 'All Flavours') {
      list = list.filter(
        (p) => p.flavour && p.flavour.toLowerCase() === snackFlavourFilter.toLowerCase()
      );
    }

    // Dietary preferences filter
    if (snackDietaryFilter === 'Vegetarian') {
      list = list.filter((p) => p.isVeg === true);
    } else if (snackDietaryFilter === 'Vegan') {
      list = list.filter((p) => p.isVegan === true);
    } else if (snackDietaryFilter === 'Jain-friendly') {
      list = list.filter((p) => p.isJainFriendly === true);
    }

    // Fast delivery filter
    if (filterFastDelivery) {
      list = list.filter((p) => p.deliveryTimeMins <= 10);
    }

    // Sorting
    const sorted = [...list];
    switch (snackSortBy) {
      case 'Price: Low to High':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'Price: High to Low':
        sorted.sort((a, b) => b.price - a.price);
        break;
      case 'Discount':
        sorted.sort((a, b) => {
          const discA = a.originalPrice ? (a.originalPrice - a.price) / a.originalPrice : 0;
          const discB = b.originalPrice ? (b.originalPrice - b.price) / b.originalPrice : 0;
          return discB - discA;
        });
        break;
      case 'New Arrivals':
        sorted.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        break;
      case 'Popularity':
      default:
        sorted.sort((a, b) => b.reviewsCount - a.reviewsCount);
        break;
    }
    return sorted;
  }, [
    snackProducts,
    selectedSnackSubcategory,
    snackSearchQuery,
    snackBrandFilter,
    snackPriceFilter,
    snackFlavourFilter,
    snackDietaryFilter,
    filterFastDelivery,
    snackSortBy,
  ]);

  // Promotional Carousels for Homepage (Section 8 Prompt)
  const bestsellingChips = useMemo(
    () => snackProducts.filter((p) => p.subcategory === 'Chips & Crisps').slice(0, 8),
    [snackProducts]
  );

  const chocolateLovers = useMemo(
    () => snackProducts.filter((p) => p.subcategory === 'Chocolates').slice(0, 8),
    [snackProducts]
  );

  const snacksUnder50 = useMemo(
    () => snackProducts.filter((p) => p.price <= 50).slice(0, 8),
    [snackProducts]
  );

  const popularNamkeen = useMemo(
    () => snackProducts.filter((p) => p.subcategory === 'Namkeen & Indian Snacks').slice(0, 8),
    [snackProducts]
  );

  const healthySnacks = useMemo(
    () => snackProducts.filter((p) => p.subcategory === 'Healthy Snacks').slice(0, 8),
    [snackProducts]
  );

  const newSnackArrivals = useMemo(
    () =>
      [...snackProducts]
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        .slice(0, 8),
    [snackProducts]
  );

  const specialSnackCombos = useMemo(
    () => snackProducts.filter((p) => p.tags?.some((t) => t.toLowerCase().includes('combo'))).slice(0, 8),
    [snackProducts]
  );

  // General Filtered Products (supports English, Telugu, Hindi, transliteration, brand & category search)
  const filteredProducts = useMemo(() => {
    const localSearchResults = isSearching
      ? searchProductsMultilingual(products, searchQuery, categories).map((r) => r.product)
      : products;

    let baseList = localSearchResults;
    if (isSearching && remoteMatchedProducts && remoteMatchedProducts.length > 0) {
      const seen = new Set(baseList.map((p) => p.id));
      const extras = remoteMatchedProducts.filter((p) => !seen.has(p.id));
      if (extras.length > 0) {
        baseList = [...baseList, ...extras];
      }
    }

    return baseList.filter((p) => {
      if (!isAllCategory(selectedCategory) && !matchesProductCategory(p, selectedCategory)) {
        return false;
      }

      if (filterVegOnly && !p.isVeg) {
        return false;
      }

      if (filterFastDelivery && p.deliveryTimeMins > 10) {
        return false;
      }

      return true;
    });
  }, [
    products,
    categories,
    isSearching,
    searchQuery,
    remoteMatchedProducts,
    selectedCategory,
    filterVegOnly,
    filterFastDelivery,
  ]);

  const getCategoryTitle = () => {
    switch (selectedCategory) {
      case 'all':
        return 'Popular Groceries';
      case 'fruits-vegetables':
        return 'Fruits & Fresh Vegetables';
      case 'dairy-bread-eggs':
        return 'Dairy, Bread & Farm Eggs';
      case 'atta-rice-dal-grains':
        return 'Atta, Rice, Dal & Grains';
      case 'masala-spices':
        return 'Masala, Spices & Seasonings';
      case 'cooking-oils-essentials':
        return 'Cooking Oils, Desi Ghee & Essentials';
      case 'snacks-munchies':
        return 'Snacks & Munchies';
      case 'biscuits-bakery':
        return 'Biscuits, Cookies & Bakery';
      case 'beverages-drinks':
        return 'Beverages & Soft Drinks';
      case 'tea-coffee-breakfast':
        return 'Tea, Coffee & Breakfast';
      case 'instant-food':
        return 'Instant & Ready-to-Eat Food';
      case 'frozen-icecream':
        return 'Frozen Foods & Ice Cream';
      case 'sauces-spreads':
        return 'Sauces, Spreads & Condiments';
      case 'meat-seafood-eggs':
        return 'Meat, Seafood & Farm Eggs';
      case 'fruits':
        return 'Fresh Farm Fruits';
      case 'vegetables':
        return 'Fresh Farm Vegetables';
      case 'dairy':
        return 'Dairy, Milk & Farm Eggs';
      case 'bakery':
        return 'Fresh Artisan Bakery & Breads';
      case 'snacks':
        return 'Snacks, Chips & Munchies';
      case 'beverages':
        return 'Beverages & Cold Pressed Juices';
      case 'rice-grains':
        return 'Rice, Pulses & Whole Grains';
      case 'cooking-essentials':
        return 'Cooking Oils, Ghee & Spices';
      case 'household':
        return 'Household Cleaning Essentials';
      case 'personal-care':
        return 'Personal Care & Hygiene';
      default:
        return 'Superfast Delivery Catalog';
    }
  };

  const getSubcategoryCount = (sub: string) => {
    if (sub === 'All Vegetables') return vegetableProducts.length;
    return vegetableProducts.filter((p) => p.subcategory === sub).length;
  };

  const getSnackSubcategoryCount = (sub: string) => {
    if (sub === 'All Snacks') return snackProducts.length;
    return snackProducts.filter((p) => p.subcategory.toLowerCase() === sub.toLowerCase()).length;
  };

  const getSnackSubcategoryIcon = (subcat: string) => {
    switch (subcat) {
      case 'Chips & Crisps':
        return 'disc-outline';
      case 'Extruded Snacks & Puffs':
        return 'sparkles';
      case 'Chocolates':
        return 'heart';
      case 'Biscuits & Cookies':
        return 'cafe-outline';
      case 'Namkeen & Indian Snacks':
        return 'flame';
      case 'Popcorn & Nachos':
        return 'film-outline';
      case 'Candies & Toffees':
        return 'color-wand-outline';
      case 'Cakes & Bakery Snacks':
        return 'gift-outline';
      case 'Healthy Snacks':
        return 'leaf';
      case 'Instant & Ready-to-Eat Snacks':
        return 'timer-outline';
      default:
        return 'fast-food-outline';
    }
  };

  const isVegetablesCategory = selectedCategory === 'vegetables' && !isSearching;
  const isSnacksCategory = selectedCategory === 'snacks' && !isSearching;
  const isOtherDedicatedCategory =
    !isAllCategory(selectedCategory) &&
    !isVegetablesCategory &&
    !isSnacksCategory &&
    !isSearching;

  return (
    <ScrollView
      ref={mainScrollRef}
      style={styles.container}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - measuredWidth) > 2) {
          setMeasuredWidth(w);
        }
      }}
    >
      {/* Clean Customer Homepage — No DEV debug banner or duplicate horizontal category chips */}

      {/* ============================================================ */}
      {/* CASE A: DEDICATED VEGETABLES CATEGORY VIEW (Task 4)           */}
      {/* ============================================================ */}
      {isVegetablesCategory ? (
        <View style={styles.vegScreenContainer}>
          {/* Back Navigation Bar */}
          <View style={styles.categoryNavRow}>
            <TouchableOpacity
              style={styles.backPill}
              onPress={() => setSelectedCategory('all')}
              activeOpacity={0.7}
            >
              <Icon name="arrow-back" size={16} color="#059669" />
              <Text style={styles.backPillText}>All Departments</Text>
            </TouchableOpacity>

            <View style={styles.totalBadge}>
              <Icon name="leaf" size={13} color="#059669" />
              <Text style={styles.totalBadgeText}>60 Farm Fresh Items</Text>
            </View>
          </View>

          {/* Dedicated Category Hero Banner */}
          <View style={styles.vegHeroBanner}>
            <View style={styles.vegHeroTextCol}>
              <View style={styles.vegBadgeTag}>
                <Icon name="shield-checkmark" size={12} color="#FFFFFF" />
                <Text style={styles.vegBadgeTagText}>100% ORGANIC & VERIFIED</Text>
              </View>
              <Text style={styles.vegHeroTitle}>Farm Fresh Vegetables</Text>
              <Text style={styles.vegHeroSub}>
                Crisp, hand-harvested & pesticide-tested vegetables from partner farms • 10-Min Delivery
              </Text>
            </View>
          </View>

          {/* In-Category Search Box */}
          <View style={styles.vegSearchBox}>
            <Icon name="search-outline" size={17} color="#6B7280" />
            <TextInput
              style={styles.vegSearchInput}
              placeholder="Search in 60 vegetables (e.g. Tomato, Palak, Broccoli)..."
              placeholderTextColor="#9CA3AF"
              value={vegSearchQuery}
              onChangeText={setVegSearchQuery}
              returnKeyType="search"
            />
            {vegSearchQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => setVegSearchQuery('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="close-circle" size={17} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>

          {/* Subcategory Filter Pills (Horizontal Scroll) */}
          <View style={styles.subcatSection}>
            <Text style={styles.filterSectionTitle}>Subcategories</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.subcatScroll}
            >
              {VEGETABLE_SUBCATEGORIES.map((subcat) => {
                const isSelected = selectedVegSubcategory === subcat;
                const count = getSubcategoryCount(subcat);
                return (
                  <TouchableOpacity
                    key={subcat}
                    style={[
                      styles.subcatPill,
                      isSelected && styles.subcatPillActive,
                    ]}
                    onPress={() => setSelectedVegSubcategory(subcat)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.subcatPillText,
                        isSelected && styles.subcatPillTextActive,
                      ]}
                    >
                      {subcat}
                    </Text>
                    <View
                      style={[
                        styles.subcatCountBadge,
                        isSelected && styles.subcatCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.subcatCountText,
                          isSelected && styles.subcatCountTextActive,
                        ]}
                      >
                        {count}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Sort By Filter Pills */}
          <View style={styles.sortSection}>
            <Text style={styles.filterSectionTitle}>Sort By</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortScroll}
            >
              <TouchableOpacity
                style={[
                  styles.sortPill,
                  vegSortBy === 'popular' && styles.sortPillActive,
                ]}
                onPress={() => setVegSortBy('popular')}
                activeOpacity={0.75}
              >
                <Icon
                  name="flame"
                  size={12}
                  color={vegSortBy === 'popular' ? '#FFFFFF' : '#4B5563'}
                />
                <Text
                  style={[
                    styles.sortPillText,
                    vegSortBy === 'popular' && styles.sortPillTextActive,
                  ]}
                >
                  Popular
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.sortPill,
                  vegSortBy === 'price-asc' && styles.sortPillActive,
                ]}
                onPress={() => setVegSortBy('price-asc')}
                activeOpacity={0.75}
              >
                <Icon
                  name="arrow-up"
                  size={12}
                  color={vegSortBy === 'price-asc' ? '#FFFFFF' : '#4B5563'}
                />
                <Text
                  style={[
                    styles.sortPillText,
                    vegSortBy === 'price-asc' && styles.sortPillTextActive,
                  ]}
                >
                  Price: Low to High
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.sortPill,
                  vegSortBy === 'price-desc' && styles.sortPillActive,
                ]}
                onPress={() => setVegSortBy('price-desc')}
                activeOpacity={0.75}
              >
                <Icon
                  name="arrow-down"
                  size={12}
                  color={vegSortBy === 'price-desc' ? '#FFFFFF' : '#4B5563'}
                />
                <Text
                  style={[
                    styles.sortPillText,
                    vegSortBy === 'price-desc' && styles.sortPillTextActive,
                  ]}
                >
                  Price: High to Low
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.sortPill,
                  vegSortBy === 'rating' && styles.sortPillActive,
                ]}
                onPress={() => setVegSortBy('rating')}
                activeOpacity={0.75}
              >
                <Icon
                  name="star"
                  size={12}
                  color={vegSortBy === 'rating' ? '#FFFFFF' : '#F59E0B'}
                />
                <Text
                  style={[
                    styles.sortPillText,
                    vegSortBy === 'rating' && styles.sortPillTextActive,
                  ]}
                >
                  Top Rated
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>

          {/* Results Summary Row */}
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionTitleCol}>
              <Text style={styles.sectionHeading}>
                {selectedVegSubcategory}
              </Text>
              <Text style={styles.sectionSubheading}>
                Showing {processedVegetables.length} vegetables in stock
              </Text>
            </View>

            {(selectedVegSubcategory !== 'All Vegetables' ||
              vegSearchQuery.length > 0 ||
              vegSortBy !== 'popular') && (
                <TouchableOpacity
                  style={styles.clearSearchBtn}
                  onPress={() => {
                    setSelectedVegSubcategory('All Vegetables');
                    setVegSearchQuery('');
                    setVegSortBy('popular');
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearSearchText}>Reset</Text>
                </TouchableOpacity>
              )}
          </View>

          {/* Product Grid or Empty State */}
          {processedVegetables.length === 0 ? (
            <View style={styles.emptyResults}>
              <View style={styles.emptyIconCircle}>
                <Icon name="search-outline" size={32} color="#9CA3AF" />
              </View>
              <Text style={styles.emptyTitle}>No vegetables found</Text>
              <Text style={styles.emptySub}>
                No vegetables match your search or subcategory filter. Tap below to see all 60 fresh vegetables.
              </Text>
              <TouchableOpacity
                style={styles.resetSearchButton}
                onPress={() => {
                  setSelectedVegSubcategory('All Vegetables');
                  setVegSearchQuery('');
                  setVegSortBy('popular');
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.resetSearchButtonText}>
                  Show All 60 Vegetables
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={[styles.gridContainer, { paddingHorizontal: horizontalPad }]}>
                {processedVegetables.slice(0, visibleCatalogCount).map((product) => (
                  <ProductCard key={product.id} product={product} customWidth={gridCardWidth} />
                ))}
              </View>
              {processedVegetables.length > visibleCatalogCount && (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={() => setVisibleCatalogCount((c) => c + 24)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.loadMoreBtnText}>
                    Load More Vegetables ({processedVegetables.length - visibleCatalogCount} remaining)
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      ) : isSnacksCategory ? (
        /* ============================================================ */
        /* CASE B: DEDICATED SNACKS & MUNCHIES CATEGORY VIEW            */
        /* ============================================================ */
        <View style={styles.snackScreenContainer}>
          {/* Back Navigation Bar */}
          <View style={styles.categoryNavRow}>
            <TouchableOpacity
              style={styles.snackBackPill}
              onPress={() => setSelectedCategory('all')}
              activeOpacity={0.7}
            >
              <Icon name="arrow-back" size={16} color="#DB2777" />
              <Text style={styles.snackBackPillText}>All Departments</Text>
            </TouchableOpacity>

            <View style={styles.snackTotalBadge}>
              <Icon name="fast-food-outline" size={13} color="#DB2777" />
              <Text style={styles.snackTotalBadgeText}>{snackProducts.length} Crunchy Snacks</Text>
            </View>
          </View>

          {/* Dedicated Category Hero Banner */}
          <View style={styles.snackHeroBanner}>
            <View style={styles.snackHeroTextCol}>
              <View style={styles.snackBadgeTag}>
                <Icon name="flash" size={12} color="#FFFFFF" />
                <Text style={styles.snackBadgeTagText}>10-MIN MUNCHIES DELIVERY • 100% QUALITY</Text>
              </View>
              <Text style={styles.snackHeroTitle}>Snacks & Munchies</Text>
              <Text style={styles.snackHeroSub}>
                Crispy chips, chocolates, spicy namkeen, biscuits & healthy snacks delivered in 10 mins
              </Text>
            </View>
          </View>

          {/* In-Category Search Box */}
          <View style={styles.snackSearchBox}>
            <Icon name="search-outline" size={17} color="#6B7280" />
            <TextInput
              style={styles.snackSearchInput}
              placeholder="Search in 60+ snacks (e.g. Lay's, KitKat, Kurkure, Makhana)..."
              placeholderTextColor="#9CA3AF"
              value={snackSearchQuery}
              onChangeText={setSnackSearchQuery}
              returnKeyType="search"
            />
            {snackSearchQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => setSnackSearchQuery('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="close-circle" size={17} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>

          {/* Subcategories Horizontal Scroll (All 10 Subcategories) */}
          <View style={styles.subcatSection}>
            <Text style={styles.filterSectionTitle}>Subcategories</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.subcatScroll}
            >
              {SNACK_SUBCATEGORIES.map((subcat) => {
                const isSelected = selectedSnackSubcategory === subcat;
                const count = getSnackSubcategoryCount(subcat);
                const iconName = getSnackSubcategoryIcon(subcat);
                return (
                  <TouchableOpacity
                    key={subcat}
                    style={[
                      styles.snackSubcatPill,
                      isSelected && styles.snackSubcatPillActive,
                    ]}
                    onPress={() => setSelectedSnackSubcategory(subcat)}
                    activeOpacity={0.75}
                  >
                    <Icon
                      name={iconName}
                      size={14}
                      color={isSelected ? '#FFFFFF' : '#DB2777'}
                    />
                    <Text
                      style={[
                        styles.subcatPillText,
                        isSelected && styles.subcatPillTextActive,
                      ]}
                    >
                      {subcat}
                    </Text>
                    <View
                      style={[
                        styles.subcatCountBadge,
                        isSelected && styles.subcatCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.subcatCountText,
                          isSelected && styles.subcatCountTextActive,
                        ]}
                      >
                        {count}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Brand Filter (Prompt Requirement 4) */}
          <View style={styles.filterRowSection}>
            <Text style={styles.filterSectionTitle}>Brand</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterScroll}
            >
              <TouchableOpacity
                style={[
                  styles.filterPill,
                  snackBrandFilter === 'All Brands' && styles.filterPillActive,
                ]}
                onPress={() => setSnackBrandFilter('All Brands')}
                activeOpacity={0.75}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    snackBrandFilter === 'All Brands' && styles.filterPillTextActive,
                  ]}
                >
                  All Brands
                </Text>
              </TouchableOpacity>
              {SNACK_BRANDS.map((brand) => {
                const isSelected = snackBrandFilter === brand;
                return (
                  <TouchableOpacity
                    key={brand}
                    style={[styles.filterPill, isSelected && styles.filterPillActive]}
                    onPress={() => setSnackBrandFilter(brand)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        isSelected && styles.filterPillTextActive,
                      ]}
                    >
                      {brand}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Price Range Filter (Prompt Requirement 4) */}
          <View style={styles.filterRowSection}>
            <Text style={styles.filterSectionTitle}>Price Range</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterScroll}
            >
              {SNACK_PRICE_RANGES.map((range) => {
                const isSelected = snackPriceFilter === range;
                return (
                  <TouchableOpacity
                    key={range}
                    style={[styles.filterPill, isSelected && styles.filterPillActive]}
                    onPress={() => setSnackPriceFilter(range)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        isSelected && styles.filterPillTextActive,
                      ]}
                    >
                      {range}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Flavour Filter (Prompt Requirement 4) */}
          <View style={styles.filterRowSection}>
            <Text style={styles.filterSectionTitle}>Flavour</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterScroll}
            >
              <TouchableOpacity
                style={[
                  styles.filterPill,
                  snackFlavourFilter === 'All Flavours' && styles.filterPillActive,
                ]}
                onPress={() => setSnackFlavourFilter('All Flavours')}
                activeOpacity={0.75}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    snackFlavourFilter === 'All Flavours' && styles.filterPillTextActive,
                  ]}
                >
                  All Flavours
                </Text>
              </TouchableOpacity>
              {SNACK_FLAVOURS.map((flav) => {
                const isSelected = snackFlavourFilter === flav;
                return (
                  <TouchableOpacity
                    key={flav}
                    style={[styles.filterPill, isSelected && styles.filterPillActive]}
                    onPress={() => setSnackFlavourFilter(flav)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        isSelected && styles.filterPillTextActive,
                      ]}
                    >
                      {flav}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Dietary Preferences Filter (Prompt Requirement 4) */}
          <View style={styles.filterRowSection}>
            <Text style={styles.filterSectionTitle}>Dietary Preference</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterScroll}
            >
              {SNACK_DIETARY_PREFERENCES.map((diet) => {
                const isSelected = snackDietaryFilter === diet;
                return (
                  <TouchableOpacity
                    key={diet}
                    style={[
                      styles.filterPill,
                      isSelected && styles.dietaryPillActive,
                    ]}
                    onPress={() => setSnackDietaryFilter(diet)}
                    activeOpacity={0.75}
                  >
                    {diet === 'Vegetarian' && (
                      <View style={styles.miniVegDot} />
                    )}
                    {diet === 'Vegan' && (
                      <Icon name="leaf" size={11} color={isSelected ? '#FFF' : '#059669'} />
                    )}
                    {diet === 'Jain-friendly' && (
                      <Icon name="shield-checkmark" size={11} color={isSelected ? '#FFF' : '#D97706'} />
                    )}
                    <Text
                      style={[
                        styles.filterPillText,
                        isSelected && styles.filterPillTextActive,
                      ]}
                    >
                      {diet}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Sort By Section (Prompt Requirement 4) */}
          <View style={styles.sortSection}>
            <Text style={styles.filterSectionTitle}>Sort By</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortScroll}
            >
              {SNACK_SORT_OPTIONS.map((sortOpt) => {
                const isSelected = snackSortBy === sortOpt;
                return (
                  <TouchableOpacity
                    key={sortOpt}
                    style={[styles.sortPill, isSelected && styles.sortPillActive]}
                    onPress={() => setSnackSortBy(sortOpt)}
                    activeOpacity={0.75}
                  >
                    {sortOpt === 'Popularity' && (
                      <Icon
                        name="flame"
                        size={12}
                        color={isSelected ? '#FFFFFF' : '#4B5563'}
                      />
                    )}
                    {sortOpt === 'Price: Low to High' && (
                      <Icon
                        name="arrow-up"
                        size={12}
                        color={isSelected ? '#FFFFFF' : '#4B5563'}
                      />
                    )}
                    {sortOpt === 'Price: High to Low' && (
                      <Icon
                        name="arrow-down"
                        size={12}
                        color={isSelected ? '#FFFFFF' : '#4B5563'}
                      />
                    )}
                    {sortOpt === 'New Arrivals' && (
                      <Icon
                        name="sparkles"
                        size={12}
                        color={isSelected ? '#FFFFFF' : '#4B5563'}
                      />
                    )}
                    {sortOpt === 'Discount' && (
                      <Icon
                        name="pricetag"
                        size={12}
                        color={isSelected ? '#FFFFFF' : '#4B5563'}
                      />
                    )}
                    <Text
                      style={[
                        styles.sortPillText,
                        isSelected && styles.sortPillTextActive,
                      ]}
                    >
                      {sortOpt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Active Filter Counter & Reset Bar */}
          <View style={styles.activeFilterBar}>
            <Text style={styles.activeFilterCountText}>
              Showing <Text style={{ fontWeight: '800', color: '#111827' }}>{processedSnacks.length}</Text> snacks
            </Text>
            {(selectedSnackSubcategory !== 'All Snacks' ||
              snackSearchQuery !== '' ||
              snackBrandFilter !== 'All Brands' ||
              snackPriceFilter !== 'All Prices' ||
              snackFlavourFilter !== 'All Flavours' ||
              snackDietaryFilter !== 'All' ||
              snackSortBy !== 'Popularity') && (
                <TouchableOpacity
                  style={styles.snackResetPill}
                  onPress={() => {
                    setSelectedSnackSubcategory('All Snacks');
                    setSnackSearchQuery('');
                    setSnackBrandFilter('All Brands');
                    setSnackPriceFilter('All Prices');
                    setSnackFlavourFilter('All Flavours');
                    setSnackDietaryFilter('All');
                    setSnackSortBy('Popularity');
                  }}
                  activeOpacity={0.7}
                >
                  <Icon name="refresh-outline" size={13} color="#DB2777" />
                  <Text style={styles.snackResetPillText}>Reset Filters</Text>
                </TouchableOpacity>
              )}
          </View>

          {/* Product Grid or Empty State */}
          {processedSnacks.length === 0 ? (
            <View style={styles.emptyResults}>
              <View style={styles.emptyIconCircle}>
                <Icon name="search-outline" size={32} color="#9CA3AF" />
              </View>
              <Text style={styles.emptyTitle}>No snacks match your filters</Text>
              <Text style={styles.emptySub}>
                Try selecting a different brand, flavour, or clearing price filters.
              </Text>
              <TouchableOpacity
                style={styles.resetSnackButton}
                onPress={() => {
                  setSelectedSnackSubcategory('All Snacks');
                  setSnackSearchQuery('');
                  setSnackBrandFilter('All Brands');
                  setSnackPriceFilter('All Prices');
                  setSnackFlavourFilter('All Flavours');
                  setSnackDietaryFilter('All');
                  setSnackSortBy('Popularity');
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.resetSearchButtonText}>
                  Show All {snackProducts.length} Snacks
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={[styles.gridContainer, { paddingHorizontal: horizontalPad }]}>
                {processedSnacks.slice(0, visibleCatalogCount).map((product) => (
                  <ProductCard key={product.id} product={product} customWidth={gridCardWidth} />
                ))}
              </View>
              {processedSnacks.length > visibleCatalogCount && (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={() => setVisibleCatalogCount((c) => c + 24)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.loadMoreBtnText}>
                    Load More Snacks ({processedSnacks.length - visibleCatalogCount} remaining)
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      ) : isOtherDedicatedCategory ? (
        /* ============================================================ */
        /* CASE C: DEDICATED VIEW FOR ANY OF THE OTHER 14 CATEGORIES    */
        /* ============================================================ */
        <View style={styles.vegScreenContainer}>
          {/* Back Navigation Bar */}
          <View style={styles.categoryNavRow}>
            <TouchableOpacity
              style={styles.backPill}
              onPress={() => setSelectedCategory('all')}
              activeOpacity={0.7}
            >
              <Icon name="arrow-back" size={16} color={currentCatVisual?.color || '#059669'} />
              <Text style={[styles.backPillText, { color: currentCatVisual?.color || '#059669' }]}>
                All Departments
              </Text>
            </TouchableOpacity>

            <View style={styles.totalBadge}>
              <Icon name={currentCatVisual?.icon || 'grid-outline'} size={13} color={currentCatVisual?.color || '#059669'} />
              <Text style={[styles.totalBadgeText, { color: currentCatVisual?.color || '#059669' }]}>
                {categoryProducts.length} Items Available
              </Text>
            </View>
          </View>

          {/* Dedicated Category Hero Banner */}
          <View style={[styles.vegHeroBanner, { backgroundColor: currentCatVisual?.color || '#059669' }]}>
            <View style={styles.vegHeroTextCol}>
              {currentCatVisual?.badge && (
                <View style={styles.vegBadgeTag}>
                  <Icon name="flash" size={12} color="#FFFFFF" />
                  <Text style={styles.vegBadgeTagText}>{currentCatVisual.badge.toUpperCase()} • 10-MIN EXPRESS</Text>
                </View>
              )}
              <Text style={styles.vegHeroTitle}>{currentCatObj?.name}</Text>
              <Text style={styles.vegHeroSub}>
                {currentCatVisual?.description || 'Guaranteed freshness delivered straight to your door in 10 minutes.'}
              </Text>
            </View>
          </View>

          {/* In-Category Search Box */}
          <View style={styles.vegSearchBox}>
            <Icon name="search-outline" size={17} color="#6B7280" />
            <TextInput
              style={styles.vegSearchInput}
              placeholder={`Search in ${currentCatObj?.name || 'this category'}...`}
              placeholderTextColor="#9CA3AF"
              value={categorySearchQuery}
              onChangeText={setCategorySearchQuery}
              returnKeyType="search"
            />
            {categorySearchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setCategorySearchQuery('')}>
                <Icon name="close-circle" size={16} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>

          {/* Subcategories Horizontal Bar */}
          {currentSubcategories.length > 0 && (
            <View style={styles.subcatSection}>
              <Text style={styles.filterSectionTitle}>Subcategories</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.subcatScroll}
              >
                <TouchableOpacity
                  style={[
                    styles.subcatPill,
                    selectedSubcategory === 'All' && [
                      styles.subcatPillActive,
                      {
                        backgroundColor: currentCatVisual?.color || '#059669',
                        borderColor: currentCatVisual?.color || '#059669',
                      },
                    ],
                  ]}
                  onPress={() => setSelectedSubcategory('All')}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.subcatPillText,
                      selectedSubcategory === 'All' && styles.subcatPillTextActive,
                    ]}
                  >
                    All {currentCatObj?.name}
                  </Text>
                </TouchableOpacity>

                {currentSubcategories.map((subcat) => {
                  const isSelected = selectedSubcategory.toLowerCase() === subcat.toLowerCase();
                  const count = categoryBaseProducts.filter((p) =>
                    matchesProductSubcategory(p, subcat)
                  ).length;

                  return (
                    <TouchableOpacity
                      key={subcat}
                      style={[
                        styles.subcatPill,
                        isSelected && [
                          styles.subcatPillActive,
                          {
                            backgroundColor: currentCatVisual?.color || '#059669',
                            borderColor: currentCatVisual?.color || '#059669',
                          },
                        ],
                      ]}
                      onPress={() => setSelectedSubcategory(subcat)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.subcatPillText,
                          isSelected && styles.subcatPillTextActive,
                        ]}
                      >
                        {subcat} {count > 0 ? `(${count})` : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Sort By Row */}
          <View style={styles.sortSection}>
            <Text style={styles.filterSectionTitle}>Sort By</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortScroll}
            >
              {[
                'Popularity',
                'Price: Low to High',
                'Price: High to Low',
                'Rating',
                'Discount',
                'New Arrivals',
              ].map((opt) => {
                const isSelected = categorySortBy === opt;
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[styles.sortPill, isSelected && styles.sortPillActive]}
                    onPress={() => setCategorySortBy(opt)}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.sortPillText,
                        isSelected && styles.sortPillTextActive,
                      ]}
                    >
                      {opt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Active Filter Counter & Reset Bar */}
          <View style={styles.activeFilterBar}>
            <Text style={styles.activeFilterCountText}>
              Showing <Text style={{ fontWeight: '800', color: '#111827' }}>{categoryProducts.length}</Text> products
              {selectedSubcategory !== 'All' ? ` in ${selectedSubcategory}` : ''}
            </Text>
            {(selectedSubcategory !== 'All' ||
              categorySearchQuery !== '' ||
              categorySortBy !== 'Popularity' ||
              filterFastDelivery ||
              filterVegOnly) && (
                <TouchableOpacity
                  style={styles.snackResetPill}
                  onPress={() => {
                    setSelectedSubcategory('All');
                    setCategorySearchQuery('');
                    setCategorySortBy('Popularity');
                    setFilterFastDelivery(false);
                    setFilterVegOnly(false);
                  }}
                  activeOpacity={0.7}
                >
                  <Icon name="refresh-outline" size={13} color="#059669" />
                  <Text style={[styles.snackResetPillText, { color: '#059669' }]}>Reset Filters</Text>
                </TouchableOpacity>
              )}
          </View>

          {/* Product Grid or Empty State */}
          {categoryProducts.length === 0 ? (
            <View style={styles.emptyResults}>
              <View style={styles.emptyIconCircle}>
                <Icon name="search-outline" size={32} color="#9CA3AF" />
              </View>
              <Text style={styles.emptyTitle}>No products match your filters</Text>
              <Text style={styles.emptySub}>
                Try selecting a different subcategory or clearing the search query.
              </Text>
              <TouchableOpacity
                style={styles.resetSnackButton}
                onPress={() => {
                  setSelectedSubcategory('All');
                  setCategorySearchQuery('');
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.resetSearchButtonText}>
                  Show All {currentCatObj?.name} Products
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={[styles.gridContainer, { paddingHorizontal: horizontalPad }]}>
                {categoryProducts.slice(0, visibleCatalogCount).map((product) => (
                  <ProductCard key={product.id} product={product} customWidth={gridCardWidth} />
                ))}
              </View>
              {categoryProducts.length > visibleCatalogCount && (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  onPress={() => setVisibleCatalogCount((c) => c + 24)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.loadMoreBtnText}>
                    Load More ({categoryProducts.length - visibleCatalogCount} remaining)
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      ) : (
        /* ============================================================ */
        /* CASE D: PREMIUM REDESIGNED HOMEPAGE & LIVE CATALOG           */
        /* ============================================================ */
        <View>
          {/* 1. Interactive Quick-Filter Pill Strip */}
          {!isSearching && !showAllBestSellers && selectedCategory === 'all' && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[
                styles.quickFilterScroll,
                { paddingHorizontal: horizontalPad },
              ]}
            >
              {(
                [
                  { id: 'all', label: 'All', icon: 'grid-outline' },
                  { id: 'express', label: '10-Min Express', icon: 'flash' },
                  { id: 'deals', label: 'Best Deals', icon: 'ticket-outline' },
                  { id: 'under50', label: 'Under ₹50', icon: 'sparkles' },
                  { id: 'topRated', label: 'Top Rated', icon: 'star' },
                ] as { id: HomeQuickFilter; label: string; icon: any }[]
              ).map((chip) => {
                const active = homeQuickFilter === chip.id;
                return (
                  <TouchableOpacity
                    key={chip.id}
                    style={[styles.quickFilterPill, active && styles.quickFilterPillActive]}
                    onPress={() => {
                      setHomeQuickFilter(chip.id);
                      setHomeGridLimit(12);
                      if (chip.id !== 'all' && essentialsSectionYRef.current > 0) {
                        mainScrollRef.current?.scrollTo({
                          y: Math.max(0, essentialsSectionYRef.current - 12),
                          animated: true,
                        });
                      }
                    }}
                    activeOpacity={0.8}
                  >
                    <Icon
                      name={chip.icon}
                      size={13}
                      color={active ? '#FFFFFF' : '#059669'}
                    />
                    <Text
                      style={[
                        styles.quickFilterText,
                        active && styles.quickFilterTextActive,
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={styles.quickFilterBudgetPill}
                onPress={() => setActiveTab('budget')}
                activeOpacity={0.8}
              >
                <Icon name="card-outline" size={13} color="#065F46" />
                <Text style={styles.quickFilterBudgetText}>Shop by Budget</Text>
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* 2. Curated Multi-Slide Promotional Hero Carousel */}
          {!isSearching && !showAllBestSellers && selectedCategory === 'all' && (
            <BannerCarousel containerWidth={availableInnerWidth} />
          )}

          {/* 3. Shop by Category: Responsive Full-Width Grid (Zero Right-Side Gap) */}
          {!isSearching && !showAllBestSellers && selectedCategory === 'all' && (
            <View style={[styles.showcaseCategoriesSection, { paddingHorizontal: horizontalPad }]}>
              <View style={[styles.sectionHeaderRow, { paddingHorizontal: 0 }]}>
                <View style={styles.sectionTitleCol}>
                  <Text style={styles.sectionHeading}>Shop by Category</Text>
                  <Text style={styles.sectionSubheading}>
                    Farm produce, dairy, pantry & more in minutes
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.viewAllBtn}
                  onPress={() => setActiveTab('categories')}
                  activeOpacity={0.75}
                >
                  <Text style={styles.viewAllText}>View All</Text>
                  <Icon name="chevron-forward" size={13} color="#059669" />
                </TouchableOpacity>
              </View>

              <View style={[styles.homeCategoryGrid, { gap: categoryGrid.gap }]}>
                {homepageCategories.map((cat, idx) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.homeCategoryCard, { width: categoryGrid.tileWidth }]}
                    onPress={() => setSelectedCategory(cat.id)}
                    activeOpacity={0.82}
                  >
                    <View
                      style={[
                        styles.homeCatImgWrapper,
                        {
                          backgroundColor:
                            CATEGORY_TILE_TINTS[idx % CATEGORY_TILE_TINTS.length],
                        },
                      ]}
                    >
                      {cat.image ? (
                        <Image
                          source={resolveProductImageSource(
                            cat.image.includes('1621996346565')
                              ? 'https://images.unsplash.com/photo-1566478989037-eec170784d0b?w=600&auto=format&fit=crop&q=80'
                              : cat.image
                          )}
                          style={styles.homeCatImg}
                        />
                      ) : (
                        <View style={styles.homeCatIconPlaceholder}>
                          <Icon name={cat.icon || 'grid-outline'} size={24} color="#059669" />
                        </View>
                      )}
                    </View>
                    <Text style={styles.homeCatTitle} numberOfLines={2}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {/* 4. Best Sellers: Smooth Horizontal Carousel */}
          {!isSearching &&
            !showAllBestSellers &&
            selectedCategory === 'all' &&
            bestSellersProducts.length > 0 && (
              <View style={styles.horizontalSection}>
                <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPad }]}>
                  <View style={styles.sectionTitleCol}>
                    <View style={styles.titleBadgeRow}>
                      <Text style={styles.sectionHeading}>Best Sellers</Text>
                      <View style={styles.popularPill}>
                        <Text style={styles.popularPillText}>TOP PICKS</Text>
                      </View>
                    </View>
                    <Text style={styles.sectionSubheading}>
                      Customer favourites delivered superfast
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.viewAllBtn}
                    onPress={() => setShowAllBestSellers(true)}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.viewAllText}>See All</Text>
                    <Icon name="chevron-forward" size={13} color="#059669" />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[
                    styles.horizontalListContent,
                    { paddingHorizontal: horizontalPad },
                  ]}
                >
                  {bestSellersProducts.slice(0, 10).map((product) => (
                    <ProductCard
                      key={`bs-${product.id}`}
                      product={product}
                      customWidth={railCardWidth}
                    />
                  ))}
                </ScrollView>
              </View>
            )}

          {/* 5. Dual Compact Quick-Value Cards (2 columns on wide, stacked on mobile) */}
          {!isSearching && !showAllBestSellers && selectedCategory === 'all' && (
            <View
              style={[
                styles.dualFeatureWrap,
                { paddingHorizontal: horizontalPad },
                effectiveWidth >= 600 && styles.dualFeatureRow,
              ]}
            >
              <TouchableOpacity
                style={[styles.budgetEntryStrip, effectiveWidth >= 600 && { flex: 1 }]}
                onPress={() => setActiveTab('budget')}
                activeOpacity={0.85}
              >
                <View style={styles.budgetEntryIcon}>
                  <Icon name="card-outline" size={18} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.budgetEntryTitle}>Shop by Budget</Text>
                  <Text style={styles.budgetEntrySub} numberOfLines={1}>
                    Plan ₹100–₹5,000 • Smart savings
                  </Text>
                </View>
                <View style={styles.budgetEntryCta}>
                  <Text style={styles.budgetEntryCtaText}>Try</Text>
                  <Icon name="chevron-forward" size={13} color="#059669" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.freshnessStrip, effectiveWidth >= 600 && { flex: 1 }]}
                onPress={() => setSelectedCategory('fruits-vegetables')}
                activeOpacity={0.85}
              >
                <View style={styles.freshnessIconCircle}>
                  <Icon name="shield-checkmark" size={19} color="#059669" />
                </View>
                <View style={styles.freshnessTextCol}>
                  <Text style={styles.freshnessTitle}>100% Fresh Guarantee</Text>
                  <Text style={styles.freshnessSub} numberOfLines={1}>
                    Live inventory • Quality inspected produce
                  </Text>
                </View>
                <Icon name="chevron-forward" size={16} color="#059669" />
              </TouchableOpacity>
            </View>
          )}

          {/* 6. Hot Deals & Super Savers Rail */}
          {!isSearching &&
            !showAllBestSellers &&
            selectedCategory === 'all' &&
            hotDealsProducts.length > 0 && (
              <View style={styles.horizontalSection}>
                <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPad }]}>
                  <View style={styles.sectionTitleCol}>
                    <View style={styles.titleBadgeRow}>
                      <Text style={styles.sectionHeading}>Hot Deals &amp; Savers</Text>
                      <View style={styles.dealsTagPill}>
                        <Text style={styles.dealsTagPillText}>SAVE MORE</Text>
                      </View>
                    </View>
                    <Text style={styles.sectionSubheading}>
                      Top price drops across daily essentials
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.viewAllBtn}
                    onPress={() => {
                      setHomeQuickFilter('deals');
                      setHomeGridLimit(16);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.viewAllText}>See Deals</Text>
                    <Icon name="chevron-forward" size={13} color="#059669" />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[
                    styles.horizontalListContent,
                    { paddingHorizontal: horizontalPad },
                  ]}
                >
                  {hotDealsProducts.map((product) => (
                    <ProductCard
                      key={`deal-${product.id}`}
                      product={product}
                      customWidth={railCardWidth}
                    />
                  ))}
                </ScrollView>
              </View>
            )}

          {/* 7. Responsive Everyday Essentials & Department Product Grid */}
          {!isSearching &&
            !showAllBestSellers &&
            selectedCategory === 'all' && (
              <View
                style={styles.essentialsSection}
                onLayout={(e) => {
                  essentialsSectionYRef.current = e.nativeEvent.layout.y;
                }}
              >
                <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPad }]}>
                  <View style={styles.sectionTitleCol}>
                    <Text style={styles.sectionHeading}>
                      {homeDepartment !== 'all'
                        ? MASTER_DEPARTMENTS.find((d) => d.id === homeDepartment)?.name || 'Department Catalog'
                        : homeQuickFilter === 'express'
                        ? '10-Min Express Essentials'
                        : homeQuickFilter === 'deals'
                          ? 'Best Deal Picks'
                          : homeQuickFilter === 'under50'
                            ? 'Everyday Steals Under ₹50'
                            : homeQuickFilter === 'topRated'
                              ? 'Top Rated Groceries'
                              : 'Everyday Essentials'}
                    </Text>
                    <Text style={styles.sectionSubheading}>
                      {everydayEssentials.length} {homeDepartment === 'all' ? 'catalog' : 'department'} items ready to add
                    </Text>
                  </View>
                  {(homeQuickFilter !== 'all' || homeDepartment !== 'all') && (
                    <TouchableOpacity
                      style={styles.clearSearchBtn}
                      onPress={() => {
                        setHomeQuickFilter('all');
                        setHomeDepartment('all');
                        setHomeGridLimit(12);
                      }}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.clearSearchText}>Show All</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* Authoritative Homepage Department Filter Strip (All vs Grocery vs Electronics...) */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={[
                    styles.homeDeptScroll,
                    { paddingHorizontal: horizontalPad },
                  ]}
                >
                  <TouchableOpacity
                    style={[
                      styles.homeDeptPill,
                      homeDepartment === 'all' && styles.homeDeptPillActive,
                    ]}
                    onPress={() => {
                      setHomeDepartment('all');
                      setHomeGridLimit(12);
                    }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.homeDeptPillText,
                        homeDepartment === 'all' && styles.homeDeptPillTextActive,
                      ]}
                    >
                      All
                    </Text>
                  </TouchableOpacity>
                  {MASTER_DEPARTMENTS.map((dept) => {
                    const active = homeDepartment === dept.id;
                    return (
                      <TouchableOpacity
                        key={dept.id}
                        style={[
                          styles.homeDeptPill,
                          active && { backgroundColor: dept.color, borderColor: dept.color },
                        ]}
                        onPress={() => {
                          setHomeDepartment(dept.id);
                          setHomeGridLimit(12);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.homeDeptPillText,
                            active && styles.homeDeptPillTextActive,
                          ]}
                        >
                          {dept.shortName}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {everydayEssentials.length === 0 ? (
                  <View style={[styles.emptyResults, { marginHorizontal: horizontalPad }]}>
                    <Icon name="grid-outline" size={28} color="#9CA3AF" />
                    <Text style={styles.emptyTitle}>No products match this filter</Text>
                    <Text style={styles.emptySub}>
                      Try switching to another department or clearing the active quick filter.
                    </Text>
                    <TouchableOpacity
                      style={styles.resetSearchButton}
                      onPress={() => {
                        setHomeQuickFilter('all');
                        setHomeDepartment('all');
                        setHomeGridLimit(12);
                      }}
                    >
                      <Text style={styles.resetSearchButtonText}>Reset Department Filter</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    <View style={[styles.gridContainer, { paddingHorizontal: horizontalPad }]}>
                      {everydayEssentials.slice(0, homeGridLimit).map((product) => (
                        <ProductCard
                          key={`ess-${product.id}`}
                          product={product}
                          customWidth={gridCardWidth}
                        />
                      ))}
                    </View>

                    {everydayEssentials.length > homeGridLimit && (
                      <TouchableOpacity
                        style={[styles.loadMoreBtn, { marginHorizontal: horizontalPad }]}
                        onPress={() => setHomeGridLimit((c) => c + 12)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.loadMoreBtnText}>
                          Explore More ({everydayEssentials.length - homeGridLimit} items remaining)
                        </Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            )}

          {/* 8. Recently Viewed Rail (when customer has browsing history) */}
          {!isSearching &&
            !showAllBestSellers &&
            selectedCategory === 'all' &&
            recentlyViewed.length > 0 && (
              <View style={styles.horizontalSection}>
                <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPad }]}>
                  <View style={styles.sectionTitleCol}>
                    <Text style={styles.sectionHeading}>Pick Up Where You Left Off</Text>
                  </View>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[
                    styles.horizontalListContent,
                    { paddingHorizontal: horizontalPad },
                  ]}
                >
                  {recentlyViewed.slice(0, 8).map((product) => (
                    <ProductCard
                      key={`rv-${product.id}`}
                      product={product}
                      customWidth={railCardWidth}
                    />
                  ))}
                </ScrollView>
              </View>
            )}

          {/* Filtered Catalog / Search Results / Full Best Sellers View */}
          {(isSearching || selectedCategory !== 'all' || showAllBestSellers) && (
          <>
          <View style={[styles.sectionHeaderRow, { paddingHorizontal: horizontalPad }]}>
            <View style={styles.sectionTitleCol}>
              <Text style={styles.sectionHeading}>
                {isSearching
                  ? `Results for "${searchQuery.trim()}"`
                  : showAllBestSellers
                  ? 'Best Sellers'
                  : getCategoryTitle()}
              </Text>
              <Text style={styles.sectionSubheading}>
                {showAllBestSellers
                  ? `${products.length} popular products`
                  : `${filteredProducts.length} matching (${filteredProducts.filter((p) => p.inStock !== false && (p.stockCount ?? 0) > 0).length} in stock)`}
              </Text>
            </View>

            {isSearching && (
              <TouchableOpacity
                style={styles.clearSearchBtn}
                onPress={() => setSearchQuery('')}
                activeOpacity={0.7}
              >
                <Text style={styles.clearSearchText}>Clear Search</Text>
              </TouchableOpacity>
            )}

            {(selectedCategory !== 'all' || showAllBestSellers) && !isSearching && (
              <TouchableOpacity
                style={styles.clearSearchBtn}
                onPress={() => {
                  setSelectedCategory('all');
                  setShowAllBestSellers(false);
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.clearSearchText}>Back to Home</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Active Category Filter Indicator When Searching Within a Category */}
          {isSearching && !isAllCategory(selectedCategory) && (
            <View style={[styles.searchScopeBanner, { marginHorizontal: horizontalPad }]}>
              <Icon name="grid-outline" size={14} color="#065F46" />
              <Text style={styles.searchScopeText} numberOfLines={1}>
                Searching in: {currentCatObj.name}
              </Text>
              <TouchableOpacity
                style={styles.searchScopeBtn}
                onPress={() => setSelectedCategory('all')}
                activeOpacity={0.75}
              >
                <Text style={styles.searchScopeBtnText}>Search All Products</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Inline Search Loading or Network Retry Banner (only shown when local catalog has 0 matches) */}
          {isSearching && searchLoading && filteredProducts.length === 0 && (
            <View style={[styles.searchStatusRow, { marginHorizontal: horizontalPad }]}>
              <ActivityIndicator size="small" color="#059669" />
              <Text style={styles.searchStatusText}>Searching live catalog...</Text>
            </View>
          )}
          {isSearching && searchError && filteredProducts.length === 0 && (
            <View style={[styles.searchErrorBanner, { marginHorizontal: horizontalPad }]}>
              <Text style={styles.searchErrorText} numberOfLines={2}>
                Live server search unavailable — showing offline catalog matches.
              </Text>
              <TouchableOpacity
                style={styles.searchRetryBtn}
                onPress={() => setSearchRetryTick((t) => t + 1)}
                activeOpacity={0.8}
              >
                <Text style={styles.searchRetryBtnText}>Retry</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Product Grid or No-Results Empty State */}
          {(showAllBestSellers ? products : filteredProducts).length === 0 ? (
            <View style={styles.emptyResults}>
              <View style={styles.emptyIconCircle}>
                <Icon name="search-outline" size={32} color="#9CA3AF" />
              </View>
              <Text style={styles.emptyTitle}>No matching products found</Text>
              <Text style={styles.emptySub}>
                We couldn&apos;t find anything matching your search. Try English, తెలుగు (e.g. పాలు, బియ్యం), or हिन्दी (e.g. दूध, चावल).
              </Text>
              {isSearching && (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                  <TouchableOpacity
                    style={[styles.resetSearchButton, { marginTop: 0 }]}
                    onPress={() => {
                      setSearchQuery('');
                      setSelectedCategory('all');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.resetSearchButtonText}>
                      Clear Search &amp; View All
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.resetSearchButton,
                      { marginTop: 0, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#059669' },
                    ]}
                    onPress={() => {
                      setPendingProductRequestQuery(searchQuery.trim());
                      setSupportInitialTab('product_request');
                      setActiveTab('support-assistant');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.resetSearchButtonText, { color: '#065F46' }]}>
                      Request Product
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : (
            <>
              <View style={[styles.gridContainer, { paddingHorizontal: horizontalPad }]}>
                {(showAllBestSellers ? bestSellersProducts : filteredProducts)
                  .slice(0, visibleCatalogCount)
                  .map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      customWidth={gridCardWidth}
                    />
                  ))}
              </View>
              {(showAllBestSellers ? products : filteredProducts).length > visibleCatalogCount && (
                <TouchableOpacity
                  style={[styles.loadMoreBtn, { marginHorizontal: horizontalPad }]}
                  onPress={() => setVisibleCatalogCount((c) => c + 24)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.loadMoreBtnText}>
                    Show More Products ({(showAllBestSellers ? products : filteredProducts).length - visibleCatalogCount} more available)
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
          </>
          )}
        </View>
      )}

      {/* Trust & Quality Assurance Strip */}
      <View style={styles.trustStrip}>
        <View style={styles.trustItem}>
          <Icon name="time" size={22} color="#10B981" />
          <Text style={styles.trustTitle}>10-Min Delivery</Text>
          <Text style={styles.trustDesc}>From local dark stores</Text>
        </View>
        <View style={styles.trustItem}>
          <Icon name="shield-checkmark" size={22} color="#3B82F6" />
          <Text style={styles.trustTitle}>Best Quality</Text>
          <Text style={styles.trustDesc}>Farm fresh & verified</Text>
        </View>
        <View style={styles.trustItem}>
          <Icon name="snow" size={22} color="#EC4899" />
          <Text style={styles.trustTitle}>Cold Chain</Text>
          <Text style={styles.trustDesc}>Chilled dairy & ice creams</Text>
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAF9',
  },
  content: {
    paddingBottom: 96,
  },
  quickFilterScroll: {
    paddingTop: 10,
    paddingBottom: 8,
    gap: 8,
    alignItems: 'center',
  },
  quickFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    gap: 5,
  },
  quickFilterPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  quickFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
  },
  quickFilterTextActive: {
    color: '#FFFFFF',
  },
  quickFilterBudgetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    gap: 5,
  },
  quickFilterBudgetText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 5,
  },
  filterChipActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  clearFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 4,
    marginLeft: 'auto',
  },
  clearFilterText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#4B5563',
  },
  horizontalSection: {
    marginBottom: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  sectionTitleCol: {
    flex: 1,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  sectionSubheading: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  viewAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    gap: 2,
  },
  viewAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  clearSearchBtn: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  clearSearchText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4B5563',
  },
  horizontalListContent: {
    paddingHorizontal: 12,
    gap: 10,
    paddingBottom: 8,
  },
  gridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 10,
  },
  emptyResults: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 18,
  },
  resetSearchButton: {
    backgroundColor: '#059669',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  resetSearchButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Dedicated Vegetables Screen Styles
  vegScreenContainer: {
    paddingBottom: 16,
  },
  categoryNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E6F4EA',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  backPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  totalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    gap: 5,
    borderWidth: 1,
    borderColor: '#D1FAE5',
  },
  totalBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  vegHeroBanner: {
    backgroundColor: '#065F46',
    marginHorizontal: 14,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  vegHeroTextCol: {
    gap: 4,
  },
  vegBadgeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 4,
    marginBottom: 4,
  },
  vegBadgeTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  vegHeroTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  vegHeroSub: {
    fontSize: 12,
    color: '#D1FAE5',
    lineHeight: 17,
  },
  vegSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    gap: 8,
    marginBottom: 12,
  },
  vegSearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#1F2937',
    padding: 0,
  },
  subcatSection: {
    marginBottom: 10,
  },
  filterSectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: 14,
    marginBottom: 6,
  },
  subcatScroll: {
    paddingHorizontal: 14,
    gap: 8,
    paddingBottom: 4,
  },
  subcatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    gap: 6,
  },
  subcatPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  subcatPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  subcatPillTextActive: {
    color: '#FFFFFF',
  },
  subcatCountBadge: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
  },
  subcatCountBadgeActive: {
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  subcatCountText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6B7280',
  },
  subcatCountTextActive: {
    color: '#FFFFFF',
  },
  sortSection: {
    marginBottom: 10,
  },
  sortScroll: {
    paddingHorizontal: 14,
    gap: 8,
    paddingBottom: 4,
  },
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    gap: 5,
  },
  sortPillActive: {
    backgroundColor: '#1F2937',
    borderColor: '#1F2937',
  },
  sortPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4B5563',
  },
  sortPillTextActive: {
    color: '#FFFFFF',
  },
  trustStrip: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 14,
    marginTop: 24,
    borderRadius: 16,
    paddingVertical: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  trustItem: {
    alignItems: 'center',
    maxWidth: 95,
  },
  trustTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1F2937',
    marginTop: 6,
    textAlign: 'center',
  },
  trustDesc: {
    fontSize: 9,
    color: '#6B7280',
    marginTop: 2,
    textAlign: 'center',
  },

  // Dedicated Snacks Screen Styles
  snackScreenContainer: {
    paddingBottom: 16,
  },
  snackBackPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FCE7F3',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  snackBackPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DB2777',
  },
  snackTotalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    gap: 5,
    borderWidth: 1,
    borderColor: '#FBCFE8',
  },
  snackTotalBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#BE185D',
  },
  snackHeroBanner: {
    backgroundColor: '#BE185D',
    marginHorizontal: 14,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  snackHeroTextCol: {
    gap: 4,
  },
  snackBadgeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 4,
    marginBottom: 4,
  },
  snackBadgeTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  snackHeroTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: -0.3,
  },
  snackHeroSub: {
    fontSize: 12,
    color: '#FCE7F3',
    lineHeight: 17,
  },
  snackSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    marginHorizontal: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    gap: 8,
    marginBottom: 12,
  },
  snackSearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#1F2937',
    padding: 0,
  },
  snackSubcatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#FBCFE8',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    gap: 6,
  },
  snackSubcatPillActive: {
    backgroundColor: '#DB2777',
    borderColor: '#DB2777',
  },
  filterRowSection: {
    marginBottom: 10,
  },
  filterScroll: {
    paddingHorizontal: 14,
    gap: 6,
    paddingBottom: 4,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    gap: 5,
  },
  filterPillActive: {
    backgroundColor: '#DB2777',
    borderColor: '#DB2777',
  },
  dietaryPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  miniVegDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#059669',
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4B5563',
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  activeFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 6,
  },
  activeFilterCountText: {
    fontSize: 12,
    color: '#6B7280',
  },
  snackResetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FCE7F3',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  snackResetPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DB2777',
  },
  resetSnackButton: {
    backgroundColor: '#DB2777',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  snackSubcatCard: {
    width: 115,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#F3E8FF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  snackSubcatIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FCE7F3',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  snackSubcatCardTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1F2937',
    textAlign: 'center',
    lineHeight: 14,
    minHeight: 28,
  },
  snackSubcatCardCount: {
    fontSize: 10,
    fontWeight: '700',
    color: '#DB2777',
    marginTop: 4,
  },
  showcaseCategoriesSection: {
    marginTop: 4,
    marginBottom: 4,
  },
  countBadgePill: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    marginLeft: 6,
  },
  countBadgePillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
  },
  homeCategoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    marginTop: 6,
  },
  homeCategoryCard: {
    alignItems: 'center',
    marginBottom: 8,
  },
  homeCatImgWrapper: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  homeCatImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  homeCatIconPlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  homeCatBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  homeCatBadgeText: {
    fontSize: 8,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  homeCatTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
    marginTop: 5,
    lineHeight: 14,
  },
  popularPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  popularPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.4,
  },
  dealsTagPill: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  dealsTagPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#DC2626',
    letterSpacing: 0.4,
  },
  dualFeatureWrap: {
    gap: 8,
    marginTop: 6,
    marginBottom: 4,
  },
  dualFeatureRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  essentialsSection: {
    marginTop: 4,
    marginBottom: 6,
  },
  horizontalCategoryList: {
    paddingVertical: 6,
    gap: 12,
  },
  horizontalCategoryCard: {
    width: 78,
    alignItems: 'center',
  },
  horizontalCatImgWrapper: {
    width: 74,
    height: 74,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  freshnessStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  budgetEntryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D1FAE5',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  budgetEntryIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#059669',
    justifyContent: 'center',
    alignItems: 'center',
  },
  budgetEntryTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  budgetEntrySub: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  budgetEntryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    gap: 2,
  },
  budgetEntryCtaText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  freshnessIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#D1FAE5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  freshnessTextCol: {
    flex: 1,
  },
  freshnessTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#065F46',
  },
  freshnessSub: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#047857',
    marginTop: 2,
  },
  loadMoreBtn: {
    marginHorizontal: 14,
    marginTop: 12,
    marginBottom: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreBtnText: {
    color: '#059669',
    fontSize: 13,
    fontWeight: '800',
  },
  homeDeptScroll: {
    paddingBottom: 10,
    gap: 8,
  },
  homeDeptPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6.5,
  },
  homeDeptPillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  homeDeptPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
  },
  homeDeptPillTextActive: {
    color: '#FFFFFF',
  },
  searchScopeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
    gap: 8,
  },
  searchScopeText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  searchScopeBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  searchScopeBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  searchStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  searchStatusText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  searchErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 8,
  },
  searchErrorText: {
    flex: 1,
    fontSize: 11.5,
    color: '#92400E',
    fontWeight: '600',
  },
  searchRetryBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  searchRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
});
