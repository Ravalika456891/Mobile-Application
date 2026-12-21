import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Icon } from './Icon';
import {
  PaymentResultState,
  reconcilePaymentStatusFromServer,
} from '../services/razorpayService';
import { formatPaise } from '../services/billingService';

interface PaymentResultModalProps {
  visible: boolean;
  result: PaymentResultState | null;
  onUpdateResult: (next: PaymentResultState) => void;
  onViewOrder: () => void;
  onContinueShopping: () => void;
  onSafeRetry: () => void;
  onClose: () => void;
}

export const PaymentResultModal: React.FC<PaymentResultModalProps> = ({
  visible,
  result,
  onUpdateResult,
  onViewOrder,
  onContinueShopping,
  onSafeRetry,
  onClose,
}) => {
  const [checkingStatus, setCheckingStatus] = useState(false);

  if (!result) return null;

  const isSuccess =
    result.screen === 'PAYMENT_SUCCESSFUL' || result.screen === 'ORDER_CONFIRMATION';
  const isProcessing = result.screen === 'PAYMENT_PROCESSING';
  const isCancelled = result.screen === 'PAYMENT_CANCELLED';
  const isFailed = result.screen === 'PAYMENT_FAILED';

  const accentColor = isSuccess
    ? '#059669'
    : isProcessing
    ? '#D97706'
    : isCancelled
    ? '#4B5563'
    : '#DC2626';

  const accentBg = isSuccess
    ? '#ECFDF5'
    : isProcessing
    ? '#FFFBEB'
    : isCancelled
    ? '#F3F4F6'
    : '#FEF2F2';

  const screenBadge =
    result.screen === 'ORDER_CONFIRMATION'
      ? 'ORDER CONFIRMATION'
      : result.screen === 'PAYMENT_SUCCESSFUL'
      ? 'PAYMENT SUCCESSFUL'
      : result.screen === 'PAYMENT_PROCESSING'
      ? 'PAYMENT PROCESSING'
      : result.screen === 'PAYMENT_CANCELLED'
      ? 'PAYMENT CANCELLED'
      : 'PAYMENT FAILED';

  const handleCheckStatus = async () => {
    const targetOrderId =
      result.orderId &&
      !result.orderId.startsWith('PENDING') &&
      !result.orderId.startsWith('ORDER_NOT') &&
      !result.orderId.startsWith('BACKEND_') &&
      !result.orderId.startsWith('AUTH_')
        ? result.orderId
        : '';
    if (!targetOrderId) return;
    setCheckingStatus(true);
    try {
      const live = await reconcilePaymentStatusFromServer(targetOrderId);
      if (live) {
        if (live.paymentStatus === 'Captured') {
          onUpdateResult({
            ...result,
            screen: 'ORDER_CONFIRMATION',
            paymentStatus: live.paymentStatus,
            orderStatus: live.orderStatus,
            title: 'Order Confirmed',
            message: 'Server confirmed payment capture. Your QuickMart order is now confirmed.',
            canSafeRetry: false,
          });
        } else if (live.paymentStatus === 'Failed' || live.paymentStatus === 'Cancelled') {
          onUpdateResult({
            ...result,
            screen: live.paymentStatus === 'Cancelled' ? 'PAYMENT_CANCELLED' : 'PAYMENT_FAILED',
            paymentStatus: live.paymentStatus,
            orderStatus: live.orderStatus,
            title: `Payment ${live.paymentStatus}`,
            message: 'Server confirmed this payment attempt did not succeed. You can safely retry.',
            canSafeRetry: true,
          });
        }
      }
    } catch {
      // Keep current processing screen so user never double-pays blindly
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={false} onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={[styles.badge, { backgroundColor: accentBg }]}>
            <Text style={[styles.badgeText, { color: accentColor }]}>
              {screenBadge} {result.isTestMode ? '• TEST MODE' : ''}
            </Text>
          </View>

          <View style={[styles.iconCircle, { backgroundColor: accentBg }]}>
            {isProcessing ? (
              <ActivityIndicator size="large" color={accentColor} />
            ) : (
              <Icon
                name={isSuccess ? 'checkmark-circle' : 'alert-circle'}
                size={46}
                color={accentColor}
              />
            )}
          </View>

          <Text style={styles.title}>{result.title}</Text>
          <Text style={styles.message}>{result.message}</Text>

          {/* Transaction & Order Details Box */}
          <View style={styles.detailsBox}>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>QuickMart Order ID</Text>
              <Text style={styles.detailVal}>{result.orderId}</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>Transaction Reference</Text>
              <Text style={styles.detailVal} numberOfLines={1}>
                {result.transactionReference}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>Amount</Text>
              <Text style={styles.detailVal}>
                {result.amountInPaise > 0 ? formatPaise(result.amountInPaise) : '—'}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>Payment Status</Text>
              <Text style={[styles.detailVal, { color: accentColor }]}>
                {result.paymentStatus}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailKey}>Order Status</Text>
              <Text style={styles.detailVal}>{result.orderStatus}</Text>
            </View>
          </View>

          {/* Actions */}
          <View style={styles.actionsCol}>
            {isProcessing && (
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: '#D97706' }]}
                onPress={handleCheckStatus}
                disabled={checkingStatus}
              >
                {checkingStatus ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Check Payment Status</Text>
                )}
              </TouchableOpacity>
            )}

            {(isFailed || isCancelled) && result.canSafeRetry && (
              <TouchableOpacity style={styles.primaryBtn} onPress={onSafeRetry}>
                <Text style={styles.primaryBtnText}>Safe Retry Payment</Text>
              </TouchableOpacity>
            )}

            {isSuccess && (
              <TouchableOpacity style={styles.primaryBtn} onPress={onViewOrder}>
                <Text style={styles.primaryBtnText}>View Order</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.secondaryBtn} onPress={onContinueShopping}>
              <Text style={styles.secondaryBtnText}>Continue Shopping</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    justifyContent: 'center',
    padding: 20,
    paddingTop: Platform.OS === 'ios' ? 50 : 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    elevation: 6,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    marginBottom: 16,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  iconCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 6,
  },
  message: {
    fontSize: 13,
    color: '#4B5563',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 18,
  },
  detailsBox: {
    width: '100%',
    backgroundColor: '#F9FAFB',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    marginBottom: 18,
    gap: 8,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  detailKey: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600',
  },
  detailVal: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#111827',
    maxWidth: '58%',
    textAlign: 'right',
  },
  actionsCol: {
    width: '100%',
    gap: 10,
  },
  primaryBtn: {
    width: '100%',
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
  },
  secondaryBtn: {
    width: '100%',
    backgroundColor: '#F3F4F6',
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#374151',
    fontSize: 14,
    fontWeight: '700',
  },
});
