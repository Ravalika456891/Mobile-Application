import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { PUBLIC_POLICIES, PolicySlug } from '../data/policies';

interface WebFooterProps {
  onOpenPolicy: (slug: PolicySlug) => void;
}

/**
 * Compact website footer displayed on Tablet/Desktop Web (>= 768px) so narrow mobile
 * viewports keep full content height above the bottom tab bar (all 8 policy links remain
 * accessible under Account/Profile -> Legal & Policies on mobile).
 */
export const WebFooter: React.FC<WebFooterProps> = ({ onOpenPolicy }) => {
  const { width } = useWindowDimensions();
  if (Platform.OS !== 'web' || width < 768) return null;

  return (
    <View style={styles.footer}>
      <View style={styles.inner}>
        <Text style={styles.brand}>QuickMart • Business Policies &amp; Customer Care</Text>
        <View style={styles.linksWrap}>
          {PUBLIC_POLICIES.map((p) => (
            <TouchableOpacity
              key={p.slug}
              onPress={() => onOpenPolicy(p.slug)}
              style={styles.linkBtn}
              activeOpacity={0.7}
            >
              <Text style={styles.linkText}>{p.shortTitle}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  footer: {
    backgroundColor: '#F3F4F6',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  inner: {
    maxWidth: 1100,
    width: '100%',
    alignSelf: 'center',
    gap: 6,
  },
  brand: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#065F46',
    textAlign: 'center',
  },
  linksWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
  },
  linkBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  linkText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#374151',
    textDecorationLine: 'underline',
  },
});
