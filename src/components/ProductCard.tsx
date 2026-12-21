import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  Animated,
} from 'react-native';
import { Icon } from './Icon';
import { QuantityControl } from './QuantityControl';
import { Product } from '../types';
import { useApp } from '../context/AppContext';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { resolveProductImageSource, DEFAULT_FALLBACK_IMAGE } from '../utils/imageRegistry';

const FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=600&auto=format&fit=crop&q=80';

interface ProductCardProps {
  product: Product;
  customWidth?: number;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  customWidth,
}) => {
  const {
    toggleWishlist,
    isInWishlist,
    setSelectedProduct,
  } = useApp();

  const { productCardWidth } = useResponsiveLayout();
  const cardWidth = customWidth || productCardWidth;

  const isFavorite = isInWishlist(product.id);
  const [imgError, setImgError] = useState(false);
  const heartScale = useRef(new Animated.Value(1)).current;

  const isInStock = product.inStock !== false && (product.stockCount ?? 0) > 0;
  const discountPercent =
    product.originalPrice && product.originalPrice > product.price
      ? Math.round(
          ((product.originalPrice - product.price) / product.originalPrice) * 100
        )
      : 0;

  const pulseAnim = (anim: Animated.Value) => {
    Animated.sequence([
      Animated.spring(anim, { toValue: 1.14, useNativeDriver: true, speed: 40, bounciness: 10 }),
      Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 30 }),
    ]).start();
  };

  return (
    <TouchableOpacity
      style={[styles.card, { width: cardWidth }]}
      onPress={() => setSelectedProduct(product)}
      activeOpacity={0.92}
    >
      {/* Top Image Container */}
      <View style={styles.imageContainer}>
        <Image
          source={imgError ? { uri: DEFAULT_FALLBACK_IMAGE } : resolveProductImageSource(product.image)}
          style={[styles.image, !isInStock && { opacity: 0.55 }]}
          resizeMode="cover"
          onError={() => setImgError(true)}
        />

        {/* Delivery Time Badge */}
        <View style={styles.deliveryBadge}>
          <Icon name="flash" size={10} color="#065F46" />
          <Text style={styles.deliveryBadgeText}>
            {product.deliveryTimeMins || 10}m
          </Text>
        </View>

        {/* Discount Badge */}
        {discountPercent > 0 && (
          <View style={styles.discountBadge}>
            <Text style={styles.discountText}>{discountPercent}% OFF</Text>
          </View>
        )}

        {/* Wishlist Button */}
        <Animated.View style={[styles.wishlistWrap, { transform: [{ scale: heartScale }] }]}>
          <TouchableOpacity
            style={styles.wishlistBtn}
            onPress={(e) => {
              e.stopPropagation?.();
              pulseAnim(heartScale);
              toggleWishlist(product.id);
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon
              name={isFavorite ? 'heart' : 'heart-outline'}
              size={15}
              color={isFavorite ? '#EF4444' : '#64748B'}
            />
          </TouchableOpacity>
        </Animated.View>
      </View>

      {/* Product Details */}
      <View style={styles.detailsContainer}>
        <View>
          {/* Product Name — uniform 2-line height across cards */}
          <Text style={styles.productName} numberOfLines={2}>
            {product.name}
          </Text>

          {/* Compact Weight + Rating + Stock Row */}
          <View style={styles.specRow}>
            <Text style={styles.weightText} numberOfLines={1}>
              {product.weightOrSize || product.unit || '1 pack'}
            </Text>
            {typeof product.rating === 'number' && product.rating > 0 ? (
              <View style={styles.ratingBadge}>
                <Icon name="star" size={9.5} color="#F59E0B" />
                <Text style={styles.ratingBadgeText}>{product.rating.toFixed(1)}</Text>
              </View>
            ) : (
              <View style={styles.stockIndicator}>
                <View
                  style={[
                    styles.stockDot,
                    { backgroundColor: isInStock ? '#059669' : '#DC2626' },
                  ]}
                />
                <Text
                  style={[
                    styles.stockIndicatorText,
                    { color: isInStock ? '#059669' : '#DC2626' },
                  ]}
                >
                  {isInStock ? 'In Stock' : 'Out'}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Price & Green Add / Live Qty Stepper Row */}
        <View style={styles.bottomRow}>
          <View style={styles.priceContainer}>
            <Text style={styles.price}>₹{product.price}</Text>
            {product.originalPrice && product.originalPrice > product.price && (
              <Text style={styles.originalPrice}>
                ₹{product.originalPrice}
              </Text>
            )}
          </View>

          <QuantityControl product={product} size="sm" />
        </View>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    marginBottom: 4,
  },
  imageContainer: {
    height: 126,
    width: '100%',
    backgroundColor: '#F8FAFC',
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  deliveryBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    backgroundColor: 'rgba(236, 253, 245, 0.95)',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 6,
    gap: 2,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  deliveryBadgeText: {
    color: '#065F46',
    fontSize: 10,
    fontWeight: '800',
  },
  discountBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  discountText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  wishlistWrap: {
    position: 'absolute',
    top: 6,
    right: 6,
  },
  wishlistBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  detailsContainer: {
    padding: 10,
    flex: 1,
    justifyContent: 'space-between',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  subcategoryText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94A3B8',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    flex: 1,
  },
  storagePill: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  chilledPill: {
    backgroundColor: '#E0F2FE',
  },
  frozenPill: {
    backgroundColor: '#EFF6FF',
  },
  storagePillText: {
    fontSize: 8,
    fontWeight: '700',
    color: '#0284C7',
  },
  vegBox: {
    width: 12,
    height: 12,
    borderWidth: 1.5,
    borderRadius: 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  vegDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  productName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    lineHeight: 17,
    minHeight: 34,
    marginBottom: 4,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  ratingBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#B45309',
  },
  brandDescText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#64748B',
    marginBottom: 6,
  },
  stockIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stockDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stockIndicatorText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  weightText: {
    flex: 1,
    minWidth: 0,
    marginRight: 4,
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginBottom: 0,
  },
  variantBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    marginLeft: 4,
    marginBottom: 4,
  },
  variantBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  warrantyBadge: {
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    marginLeft: 4,
    marginBottom: 4,
  },
  warrantyBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#047857',
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginBottom: 8,
  },
  ratingText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E293B',
  },
  reviewsText: {
    fontSize: 10,
    color: '#94A3B8',
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  priceContainer: {
    flex: 1,
  },
  price: {
    fontSize: 15,
    fontWeight: '900',
    color: '#0F172A',
  },
  originalPrice: {
    fontSize: 10.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.2,
    borderColor: '#059669',
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 9,
  },
  addButtonDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  addButtonText: {
    color: '#059669',
    fontWeight: '900',
    fontSize: 11.5,
    letterSpacing: 0.4,
  },
  qtyCounter: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingHorizontal: 5,
    paddingVertical: 3,
    gap: 6,
  },
  qtyBtn: {
    padding: 3,
  },
  qtyText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
    minWidth: 16,
    textAlign: 'center',
  },
  brandText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#6366F1',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 2,
  },
  specRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginBottom: 4,
  },
  sugarBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  sugarBadgeGreen: {
    backgroundColor: '#ECFDF5',
  },
  sugarBadgeBlue: {
    backgroundColor: '#EFF6FF',
  },
  sugarBadgeText: {
    fontSize: 8.5,
    fontWeight: '700',
  },
  sugarBadgeTextGreen: {
    color: '#059669',
  },
  sugarBadgeTextBlue: {
    color: '#2563EB',
  },
  sampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 4,
    flexWrap: 'wrap',
  },
  sampleBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 0.5,
    borderColor: '#F59E0B',
  },
  sampleBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#B45309',
  },
  sampleStockBadge: {
    backgroundColor: '#F3E8FF',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 0.5,
    borderColor: '#A855F7',
  },
  sampleStockText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#7E22CE',
  },
});
