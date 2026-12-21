import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
} from 'react-native';
import { Icon } from '../components/Icon';
import { useApp } from '../context/AppContext';
import { QUICKMART_LOGO_URI } from '../data/quickmartLogoUri';
import {
  validateEmailAddress,
  validateStrongPassword,
  requestPreparedMobileOtp,
} from '../services/authService';

export const LoginScreen: React.FC = () => {
  const {
    login,
    sendPasswordReset,
    confirmPasswordReset,
    setAuthScreen,
    pendingCheckoutAfterAuth,
    cancelAuthFlow,
  } = useApp();

  const [customerMethod, setCustomerMethod] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otpMobile, setOtpMobile] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Forgot password modal state
  const [forgotModalVisible, setForgotModalVisible] = useState(false);
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleLogin = async () => {
    setErrorMessage(null);
    setInfoMessage(null);

    if (customerMethod === 'otp') {
      const res = await requestPreparedMobileOtp(otpMobile);
      if (!res.success) {
        setInfoMessage(res.error || 'Mobile OTP login is prepared for future activation.');
      }
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !validateEmailAddress(cleanEmail)) {
      setErrorMessage('Please enter a valid registered email address.');
      return;
    }

    if (!password) {
      setErrorMessage('Please enter your account password.');
      return;
    }

    setLoading(true);
    try {
      const res = await login(cleanEmail, password, 'customer');
      if (!res || !res.success) {
        setErrorMessage(res?.error || 'Invalid email or password. Please try again.');
      }
    } catch (err: any) {
      console.warn(
        '[AuthDiag][LoginScreen] exception:',
        err?.name || 'Error',
        err?.code || 'none',
        err?.message || ''
      );
      setErrorMessage('Unable to sign in right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Security (Phase 11): Hardcoded demo credentials and 1-tap admin auto-fill removed.

  const handleResetPassword = async () => {
    setResetFeedback(null);
    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!cleanEmail || !validateEmailAddress(cleanEmail)) {
      setResetFeedback({ type: 'error', text: 'Please enter a valid registered email address.' });
      return;
    }

    setResetLoading(true);
    const res = await sendPasswordReset(cleanEmail);
    setResetLoading(false);

    if (res.success) {
      if (__DEV__ && res.devResetToken) {
        setResetToken(res.devResetToken);
      }
      setResetFeedback({
        type: 'success',
        text:
          res.message ||
          `If an account exists for ${cleanEmail}, password reset instructions have been sent.`,
      });
    } else {
      setResetFeedback({
        type: 'error',
        text: res.error || 'Could not process password reset right now.',
      });
    }
  };

  const handleConfirmResetPassword = async () => {
    setResetFeedback(null);
    if (!resetToken.trim()) {
      setResetFeedback({ type: 'error', text: 'Please enter the reset code sent to your email.' });
      return;
    }
    const pwCheck = validateStrongPassword(resetNewPassword);
    if (!pwCheck.valid) {
      setResetFeedback({
        type: 'error',
        text:
          pwCheck.reason ||
          'Password must be at least 8 characters with uppercase, lowercase, number, and special character.',
      });
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetFeedback({ type: 'error', text: 'Passwords do not match. Please re-enter.' });
      return;
    }

    setResetLoading(true);
    const res = await confirmPasswordReset(resetToken.trim(), resetNewPassword);
    setResetLoading(false);

    if (res.success) {
      setResetToken('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setResetStep('request');
      setForgotModalVisible(false);
      setInfoMessage(res.message || 'Your password has been updated. Please log in with your new password.');
    } else {
      setResetFeedback({
        type: 'error',
        text: res.error || 'Invalid or expired reset code. Please request a new one.',
      });
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Brand Header */}
        <View style={styles.brandHeader}>
          <Image
            source={{ uri: QUICKMART_LOGO_URI }}
            style={{ width: 92, height: 92, borderRadius: 20, marginBottom: 8 }}
            resizeMode="contain"
          />
          <Text style={styles.brandTitle}>QuickMart</Text>
          <Text style={styles.brandSubtitle}>
            Everything You Need, Just a Tap Away.
          </Text>
        </View>

        {pendingCheckoutAfterAuth && (
          <View style={styles.infoBox}>
            <Icon name="cart-outline" size={18} color="#059669" />
            <Text style={styles.infoText}>
              Your cart items are saved — log in to return straight to checkout.
            </Text>
          </View>
        )}

        {/* Customer Method Sub-Switch: Email & Password vs Mobile OTP (Prepared) */}
        <View style={styles.methodRow}>
            <TouchableOpacity
              style={[
                styles.methodPill,
                customerMethod === 'email' && styles.methodPillActive,
              ]}
              onPress={() => {
                setCustomerMethod('email');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
            >
              <Text
                style={[
                  styles.methodPillText,
                  customerMethod === 'email' && styles.methodPillTextActive,
                ]}
              >
                Email & Password
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.methodPill,
                customerMethod === 'otp' && styles.methodPillActive,
              ]}
              onPress={() => {
                setCustomerMethod('otp');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
            >
              <Text
                style={[
                  styles.methodPillText,
                  customerMethod === 'otp' && styles.methodPillTextActive,
                ]}
              >
                Mobile OTP (Soon)
              </Text>
            </TouchableOpacity>
          </View>

        {/* Error Alert Box */}
        {errorMessage && (
          <View style={styles.errorBox}>
            <Icon name="alert-circle" size={18} color="#DC2626" />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        )}

        {/* Info Box (e.g. Mobile OTP Spark-Safe notice) */}
        {infoMessage && (
          <View style={styles.infoBox}>
            <Icon name="shield-checkmark" size={18} color="#059669" />
            <Text style={styles.infoText}>{infoMessage}</Text>
          </View>
        )}

        {/* Form Inputs */}
        <View style={styles.form}>
          {customerMethod === 'otp' ? (
            <>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Mobile Number (Prepared for Future OTP)</Text>
                <View style={styles.inputContainer}>
                  <View style={styles.countryCode}>
                    <Text style={styles.countryCodeText}>+91</Text>
                  </View>
                  <TextInput
                    style={styles.textInput}
                    placeholder="10-digit mobile number"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="phone-pad"
                    maxLength={10}
                    value={otpMobile}
                    onChangeText={(text) => {
                      setOtpMobile(text.replace(/\D/g, ''));
                      if (infoMessage) setInfoMessage(null);
                    }}
                  />
                </View>
              </View>
              <TouchableOpacity
                style={styles.submitButton}
                onPress={handleLogin}
                activeOpacity={0.85}
              >
                <Text style={styles.submitButtonText}>Request OTP (Coming Soon)</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Email Address</Text>
                <View style={styles.inputContainer}>
                  <Icon name="chatbubble" size={18} color="#9CA3AF" style={styles.inputIcon} />
                  <TextInput
                    style={styles.textInput}
                    placeholder="you@example.com"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={email}
                    onChangeText={(text) => {
                      setEmail(text);
                      if (errorMessage) setErrorMessage(null);
                    }}
                  />
                </View>
              </View>

              {/* Password Input */}
              <View style={styles.inputGroup}>
                <View style={styles.passwordLabelRow}>
                  <Text style={styles.inputLabel}>Password</Text>
                  <TouchableOpacity
                    onPress={() => {
                      setResetEmail(email);
                      setResetStep('request');
                      setResetFeedback(null);
                      setForgotModalVisible(true);
                    }}
                  >
                    <Text style={styles.forgotText}>Forgot Password?</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.inputContainer}>
                  <Icon name="lock-closed-outline" size={20} color="#9CA3AF" style={styles.inputIcon} />
                  <TextInput
                    style={styles.textInput}
                    placeholder="Enter your password"
                    placeholderTextColor="#9CA3AF"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    value={password}
                    onChangeText={(text) => {
                      setPassword(text);
                      if (errorMessage) setErrorMessage(null);
                    }}
                  />
                  <TouchableOpacity
                    onPress={() => setShowPassword(!showPassword)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Icon
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={20}
                      color="#6B7280"
                    />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Login Button */}
              <TouchableOpacity
                style={[
                  styles.submitButton,
                  loading && styles.buttonDisabled,
                ]}
                onPress={handleLogin}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <>
                    <Text style={styles.submitButtonText}>Log In</Text>
                    <Icon
                      name="arrow-forward"
                      size={18}
                      color="#FFFFFF"
                    />
                  </>
                )}
              </TouchableOpacity>
            </>
          )}

          {/* Skip / Guest button */}
          <TouchableOpacity
            style={styles.guestButton}
            onPress={cancelAuthFlow}
            activeOpacity={0.7}
          >
            <Text style={styles.guestButtonText}>Continue Shopping as Guest</Text>
          </TouchableOpacity>
        </View>

        {/* Create Account Link */}
        <View style={styles.switchAuthRow}>
          <Text style={styles.switchAuthText}>Don't have an account yet? </Text>
          <TouchableOpacity onPress={() => setAuthScreen('register')}>
            <Text style={styles.switchAuthHighlight}>Create Account</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* Forgot Password Modal */}
      <Modal
        visible={forgotModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setForgotModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Reset Password</Text>
              <TouchableOpacity onPress={() => setForgotModalVisible(false)}>
                <Icon name="close" size={22} color="#6B7280" />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSubtitle}>
              {resetStep === 'request'
                ? 'Enter your registered email address and we will help you reset your password.'
                : 'Enter your reset code and choose a new strong password.'}
            </Text>

            {resetFeedback && (
              <View
                style={[
                  styles.errorBox,
                  resetFeedback.type === 'success' && {
                    backgroundColor: '#ECFDF5',
                    borderColor: '#A7F3D0',
                  },
                ]}
              >
                <Icon
                  name={resetFeedback.type === 'success' ? 'checkmark-circle' : 'alert-circle'}
                  size={18}
                  color={resetFeedback.type === 'success' ? '#059669' : '#DC2626'}
                />
                <Text
                  style={[
                    styles.errorText,
                    resetFeedback.type === 'success' && { color: '#065F46' },
                  ]}
                >
                  {resetFeedback.text}
                </Text>
              </View>
            )}

            {resetStep === 'request' ? (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Registered Email Address</Text>
                  <TextInput
                    style={styles.modalInput}
                    placeholder="you@example.com"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={resetEmail}
                    onChangeText={(t) => {
                      setResetEmail(t);
                      if (resetFeedback) setResetFeedback(null);
                    }}
                  />
                </View>

                <TouchableOpacity
                  style={[styles.modalSubmitBtn, resetLoading && styles.buttonDisabled]}
                  onPress={handleResetPassword}
                  disabled={resetLoading}
                >
                  {resetLoading ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.modalSubmitText}>Request Password Reset</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={() => {
                    setResetFeedback(null);
                    setResetStep('confirm');
                  }}
                >
                  <Text style={styles.modalSecondaryText}>Have a reset code? Enter New Password</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Reset Code</Text>
                  <TextInput
                    style={styles.modalInput}
                    placeholder="Paste reset code"
                    placeholderTextColor="#9CA3AF"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={resetToken}
                    onChangeText={(t) => {
                      setResetToken(t);
                      if (resetFeedback) setResetFeedback(null);
                    }}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>New Password</Text>
                  <View style={styles.inputContainer}>
                    <TextInput
                      style={styles.textInput}
                      placeholder="Min 8 chars (A-z, 0-9, @#$)"
                      placeholderTextColor="#9CA3AF"
                      secureTextEntry={!showResetPassword}
                      autoCapitalize="none"
                      value={resetNewPassword}
                      onChangeText={(t) => {
                        setResetNewPassword(t);
                        if (resetFeedback) setResetFeedback(null);
                      }}
                    />
                    <TouchableOpacity onPress={() => setShowResetPassword(!showResetPassword)}>
                      <Icon
                        name={showResetPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={18}
                        color="#6B7280"
                      />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Confirm New Password</Text>
                  <View style={styles.inputContainer}>
                    <TextInput
                      style={styles.textInput}
                      placeholder="Re-enter new password"
                      placeholderTextColor="#9CA3AF"
                      secureTextEntry={!showResetConfirmPassword}
                      autoCapitalize="none"
                      value={resetConfirmPassword}
                      onChangeText={(t) => {
                        setResetConfirmPassword(t);
                        if (resetFeedback) setResetFeedback(null);
                      }}
                    />
                    <TouchableOpacity onPress={() => setShowResetConfirmPassword(!showResetConfirmPassword)}>
                      <Icon
                        name={showResetConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={18}
                        color="#6B7280"
                      />
                    </TouchableOpacity>
                  </View>
                </View>

                <TouchableOpacity
                  style={[styles.modalSubmitBtn, resetLoading && styles.buttonDisabled]}
                  onPress={handleConfirmResetPassword}
                  disabled={resetLoading}
                >
                  {resetLoading ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.modalSubmitText}>Update Password</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={() => {
                    setResetFeedback(null);
                    setResetStep('request');
                  }}
                >
                  <Text style={styles.modalSecondaryText}>Back to Email Step</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  keyboardContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 40,
    justifyContent: 'center',
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 20,
  },
  logoBadge: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  brandTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#065F46',
    letterSpacing: -0.5,
  },
  brandSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    textAlign: 'center',
    marginTop: 4,
    maxWidth: 280,
    lineHeight: 18,
  },
  roleSwitcherContainer: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  roleSwitcherTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 6,
  },
  roleSwitcherTabActive: {
    backgroundColor: '#FFFFFF',
    elevation: 2,
  },
  roleSwitcherTabAdminActive: {
    backgroundColor: '#064E3B',
    elevation: 2,
  },
  roleSwitcherText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  roleSwitcherTextActive: {
    color: '#059669',
  },
  roleSwitcherTextAdminActive: {
    color: '#FFFFFF',
  },
  methodRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  methodPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
    alignItems: 'center',
  },
  methodPillActive: {
    borderColor: '#10B981',
    backgroundColor: '#ECFDF5',
  },
  methodPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6B7280',
  },
  methodPillTextActive: {
    color: '#059669',
  },
  adminDemoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.5,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    gap: 10,
  },
  adminShieldBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminDemoTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
  },
  adminDemoText: {
    fontSize: 11,
    color: '#047857',
    marginTop: 1,
  },
  adminDemoAction: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
    backgroundColor: '#059669',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  adminSubmitButton: {
    backgroundColor: '#064E3B',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    gap: 8,
  },
  errorText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    gap: 8,
  },
  infoText: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  form: {
    marginBottom: 16,
  },
  inputGroup: {
    marginBottom: 15,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
    marginBottom: 6,
  },
  passwordLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  forgotText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#059669',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 52,
    backgroundColor: '#F9FAFB',
  },
  countryCode: {
    paddingRight: 10,
    borderRightWidth: 1,
    borderRightColor: '#E5E7EB',
    marginRight: 10,
  },
  countryCodeText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1F2937',
  },
  inputIcon: {
    marginRight: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    color: '#111827',
    fontWeight: '600',
  },
  submitButton: {
    backgroundColor: '#059669',
    borderRadius: 14,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    gap: 8,
    elevation: 3,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  guestButton: {
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  guestButtonText: {
    color: '#6B7280',
    fontSize: 14,
    fontWeight: '600',
  },
  switchAuthRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 6,
  },
  switchAuthText: {
    fontSize: 13,
    color: '#6B7280',
  },
  switchAuthHighlight: {
    fontSize: 13,
    fontWeight: '800',
    color: '#059669',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 14,
    lineHeight: 16,
  },
  modalInput: {
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
    backgroundColor: '#F9FAFB',
    color: '#111827',
  },
  modalSubmitBtn: {
    backgroundColor: '#059669',
    borderRadius: 12,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  modalSubmitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  modalSecondaryBtn: {
    marginTop: 12,
    alignItems: 'center',
    paddingVertical: 6,
  },
  modalSecondaryText: {
    color: '#059669',
    fontSize: 13,
    fontWeight: '700',
  },
});
