import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import {
  PUBLIC_POLICIES,
  PolicyDocument,
  PolicySlug,
  getPolicyBySlug,
} from '../data/policies';

interface PoliciesScreenProps {
  activeSlug?: PolicySlug;
  onSelectPolicy?: (slug: PolicySlug) => void;
}

export const PoliciesScreen: React.FC<PoliciesScreenProps> = ({
  activeSlug = 'privacy-policy',
  onSelectPolicy,
}) => {
  const { setActiveTab, setSupportInitialTab } = useApp();
  const policy: PolicyDocument = getPolicyBySlug(activeSlug);

  const handleSelect = (slug: PolicySlug) => {
    if (onSelectPolicy) {
      onSelectPolicy(slug);
    }
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const target = PUBLIC_POLICIES.find((p) => p.slug === slug);
      if (target) {
        window.history.pushState(null, '', target.webPath);
        document.title = `${target.shortTitle} — QuickMart`;
      }
    }
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => setActiveTab('profile')}
          accessibilityLabel="Go back"
        >
          <Icon name="arrow-back" size={20} color="#111827" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>QuickMart Policies &amp; Legal</Text>
          <Text style={styles.headerSub}>Publicly accessible • No login required</Text>
        </View>
      </View>

      {/* Policy Navigation Pills */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillsRow}
        style={styles.pillsScroll}
      >
        {PUBLIC_POLICIES.map((item) => {
          const isActive = item.slug === policy.slug;
          return (
            <TouchableOpacity
              key={item.slug}
              style={[styles.pill, isActive && styles.pillActive]}
              onPress={() => handleSelect(item.slug)}
              activeOpacity={0.8}
            >
              <Text style={[styles.pillText, isActive && styles.pillTextActive]}>
                {item.shortTitle}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Policy Body */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Draft Confirmation Banner */}
        <View style={styles.draftBanner}>
          <Icon name="information-circle-outline" size={18} color="#92400E" />
          <Text style={styles.draftBannerText}>
            Draft pending business-owner confirmation of contact details, service areas, fees,
            return windows, and refund timelines prior to live publication.
          </Text>
        </View>

        <View style={styles.docCard}>
          <View style={styles.metaRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{policy.statusLabel}</Text>
            </View>
            <Text style={styles.urlHint}>{policy.webPath}</Text>
          </View>

          <Text style={styles.docTitle}>{policy.title}</Text>
          <Text style={styles.docSubtitle}>{policy.subtitle}</Text>
          <Text style={styles.summaryBox}>{policy.summary}</Text>

          {policy.sections.map((section, idx) => (
            <View key={idx} style={styles.sectionBlock}>
              <Text style={styles.sectionHeading}>{section.heading}</Text>
              {section.body.map((paragraph, pIdx) => (
                <Text key={pIdx} style={styles.bodyText}>
                  {paragraph}
                </Text>
              ))}
              {section.bullets && section.bullets.length > 0 && (
                <View style={styles.bulletList}>
                  {section.bullets.map((bullet, bIdx) => (
                    <View key={bIdx} style={styles.bulletRow}>
                      <Text style={styles.bulletDot}>•</Text>
                      <Text style={styles.bulletText}>{bullet}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>

        {/* Quick Links & Support CTA */}
        <View style={styles.supportCard}>
          <Text style={styles.supportTitle}>Need help with an order or policy question?</Text>
          <Text style={styles.supportSub}>
            Contact QuickMart Help &amp; Support inside the app or review the Grievance Redressal
            Policy for escalations.
          </Text>
          <View style={styles.supportBtnRow}>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                setSupportInitialTab('chat');
                setActiveTab('support-assistant');
              }}
            >
              <Icon name="headset-outline" size={16} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Open Help &amp; Support</Text>
            </TouchableOpacity>
            {policy.slug !== 'grievance-redressal' && (
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => handleSelect('grievance-redressal')}
              >
                <Text style={styles.secondaryBtnText}>Grievance Officer</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <Text style={styles.paymentNote}>
          Payment Policy is prepared separately and held pending Razorpay merchant onboarding.
        </Text>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 10,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#111827',
  },
  headerSub: {
    fontSize: 11.5,
    color: '#6B7280',
  },
  pillsScroll: {
    maxHeight: 52,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  pillsRow: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 8,
    alignItems: 'center',
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  pillActive: {
    backgroundColor: '#059669',
    borderColor: '#059669',
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  pillTextActive: {
    color: '#FFFFFF',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 36,
    maxWidth: 860,
    width: '100%',
    alignSelf: 'center',
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  draftBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#92400E',
    fontWeight: '600',
  },
  docCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 14,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  badge: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#065F46',
  },
  urlHint: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
  },
  docTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 4,
  },
  docSubtitle: {
    fontSize: 13.5,
    color: '#4B5563',
    lineHeight: 19,
    marginBottom: 12,
  },
  summaryBox: {
    fontSize: 12.5,
    color: '#065F46',
    backgroundColor: '#F0FDF4',
    borderLeftWidth: 3,
    borderLeftColor: '#059669',
    padding: 10,
    borderRadius: 6,
    lineHeight: 18,
    marginBottom: 16,
  },
  sectionBlock: {
    marginBottom: 14,
  },
  sectionHeading: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
  },
  bodyText: {
    fontSize: 13,
    color: '#374151',
    lineHeight: 20,
    marginBottom: 6,
  },
  bulletList: {
    marginTop: 2,
    paddingLeft: 4,
    gap: 5,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  bulletDot: {
    fontSize: 14,
    fontWeight: '800',
    color: '#059669',
    lineHeight: 19,
  },
  bulletText: {
    flex: 1,
    fontSize: 13,
    color: '#374151',
    lineHeight: 19,
  },
  supportCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 10,
  },
  supportTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 4,
  },
  supportSub: {
    fontSize: 12.5,
    color: '#4B5563',
    lineHeight: 18,
    marginBottom: 12,
  },
  supportBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: '#059669',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: '#059669',
    fontSize: 12.5,
    fontWeight: '800',
  },
  paymentNote: {
    fontSize: 11.5,
    color: '#6B7280',
    textAlign: 'center',
    paddingVertical: 6,
  },
});
