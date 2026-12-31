import React, { ComponentRef, useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  TextInput,
  Platform,
  ScrollView,
  Animated,
  Keyboard,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import {
  cleanSuggestionQuery,
  getMultilingualSuggestions,
  normalizeSearchText,
} from '../services/multilingualSearchService';
import { formatFullAddressLine, normalizeAddressType } from '../services/addressService';
import { QUICKMART_LOGO_URI } from '../data/quickmartLogoUri';

export const Header: React.FC = () => {
  const {
    products,
    categories,
    activeTab,
    selectedDeliveryAddress,
    selectedAddressServiceability,
    openAddressModal,
    unreadNotificationCount,
    openNotificationModal,
    recentSearches,
    addRecentSearch,
    clearRecentSearches,
    searchQuery,
    setSearchQuery,
    setActiveTab,
    cartCount,
    currentUser,
  } = useApp();

  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const cartScale = useRef(new Animated.Value(1)).current;
  const prevCartCountRef = useRef(cartCount);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommittedQueryRef = useRef<string>(searchQuery);

  useEffect(() => {
    if (searchQuery !== lastCommittedQueryRef.current) {
      lastCommittedQueryRef.current = searchQuery;
      setDraftQuery(searchQuery);
    }
  }, [searchQuery]);

  useEffect(() => {
    if (activeTab === 'search') {
      const t = setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cartCount !== prevCartCountRef.current && cartCount > 0) {
      Animated.sequence([
        Animated.spring(cartScale, {
          toValue: 1.18,
          useNativeDriver: true,
          speed: 35,
          bounciness: 10,
        }),
        Animated.spring(cartScale, {
          toValue: 1,
          useNativeDriver: true,
          speed: 25,
        }),
      ]).start();
    }
    prevCartCountRef.current = cartCount;
  }, [cartCount, cartScale]);

  const showSearchInput =
    activeTab === 'home' || activeTab === 'search' || draftQuery.trim().length > 0;

  // Debounce main search query updates (~300ms) to avoid redundant re-renders & API calls
  const handleChangeSearchText = (text: string) => {
    setDraftQuery(text);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    if (text.trim().length === 0) {
      lastCommittedQueryRef.current = '';
      setSearchQuery('');
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      lastCommittedQueryRef.current = text;
      setSearchQuery(text);
    }, 300);
  };

  // Live ranked autocomplete from active catalog, categories, brands & multilingual aliases
  useEffect(() => {
    const trimmed = draftQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      const qNorm = normalizeSearchText(trimmed);
      const multiSuggestions = getMultilingualSuggestions(trimmed, 3);
      const scored = new Map<string, number>();

      const addCandidate = (label: string | undefined, weight: number) => {
        const clean = String(label || '').trim();
        if (!clean) return;
        const norm = normalizeSearchText(clean);
        if (!norm.includes(qNorm)) return;
        const bonus = norm.startsWith(qNorm) ? 20 : 0;
        const prevScore = scored.get(clean) || 0;
        if (weight + bonus > prevScore) scored.set(clean, weight + bonus);
      };

      for (const c of categories) {
        if (c.id !== 'all') addCandidate(c.name, 70);
      }
      for (const p of products) {
        addCandidate(p.name, 90);
        if (p.brand) addCandidate(p.brand, 75);
        if (p.subcategory) addCandidate(p.subcategory, 60);
      }

      const catalogMatches = Array.from(scored.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([term]) => term);

      const combined = Array.from(new Set([...multiSuggestions, ...catalogMatches])).slice(0, 8);
      setSuggestions(combined);
    }, 220);
    return () => clearTimeout(timer);
  }, [draftQuery, products, categories]);

  const handleClearSearch = () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    lastCommittedQueryRef.current = '';
    setDraftQuery('');
    setSearchQuery('');
    setSuggestions([]);
    inputRef.current?.focus();
  };

  const handleSelectSearch = (term: string) => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    const clean = cleanSuggestionQuery(term);
    lastCommittedQueryRef.current = clean;
    setDraftQuery(clean);
    setSearchQuery(clean);
    if (clean) addRecentSearch(clean);
    setSearchFocused(false);
    inputRef.current?.blur();
    Keyboard.dismiss();
  };

  const getTimeGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  const displayName = currentUser?.name || 'Guest';

  const addressLabel = selectedDeliveryAddress
    ? normalizeAddressType(
        selectedDeliveryAddress.addressType ||
          selectedDeliveryAddress.type ||
          selectedDeliveryAddress.title
      )
    : null;

  const formattedAddressText = selectedDeliveryAddress
    ? formatFullAddressLine(selectedDeliveryAddress) || selectedDeliveryAddress.address
    : 'Select or add your delivery address';

  const availabilityText = !selectedDeliveryAddress
    ? 'Tap to check delivery availability'
    : selectedAddressServiceability.isServiceable
    ? selectedAddressServiceability.estimatedDelivery
      ? `Delivering in ${selectedAddressServiceability.estimatedDelivery}`
      : 'Delivering to your location'
    : `Not serviceable (PIN ${selectedAddressServiceability.postalCode || 'N/A'})`;

  const shortLocationTitle = selectedDeliveryAddress
    ? selectedDeliveryAddress.landmark ||
      selectedDeliveryAddress.city ||
      formatFullAddressLine(selectedDeliveryAddress) ||
      selectedDeliveryAddress.address
    : 'Select Location';

  const deliveryTimeLabel = !selectedDeliveryAddress
    ? 'Tap to set delivery location'
    : selectedAddressServiceability.isServiceable
    ? `Delivery in ${selectedAddressServiceability.estimatedDelivery || '10 mins'}`
    : `Not serviceable (PIN ${selectedAddressServiceability.postalCode || 'N/A'})`;

  const POPULAR_SEARCHES = [
    'Tomatoes',
    'Fresh Milk',
    'Basmati Rice',
    'Fresh Apples',
    'Atta',
    "Lay's Chips",
  ];

  return (
    <View style={styles.container}>
      {/* Compact Sticky Top Header: Location + ETA (Left) | Notifications + Cart (Right) */}
      <View style={styles.utilityRow}>
        <TouchableOpacity
          style={styles.locationBlock}
          onPress={() => openAddressModal('list')}
          activeOpacity={0.75}
          accessibilityLabel="Change Delivery Location"
        >
          <View style={styles.locationPinCircle}>
            <Icon name="location" size={18} color="#059669" />
          </View>
          <View style={styles.locationTextCol}>
            <View style={styles.locationTitleRow}>
              <Text style={styles.locationTitle} numberOfLines={1}>
                {shortLocationTitle}
              </Text>
              {addressLabel && (
                <View style={styles.headerAddrPill}>
                  <Text style={styles.headerAddrPillText}>{addressLabel.toUpperCase()}</Text>
                </View>
              )}
              <Icon name="chevron-down" size={15} color="#0F172A" />
            </View>
            <View style={styles.etaBadgeRow}>
              <Icon
                name={!selectedDeliveryAddress || selectedAddressServiceability.isServiceable ? 'flash' : 'alert-circle'}
                size={11}
                color={!selectedDeliveryAddress || selectedAddressServiceability.isServiceable ? '#059669' : '#DC2626'}
              />
              <Text
                style={[
                  styles.deliveryTimeSub,
                  selectedDeliveryAddress &&
                    !selectedAddressServiceability.isServiceable && { color: '#DC2626' },
                ]}
                numberOfLines={1}
              >
                {deliveryTimeLabel}
              </Text>
            </View>
          </View>
        </TouchableOpacity>

        <View style={styles.rightActionsRow}>
          {activeTab !== 'home' && activeTab !== 'search' && (
            <TouchableOpacity
              style={styles.cartIconBtn}
              onPress={() => {
                setActiveTab('search');
                setSearchFocused(true);
              }}
              activeOpacity={0.75}
              accessibilityLabel="Search products"
            >
              <Icon name="search" size={20} color="#1E293B" />
            </TouchableOpacity>
          )}

          {/* Notifications Bell Icon Button with Unread Badge */}
          <TouchableOpacity
            style={styles.cartIconBtn}
            onPress={openNotificationModal}
            activeOpacity={0.75}
            accessibilityLabel="Notifications"
          >
            <Icon name="notifications-outline" size={20} color="#1E293B" />
            {unreadNotificationCount > 0 && (
              <View style={styles.cartBadge}>
                <Text style={styles.cartBadgeText}>
                  {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Shopping Cart Icon Button with Animated Real-Time Badge */}
          <Animated.View style={{ transform: [{ scale: cartScale }] }}>
            <TouchableOpacity
              style={[styles.cartIconBtn, cartCount > 0 && styles.cartIconBtnActive]}
              onPress={() => setActiveTab('cart')}
              activeOpacity={0.75}
              accessibilityLabel="Shopping Cart"
            >
              <Icon name="cart-outline" size={21} color={cartCount > 0 ? '#059669' : '#1E293B'} />
              {cartCount > 0 && (
                <View style={styles.cartBadge}>
                  <Text style={styles.cartBadgeText}>
                    {cartCount > 99 ? '99+' : cartCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </Animated.View>
        </View>
      </View>

      {/* Always-Visible Sticky Search Bar on Home & Search */}
      {showSearchInput && (
      <View style={styles.searchRow}>
        <Pressable
          style={[styles.searchBar, searchFocused && styles.searchBarFocused]}
          onPress={() => inputRef.current?.focus()}
        >
          <Icon
            name="search"
            size={18}
            color={searchFocused ? '#059669' : '#64748B'}
            style={styles.searchIcon}
          />
          <TextInput
            ref={inputRef}
            style={styles.searchInput}
            placeholder="Search fresh produce, dairy, snacks, brands..."
            placeholderTextColor="#94A3B8"
            value={draftQuery}
            onChangeText={handleChangeSearchText}
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            underlineColorAndroid="transparent"
            blurOnSubmit={true}
            onFocus={() => {
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              setSearchFocused(true);
            }}
            onBlur={() => {
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              blurTimerRef.current = setTimeout(() => setSearchFocused(false), 250);
            }}
            onSubmitEditing={(e) => {
              if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              const submitted =
                typeof e?.nativeEvent?.text === 'string' ? e.nativeEvent.text : draftQuery;
              const trimmed = submitted.trim();
              lastCommittedQueryRef.current = submitted;
              setDraftQuery(submitted);
              setSearchQuery(submitted);
              if (trimmed) {
                addRecentSearch(trimmed);
              }
              setSearchFocused(false);
              Keyboard.dismiss();
            }}
            returnKeyType="search"
            accessibilityLabel="Search QuickMart products"
          />
          {draftQuery.length > 0 && (
            <TouchableOpacity
              onPressIn={() => {
                if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              }}
              onPress={handleClearSearch}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.clearBtn}
              accessibilityLabel="Clear search"
            >
              <Icon name="close-circle" size={18} color="#94A3B8" />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => setActiveTab('voice-scan')}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            style={styles.searchActionPill}
            accessibilityLabel="Voice search"
          >
            <Icon name="mic-outline" size={16} color="#059669" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setActiveTab('voice-scan')}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            style={[styles.searchActionPill, { marginLeft: 4 }]}
            accessibilityLabel="Barcode and list scanner"
          >
            <Icon name="scan-outline" size={16} color="#059669" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setActiveTab('smart-assistant')}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            style={[styles.searchActionPill, { marginLeft: 4 }]}
            accessibilityLabel="QuickMart Smart Assistant"
          >
            <Icon name="bot" size={16} color="#059669" />
          </TouchableOpacity>
        </Pressable>

        {/* Live Search Suggestions (Autocomplete) — visible only while search input is active */}
        {searchFocused && suggestions.length > 0 && draftQuery.trim().length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.suggestionsScroll}
          >
            {suggestions.map((s, idx) => (
              <TouchableOpacity
                key={idx}
                style={styles.suggestionPill}
                onPressIn={() => {
                  if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                }}
                onPress={() => handleSelectSearch(s)}
                activeOpacity={0.8}
              >
                <Icon name="search" size={11} color="#059669" />
                <Text style={styles.suggestionText} numberOfLines={1}>
                  {s}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Recent Searches & Popular Searches When Search Is Focused & Input is empty */}
        {searchFocused && draftQuery.trim().length === 0 && (
          <View style={styles.searchDropdownCard}>
            {recentSearches.length > 0 && (
              <View style={{ marginBottom: 10 }}>
                <View style={styles.searchDropdownHeader}>
                  <Text style={styles.searchDropdownTitle}>Recent Searches</Text>
                  <TouchableOpacity
                    onPressIn={() => {
                      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                    }}
                    onPress={clearRecentSearches}
                  >
                    <Text style={styles.searchClearText}>Clear</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.searchTagsWrap}>
                  {recentSearches.slice(0, 6).map((term, i) => (
                    <TouchableOpacity
                      key={i}
                      style={styles.recentSearchTag}
                      onPressIn={() => {
                        if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                      }}
                      onPress={() => handleSelectSearch(term)}
                    >
                      <Icon name="time" size={12} color="#6B7280" />
                      <Text style={styles.recentSearchTagText}>{term}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            <View>
              <Text style={styles.searchDropdownTitle}>Popular Searches</Text>
              <View style={styles.searchTagsWrap}>
                {POPULAR_SEARCHES.map((term, i) => (
                  <TouchableOpacity
                    key={i}
                    style={styles.popularSearchTag}
                    onPressIn={() => {
                      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                    }}
                    onPress={() => handleSelectSearch(term)}
                  >
                    <Icon name="sparkles" size={12} color="#059669" />
                    <Text style={styles.popularSearchTagText}>{term}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>
        )}
      </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'ios' ? 8 : 10,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  utilityRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  locationBlock: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
    gap: 8,
  },
  locationPinCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  locationTextCol: {
    flex: 1,
    minWidth: 0,
  },
  locationTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  locationTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    flexShrink: 1,
  },
  headerAddrPill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  headerAddrPillText: {
    fontSize: 8.5,
    fontWeight: '800',
    color: '#065F46',
  },
  etaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 1,
  },
  deliveryTimeSub: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#059669',
    flexShrink: 1,
  },
  cartIconBtnActive: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  iconBtnActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
  },
  welcomeGreeting: {
    fontSize: 17,
    fontWeight: '800',
    color: '#059669',
    letterSpacing: -0.3,
  },
  rightActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  adminHeaderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    gap: 4,
  },
  adminHeaderPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  liveOrderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 14,
    gap: 4,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  liveOrderPillText: {
    color: '#065F46',
    fontSize: 11,
    fontWeight: '700',
  },
  cartIconBtn: {
    position: 'relative',
    padding: 6,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
  },
  cartBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    backgroundColor: '#EF4444',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  cartBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  deliveryLocationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
    gap: 8,
  },
  deliveryLocationCardWarning: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  locationPinBox: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  locationPinBoxWarning: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  addressMeta: {
    flex: 1,
  },
  deliverToTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 2,
  },
  deliverToLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#6B7280',
    letterSpacing: 0.5,
  },
  addressTypeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  addressTypeChipText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#065F46',
  },
  availabilityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  availabilityText: {
    flex: 1,
    fontSize: 9.5,
    fontWeight: '700',
    color: '#059669',
  },
  availabilityTextWarning: {
    color: '#DC2626',
  },
  addressValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#111827',
  },
  changeLocationBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  changeLocationText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#059669',
  },
  searchRow: {
    flexDirection: 'column',
    marginTop: 10,
  },
  searchBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 46,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
  },
  searchBarFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#059669',
    borderWidth: 2,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
    elevation: 2,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 0 0 3px rgba(5, 150, 105, 0.16)' } as any)
      : {}),
  },
  searchActionPill: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionsScroll: {
    flexDirection: 'row',
    paddingTop: 8,
    paddingBottom: 2,
    gap: 8,
  },
  suggestionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  suggestionText: {
    fontSize: 12,
    color: '#065F46',
    fontWeight: '600',
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    minHeight: 40,
    fontSize: 13.5,
    color: '#111827',
    paddingVertical: 0,
    textAlignVertical: 'center',
    includeFontPadding: false,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0 } as any)
      : {}),
  },
  clearBtn: {
    padding: 2,
  },
  searchDropdownCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  searchDropdownHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  searchDropdownTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#6B7280',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  searchClearText: {
    fontSize: 11,
    color: '#EF4444',
    fontWeight: '600',
  },
  searchTagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  recentSearchTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  recentSearchTagText: {
    fontSize: 12,
    color: '#374151',
    fontWeight: '500',
  },
  popularSearchTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  popularSearchTagText: {
    fontSize: 12,
    color: '#065F46',
    fontWeight: '600',
  },
});
