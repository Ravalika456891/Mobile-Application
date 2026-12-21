/**
 * QuickMart Web URL Routing, History Synchronization & Protected Route Guard
 *
 * Works strictly for Platform.OS === 'web' without adding third-party router bloat.
 * - Maps clean URLs (/, /categories, /category/:id, /search?q=, /cart, /track, /account, /login, /register)
 * - Syncs browser Back / Forward buttons via window.history + popstate
 * - Updates document.title dynamically for accessibility & browser tabs
 * - Blocks unauthenticated guests from directly opening protected customer routes
 * - Never exposes or mounts Admin routes inside the public customer app
 */

export type WebAuthScreen = 'login' | 'register' | null;

export interface ParsedWebRoute {
  tab: string;
  category: string | null;
  query: string | null;
  authScreen: WebAuthScreen;
  blockedAdmin: boolean;
  policySlug?: string | null;
}

const POLICY_PATH_TO_SLUG: Record<string, string> = {
  policies: 'privacy-policy',
  'privacy-policy': 'privacy-policy',
  privacy: 'privacy-policy',
  terms: 'terms-and-conditions',
  'terms-and-conditions': 'terms-and-conditions',
  'refund-policy': 'refund-and-return-policy',
  'refund-and-return-policy': 'refund-and-return-policy',
  'return-policy': 'refund-and-return-policy',
  'cancellation-policy': 'order-cancellation-policy',
  'order-cancellation-policy': 'order-cancellation-policy',
  'shipping-policy': 'shipping-and-delivery-policy',
  'shipping-and-delivery-policy': 'shipping-and-delivery-policy',
  'delivery-policy': 'shipping-and-delivery-policy',
  'account-deletion': 'account-deletion-policy',
  'account-deletion-policy': 'account-deletion-policy',
  'delete-account': 'account-deletion-policy',
  contact: 'contact-and-support',
  'contact-us': 'contact-and-support',
  'contact-and-support': 'contact-and-support',
  'grievance-redressal': 'grievance-redressal',
  grievance: 'grievance-redressal',
};

const POLICY_SLUG_TO_PATH: Record<string, string> = {
  'privacy-policy': '/privacy-policy',
  'terms-and-conditions': '/terms',
  'refund-and-return-policy': '/refund-policy',
  'order-cancellation-policy': '/cancellation-policy',
  'shipping-and-delivery-policy': '/shipping-policy',
  'account-deletion-policy': '/account-deletion',
  'contact-and-support': '/contact',
  'grievance-redressal': '/grievance-redressal',
};

export const PROTECTED_CUSTOMER_TABS = new Set<string>([
  'tracking',
  'buy-again',
  'kitchen',
  'expiry-reminders',
  'rewards',
  'refer-earn',
  'membership',
  'family-lists',
  'family-cart',
  'family-hub',
  'rewards-hub',
  'subscriptions',
  'spending-savings',
  'my-alerts',
  'smart-assistant',
]);

export const isProtectedCustomerTab = (tab: string): boolean => {
  return PROTECTED_CUSTOMER_TABS.has(String(tab || '').trim().toLowerCase());
};

const SLUG_TO_TAB: Record<string, string> = {
  '': 'home',
  home: 'home',
  categories: 'categories',
  search: 'search',
  cart: 'cart',
  track: 'tracking',
  tracking: 'tracking',
  account: 'profile',
  profile: 'profile',
  pharmacy: 'pharmacy',
  'personal-care': 'personal-care',
  healthy: 'healthy',
  'cafe-services': 'cafe-services',
  superstore: 'superstore',
  'voice-scan': 'voice-scan',
  'offers-for-you': 'offers-for-you',
  budget: 'budget',
  kitchen: 'kitchen',
  'expiry-reminders': 'expiry-reminders',
  'buy-again': 'buy-again',
  rewards: 'rewards',
  'refer-earn': 'refer-earn',
  membership: 'membership',
  'family-lists': 'family-lists',
  'family-cart': 'family-cart',
  'family-hub': 'family-hub',
  'rewards-hub': 'rewards-hub',
  subscriptions: 'subscriptions',
  'recommended-meals': 'recommended-meals',
  'smart-assistant': 'smart-assistant',
  'support-assistant': 'support-assistant',
  'spending-savings': 'spending-savings',
  'my-alerts': 'my-alerts',
  'shopping-collection': 'shopping-collection',
};

export const parseWebUrlState = (pathname: string, search = ''): ParsedWebRoute => {
  const cleanPath = String(pathname || '/').replace(/\/+$/, '') || '/';
  const lowerPath = cleanPath.toLowerCase();

  if (lowerPath === '/admin' || lowerPath.startsWith('/admin/')) {
    return {
      tab: 'home',
      category: null,
      query: null,
      authScreen: null,
      blockedAdmin: true,
    };
  }

  if (lowerPath === '/login') {
    return { tab: 'home', category: null, query: null, authScreen: 'login', blockedAdmin: false };
  }

  if (lowerPath === '/register' || lowerPath === '/signup') {
    return { tab: 'home', category: null, query: null, authScreen: 'register', blockedAdmin: false };
  }

  let queryText: string | null = null;
  let catParam: string | null = null;
  if (search) {
    try {
      const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      const q = params.get('q');
      const cat = params.get('cat');
      if (q && q.trim()) queryText = q.trim();
      if (cat && cat.trim()) catParam = cat.trim();
    } catch {
      // Ignore malformed query strings cleanly
    }
  }

  if (lowerPath.startsWith('/category/')) {
    const slug = decodeURIComponent(cleanPath.slice('/category/'.length)).trim();
    return {
      tab: 'home',
      category: slug || 'all',
      query: queryText,
      authScreen: null,
      blockedAdmin: false,
    };
  }

  const segment = lowerPath.replace(/^\//, '');
  if (POLICY_PATH_TO_SLUG[segment]) {
    return {
      tab: 'policies',
      category: null,
      query: null,
      authScreen: null,
      blockedAdmin: false,
      policySlug: POLICY_PATH_TO_SLUG[segment],
    };
  }
  const mappedTab = SLUG_TO_TAB[segment] || 'home';

  return {
    tab: mappedTab,
    category: mappedTab === 'home' ? catParam : null,
    query: queryText,
    authScreen: null,
    blockedAdmin: false,
  };
};

export const buildWebUrlForState = (state: {
  activeTab: string;
  selectedCategory?: string | null;
  searchQuery?: string;
  authScreen?: WebAuthScreen;
  policySlug?: string | null;
}): string => {
  if (state.authScreen === 'login') return '/login';
  if (state.authScreen === 'register') return '/register';

  const tab = String(state.activeTab || 'home');
  if (tab === 'policies') {
    return POLICY_SLUG_TO_PATH[state.policySlug || 'privacy-policy'] || '/privacy-policy';
  }
  if (tab === 'search' || (tab === 'home' && state.searchQuery && state.searchQuery.trim().length > 0)) {
    const q = (state.searchQuery || '').trim();
    return q ? `/search?q=${encodeURIComponent(q)}` : '/search';
  }

  if (tab === 'home' && state.selectedCategory && state.selectedCategory !== 'all') {
    return `/category/${encodeURIComponent(state.selectedCategory)}`;
  }

  switch (tab) {
    case 'home':
      return '/';
    case 'tracking':
      return '/track';
    case 'profile':
      return '/account';
    default:
      return `/${encodeURIComponent(tab)}`;
  }
};

const TAB_TITLES: Record<string, string> = {
  home: 'QuickMart — 10-Min Grocery & Essentials Delivery',
  categories: 'Categories — QuickMart',
  search: 'Search Products — QuickMart',
  cart: 'Shopping Cart — QuickMart',
  tracking: 'Live Order Tracking — QuickMart',
  profile: 'My Account — QuickMart',
  pharmacy: 'QuickMart Pharmacy',
  'personal-care': 'Personal Care & Beauty — QuickMart',
  healthy: 'Healthy Living — QuickMart',
  'cafe-services': 'QuickMart Cafe & Services',
  superstore: 'Electronics, Fashion & Bulk — QuickMart',
  policies: 'Policies & Legal — QuickMart',
};

export const getPageTitleForTab = (
  activeTab: string,
  selectedCategory?: string | null,
  authScreen?: WebAuthScreen
): string => {
  if (authScreen === 'login') return 'Sign In — QuickMart';
  if (authScreen === 'register') return 'Create Account — QuickMart';
  if (activeTab === 'home' && selectedCategory && selectedCategory !== 'all') {
    const readable = selectedCategory
      .split('-')
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' ');
    return `${readable} — QuickMart`;
  }
  return TAB_TITLES[activeTab] || 'QuickMart — Online Grocery Delivery';
};
