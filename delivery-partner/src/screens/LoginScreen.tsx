import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { loginDeliveryPartner, sendPartnerPasswordReset } from '../services/partnerService';

export const LoginScreen: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async () => {
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your approved partner email and password.');
      return;
    }
    setLoading(true);
    const res = await loginDeliveryPartner(email, password);
    setLoading(false);
    if (!res.success) {
      setError(res.error || 'Unable to sign in.');
    }
  };

  const handleForgot = async () => {
    const res = await sendPartnerPasswordReset(email);
    Alert.alert('Password Reset', res.message);
  };

  return (
    <View style={styles.root}>
      <View style={styles.card}>
        <View style={styles.logoBox}>
          <Text style={styles.logoText}>Q</Text>
        </View>
        <Text style={styles.title}>QuickMart Partner</Text>
        <Text style={styles.subtitle}>Approved Delivery Partner Console (COD Mode)</Text>

        {error && (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{error}</Text>
          </View>
        )}

        <Text style={styles.label}>Partner Email</Text>
        <TextInput
          style={styles.input}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="partner@quickmart.in"
          value={email}
          onChangeText={setEmail}
        />

        <Text style={styles.label}>Password</Text>
        <TextInput
          style={styles.input}
          secureTextEntry
          placeholder="Enter password"
          value={password}
          onChangeText={setPassword}
        />

        <TouchableOpacity onPress={handleForgot} style={styles.forgotWrap}>
          <Text style={styles.forgotText}>Forgot password?</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.loginBtn} onPress={handleLogin} disabled={loading}>
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.loginBtnText}>Sign In</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.notice}>
          Delivery partner accounts must be created and approved by QuickMart administrators. Public
          self-registration is disabled.
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#ECFDF5', justifyContent: 'center', padding: 20 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 24,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    elevation: 4,
  },
  logoBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  logoText: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  title: { fontSize: 22, fontWeight: '900', color: '#111827' },
  subtitle: { fontSize: 12, color: '#059669', fontWeight: '700', marginBottom: 18 },
  errBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  errText: { color: '#B91C1C', fontSize: 12, fontWeight: '700' },
  label: { fontSize: 12, fontWeight: '700', color: '#374151', marginBottom: 4, marginTop: 8 },
  input: {
    borderWidth: 1.2,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 14,
    backgroundColor: '#F9FAFB',
  },
  forgotWrap: { alignSelf: 'flex-end', marginVertical: 10 },
  forgotText: { color: '#059669', fontSize: 12, fontWeight: '700' },
  loginBtn: {
    backgroundColor: '#059669',
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  loginBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  notice: { fontSize: 11, color: '#6B7280', textAlign: 'center', marginTop: 16, lineHeight: 16 },
});
