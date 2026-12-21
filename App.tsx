import React, { Component, ErrorInfo, ReactNode, useEffect, useRef } from 'react';
import { BackHandler, StyleSheet, View, SafeAreaView, StatusBar, Platform, Text, TouchableOpacity } from 'react-native';
import { AppProvider, useApp } from './src/context/AppContext';
import { Header } from './src/components/Header';
import { BottomNav } from './src/components/BottomNav';
import { Toast } from './src/components/Toast';
import { CartSummaryBar } from './src/components/CartSummaryBar';
import { ProductDetailModal } from './src/components/ProductDetailModal';
import { AddressManagerModal } from './src/components/AddressManagerModal';
import { CheckoutModal } from './src/components/CheckoutModal';
import { NotificationCenterModal } from './src/components/NotificationCenterModal';
import { WebFooter } from './src/components/WebFooter';
import { OrderSupportAndReviewModals } from './src/components/OrderSupportAndReviewModals';
import { GuestCheckoutAuthModals } from './src/components/GuestCheckoutAuthModals';
import { useResponsiveLayout, MAX_CONTENT_WIDTH } from './src/hooks/useResponsiveLayout';
import {
  buildWebUrlForState,
  getPageTitleForTab,
  isProtectedCustomerTab,
  parseWebUrlState,
} from './src/services/webRoutingService';
import { HomeScreen } from './src/screens/HomeScreen';
import { ExploreScreen } from './src/screens/ExploreScreen';
import { CartScreen } from './src/screens/CartScreen';
import { TrackingScreen } from './src/screens/TrackingScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { RegisterScreen } from './src/screens/RegisterScreen';
import { PharmacyScreen } from './src/screens/PharmacyScreen';
import { PersonalCareScreen } from './src/screens/PersonalCareScreen';
import { CafeAndServicesScreen } from './src/screens/CafeAndServicesScreen';
import { MultiPlatformStoreScreen } from './src/screens/MultiPlatformStoreScreen';
import { ShopByBudgetScreen } from './src/screens/ShopByBudgetScreen';
import { MyKitchenScreen } from './src/screens/MyKitchenScreen';
import { BuyAgainScreen } from './src/screens/BuyAgainScreen';
import { HealthyShoppingScreen } from './src/screens/HealthyShoppingScreen';
import { ExpiryRemindersScreen } from './src/screens/ExpiryRemindersScreen';
import { RewardsScreen } from './src/screens/RewardsScreen';
import { ReferAndEarnScreen } from './src/screens/ReferAndEarnScreen';
import { MembershipScreen } from './src/screens/MembershipScreen';
import { FamilyShoppingListsScreen } from './src/screens/FamilyShoppingListsScreen';
import { FamilyCartScreen } from './src/screens/FamilyCartScreen';
import { MySubscriptionsScreen } from './src/screens/MySubscriptionsScreen';
import { RecommendedMealsScreen } from './src/screens/RecommendedMealsScreen';
import { OffersForYouScreen } from './src/screens/OffersForYouScreen';
import { VoiceAndScanHubScreen } from './src/screens/VoiceAndScanHubScreen';
import { SmartAssistantScreen } from './src/screens/SmartAssistantScreen';
import { SupportAssistantScreen } from './src/screens/SupportAssistantScreen';
import { SpendingSavingsScreen } from './src/screens/SpendingSavingsScreen';
import { MyAlertsScreen } from './src/screens/MyAlertsScreen';
import { ShoppingCollectionScreen } from './src/screens/ShoppingCollectionScreen';
import { FamilyShoppingHubScreen } from './src/screens/FamilyShoppingHubScreen';
import { RewardsBenefitsHubScreen } from './src/screens/RewardsBenefitsHubScreen';
import { PoliciesScreen } from './src/screens/PoliciesScreen';
import { PolicySlug } from './src/data/policies';

const SafeStatusBar: React.FC = () => {
  try {
    return <StatusBar barStyle="dark-content" />;
  } catch {
    return null;
  }
};

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    if (__DEV__) {
      console.warn('ErrorBoundary caught error:', error, errorInfo);
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <SafeAreaView style={styles.errorContainer}>
          <Text style={styles.errorTitle}>🛒 QuickMart</Text>
          <Text style={styles.errorSubtitle}>Something unexpected happened</Text>
          <Text style={styles.errorMessage}>
            An unexpected issue occurred. Please tap below to refresh.
          </Text>
          <TouchableOpacity style={styles.errorButton} onPress={this.handleReset}>
            <Text style={styles.errorButtonText}>Tap to Refresh</Text>
          </TouchableOpacity>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

const CATEGORY_BACK_ROUTES = new Set([
  'shopping-collection',
  'healthy',
  'pharmacy',
  'personal-care',
  'cafe-services',
  'superstore',
]);

const ACCOUNT_BACK_ROUTES = new Set([
  'budget',
  'kitchen',
  'expiry-reminders',
  'buy-again',
  'rewards',
  'refer-earn',
  'membership',
  'family-lists',
  'family-cart',
  'family-hub',
  'rewards-hub',
  'subscriptions',
  'recommended-meals',
  'offers-for-you',
  'smart-assistant',
  'support-assistant',
  'spending-savings',
  'my-alerts',
  'policies',
]);

const MainNavigator: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    activePolicySlug,
    openPolicy,
    selectedCategory,
    setSelectedCategory,
    searchQuery,
    setSearchQuery,
    authScreen,
    setAuthScreen,
    currentUser,
    authInitializing,
    cartCount,
    openCheckoutAuthPrompt,
    showToast,
  } = useApp();
  const { isWideNav } = useResponsiveLayout();
  const skipWebPushRef = useRef(false);
  const webRouteInitializedRef = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (CATEGORY_BACK_ROUTES.has(activeTab)) {
        setActiveTab('categories');
        return true;
      }
      if (ACCOUNT_BACK_ROUTES.has(activeTab)) {
        setActiveTab('profile');
        return true;
      }
      if (activeTab !== 'home') {
        setActiveTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeTab, setActiveTab]);

  // Web URL routing & browser Back/Forward synchronization (Platform.OS === 'web')
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;

    const applyUrlFromBrowser = () => {
      const parsed = parseWebUrlState(window.location.pathname, window.location.search);
      skipWebPushRef.current = true;

      if (parsed.blockedAdmin) {
        setAuthScreen(null);
        setActiveTab('home');
        window.history.replaceState(null, '', '/');
        showToast('Admin Portal is hosted separately and unavailable in the customer app.');
        return;
      }

      if (parsed.authScreen) {
        setAuthScreen(parsed.authScreen);
        return;
      }

      if (isProtectedCustomerTab(parsed.tab) && !currentUser) {
        if (authInitializing) {
          return;
        }
        setAuthScreen(null);
        setActiveTab('home');
        window.history.replaceState(null, '', '/');
        openCheckoutAuthPrompt(
          'protected_feature',
          'Please log in to view your orders, live tracking, or private account details.'
        );
        return;
      }

      setAuthScreen(null);
      if (parsed.tab === 'policies' && parsed.policySlug) {
        openPolicy(parsed.policySlug);
        return;
      }
      setSelectedCategory((parsed.category || 'all') as any);
      setSearchQuery(parsed.query ?? '');
      setActiveTab(parsed.tab as any);
    };

    if (!webRouteInitializedRef.current) {
      webRouteInitializedRef.current = true;
      applyUrlFromBrowser();
    } else if (!authInitializing && currentUser && isProtectedCustomerTab(parseWebUrlState(window.location.pathname, window.location.search).tab)) {
      applyUrlFromBrowser();
    }

    const onPopState = () => applyUrlFromBrowser();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [authInitializing, currentUser, openCheckoutAuthPrompt, openPolicy, setActiveTab, setAuthScreen, setSearchQuery, setSelectedCategory, showToast]);

  // Guard protected customer tabs globally across Android, iOS, and Web
  useEffect(() => {
    if (authInitializing) return;
    if (!currentUser && isProtectedCustomerTab(activeTab)) {
      setActiveTab('home');
      openCheckoutAuthPrompt(
        'protected_feature',
        'Please log in or create an account to view private orders or tracking.'
      );
    }
  }, [activeTab, authInitializing, currentUser, openCheckoutAuthPrompt, setActiveTab]);

  // Keep browser URL + title in sync (Platform.OS === 'web')
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (!currentUser && isProtectedCustomerTab(activeTab)) return;

    const nextUrl = buildWebUrlForState({
      activeTab,
      selectedCategory,
      searchQuery,
      authScreen,
      policySlug: activePolicySlug,
    });
    const nextTitle = getPageTitleForTab(activeTab, selectedCategory, authScreen);
    if (typeof document !== 'undefined') {
      document.title = nextTitle;
    }

    if (skipWebPushRef.current) {
      skipWebPushRef.current = false;
      return;
    }

    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== nextUrl) {
      if (window.location.pathname === '/search' && nextUrl.startsWith('/search')) {
        window.history.replaceState(null, '', nextUrl);
      } else {
        window.history.pushState(null, '', nextUrl);
      }
    }
  }, [activePolicySlug, activeTab, authScreen, currentUser, openCheckoutAuthPrompt, searchQuery, selectedCategory, setActiveTab]);

  if (authScreen === 'login') {
    return (
      <View style={styles.safeArea}>
        <SafeStatusBar />
        <Toast />
        <View style={styles.authCenteredShell}>
          <LoginScreen />
        </View>
      </View>
    );
  }

  if (authScreen === 'register') {
    return (
      <View style={styles.safeArea}>
        <SafeStatusBar />
        <Toast />
        <View style={styles.authCenteredShell}>
          <RegisterScreen />
        </View>
      </View>
    );
  }

  const renderCurrentScreen = () => {
    switch (activeTab) {
      case 'home':
      case 'search':
        return <HomeScreen />;
      case 'budget':
        return <ShopByBudgetScreen />;
      case 'kitchen':
        return <MyKitchenScreen />;
      case 'expiry-reminders':
        return <ExpiryRemindersScreen />;
      case 'buy-again':
        return <BuyAgainScreen />;
      case 'healthy':
        return <HealthyShoppingScreen />;
      case 'rewards':
        return <RewardsScreen />;
      case 'refer-earn':
        return <ReferAndEarnScreen />;
      case 'membership':
        return <MembershipScreen />;
      case 'family-lists':
        return <FamilyShoppingListsScreen />;
      case 'family-cart':
        return <FamilyCartScreen />;
      case 'family-hub':
        return <FamilyShoppingHubScreen />;
      case 'rewards-hub':
        return <RewardsBenefitsHubScreen />;
      case 'subscriptions':
        return <MySubscriptionsScreen />;
      case 'recommended-meals':
        return <RecommendedMealsScreen />;
      case 'offers-for-you':
        return <OffersForYouScreen />;
      case 'voice-scan':
        return <VoiceAndScanHubScreen />;
      case 'smart-assistant':
        return <SmartAssistantScreen />;
      case 'support-assistant':
        return <SupportAssistantScreen />;
      case 'spending-savings':
        return <SpendingSavingsScreen />;
      case 'my-alerts':
        return <MyAlertsScreen />;
      case 'shopping-collection':
        return <ShoppingCollectionScreen />;
      case 'categories':
        return <ExploreScreen />;
      case 'pharmacy':
        return <PharmacyScreen />;
      case 'personal-care':
        return <PersonalCareScreen />;
      case 'cafe-services':
        return <CafeAndServicesScreen />;
      case 'superstore':
        return <MultiPlatformStoreScreen />;
      case 'cart':
        return <CartScreen />;
      case 'tracking':
        return <TrackingScreen />;
      case 'profile':
        return <ProfileScreen />;
      case 'policies':
        return (
          <PoliciesScreen
            activeSlug={activePolicySlug as PolicySlug}
            onSelectPolicy={(slug) => openPolicy(slug)}
          />
        );
      default:
        return <HomeScreen />;
    }
  };

  return (
    <View style={styles.safeArea}>
      <SafeStatusBar />
      <Toast />

      {isWideNav && <BottomNav variant="top" />}

      <View style={styles.contentShell}>
        {(activeTab === 'home' || activeTab === 'search') && <Header />}

        <View style={styles.body}>{renderCurrentScreen()}</View>

        <WebFooter onOpenPolicy={(slug) => openPolicy(slug)} />

        {/* Floating Compact Cart Summary Bar (only on non-conflicting shopping tabs) */}
        {cartCount > 0 &&
          ![
            'cart',
            'tracking',
            'profile',
            'policies',
            'smart-assistant',
            'support-assistant',
            'budget',
            'buy-again',
            'family-cart',
          ].includes(activeTab) && <CartSummaryBar />}
      </View>

      {!isWideNav && <BottomNav variant="bottom" />}

      <ProductDetailModal />
      <AddressManagerModal />
      <CheckoutModal />
      <GuestCheckoutAuthModals />
      <NotificationCenterModal />
      <OrderSupportAndReviewModals />
    </View>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <MainNavigator />
      </AppProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 38) : 0,
  },
  contentShell: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
  },
  authCenteredShell: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
  },
  body: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#FFFFFF',
  },
  errorTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#10B981',
    marginBottom: 8,
  },
  errorSubtitle: {
    fontSize: 16,
    color: '#4B5563',
    marginBottom: 16,
  },
  errorMessage: {
    fontSize: 13,
    color: '#EF4444',
    textAlign: 'center',
    marginBottom: 24,
    backgroundColor: '#FEF2F2',
    padding: 12,
    borderRadius: 8,
    maxWidth: 320,
  },
  errorButton: {
    backgroundColor: '#10B981',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
  },
  errorButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
