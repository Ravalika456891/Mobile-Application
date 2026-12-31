import React, { ComponentRef, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { CategoryId } from '../types';

interface PromoBanner {
  id: string;
  title: string;
  subtitle: string;
  stockBadge: string;
  ctaLabel: string;
  category: CategoryId;
  bgColor: string;
  accentColor: string;
  pillTextColor: string;
  image: string;
}

const BANNERS: PromoBanner[] = [
  {
    id: 'b1',
    title: 'Fresh Vegetables & Fruits',
    subtitle: 'Farm-picked daily produce delivered crisp in 10 mins',
    stockBadge: 'FRESH HARVEST • 10-MIN',
    ctaLabel: 'Shop Produce',
    category: 'fruits-vegetables',
    bgColor: '#065F46',
    accentColor: '#10B981',
    pillTextColor: '#065F46',
    image:
      'https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=500&auto=format&fit=crop&q=80',
  },
  {
    id: 'b2',
    title: 'Pure Chilled Dairy & Eggs',
    subtitle: 'Cold-chain milk, soft paneer, curd & farm brown eggs',
    stockBadge: 'COLD CHAIN VERIFIED',
    ctaLabel: 'Explore Dairy',
    category: 'dairy-bread-eggs',
    bgColor: '#0F766E',
    accentColor: '#2DD4BF',
    pillTextColor: '#0F766E',
    image:
      'https://images.unsplash.com/photo-1550583724-b2692b85b150?w=500&auto=format&fit=crop&q=80',
  },
  {
    id: 'b3',
    title: 'Atta, Rice & Pantry Staples',
    subtitle: 'Aged basmati rice, whole-wheat chakki atta & pure dals',
    stockBadge: 'DAILY KITCHEN ESSENTIALS',
    ctaLabel: 'Stock Pantry',
    category: 'atta-rice-dal-grains',
    bgColor: '#1E3A8A',
    accentColor: '#60A5FA',
    pillTextColor: '#1E3A8A',
    image:
      'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=500&auto=format&fit=crop&q=80',
  },
  {
    id: 'b4',
    title: 'Crunch Time: Snacks & Drinks',
    subtitle: 'Chips, namkeen, chocolates & chilled beverages ready to go',
    stockBadge: 'INSTANT CRAVINGS',
    ctaLabel: 'Order Snacks',
    category: 'snacks',
    bgColor: '#9D174D',
    accentColor: '#F472B6',
    pillTextColor: '#9D174D',
    image:
      'https://images.unsplash.com/photo-1566478989037-eec170784d0b?w=500&auto=format&fit=crop&q=80',
  },
];

interface BannerCarouselProps {
  containerWidth?: number;
}

export const BannerCarousel: React.FC<BannerCarouselProps> = ({ containerWidth }) => {
  const { bannerWidth, isWideNav } = useResponsiveLayout();
  const slideWidth = containerWidth && containerWidth >= 260 ? containerWidth : bannerWidth;
  const { setSelectedCategory, setActiveTab } = useApp();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  // Smooth automatic rotation synced with measured slideWidth
  useEffect(() => {
    const timer = setInterval(() => {
      setActiveIndex((prev) => {
        const next = (prev + 1) % BANNERS.length;
        scrollRef.current?.scrollTo({ x: next * slideWidth, animated: true });
        return next;
      });
    }, 4500);
    return () => clearInterval(timer);
  }, [slideWidth]);

  const handleMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / slideWidth);
    if (idx >= 0 && idx < BANNERS.length) {
      setActiveIndex(idx);
    }
  };

  const handleJumpToSlide = (idx: number) => {
    setActiveIndex(idx);
    scrollRef.current?.scrollTo({ x: idx * slideWidth, animated: true });
  };

  const handleBannerPress = (banner: PromoBanner) => {
    if (banner.category === 'personal-care') {
      setActiveTab('personal-care');
      return;
    }
    setSelectedCategory(banner.category);
  };

  const imageSize = isWideNav ? 128 : 104;

  return (
    <View style={styles.container}>
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleMomentumEnd}
        style={{ width: slideWidth, alignSelf: 'center' }}
        contentContainerStyle={{ alignItems: 'stretch' }}
      >
        {BANNERS.map((banner) => (
          <TouchableOpacity
            key={banner.id}
            style={[
              styles.bannerCard,
              {
                width: slideWidth,
                backgroundColor: banner.bgColor,
                minHeight: isWideNav ? 168 : 148,
              },
            ]}
            onPress={() => handleBannerPress(banner)}
            activeOpacity={0.92}
          >
            {/* Subtle layered decorative backdrop circles */}
            <View
              pointerEvents="none"
              style={[
                styles.decorCircleLarge,
                { backgroundColor: banner.accentColor },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.decorCircleSmall,
                { backgroundColor: banner.accentColor },
              ]}
            />

            <View style={styles.contentCol}>
              <View style={styles.discountPill}>
                <View style={[styles.stockDot, { backgroundColor: banner.accentColor }]} />
                <Text style={styles.discountPillText} numberOfLines={1}>
                  {banner.stockBadge}
                </Text>
              </View>
              <Text
                style={[styles.title, isWideNav && { fontSize: 22, lineHeight: 27 }]}
                numberOfLines={2}
              >
                {banner.title}
              </Text>
              <Text
                style={[styles.subtitle, isWideNav && { fontSize: 13.5, lineHeight: 19 }]}
                numberOfLines={2}
              >
                {banner.subtitle}
              </Text>
              <View style={styles.ctaBtn}>
                <Text style={[styles.ctaText, { color: banner.pillTextColor }]}>
                  {banner.ctaLabel}
                </Text>
                <Icon name="arrow-forward" size={12} color={banner.pillTextColor} />
              </View>
            </View>

            <View style={[styles.imageFrame, { width: imageSize, height: imageSize }]}>
              <Image source={{ uri: banner.image }} style={styles.image} />
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Tappable Pagination Indicators */}
      <View style={styles.dotsRow}>
        {BANNERS.map((b, i) => (
          <TouchableOpacity
            key={b.id}
            onPress={() => handleJumpToSlide(i)}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            accessibilityLabel={`View banner ${i + 1}`}
          >
            <View style={[styles.dot, i === activeIndex && styles.dotActive]} />
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: 4,
    marginBottom: 4,
  },
  bannerCard: {
    borderRadius: 18,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    overflow: 'hidden',
    position: 'relative',
  },
  decorCircleLarge: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    right: -25,
    top: -35,
    opacity: 0.22,
  },
  decorCircleSmall: {
    position: 'absolute',
    width: 84,
    height: 84,
    borderRadius: 42,
    left: '38%',
    bottom: -36,
    opacity: 0.14,
  },
  contentCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: 14,
  },
  discountPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    marginBottom: 7,
  },
  stockDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  discountPillText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 17.5,
    fontWeight: '900',
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 12,
    marginTop: 4,
    lineHeight: 16,
  },
  ctaBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginTop: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  ctaText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  imageFrame: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'rgba(255,255,255,0.15)',
    flexShrink: 0,
  },
  image: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#CBD5E1',
  },
  dotActive: {
    width: 20,
    backgroundColor: '#059669',
  },
});
