import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Image,
  TouchableOpacity,
  ScrollView,
  Platform,
  TextInput,
} from 'react-native';
import { Icon } from './Icon';
import { QuantityControl } from './QuantityControl';
import { useApp } from '../context/AppContext';
import { extractVerifiedNutrition, formatNutritionValue, isHealthyFoodEligible } from '../services/healthyService';
import { isSubscriptionEligibleProduct } from '../services/subscriptionService';
import { getIntelligentProductAlternatives } from '../services/recommendationEngine';
import {
  StoragePreference,
  compareProductsUnified,
  recommendPackageSizes,
} from '../services/budgetService';
import {
  PRODUCT_REVIEWS_BACKEND_ACTIVE,
  ReviewSortOption,
  checkVerifiedPurchaseEligibility,
  sortProductReviews,
  summarizeProductReviews,
} from '../services/productReviewService';
import { getProductAlertsDB, upsertProductAlertDB } from '../services/database';
import { ProductVariant } from '../types';
import { resolveProductImageSource, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=600&auto=format&fit=crop&q=80';

export const ProductDetailModal: React.FC = () => {
  const {
    currentUser,
    selectedProduct,
    setSelectedProduct,
    products,
    ordersList,
    addToCart,
    removeFromCart,
    getItemVariantQuantity,
    toggleWishlist,
    isInWishlist,
    selectedDeliveryAddress,
    checkPincodeServiceability,
    setActiveTab,
    showToast,
  } = useApp();

  const [imgError, setImgError] = useState(false);
  const [selectedVolume, setSelectedVolume] = useState<string | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null);
  const [packMultiplier, setPackMultiplier] = useState<1 | 2 | 5>(1);
  const [packStoragePref, setPackStoragePref] = useState<StoragePreference>('standard');
  const [reviewSort, setReviewSort] = useState<ReviewSortOption>('recent');

  // Pincode serviceability checker + Tracked price baseline
  const [pincodeInput, setPincodeInput] = useState('');
  const [trackedBaselinePrice, setTrackedBaselinePrice] = useState<number | null>(null);
  const [pincodeCheckResult, setPincodeCheckResult] = useState<{
    serviceable: boolean;
    message: string;
    checked: boolean;
  }>({ serviceable: false, message: '', checked: false });

  useEffect(() => {
    setImgError(false);
    setSelectedVolume(null);
    setSelectedVariant(null);
    setPincodeCheckResult({ serviceable: false, message: '', checked: false });
    if (selectedDeliveryAddress?.pincode) {
      setPincodeInput(selectedDeliveryAddress.pincode);
    }
    if (selectedProduct?.variants && selectedProduct.variants.length > 0) {
      setSelectedVariant(selectedProduct.variants[0]);
    }
    if (selectedProduct?.id) {
      const cid = currentUser?.uid || String(currentUser?.id || 'guest');
      getProductAlertsDB(cid)
        .then((alerts) => {
          const match = alerts.find(
            (a) => a.productId === selectedProduct.id && a.type === 'price_drop'
          );
          setTrackedBaselinePrice(match ? match.lastKnownPrice : null);
        })
        .catch(() => setTrackedBaselinePrice(null));
    } else {
      setTrackedBaselinePrice(null);
    }
  }, [selectedProduct?.id, selectedDeliveryAddress?.pincode, currentUser?.uid, currentUser?.id]);

  if (!selectedProduct) return null;

  const handleCheckPincode = async () => {
    if (!pincodeInput.trim() || pincodeInput.trim().length < 6) {
      showToast('Enter a valid 6-digit PIN code');
      return;
    }
    const res = await checkPincodeServiceability(pincodeInput.trim());
    setPincodeCheckResult({
      serviceable: res.serviceable,
      message: res.message,
      checked: true,
    });
  };

  const activeOption = selectedProduct.volumeOptions?.find(
    (opt) => opt.size === (selectedVolume || selectedProduct.weightOrSize)
  );

  const displayPrice = selectedVariant
    ? selectedVariant.price
    : activeOption
      ? activeOption.price
      : selectedProduct.price;

  const displayOriginalPrice = selectedVariant
    ? selectedVariant.originalPrice || selectedProduct.originalPrice
    : activeOption
      ? activeOption.originalPrice || selectedProduct.originalPrice
      : selectedProduct.originalPrice;

  const displayWeightOrSize = selectedVariant
    ? selectedVariant.name || selectedVariant.size || selectedVariant.shade || selectedVariant.color || 'Option'
    : activeOption
      ? activeOption.size
      : selectedProduct.weightOrSize;

  const effectiveVariant: ProductVariant | undefined = selectedVariant
    ? selectedVariant
    : activeOption
      ? {
          id: `${selectedProduct.id}::vol::${activeOption.size}`,
          name: activeOption.size,
          size: activeOption.size,
          price: activeOption.price,
          originalPrice: activeOption.originalPrice,
          stock: selectedProduct.stockCount,
          stockCount: selectedProduct.stockCount,
          inStock: selectedProduct.inStock,
        }
      : undefined;

  const effectiveStockCount = effectiveVariant
    ? (effectiveVariant.stock ?? effectiveVariant.stockCount ?? selectedProduct.stockCount ?? 0)
    : (selectedProduct.stockCount ?? 0);
  const isEffectiveInStock = selectedProduct.inStock !== false && effectiveStockCount > 0;

  const quantity = getItemVariantQuantity(selectedProduct.id, effectiveVariant?.id);
  const isFavorite = isInWishlist(selectedProduct.id);

  const discountPercent = displayOriginalPrice
    ? Math.round(((displayOriginalPrice - displayPrice) / displayOriginalPrice) * 100)
    : 0;

  return (
    <Modal
      visible={!!selectedProduct}
      animationType="slide"
      transparent={true}
      onRequestClose={() => setSelectedProduct(null)}
    >
      <View style={styles.overlay}>
        <View style={styles.sheetContainer}>
          {/* Header Bar */}
          <View style={styles.headerBar}>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={() => setSelectedProduct(null)}
            >
              <Icon name="close" size={20} color="#374151" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.favBtn}
              onPress={() => toggleWishlist(selectedProduct.id)}
            >
              <Icon
                name={isFavorite ? 'heart' : 'heart-outline'}
                size={20}
                color={isFavorite ? '#EF4444' : '#4B5563'}
              />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollBody}
          >
            {/* Product Image */}
            <View style={styles.imageBox}>
              <Image
                source={imgError ? { uri: DEFAULT_FALLBACK_IMAGE } : resolveProductImageSource(selectedProduct.image)}
                style={styles.mainImage}
                resizeMode="cover"
                onError={() => setImgError(true)}
              />
              <View style={styles.deliveryBadge}>
                <Icon name="flash" size={13} color="#FFF" />
                <Text style={styles.deliveryBadgeText}>
                  Lightning {selectedProduct.deliveryTimeMins} Mins Delivery
                </Text>
              </View>
            </View>

            {/* Tags Row */}
            <View style={styles.tagsRow}>
              {selectedProduct.tags?.map((tag, idx) => (
                <View key={idx} style={styles.tagPill}>
                  <Text style={styles.tagPillText}>{tag}</Text>
                </View>
              ))}
            </View>

            {/* Subcategory */}
            <Text style={styles.categorySub}>{selectedProduct.subcategory}</Text>

            {/* Brand & Flavour Pills */}
            {selectedProduct.brand && (
              <View style={styles.brandRow}>
                <View style={styles.brandBadge}>
                  <Icon name="ribbon-outline" size={13} color="#4F46E5" />
                  <Text style={styles.brandBadgeText}>{selectedProduct.brand}</Text>
                </View>
                {selectedProduct.flavour && (
                  <View style={styles.flavourBadge}>
                    <Text style={styles.flavourBadgeText} numberOfLines={1}>
                      {selectedProduct.flavour}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* Dietary Badges */}
            {(selectedProduct.isVeg !== undefined || selectedProduct.isNonVeg || selectedProduct.isVegan || selectedProduct.isJainFriendly) && (
              <View style={styles.dietaryRow}>
                {selectedProduct.isVeg && (
                  <View style={styles.dietBadgeVeg}>
                    <View style={styles.greenDietDot} />
                    <Text style={styles.dietBadgeVegText}>Vegetarian</Text>
                  </View>
                )}
                {(selectedProduct.isNonVeg || selectedProduct.isVeg === false) && (
                  <View style={styles.dietBadgeNonVeg}>
                    <View style={styles.redDietDot} />
                    <Text style={styles.dietBadgeNonVegText}>Non-Vegetarian</Text>
                  </View>
                )}
                {selectedProduct.isVegan && (
                  <View style={styles.dietBadgeVegan}>
                    <Icon name="leaf" size={11} color="#059669" />
                    <Text style={styles.dietBadgeVeganText}>Vegan</Text>
                  </View>
                )}
                {selectedProduct.isJainFriendly && (
                  <View style={styles.dietBadgeJain}>
                    <Icon name="shield-checkmark" size={11} color="#D97706" />
                    <Text style={styles.dietBadgeJainText}>Jain-Friendly</Text>
                  </View>
                )}
              </View>
            )}

            {/* Freshness Badge Banner */}
            {selectedProduct.freshnessBadge && (
              <View style={styles.freshnessBadgeBox}>
                <Icon name="sparkles" size={13} color="#059669" />
                <Text style={styles.freshnessBadgeText}>
                  {selectedProduct.freshnessBadge}
                </Text>
              </View>
            )}

            {/* Meat Cut & Preparation Details */}
            {selectedProduct.meatCut && (
              <View style={styles.meatCutCard}>
                <View style={styles.meatCutHeader}>
                  <Icon name="restaurant-outline" size={15} color="#991B1B" />
                  <Text style={styles.meatCutTitle}>Cut & Preparation Details</Text>
                </View>
                <Text style={styles.meatCutText}>{selectedProduct.meatCut}</Text>
                {selectedProduct.temperature && (
                  <Text style={styles.meatTempText}>
                    Storage Temperature: {selectedProduct.temperature}
                  </Text>
                )}
              </View>
            )}

            {/* Title & Weight */}
            <Text style={styles.title}>{selectedProduct.name}</Text>
            <Text style={styles.weight}>{displayWeightOrSize}</Text>

            {/* Quick Subscribe Entry for Eligible Recurring Groceries */}
            {isSubscriptionEligibleProduct(selectedProduct) && (
              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#ECFDF5',
                  borderWidth: 1,
                  borderColor: '#A7F3D0',
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  marginTop: 8,
                }}
                onPress={() => {
                  setSelectedProduct(null);
                  setActiveTab('subscriptions');
                }}
                activeOpacity={0.8}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="alarm-outline" size={15} color="#059669" />
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#065F46' }}>
                    Need this regularly? Schedule in My Subscriptions
                  </Text>
                </View>
                <Icon name="chevron-forward" size={14} color="#059669" />
              </TouchableOpacity>
            )}

            {/* Consolidated Product Comparison: Unit Price, Brand & Verified Nutrition (Module 3) */}
            {(() => {
              const unitComp = compareProductsUnified(selectedProduct, products);
              const alts = getIntelligentProductAlternatives({
                target: selectedProduct,
                allProducts: products,
                limit: 4,
              });
              if (unitComp.rows.length === 0 && alts.length === 0 && trackedBaselinePrice === null) return null;
              return (
                <View style={{ marginTop: 12, gap: 8 }}>
                  {trackedBaselinePrice !== null && (
                    <View
                      style={{
                        backgroundColor: '#FFFBEB',
                        borderWidth: 1,
                        borderColor: '#FDE68A',
                        borderRadius: 10,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#92400E' }}>
                        Tracked Price Alert Baseline: ₹{trackedBaselinePrice} → Live: ₹{displayPrice}
                      </Text>
                    </View>
                  )}

                  {unitComp.rows.length > 0 && (
                    <View
                      style={{
                        backgroundColor: '#ECFDF5',
                        borderWidth: 1,
                        borderColor: '#A7F3D0',
                        borderRadius: 12,
                        padding: 10,
                        gap: 6,
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>
                        Product Comparison ({unitComp.rows.length} compatible option(s))
                      </Text>
                      {unitComp.rows.map((row) => (
                        <TouchableOpacity
                          key={row.product.id}
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            paddingTop: 5,
                            borderTopWidth: 1,
                            borderTopColor: '#D1FAE5',
                          }}
                          onPress={() => setSelectedProduct(row.product)}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0F172A' }} numberOfLines={1}>
                              {row.brand}: {row.product.name} ({row.product.weightOrSize})
                            </Text>
                            <Text style={{ fontSize: 10.5, color: '#047857' }}>
                              ₹{row.product.price} • {row.primaryRateLabel}
                              {row.secondaryRateLabel ? ` (${row.secondaryRateLabel})` : ''}
                            </Text>
                            {row.nutrition.hasVerifiedData && (
                              <Text style={{ fontSize: 10, color: '#475569' }}>
                                Nutrition ({row.nutrition.basisLabel}):{' '}
                                {row.nutrition.caloriesKcal !== null ? `${row.nutrition.caloriesKcal} kcal` : 'Cal N/A'} •{' '}
                                {row.nutrition.proteinG !== null ? `Pro ${row.nutrition.proteinG}g` : 'Pro N/A'} •{' '}
                                {row.nutrition.totalSugarG !== null ? `Sug ${row.nutrition.totalSugarG}g` : 'Sug N/A'}
                              </Text>
                            )}
                          </View>
                          <View style={{ alignItems: 'flex-end', gap: 2 }}>
                            {row.isBestUnitValue && (
                              <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#065F46', backgroundColor: '#A7F3D0', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                BEST VALUE
                              </Text>
                            )}
                            {row.isLowestPurchasePrice && (
                              <Text style={{ fontSize: 9.5, fontWeight: '800', color: '#1E40AF', backgroundColor: '#DBEAFE', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                LOWEST PRICE
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      ))}

                      {(() => {
                        const packAdvice = recommendPackageSizes({
                          target: selectedProduct,
                          allProducts: products,
                          requiredMultiplier: packMultiplier,
                          storagePreference: packStoragePref,
                        });
                        if (!packAdvice.eligible || packAdvice.options.length === 0) return null;
                        return (
                          <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#A7F3D0', gap: 6 }}>
                            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#065F46' }}>
                              Smart Package Size Recommendation
                            </Text>
                            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                              {([1, 2, 5] as const).map((m) => (
                                <TouchableOpacity
                                  key={m}
                                  style={{
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 999,
                                    backgroundColor: packMultiplier === m ? '#059669' : '#FFFFFF',
                                    borderWidth: 1,
                                    borderColor: '#059669',
                                  }}
                                  onPress={() => setPackMultiplier(m)}
                                >
                                  <Text style={{ fontSize: 10.5, fontWeight: '700', color: packMultiplier === m ? '#FFFFFF' : '#059669' }}>
                                    Need {m}× pack
                                  </Text>
                                </TouchableOpacity>
                              ))}
                              {(['compact', 'standard', 'bulk_ok'] as StoragePreference[]).map((st) => (
                                <TouchableOpacity
                                  key={st}
                                  style={{
                                    paddingHorizontal: 8,
                                    paddingVertical: 3,
                                    borderRadius: 999,
                                    backgroundColor: packStoragePref === st ? '#0F766E' : '#F8FAFC',
                                    borderWidth: 1,
                                    borderColor: '#CBD5E1',
                                  }}
                                  onPress={() => setPackStoragePref(st)}
                                >
                                  <Text style={{ fontSize: 10, fontWeight: '700', color: packStoragePref === st ? '#FFFFFF' : '#475569' }}>
                                    {st === 'compact' ? 'Small Storage' : st === 'standard' ? 'Normal' : 'Bulk OK'}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                            <Text style={{ fontSize: 11, color: '#064E3B', fontWeight: '700' }}>
                              {packAdvice.recommendationNote}
                            </Text>
                            <Text style={{ fontSize: 10, color: '#64748B' }}>
                              {packAdvice.verifiedVsEstimateNote}
                            </Text>
                          </View>
                        );
                      })()}
                    </View>
                  )}

                  {alts.length > 0 && (
                    <>
                      <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                        Smart Alternatives ({alts.length})
                      </Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {alts.map((alt) => (
                          <TouchableOpacity
                            key={alt.product.id}
                            style={{
                              width: 175,
                              backgroundColor: '#F8FAFC',
                              borderWidth: 1,
                              borderColor: '#E2E8F0',
                              borderRadius: 12,
                              padding: 9,
                              gap: 3,
                            }}
                            onPress={() => setSelectedProduct(alt.product)}
                            activeOpacity={0.85}
                          >
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }} numberOfLines={1}>
                              {alt.product.name}
                            </Text>
                            <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                              {alt.product.weightOrSize}
                              {alt.unitPriceLabel ? ` • ${alt.unitPriceLabel}` : ''}
                            </Text>
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#059669' }} numberOfLines={1}>
                              {alt.reason}
                            </Text>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                              <Text style={{ fontSize: 13, fontWeight: '900', color: '#0F172A' }}>
                                ₹{alt.product.price}
                              </Text>
                              <QuantityControl product={alt.product} size="sm" />
                            </View>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </>
                  )}
                </View>
              );
            })()}

            {/* Verified Nutrition & Ingredients Panel (Healthy Shopping Integration) */}
            {isHealthyFoodEligible(selectedProduct) && (() => {
              const nutr = extractVerifiedNutrition(selectedProduct);
              return (
                <View
                  style={{
                    backgroundColor: '#F8FAFC',
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    borderRadius: 12,
                    padding: 12,
                    marginTop: 10,
                    marginBottom: 4,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A', marginBottom: 4 }}>
                    Nutrition &amp; Dietary Info ({nutr.basisLabel})
                  </Text>
                  <Text style={{ fontSize: 11.5, color: '#475569', marginBottom: 6 }}>
                    Diet: {nutr.dietaryLabel}
                    {nutr.hasVerifiedData
                      ? ` • Energy: ${formatNutritionValue(nutr.caloriesKcal, 'kcal')} • Protein: ${formatNutritionValue(nutr.proteinG, 'g')} • Sugar: ${formatNutritionValue(nutr.totalSugarG, 'g')} • Fibre: ${formatNutritionValue(nutr.fibreG, 'g')}`
                      : ' • Detailed nutrition panel: Not listed by brand'}
                  </Text>
                  {nutr.ingredients && (
                    <Text style={{ fontSize: 11.5, color: '#334155', marginBottom: 4 }}>
                      Ingredients: {nutr.ingredients}
                    </Text>
                  )}
                  {nutr.allergens.length > 0 && (
                    <Text style={{ fontSize: 11, color: '#B45309', fontWeight: '700' }}>
                      Allergens: {nutr.allergens.join(', ')} (Verify physical packaging)
                    </Text>
                  )}
                </View>
              );
            })()}

            {/* Verified Sugar Banner */}
            {selectedProduct.sugarLabel && (
              <View
                style={[
                  styles.sugarBanner,
                  selectedProduct.sugarLabel === 'Sugar-Free' ||
                    selectedProduct.sugarLabel === 'Zero Added Sugar'
                    ? styles.sugarBannerGreen
                    : styles.sugarBannerBlue,
                ]}
              >
                <Icon
                  name="shield-checkmark"
                  size={18}
                  color={
                    selectedProduct.sugarLabel === 'Sugar-Free' ||
                      selectedProduct.sugarLabel === 'Zero Added Sugar'
                      ? '#059669'
                      : '#2563EB'
                  }
                />
                <View style={styles.sugarBannerCol}>
                  <Text
                    style={[
                      styles.sugarBannerTitle,
                      {
                        color:
                          selectedProduct.sugarLabel === 'Sugar-Free' ||
                            selectedProduct.sugarLabel === 'Zero Added Sugar'
                            ? '#065F46'
                            : '#1E40AF',
                      },
                    ]}
                  >
                    {selectedProduct.sugarLabel} Certified
                  </Text>
                  <Text style={styles.sugarBannerSubtitle}>
                    {selectedProduct.sugarLabel === 'Sugar-Free'
                      ? 'Zero grams of sugar • 100% diabetic and keto friendly'
                      : selectedProduct.sugarLabel === 'Zero Added Sugar'
                        ? 'No refined sugars added • Sweetened only by real fruit arils'
                        : selectedProduct.sugarLabel === 'Low-Sugar'
                          ? 'Reduced sugar formulation • Balanced calorie intake'
                          : 'Authentic classic recipe with certified quality'}
                  </Text>
                </View>
              </View>
            )}

            {/* Rating & Stock */}
            <View style={styles.statsRow}>
              <View style={styles.ratingBadge}>
                <Icon name="star" size={14} color="#F59E0B" />
                <Text style={styles.ratingValue}>{selectedProduct.rating}</Text>
                <Text style={styles.reviewCount}>
                  ({selectedProduct.reviewsCount} reviews)
                </Text>
              </View>

              <View style={[styles.stockBadge, !isEffectiveInStock && { backgroundColor: '#FEE2E2' }]}>
                <View style={[styles.greenDot, !isEffectiveInStock && { backgroundColor: '#DC2626' }]} />
                <Text style={[styles.stockText, !isEffectiveInStock && { color: '#991B1B' }]}>
                  {isEffectiveInStock ? `In Stock (${effectiveStockCount} left)` : 'Out of Stock'}
                </Text>
              </View>
            </View>

            {/* Pricing Section */}
            <View style={styles.priceRow}>
              <Text style={styles.price}>₹{displayPrice}</Text>
              {displayOriginalPrice && (
                <Text style={styles.originalPrice}>₹{displayOriginalPrice}</Text>
              )}
              {discountPercent > 0 && (
                <View style={styles.saveBadge}>
                  <Text style={styles.saveBadgeText}>{discountPercent}% OFF</Text>
                </View>
              )}
            </View>

            {/* Volume / Pack Size Selector (200 ml, 250 ml, 500 ml, 750 ml, 1 L, 2 L) */}
            {selectedProduct.volumeOptions && selectedProduct.volumeOptions.length > 0 && (
              <View style={styles.volumeContainer}>
                <View style={styles.volumeTitleRow}>
                  <Icon name="layers-outline" size={15} color="#4F46E5" />
                  <Text style={styles.volumeTitle}>Select Pack Size / Volume</Text>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.volumeList}
                >
                  {selectedProduct.volumeOptions.map((opt) => {
                    const isSelected = displayWeightOrSize === opt.size;
                    return (
                      <TouchableOpacity
                        key={opt.size}
                        style={[styles.volumeCard, isSelected && styles.volumeCardActive]}
                        onPress={() => setSelectedVolume(opt.size)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.volumeCardSize,
                            isSelected && styles.volumeCardSizeActive,
                          ]}
                        >
                          {opt.size}
                        </Text>
                        <Text
                          style={[
                            styles.volumeCardPrice,
                            isSelected && styles.volumeCardPriceActive,
                          ]}
                        >
                          ₹{opt.price}
                        </Text>
                        {opt.originalPrice && opt.originalPrice > opt.price && (
                          <Text style={styles.volumeCardOriginalPrice}>
                            ₹{opt.originalPrice}
                          </Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Generic Product Variants Selector (Shade, Size, Model, Color, Storage) */}
            {selectedProduct.variants && selectedProduct.variants.length > 0 && (
              <View style={styles.volumeContainer}>
                <View style={styles.volumeTitleRow}>
                  <Icon name="options-outline" size={15} color="#059669" />
                  <Text style={styles.volumeTitle}>
                    Select Option / Variant ({selectedProduct.variants.length} available)
                  </Text>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.volumeList}
                >
                  {selectedProduct.variants.map((v) => {
                    const isSelected = selectedVariant?.id === v.id;
                    return (
                      <TouchableOpacity
                        key={v.id}
                        style={[
                          styles.volumeCard,
                          isSelected && styles.variantCardActive,
                          !v.inStock && styles.variantCardDisabled,
                        ]}
                        onPress={() => setSelectedVariant(v)}
                        activeOpacity={0.8}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          {v.colorCode && (
                            <View
                              style={[
                                styles.variantColorDot,
                                { backgroundColor: v.colorCode },
                              ]}
                            />
                          )}
                          <Text
                            style={[
                              styles.volumeCardSize,
                              isSelected && styles.volumeCardSizeActive,
                            ]}
                          >
                            {v.name || v.size || v.shade || v.color || 'Option'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.volumeCardPrice,
                            isSelected && styles.volumeCardPriceActive,
                          ]}
                        >
                          ₹{v.price}
                        </Text>
                        {(v.stock ?? v.stockCount ?? 10) <= 5 && (v.stock ?? v.stockCount ?? 10) > 0 && (
                          <Text style={styles.variantLowStockText}>Only {v.stock ?? v.stockCount} left</Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Lifestyle & Key Category Specifications Card */}
            {(selectedProduct.brand ||
              selectedProduct.skinType ||
              selectedProduct.warranty ||
              selectedProduct.ageGroup ||
              selectedProduct.author ||
              selectedProduct.material ||
              selectedProduct.gender ||
              selectedProduct.storageCapacity) && (
                <View style={styles.lifestyleCard}>
                  <View style={styles.lifestyleHeader}>
                    <Icon name="ribbon-outline" size={16} color="#059669" />
                    <Text style={styles.lifestyleTitle}>Product Highlights & Specifications</Text>
                  </View>
                  <View style={styles.highlightPillsWrap}>
                    {selectedProduct.brand && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Brand:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.brand}</Text>
                      </View>
                    )}
                    {selectedProduct.warranty && (
                      <View style={[styles.highlightPill, styles.highlightPillGreen]}>
                        <Icon name="shield-checkmark" size={11} color="#059669" />
                        <Text style={styles.highlightPillVal}>{selectedProduct.warranty} Warranty</Text>
                      </View>
                    )}
                    {selectedProduct.skinType && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Skin Type:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.skinType}</Text>
                      </View>
                    )}
                    {selectedProduct.ageGroup && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Age Group:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.ageGroup}</Text>
                      </View>
                    )}
                    {selectedProduct.material && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Material:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.material}</Text>
                      </View>
                    )}
                    {selectedProduct.author && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Author:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.author}</Text>
                      </View>
                    )}
                    {selectedProduct.storageCapacity && (
                      <View style={styles.highlightPill}>
                        <Text style={styles.highlightPillLabel}>Capacity:</Text>
                        <Text style={styles.highlightPillVal}>{selectedProduct.storageCapacity}</Text>
                      </View>
                    )}
                  </View>
                </View>
              )}

            {/* Delivery Location & Pincode Checker */}
            <View style={styles.pincodeBox}>
              <View style={styles.pincodeHeader}>
                <Icon name="location-outline" size={16} color="#059669" />
                <Text style={styles.pincodeTitle}>Delivery Check & ETA</Text>
              </View>
              <View style={styles.pincodeRow}>
                <TextInput
                  style={styles.pincodeInput}
                  placeholder="Enter 6-digit Pincode"
                  placeholderTextColor="#9CA3AF"
                  keyboardType="numeric"
                  maxLength={6}
                  value={pincodeInput}
                  onChangeText={(t) => {
                    setPincodeInput(t);
                    if (pincodeCheckResult.checked) {
                      setPincodeCheckResult({ serviceable: false, message: '', checked: false });
                    }
                  }}
                />
                <TouchableOpacity
                  style={styles.pincodeCheckBtn}
                  onPress={handleCheckPincode}
                  activeOpacity={0.8}
                >
                  <Text style={styles.pincodeCheckBtnText}>Check</Text>
                </TouchableOpacity>
              </View>
              {pincodeCheckResult.checked && (
                <View
                  style={[
                    styles.pincodeResultBox,
                    pincodeCheckResult.serviceable
                      ? styles.pincodeResultSuccess
                      : styles.pincodeResultError,
                  ]}
                >
                  <Icon
                    name={pincodeCheckResult.serviceable ? 'checkmark-circle' : 'alert-circle'}
                    size={15}
                    color={pincodeCheckResult.serviceable ? '#059669' : '#DC2626'}
                  />
                  <Text
                    style={[
                      styles.pincodeResultText,
                      { color: pincodeCheckResult.serviceable ? '#065F46' : '#991B1B' },
                    ]}
                  >
                    {pincodeCheckResult.message}
                  </Text>
                </View>
              )}
            </View>

            {/* Product Overview / Description */}
            <Text style={styles.sectionHeading}>Product Overview</Text>
            <Text style={styles.descriptionText}>{selectedProduct.description}</Text>

            {/* Dynamic Attributes Table (Polymorphic Specifications) */}
            {selectedProduct.attributes && selectedProduct.attributes.length > 0 && (
              <View style={styles.specCard}>
                <View style={styles.specCardHeader}>
                  <Icon name="list-outline" size={16} color="#059669" />
                  <Text style={styles.specCardTitle}>Key Specifications</Text>
                </View>
                <View style={styles.nutritionTable}>
                  {selectedProduct.attributes.map((attr, idx) => (
                    <View key={idx} style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>{attr.name}</Text>
                      <Text style={styles.nutritionColVal}>{attr.value}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* Ingredients Section */}
            {selectedProduct.ingredients && (
              <View style={styles.specCard}>
                <View style={styles.specCardHeader}>
                  <Icon name="nutrition-outline" size={16} color="#059669" />
                  <Text style={styles.specCardTitle}>Ingredients</Text>
                </View>
                <Text style={styles.specCardText}>{selectedProduct.ingredients}</Text>
              </View>
            )}

            {/* Nutritional Facts Table */}
            {selectedProduct.nutritionInfo && (
              <View style={styles.specCard}>
                <View style={styles.specCardHeader}>
                  <Icon name="fitness-outline" size={16} color="#2563EB" />
                  <Text style={styles.specCardTitle}>
                    Nutritional Information{' '}
                    {selectedProduct.nutritionInfo.servingSize
                      ? `(${selectedProduct.nutritionInfo.servingSize})`
                      : ''}
                  </Text>
                </View>
                <View style={styles.nutritionTable}>
                  {selectedProduct.nutritionInfo.energy && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Energy</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.energy}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.carbohydrates && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Carbohydrates</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.carbohydrates}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.sugars && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Total Sugars</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.sugars}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.addedSugar && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Added Sugars</Text>
                      <Text
                        style={[
                          styles.nutritionColVal,
                          selectedProduct.nutritionInfo.addedSugar === '0 g' && {
                            color: '#059669',
                            fontWeight: '800',
                          },
                        ]}
                      >
                        {selectedProduct.nutritionInfo.addedSugar}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.protein && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Protein</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.protein}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.fat && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Total Fat</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.fat}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.sodium && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Sodium</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.sodium}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.potassium && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Potassium</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.potassium}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.calcium && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Calcium</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.calcium}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.vitaminC && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Vitamin C</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.vitaminC}
                      </Text>
                    </View>
                  )}
                  {selectedProduct.nutritionInfo.vitaminD && (
                    <View style={styles.nutritionRow}>
                      <Text style={styles.nutritionColKey}>Vitamin D</Text>
                      <Text style={styles.nutritionColVal}>
                        {selectedProduct.nutritionInfo.vitaminD}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            )}

            {/* Shelf Life, Expiry Date & Storage Instructions */}
            {(selectedProduct.expiryDate || selectedProduct.storageInstructions) && (
              <View style={styles.specCard}>
                <View style={styles.specCardHeader}>
                  <Icon name="time-outline" size={16} color="#D97706" />
                  <Text style={styles.specCardTitle}>
                    Expiry Date & Storage Instructions
                  </Text>
                </View>
                {selectedProduct.expiryDate && (
                  <View style={styles.specInfoRow}>
                    <Text style={styles.specInfoKey}>Expiry / Best Before:</Text>
                    <Text style={styles.specInfoVal}>{selectedProduct.expiryDate}</Text>
                  </View>
                )}
                {selectedProduct.shelfLife && (
                  <View style={styles.specInfoRow}>
                    <Text style={styles.specInfoKey}>Shelf Life:</Text>
                    <Text style={styles.specInfoVal}>{selectedProduct.shelfLife}</Text>
                  </View>
                )}
                {selectedProduct.storageInstructions && (
                  <View style={styles.storageBox}>
                    <Icon name="snow-outline" size={15} color="#0284C7" />
                    <Text style={styles.storageText}>
                      {selectedProduct.storageInstructions}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* Guarantees Box */}
            <View style={styles.guaranteeBox}>
              <View style={styles.guaranteeItem}>
                <Icon name="shield-checkmark" size={18} color="#10B981" />
                <Text style={styles.guaranteeLabel}>100% Quality & Hygiene Assured</Text>
              </View>
              <View style={styles.guaranteeItem}>
                <Icon name="snow" size={18} color="#06B6D4" />
                <Text style={styles.guaranteeLabel}>Chilled Cold Chain Delivery</Text>
              </View>
              <View style={styles.guaranteeItem}>
                <Icon name="refresh" size={18} color="#8B5CF6" />
                <Text style={styles.guaranteeLabel}>Instant Return at Doorstep</Text>
              </View>
            </View>

            {/* Phase 11A: Product Reviews & Ratings (Prepared & Honestly Gated — zero fake reviews) */}
            {(() => {
              const genuineReviews = [] as any[]; // Populated strictly from centralized verified backend once enabled
              const summary = summarizeProductReviews(genuineReviews);
              const sorted = sortProductReviews(genuineReviews, reviewSort);
              const eligibility = checkVerifiedPurchaseEligibility({
                productId: selectedProduct.id,
                orders: ordersList,
                existingReviews: genuineReviews,
              });

              return (
                <View style={styles.specCard}>
                  <View style={[styles.specCardHeader, { justifyContent: 'space-between' }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name="star" size={16} color="#F59E0B" />
                      <Text style={styles.specCardTitle}>Customer Reviews &amp; Ratings</Text>
                    </View>
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#0F172A' }}>
                      {summary.averageRating !== null ? `${summary.averageRating}/5` : 'No verified reviews yet'} ({summary.totalCount})
                    </Text>
                  </View>

                  {summary.distribution.map((row) => (
                    <View key={row.stars} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <Text style={{ fontSize: 10.5, fontWeight: '700', width: 26, color: '#475569' }}>{row.stars}★</Text>
                      <View style={{ flex: 1, height: 6, borderRadius: 999, backgroundColor: '#E2E8F0', overflow: 'hidden' }}>
                        <View style={{ width: `${row.percent}%` as any, height: '100%', backgroundColor: '#F59E0B' }} />
                      </View>
                      <Text style={{ fontSize: 10, color: '#64748B', width: 24, textAlign: 'right' }}>{row.count}</Text>
                    </View>
                  ))}

                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, marginBottom: 8 }}>
                    {(['recent', 'highest', 'lowest'] as ReviewSortOption[]).map((s) => (
                      <TouchableOpacity
                        key={s}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: 999,
                          backgroundColor: reviewSort === s ? '#0F172A' : '#F1F5F9',
                        }}
                        onPress={() => setReviewSort(s)}
                      >
                        <Text style={{ fontSize: 10.5, fontWeight: '700', color: reviewSort === s ? '#FFFFFF' : '#475569' }}>
                          {s === 'recent' ? 'Recent' : s === 'highest' ? 'Highest' : 'Lowest'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={{ backgroundColor: '#F8FAFC', borderRadius: 10, padding: 10, gap: 4 }}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#0F172A' }}>
                      {eligibility.eligible
                        ? '✓ Verified Purchase Eligible'
                        : 'Verified Purchase Policy Active'}
                    </Text>
                    <Text style={{ fontSize: 11, color: '#475569', lineHeight: 16 }}>
                      {PRODUCT_REVIEWS_BACKEND_ACTIVE
                        ? eligibility.reason
                        : `${eligibility.reason} Shared customer review submission, duplicate checks, and Admin moderation stay inactive until centralized ProductReview PostgreSQL APIs are enabled. QuickMart never shows fake reviews or exposes customer phone/email details.`}
                    </Text>
                    {sorted.length === 0 && (
                      <Text style={{ fontSize: 10.5, color: '#64748B', marginTop: 2 }}>
                        0 moderated reviews loaded.
                      </Text>
                    )}
                  </View>
                </View>
              );
            })()}
          </ScrollView>

          {/* Bottom Fixed Action Bar */}
          <View style={styles.bottomBar}>
            <View style={styles.bottomPriceCol}>
              <Text style={styles.bottomPriceLabel}>
                Total ({displayWeightOrSize})
              </Text>
              <Text style={styles.bottomPriceValue}>
                ₹{displayPrice * Math.max(1, quantity)}
              </Text>
            </View>

            {(() => {
              const variantStock = selectedVariant
                ? selectedVariant.stock ?? selectedVariant.stockCount ?? selectedProduct.stockCount
                : selectedProduct.stockCount;
              const isAvailable = Boolean(
                selectedProduct.inStock &&
                  (selectedVariant
                    ? selectedVariant.inStock !== false && (variantStock ?? 0) > 0
                    : (selectedProduct.stockCount ?? 0) > 0)
              );

              if (!isAvailable) {
                return (
                  <TouchableOpacity
                    style={[styles.addCartBtn, { backgroundColor: '#D97706' }]}
                    onPress={async () => {
                      const cid = currentUser?.uid || String(currentUser?.id || 'guest');
                      const variantId = selectedVariant
                        ? selectedVariant.id || selectedVariant.sku || selectedVariant.name || displayWeightOrSize
                        : undefined;
                      await upsertProductAlertDB(cid, {
                        productId: selectedProduct.id,
                        productName: selectedProduct.name,
                        variantId,
                        variantLabel: selectedVariant ? displayWeightOrSize : undefined,
                        type: 'back_in_stock',
                        status: 'active',
                        lastKnownInStock: false,
                        lastKnownPrice: displayPrice,
                        notifiedEventKey: null,
                      });
                      showToast(`Notify Me saved for ${selectedProduct.name} in My Alerts`);
                    }}
                    activeOpacity={0.85}
                  >
                    <Icon name="notifications-outline" size={17} color="#FFF" />
                    <Text style={styles.addCartBtnText}>Notify Me</Text>
                  </TouchableOpacity>
                );
              }

              return (
                <QuantityControl
                  product={selectedProduct}
                  variant={effectiveVariant}
                  size="lg"
                  showLabel
                />
              );
            })()}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    maxHeight: '92%',
    paddingBottom: Platform.OS === 'ios' ? 30 : 16,
  },
  headerBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  favBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollBody: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  imageBox: {
    width: '100%',
    height: 240,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    position: 'relative',
    marginBottom: 14,
  },
  mainImage: {
    width: '100%',
    height: '100%',
  },
  deliveryBadge: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  deliveryBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  tagPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  tagPillText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
  },
  categorySub: {
    fontSize: 11,
    fontWeight: '800',
    color: '#10B981',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  brandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    gap: 4,
  },
  brandBadgeText: {
    color: '#4F46E5',
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  flavourBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  flavourBadgeText: {
    color: '#92400E',
    fontSize: 11,
    fontWeight: '700',
  },
  dietaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  dietBadgeVeg: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  greenDietDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#059669',
  },
  dietBadgeVegText: {
    color: '#065F46',
    fontSize: 11,
    fontWeight: '700',
  },
  dietBadgeNonVeg: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  redDietDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#991B1B',
  },
  dietBadgeNonVegText: {
    color: '#991B1B',
    fontSize: 11,
    fontWeight: '700',
  },
  freshnessBadgeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 8,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  freshnessBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
    flex: 1,
  },
  meatCutCard: {
    backgroundColor: '#FFF1F2',
    padding: 10,
    borderRadius: 8,
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#FFE4E6',
  },
  meatCutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  meatCutTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#991B1B',
  },
  meatCutText: {
    fontSize: 12,
    color: '#4B5563',
    fontWeight: '500',
  },
  meatTempText: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: '600',
    marginTop: 3,
  },
  dietBadgeVegan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  dietBadgeVeganText: {
    color: '#166534',
    fontSize: 11,
    fontWeight: '700',
  },
  dietBadgeJain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  dietBadgeJainText: {
    color: '#92400E',
    fontSize: 11,
    fontWeight: '700',
  },
  title: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
    lineHeight: 26,
    marginBottom: 4,
  },
  weight: {
    fontSize: 13,
    color: '#6B7280',
    fontWeight: '700',
    marginBottom: 10,
  },
  sugarBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 12,
    gap: 10,
    marginBottom: 14,
  },
  sugarBannerGreen: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  sugarBannerBlue: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  sugarBannerCol: {
    flex: 1,
  },
  sugarBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  sugarBannerSubtitle: {
    fontSize: 11,
    color: '#4B5563',
    marginTop: 1,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingValue: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1F2937',
  },
  reviewCount: {
    fontSize: 12,
    color: '#6B7280',
  },
  stockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  greenDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  stockText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 14,
  },
  price: {
    fontSize: 24,
    fontWeight: '900',
    color: '#111827',
  },
  originalPrice: {
    fontSize: 15,
    color: '#9CA3AF',
    textDecorationLine: 'line-through',
  },
  saveBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  saveBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  volumeContainer: {
    marginBottom: 16,
  },
  volumeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  volumeTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1F2937',
  },
  volumeList: {
    gap: 8,
  },
  volumeCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    minWidth: 80,
  },
  volumeCardActive: {
    backgroundColor: '#EEF2FF',
    borderColor: '#4F46E5',
  },
  volumeCardSize: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 2,
  },
  volumeCardSizeActive: {
    color: '#4F46E5',
    fontWeight: '800',
  },
  volumeCardPrice: {
    fontSize: 13,
    fontWeight: '900',
    color: '#0F172A',
  },
  volumeCardPriceActive: {
    color: '#4F46E5',
  },
  volumeCardOriginalPrice: {
    fontSize: 10,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  sectionHeading: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 4,
  },
  descriptionText: {
    fontSize: 13,
    color: '#4B5563',
    lineHeight: 19,
    marginBottom: 14,
  },
  specCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  specCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  specCardTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1E293B',
  },
  specCardText: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 18,
  },
  nutritionTable: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  nutritionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4.5,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  nutritionColKey: {
    fontSize: 11.5,
    color: '#64748B',
    fontWeight: '600',
  },
  nutritionColVal: {
    fontSize: 11.5,
    color: '#0F172A',
    fontWeight: '700',
  },
  specInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  specInfoKey: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  specInfoVal: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '700',
    flex: 1,
    textAlign: 'right',
  },
  storageBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F0F9FF',
    padding: 8,
    borderRadius: 8,
    gap: 6,
    marginTop: 6,
  },
  storageText: {
    fontSize: 11.5,
    color: '#0369A1',
    lineHeight: 16,
    flex: 1,
  },
  guaranteeBox: {
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    marginBottom: 10,
  },
  guaranteeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  guaranteeLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#374151',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  bottomPriceCol: {},
  bottomPriceLabel: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  bottomPriceValue: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
  },
  addCartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10B981',
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 12,
    gap: 6,
  },
  addCartBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  counterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10B981',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 12,
  },
  counterBtn: {
    padding: 4,
  },
  counterQty: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    minWidth: 20,
    textAlign: 'center',
  },
  variantCardActive: {
    borderColor: '#059669',
    backgroundColor: '#ECFDF5',
  },
  variantCardDisabled: {
    opacity: 0.5,
  },
  variantColorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  variantLowStockText: {
    fontSize: 10,
    color: '#DC2626',
    fontWeight: '700',
    marginTop: 2,
  },
  lifestyleCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  lifestyleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  lifestyleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  highlightPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  highlightPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  highlightPillGreen: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  highlightPillLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },
  highlightPillVal: {
    fontSize: 11,
    color: '#0F172A',
    fontWeight: '700',
  },
  pincodeBox: {
    backgroundColor: '#F0FDF4',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  pincodeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  pincodeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  pincodeRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  pincodeInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 8 : 6,
    fontSize: 13,
    color: '#1F2937',
  },
  pincodeCheckBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  pincodeCheckBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  pincodeResultBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
  },
  pincodeResultSuccess: {
    backgroundColor: '#DCFCE7',
  },
  pincodeResultError: {
    backgroundColor: '#FEE2E2',
  },
  pincodeResultText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
});
