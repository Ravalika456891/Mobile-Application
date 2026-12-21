import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Icon } from './Icon';
import { useApp } from '../context/AppContext';
import {
  CHECKOUT_AUTH_MODAL_MESSAGE,
  CHECKOUT_AUTH_MODAL_TITLE,
  CHECKOUT_AUTH_SESSION_EXPIRED_MESSAGE,
} from '../services/guestCheckoutService';

export const GuestCheckoutAuthModals: React.FC = () => {
  const {
    checkoutAuthPromptVisible,
    checkoutAuthPromptContext,
    closeCheckoutAuthPrompt,
    proceedToAuthFromPrompt,
    cartMergeConflict,
    resolveCartMergeChoice,
  } = useApp();

  const [merging, setMerging] = useState(false);

  const isSessionExpired = checkoutAuthPromptContext?.reason === 'session_expired';
  const promptMessage =
    checkoutAuthPromptContext?.customMessage ||
    (isSessionExpired
      ? CHECKOUT_AUTH_SESSION_EXPIRED_MESSAGE
      : CHECKOUT_AUTH_MODAL_MESSAGE);

  const handleResolveMerge = async (
    strategy: 'dedupe_max' | 'combine' | 'keep_guest' | 'keep_account'
  ) => {
    if (merging) return;
    setMerging(true);
    try {
      await resolveCartMergeChoice(strategy);
    } finally {
      setMerging(false);
    }
  };

  return (
    <>
      {/* Modal 1: Mandatory Login Before Checkout Popup */}
      <Modal
        visible={checkoutAuthPromptVisible}
        transparent
        animationType="fade"
        onRequestClose={closeCheckoutAuthPrompt}
      >
        <View style={styles.overlay}>
          <View style={styles.card}>
            <View style={styles.iconCircle}>
              <Icon name="lock-closed-outline" size={28} color="#059669" />
            </View>
            <Text style={styles.title}>{CHECKOUT_AUTH_MODAL_TITLE}</Text>
            <Text style={styles.message}>{promptMessage}</Text>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => proceedToAuthFromPrompt('login')}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Login</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={() => proceedToAuthFromPrompt('register')}
              activeOpacity={0.85}
            >
              <Text style={styles.secondaryBtnText}>Create Account</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.tertiaryBtn}
              onPress={closeCheckoutAuthPrompt}
              activeOpacity={0.8}
            >
              <Text style={styles.tertiaryBtnText}>Continue Shopping</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal 2: Conflicting Cart Merge Confirmation */}
      <Modal
        visible={Boolean(cartMergeConflict)}
        transparent
        animationType="fade"
        onRequestClose={() => handleResolveMerge('dedupe_max')}
      >
        <View style={styles.overlay}>
          <View style={styles.card}>
            <View style={[styles.iconCircle, { backgroundColor: '#FEF3C7' }]}>
              <Icon name="cart-outline" size={28} color="#D97706" />
            </View>
            <Text style={styles.title}>Merge Your Carts?</Text>
            {cartMergeConflict && (
              <Text style={styles.message}>
                Your account already has {cartMergeConflict.summary.accountItemCount} item(s), and
                your guest cart has {cartMergeConflict.summary.guestItemCount} item(s)
                {cartMergeConflict.summary.overlappingCount > 0
                  ? ` (${cartMergeConflict.summary.overlappingCount} matching item(s))`
                  : ''}
                . Choose how you want to continue without accidental duplicates:
              </Text>
            )}

            {merging ? (
              <ActivityIndicator size="small" color="#059669" style={{ marginVertical: 14 }} />
            ) : (
              <>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => handleResolveMerge('dedupe_max')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.primaryBtnText}>Merge Without Duplicates</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => handleResolveMerge('combine')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.secondaryBtnText}>Combine All Quantities</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => handleResolveMerge('keep_guest')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.secondaryBtnText}>Keep Guest Cart Only</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.tertiaryBtn}
                  onPress={() => handleResolveMerge('keep_account')}
                  activeOpacity={0.8}
                >
                  <Text style={styles.tertiaryBtnText}>Keep Saved Account Cart</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    fontSize: 13.5,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  primaryBtn: {
    width: '100%',
    backgroundColor: '#059669',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 9,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
  },
  secondaryBtn: {
    width: '100%',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 9,
  },
  secondaryBtnText: {
    color: '#065F46',
    fontSize: 14,
    fontWeight: '700',
  },
  tertiaryBtn: {
    width: '100%',
    paddingVertical: 10,
    alignItems: 'center',
  },
  tertiaryBtnText: {
    color: '#64748B',
    fontSize: 13.5,
    fontWeight: '700',
  },
});
