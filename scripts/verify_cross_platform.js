/**
 * QuickMart Cross-Platform Universal Compatibility Verification Suite
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');

const loadTsModule = (relPath, customRequire = null) => {
  const fullPath = path.join(repoRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = new vm.Script(`(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`, {
    filename: fullPath,
  }).runInThisContext();

  fn(mod.exports, customRequire || require, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
};

console.log('=== QuickMart Universal Android, iOS & Web Compatibility Verification ===');

// Suite 1: Responsive Breakpoints & Dimension Bounds
const { MAX_CONTENT_WIDTH, computeResponsiveMetrics } = loadTsModule(
  'src/hooks/useResponsiveLayout.ts',
  (id) => {
    if (id === 'react') return { useMemo: (f) => f() };
    if (id === 'react-native') return { useWindowDimensions: () => ({ width: 390, height: 844 }) };
    return require(id);
  }
);

assert.strictEqual(MAX_CONTENT_WIDTH, 1200);

const smallPhone = computeResponsiveMetrics(360, 800);
assert.strictEqual(smallPhone.breakpoint, 'small-phone');
assert.strictEqual(smallPhone.isMobile, true);
assert.strictEqual(smallPhone.isWideNav, false);
assert.strictEqual(smallPhone.productColumns, 2);
assert.strictEqual(smallPhone.categoryColumns, 3);
assert(smallPhone.productCardWidth * 2 + 10 <= smallPhone.contentWidth, '2 cards must fit within 360px phone');

const largePhone = computeResponsiveMetrics(640, 960);
assert.strictEqual(largePhone.breakpoint, 'large-phone');
assert.strictEqual(largePhone.isWideNav, false);
assert.strictEqual(largePhone.productColumns, 3);
assert.strictEqual(largePhone.categoryColumns, 4);

const tabletPortrait = computeResponsiveMetrics(768, 1024);
assert.strictEqual(tabletPortrait.breakpoint, 'tablet');
assert.strictEqual(tabletPortrait.isTablet, true);
assert.strictEqual(tabletPortrait.isWideNav, true);
assert.strictEqual(tabletPortrait.productColumns, 4);
assert.strictEqual(tabletPortrait.categoryColumns, 5);
assert.strictEqual(tabletPortrait.isLandscape, false);

const desktop = computeResponsiveMetrics(1440, 900);
assert.strictEqual(desktop.breakpoint, 'desktop');
assert.strictEqual(desktop.isDesktop, true);
assert.strictEqual(desktop.isWideNav, true);
assert.strictEqual(desktop.isLandscape, true);
assert.strictEqual(desktop.contentWidth, 1200);
assert.strictEqual(desktop.productColumns, 5);
assert.strictEqual(desktop.categoryColumns, 6);
assert(desktop.bannerWidth <= 1148, 'Banner width must remain bounded on wide monitors');

console.log('PASS Suite 1: Responsive Layout Breakpoints & Grid Math Verified');

// Suite 2: Web Routing, History Mapping, Admin Separation & Protected Gating
const {
  isProtectedCustomerTab,
  parseWebUrlState,
  buildWebUrlForState,
  getPageTitleForTab,
} = loadTsModule('src/services/webRoutingService.ts');

assert.deepStrictEqual(parseWebUrlState('/'), {
  tab: 'home',
  category: null,
  query: null,
  authScreen: null,
  blockedAdmin: false,
});
assert.deepStrictEqual(parseWebUrlState('/categories'), {
  tab: 'categories',
  category: null,
  query: null,
  authScreen: null,
  blockedAdmin: false,
});
assert.deepStrictEqual(parseWebUrlState('/category/fruits-vegetables'), {
  tab: 'home',
  category: 'fruits-vegetables',
  query: null,
  authScreen: null,
  blockedAdmin: false,
});
assert.deepStrictEqual(parseWebUrlState('/search', '?q=Basmati%20Rice'), {
  tab: 'search',
  category: null,
  query: 'Basmati Rice',
  authScreen: null,
  blockedAdmin: false,
});
assert.strictEqual(parseWebUrlState('/admin/orders').blockedAdmin, true);
assert.strictEqual(parseWebUrlState('/admin').blockedAdmin, true);
assert.strictEqual(parseWebUrlState('/login').authScreen, 'login');
assert.strictEqual(parseWebUrlState('/register').authScreen, 'register');

assert.strictEqual(isProtectedCustomerTab('tracking'), true);
assert.strictEqual(isProtectedCustomerTab('rewards'), true);
assert.strictEqual(isProtectedCustomerTab('kitchen'), true);
assert.strictEqual(isProtectedCustomerTab('family-cart'), true);
assert.strictEqual(isProtectedCustomerTab('home'), false);
assert.strictEqual(isProtectedCustomerTab('categories'), false);
assert.strictEqual(isProtectedCustomerTab('cart'), false);

assert.strictEqual(buildWebUrlForState({ activeTab: 'home' }), '/');
assert.strictEqual(buildWebUrlForState({ activeTab: 'tracking' }), '/track');
assert.strictEqual(buildWebUrlForState({ activeTab: 'profile' }), '/account');
assert.strictEqual(
  buildWebUrlForState({ activeTab: 'home', selectedCategory: 'dairy-bread-eggs' }),
  '/category/dairy-bread-eggs'
);
assert.strictEqual(getPageTitleForTab('home', 'fruits-vegetables'), 'Fruits Vegetables — QuickMart');
assert.strictEqual(getPageTitleForTab('cart'), 'Shopping Cart — QuickMart');

console.log('PASS Suite 2: Web URL Routing, Admin Isolation & Protected Route Guard Verified');

// Suite 3: Adaptive Navigation, Dead Admin Removal & Responsive Screen Adoption
const appSrc = fs.readFileSync(path.join(repoRoot, 'App.tsx'), 'utf8');
const bottomNavSrc = fs.readFileSync(path.join(repoRoot, 'src/components/BottomNav.tsx'), 'utf8');

assert(!fs.existsSync(path.join(repoRoot, 'src/screens/AdminDashboardScreen.tsx')), 'AdminDashboardScreen.tsx must be removed');
assert(!appSrc.includes('adminFloatingBar'), 'Dead adminFloatingBar styles must be removed from App.tsx');
assert(!appSrc.includes('MyGroceries'), 'ErrorBoundary brand must be QuickMart');
assert(appSrc.includes('isWideNav ? <BottomNav variant="top" />') === false && appSrc.includes('<BottomNav variant="top" />') && appSrc.includes('<BottomNav variant="bottom" />'), 'App.tsx must toggle top vs bottom nav');
assert(bottomNavSrc.includes("variant?: 'bottom' | 'top'"), 'BottomNav must support responsive top & bottom variants');
for (const label of ['Home', 'Categories', 'Cart', 'Live Track', 'Account']) {
  assert(bottomNavSrc.includes(`label: '${label}'`), `Missing primary customer nav label: ${label}`);
}

for (const rel of [
  'src/components/ProductCard.tsx',
  'src/components/BannerCarousel.tsx',
  'src/screens/ExploreScreen.tsx',
  'src/screens/CafeAndServicesScreen.tsx',
  'src/screens/MultiPlatformStoreScreen.tsx',
  'src/screens/ShoppingCollectionScreen.tsx',
]) {
  const s = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  assert(s.includes('useResponsiveLayout'), `${rel} must use useResponsiveLayout()`);
}

console.log('PASS Suite 3: Adaptive 5-Section Nav, Responsive Grids & Zero Admin UI Verified');

// Suite 4: Web Storage, Web Geolocation, Web Razorpay Checkout (Test Mode Only) & Backend Cart Sync
assert(fs.existsSync(path.join(repoRoot, 'src/services/localStorageService.web.ts')), 'localStorageService.web.ts missing');

const razorpaySrc = fs.readFileSync(path.join(repoRoot, 'src/services/razorpayService.ts'), 'utf8');
assert(razorpaySrc.includes('https://checkout.razorpay.com/v1/checkout.js'), 'Official Razorpay Web checkout.js adapter missing');
assert(razorpaySrc.includes('openRazorpayWebCheckout'), 'openRazorpayWebCheckout missing');
assert(razorpaySrc.includes("startsWith('rzp_live_')"), 'Must explicitly block rzp_live_ keys');

const locationSrc = fs.readFileSync(path.join(repoRoot, 'src/services/locationService.ts'), 'utf8');
assert(locationSrc.includes('detectWebBrowserLocation'), 'detectWebBrowserLocation missing');
assert(locationSrc.includes('navigator.geolocation'), 'navigator.geolocation web fallback missing');

const appCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf8');
assert(appCtxSrc.includes('QuickMartBackendApi.getCart()'), 'Backend cart hydration missing');
assert(appCtxSrc.includes('QuickMartBackendApi.upsertCartItem('), 'Backend cart mutation sync missing');

console.log('PASS Suite 4: Web Storage, Geolocation, Web Razorpay Test Mode & Cart Sync Verified');

// Suite 5: robots.txt & Vercel HTTP Security Headers
const robotsTxt = fs.readFileSync(path.join(repoRoot, 'public/robots.txt'), 'utf8');
for (const pathRule of ['/admin', '/account', '/cart', '/track', '/login', '/register']) {
  assert(robotsTxt.includes(`Disallow: ${pathRule}`), `robots.txt missing Disallow: ${pathRule}`);
}

const vercelConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'));
const headerKeys = new Set(
  (vercelConfig.headers || []).flatMap((rule) => (rule.headers || []).map((h) => h.key))
);
for (const reqHeader of [
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
  'Strict-Transport-Security',
]) {
  assert(headerKeys.has(reqHeader), `vercel.json missing security header: ${reqHeader}`);
}

console.log('PASS Suite 5: robots.txt & Vercel Security Headers Verified');

// Suite 6: Category Grid Dynamic Sizing, Column Adaptation & Zero Overflow
const { CATEGORY_GRID_GAP, computeCategoryGridLayout } = loadTsModule(
  'src/hooks/useResponsiveLayout.ts',
  (id) => {
    if (id === 'react') return { useMemo: (fn) => fn() };
    if (id === 'react-native') return { useWindowDimensions: () => ({ width: 360, height: 800 }) };
    return require(id);
  }
);

assert.strictEqual(CATEGORY_GRID_GAP, 10);

const categoryGridCases = [
  { viewport: 300, padding: 12, expectedCols: 2 },
  { viewport: 360, padding: 12, expectedCols: 3 },
  { viewport: 390, padding: 12, expectedCols: 3 },
  { viewport: 412, padding: 12, expectedCols: 3 },
  { viewport: 640, padding: 12, expectedCols: 4 },
  { viewport: 768, padding: 24, expectedCols: 5 },
  { viewport: 834, padding: 24, expectedCols: 5 },
  { viewport: 1280, padding: 24, expectedCols: 6 },
  { viewport: 1440, padding: 24, expectedCols: 6 },
  { viewport: 1600, padding: 24, expectedCols: 7 },
];

for (const tc of categoryGridCases) {
  const effectiveContent = Math.min(tc.viewport, MAX_CONTENT_WIDTH);
  const available = effectiveContent - tc.padding * 2;
  const layout = computeCategoryGridLayout(available, tc.viewport, CATEGORY_GRID_GAP);
  assert.strictEqual(
    layout.columns,
    tc.expectedCols,
    `Viewport ${tc.viewport}px expected ${tc.expectedCols} category columns, got ${layout.columns}`
  );
  const rowWidth = layout.columns * layout.tileWidth + (layout.columns - 1) * layout.gap;
  const unusedWidth = available - rowWidth;
  assert(rowWidth <= available - 0.5, `Row overflow at ${tc.viewport}px: ${rowWidth} > ${available}`);
  assert(unusedWidth >= 0.5, `Negative unused width at ${tc.viewport}px`);
  if (tc.expectedCols === 3) {
    assert(
      unusedWidth <= 4,
      `Standard mobile ${tc.viewport}px left too much right-side gap: ${unusedWidth}px`
    );
  } else {
    assert(
      unusedWidth <= layout.columns + 1,
      `Viewport ${tc.viewport}px left unexpected right-side gap: ${unusedWidth}px`
    );
  }
}

const narrowReadability = computeCategoryGridLayout(220, 360, CATEGORY_GRID_GAP);
assert.strictEqual(narrowReadability.columns, 2);
assert(narrowReadability.tileWidth >= 72);

const exploreSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/ExploreScreen.tsx'), 'utf8');
assert(exploreSrc.includes('onLayout={handleGridLayout}'), 'ExploreScreen must measure grid container with onLayout');
assert(exploreSrc.includes('paddingHorizontal: horizontalPadding'), 'ExploreScreen ScrollView must use horizontalPadding');
assert(exploreSrc.includes('catTileLabelWrap'), 'ExploreScreen must center category labels inside equal-height cards');
assert(exploreSrc.includes('ellipsizeMode="tail"'), 'ExploreScreen must prevent text clipping with ellipsizeMode');
assert(
  exploreSrc.includes('rowGap: tileGap') && exploreSrc.includes('columnGap: tileGap'),
  'ExploreScreen must maintain consistent horizontal and vertical grid gaps'
);

console.log('PASS Suite 6: Category Grid Dynamic Width, Column Adaptation & Zero Overflow Verified');
console.log('\nALL 6 UNIVERSAL COMPATIBILITY SUITES PASSED.');
