import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import { SupportTicketCategory } from '../types';
import {
  PRODUCT_QUALITY_ISSUES,
  SUPPORT_TICKET_CATEGORIES,
} from '../services/supportReviewService';

export const OrderSupportAndReviewModals: React.FC = () => {
  const {
    supportModalOrder,
    closeSupportModal,
    supportTickets,
    submitSupportTicket,
    reviewModalOrder,
    closeReviewModal,
    submitOrderReview,
  } = useApp();

  // Support Ticket Form
  const [selectedCategory, setSelectedCategory] =
    useState<SupportTicketCategory>('Order not received');
  const [ticketDesc, setTicketDesc] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Review Form
  const [orderRating, setOrderRating] = useState<number>(5);
  const [deliveryRating, setDeliveryRating] = useState<number>(5);
  const [feedback, setFeedback] = useState('');
  const [selectedQualityIssues, setSelectedQualityIssues] = useState<string[]>([]);
  const [submittingReview, setSubmittingReview] = useState(false);

  const handleSubmitTicket = async () => {
    if (!supportModalOrder) return;
    setSubmittingTicket(true);
    try {
      const res = await submitSupportTicket({
        orderId: supportModalOrder.orderId || supportModalOrder.id,
        category: selectedCategory,
        description: ticketDesc,
      });
      if (res.success && res.ticket) {
        setTicketDesc('');
        Alert.alert(
          'Support Ticket Created',
          `Ticket #${res.ticket.ticketId} (${res.ticket.status}) has been logged for review. Refunds are evaluated by our support team and never auto-approved.`
        );
      } else if (res.error) {
        Alert.alert('Support Ticket', res.error);
      }
    } finally {
      setSubmittingTicket(false);
    }
  };

  const toggleQualityIssue = (issue: string) => {
    setSelectedQualityIssues((prev) =>
      prev.includes(issue) ? prev.filter((i) => i !== issue) : [...prev, issue]
    );
  };

  const handleSubmitReview = async () => {
    if (!reviewModalOrder) return;
    setSubmittingReview(true);
    try {
      const res = await submitOrderReview({
        orderId: reviewModalOrder.orderId || reviewModalOrder.id,
        orderStatus: String(reviewModalOrder.orderStatus || reviewModalOrder.status),
        orderRating,
        deliveryRating,
        feedback,
        qualityIssues: selectedQualityIssues,
      });
      if (res.success) {
        setFeedback('');
        setSelectedQualityIssues([]);
        closeReviewModal();
      } else if (res.error) {
        Alert.alert('Review Error', res.error);
      }
    } finally {
      setSubmittingReview(false);
    }
  };

  const orderTickets = supportModalOrder
    ? supportTickets.filter(
        (t) => t.orderId === (supportModalOrder.orderId || supportModalOrder.id)
      )
    : [];

  return (
    <>
      {/* Task 10: Order Help & Support Modal */}
      <Modal
        visible={Boolean(supportModalOrder)}
        transparent
        animationType="slide"
        onRequestClose={closeSupportModal}
      >
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <View style={styles.headerRow}>
              <View>
                <Text style={styles.title}>Help & Support</Text>
                <Text style={styles.subtitle}>
                  Order #{supportModalOrder?.orderId || supportModalOrder?.id}
                </Text>
              </View>
              <TouchableOpacity onPress={closeSupportModal}>
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.label}>Select Issue Type</Text>
              <View style={styles.chipsWrap}>
                {SUPPORT_TICKET_CATEGORIES.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setSelectedCategory(cat)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>Describe the Issue</Text>
              <TextInput
                style={styles.textArea}
                multiline
                numberOfLines={3}
                placeholder="Share details so our support team can investigate..."
                placeholderTextColor="#9CA3AF"
                value={ticketDesc}
                onChangeText={setTicketDesc}
              />

              <Text style={styles.policyNote}>
                Note: Submitting a support ticket logs a tracked request. Refunds require verification and are never auto-approved.
              </Text>

              <TouchableOpacity
                style={styles.submitBtn}
                onPress={handleSubmitTicket}
                disabled={submittingTicket}
              >
                {submittingTicket ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.submitBtnText}>Create Support Ticket</Text>
                )}
              </TouchableOpacity>

              {orderTickets.length > 0 && (
                <View style={{ marginTop: 16 }}>
                  <Text style={styles.label}>Your Tickets for This Order</Text>
                  {orderTickets.map((t) => (
                    <View key={t.ticketId} style={styles.ticketCard}>
                      <View style={styles.ticketTop}>
                        <Text style={styles.ticketId}>#{t.ticketId}</Text>
                        <View style={styles.ticketStatusPill}>
                          <Text style={styles.ticketStatusText}>{t.status}</Text>
                        </View>
                      </View>
                      <Text style={styles.ticketCat}>{t.category}</Text>
                      <Text style={styles.ticketDesc}>{t.description}</Text>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Task 11: Ratings & Reviews Modal (Delivered Orders Only) */}
      <Modal
        visible={Boolean(reviewModalOrder)}
        transparent
        animationType="slide"
        onRequestClose={closeReviewModal}
      >
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <View style={styles.headerRow}>
              <View>
                <Text style={styles.title}>Rate Your Order</Text>
                <Text style={styles.subtitle}>
                  Order #{reviewModalOrder?.orderId || reviewModalOrder?.id}
                </Text>
              </View>
              <TouchableOpacity onPress={closeReviewModal}>
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.label}>Order Quality Rating ({orderRating}/5)</Text>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity key={star} onPress={() => setOrderRating(star)}>
                    <Icon
                      name="star"
                      size={28}
                      color={star <= orderRating ? '#F59E0B' : '#D1D5DB'}
                    />
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>Delivery Experience Rating ({deliveryRating}/5)</Text>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity key={star} onPress={() => setDeliveryRating(star)}>
                    <Icon
                      name="star"
                      size={28}
                      color={star <= deliveryRating ? '#059669' : '#D1D5DB'}
                    />
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>Report Product Quality Issues (Optional)</Text>
              <View style={styles.chipsWrap}>
                {PRODUCT_QUALITY_ISSUES.map((iss) => {
                  const active = selectedQualityIssues.includes(iss);
                  return (
                    <TouchableOpacity
                      key={iss}
                      style={[styles.chip, active && styles.chipWarnActive]}
                      onPress={() => toggleQualityIssue(iss)}
                    >
                      <Text style={[styles.chipText, active && styles.chipWarnText]}>
                        {iss}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>Written Feedback (Optional)</Text>
              <TextInput
                style={styles.textArea}
                multiline
                numberOfLines={3}
                placeholder="Share your feedback about freshness, packing, or delivery..."
                placeholderTextColor="#9CA3AF"
                value={feedback}
                onChangeText={setFeedback}
              />

              <TouchableOpacity
                style={styles.submitBtn}
                onPress={handleSubmitReview}
                disabled={submittingReview}
              >
                {submittingReview ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.submitBtnText}>Submit Verified Review</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  subtitle: {
    fontSize: 12,
    color: '#6B7280',
  },
  label: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#374151',
    marginTop: 10,
    marginBottom: 6,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  chipActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#059669',
  },
  chipWarnActive: {
    backgroundColor: '#FEF2F2',
    borderColor: '#DC2626',
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#4B5563',
  },
  chipTextActive: {
    color: '#065F46',
    fontWeight: '800',
  },
  chipWarnText: {
    color: '#991B1B',
    fontWeight: '800',
  },
  textArea: {
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    padding: 12,
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 13,
    color: '#111827',
    backgroundColor: '#F9FAFB',
  },
  policyNote: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 8,
    marginBottom: 12,
    fontStyle: 'italic',
  },
  submitBtn: {
    backgroundColor: '#059669',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  starsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 6,
  },
  ticketCard: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
  },
  ticketTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  ticketId: {
    fontSize: 12,
    fontWeight: '800',
    color: '#111827',
  },
  ticketStatusPill: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  ticketStatusText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E40AF',
  },
  ticketCat: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  ticketDesc: {
    fontSize: 11.5,
    color: '#4B5563',
    marginTop: 2,
  },
});
