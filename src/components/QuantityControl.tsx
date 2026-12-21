import React, { useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { Icon } from './Icon';
import { Product, ProductVariant } from '../types';
import { useApp } from '../context/AppContext';

export interface QuantityControlProps {
  product: Product;
  variant?: ProductVariant;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Unified Add-to-Cart & Minus | Qty | Plus stepper control used across all
 * QuickMart customer screens. Reads authoritative state from AppContext,
 * maintains fixed dimensions per size to eliminate layout shifts, enforces
 * stock caps consistently, and prevents event bubbling to parent cards.
 */
export const QuantityControl: React.FC<QuantityControlProps> = ({
  product,
  variant,
  size = 'sm',
  showLabel = false,
  style,
}) => {
  const {
    products,
    addToCart,
    removeFromCart,
    getItemQuantity,
    getItemVariantQuantity,
    showToast,
  } = useApp();

  const scaleAnim = useRef(new Animated.Value(1)).current;

  const liveProd = products.find((p) => p.id === product.id) || product;
  const maxStock = variant
    ? Math.max(0, variant.stock ?? variant.stockCount ?? liveProd.stockCount ?? 0)
    : Math.max(0, liveProd.stockCount ?? 0);
  const isInStock = liveProd.inStock !== false && maxStock > 0;

  const quantity = variant
    ? getItemVariantQuantity(liveProd.id, variant.id)
    : getItemQuantity(liveProd.id);

  const atLimit = quantity >= Math.min(maxStock, 99);

  const pulse = () => {
    Animated.sequence([
      Animated.spring(scaleAnim, {
        toValue: 1.09,
        useNativeDriver: true,
        speed: 42,
        bounciness: 8,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        useNativeDriver: true,
        speed: 32,
      }),
    ]).start();
  };

  const handleAdd = (e: any) => {
    e?.stopPropagation?.();
    if (!isInStock) {
      showToast(`"${liveProd.name}" is currently out of stock`);
      return;
    }
    if (atLimit) {
      showToast(`Only ${maxStock} unit(s) of ${liveProd.name} available in stock`);
      return;
    }
    pulse();
    addToCart(liveProd, variant);
  };

  const handleDecrement = (e: any) => {
    e?.stopPropagation?.();
    pulse();
    removeFromCart(liveProd.id, variant?.id);
  };

  const sizeDimStyle =
    size === 'lg' ? styles.wrapLg : size === 'md' ? styles.wrapMd : styles.wrapSm;

  if (quantity <= 0) {
    return (
      <Animated.View style={[sizeDimStyle, { transform: [{ scale: scaleAnim }] }, style]}>
        <TouchableOpacity
          style={[
            styles.addButton,
            size === 'lg' && styles.addButtonLg,
            !isInStock && styles.addButtonDisabled,
          ]}
          onPress={handleAdd}
          disabled={!isInStock}
          activeOpacity={0.82}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          accessibilityRole="button"
          accessibilityLabel={
            isInStock ? `Add ${liveProd.name} to cart` : `${liveProd.name} out of stock`
          }
        >
          {showLabel && size === 'lg' && (
            <Icon name="cart" size={16} color={isInStock ? '#059669' : '#94A3B8'} />
          )}
          <Text
            style={[
              styles.addText,
              size === 'lg' && styles.addTextLg,
              !isInStock && styles.addTextDisabled,
            ]}
            numberOfLines={1}
          >
            {!isInStock ? (size === 'lg' ? 'Out of Stock' : 'Out') : showLabel ? 'Add To Cart' : 'ADD +'}
          </Text>
        </TouchableOpacity>
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[sizeDimStyle, { transform: [{ scale: scaleAnim }] }, style]}>
      <View style={[styles.stepper, size === 'lg' && styles.stepperLg]}>
        <TouchableOpacity
          style={[styles.stepBtn, size === 'lg' && styles.stepBtnLg]}
          onPress={handleDecrement}
          activeOpacity={0.75}
          hitSlop={{ top: 8, bottom: 8, left: 6, right: 4 }}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${liveProd.name} quantity`}
        >
          <Icon name="remove" size={size === 'lg' ? 18 : 14} color="#FFFFFF" />
        </TouchableOpacity>

        <Text
          style={[styles.qtyText, size === 'lg' && styles.qtyTextLg]}
          accessibilityLabel={`Quantity ${quantity}`}
        >
          {quantity}
        </Text>

        <TouchableOpacity
          style={[
            styles.stepBtn,
            size === 'lg' && styles.stepBtnLg,
            (!isInStock || atLimit) && styles.stepBtnDisabled,
          ]}
          onPress={handleAdd}
          activeOpacity={0.75}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${liveProd.name} quantity`}
        >
          <Icon name="add" size={size === 'lg' ? 18 : 14} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrapSm: {
    width: 84,
    height: 32,
  },
  wrapMd: {
    width: 96,
    height: 34,
  },
  wrapLg: {
    flex: 1,
    height: 46,
    minWidth: 132,
  },
  addButton: {
    flex: 1,
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.3,
    borderColor: '#059669',
    borderRadius: 9,
    paddingHorizontal: 6,
    gap: 5,
  },
  addButtonLg: {
    borderRadius: 12,
    borderWidth: 1.5,
  },
  addButtonDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  addText: {
    color: '#059669',
    fontWeight: '900',
    fontSize: 11.5,
    letterSpacing: 0.3,
  },
  addTextLg: {
    fontSize: 14,
  },
  addTextDisabled: {
    color: '#94A3B8',
  },
  stepper: {
    flex: 1,
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingHorizontal: 4,
  },
  stepperLg: {
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  stepBtn: {
    width: 26,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnLg: {
    width: 38,
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  qtyText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 12.5,
    minWidth: 20,
    textAlign: 'center',
  },
  qtyTextLg: {
    fontSize: 15,
    minWidth: 28,
  },
});
