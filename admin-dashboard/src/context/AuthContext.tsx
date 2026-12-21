import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  clearStoredTokens,
  fetchMyAdminAccess,
  getStoredAccessToken,
  loginAdminApi,
  logoutAdminApi,
  setStoredTokens,
} from '../services/adminApi';
import { AdminModuleKey, AdminRole, AdminUserSession } from '../types/admin';

const VALID_ROLES: AdminRole[] = [
  'super_admin',
  'store_manager',
  'inventory_manager',
  'order_manager',
  'customer_support',
  'delivery_manager',
  'pharmacist',
];

function pickAuthorizedRole(roles: string[]): AdminRole | null {
  for (const candidate of VALID_ROLES) {
    if (roles.includes(candidate)) {
      return candidate;
    }
  }
  return null;
}

interface AuthContextValue {
  adminUser: AdminUserSession | null;
  loading: boolean;
  unauthorizedEmail: string | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  forgotPassword: (email: string) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  refreshAccess: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [adminUser, setAdminUser] = useState<AdminUserSession | null>(null);
  const [unauthorizedEmail, setUnauthorizedEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshAccess = useCallback(async () => {
    const token = getStoredAccessToken();
    if (!token) {
      setAdminUser(null);
      setLoading(false);
      return;
    }

    try {
      const access = await fetchMyAdminAccess();
      const validRole = pickAuthorizedRole(access.roles || [access.role]);
      const backendModules = Array.isArray(access.allowedModules)
        ? (access.allowedModules as AdminModuleKey[])
        : [];
      if (!validRole || backendModules.length === 0) {
        clearStoredTokens();
        setAdminUser(null);
        setUnauthorizedEmail(access.email || 'Unknown user');
        return;
      }

      setUnauthorizedEmail(null);
      setAdminUser({
        uid: access.id,
        email: access.email,
        displayName: access.fullName || access.email.split('@')[0],
        role: validRole,
        allowedModules: backendModules,
      });
    } catch {
      clearStoredTokens();
      setAdminUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAccess();
  }, [refreshAccess]);

  const login = async (
    email: string,
    password: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await loginAdminApi(email, password);
      const validRole = pickAuthorizedRole(res.user.roles || []);
      const backendModules = Array.isArray(res.user.allowedModules)
        ? (res.user.allowedModules as AdminModuleKey[])
        : [];
      if (!validRole || backendModules.length === 0) {
        clearStoredTokens();
        setAdminUser(null);
        setUnauthorizedEmail(res.user.email || email);
        return {
          success: false,
          error:
            'No backend-authorized administrative permissions were granted for this account. Contact a Super Admin.',
        };
      }

      setStoredTokens(res.accessToken, res.refreshToken);
      setUnauthorizedEmail(null);
      setAdminUser({
        uid: res.user.id,
        email: res.user.email,
        displayName: res.user.fullName || res.user.email.split('@')[0],
        role: validRole,
        allowedModules: backendModules,
      });
      return { success: true };
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || 'Sign-in failed.';
      return { success: false, error: msg };
    }
  };

  const forgotPassword = async (email: string): Promise<{ success: boolean; message: string }> => {
    if (!email.trim()) {
      return { success: false, message: 'Enter your staff email address first.' };
    }
    return {
      success: false,
      message:
        'Staff password resets are managed centrally. Contact your QuickMart Super Admin to issue updated access credentials.',
    };
  };

  const logout = async () => {
    await logoutAdminApi().catch(() => {
      clearStoredTokens();
    });
    setAdminUser(null);
    setUnauthorizedEmail(null);
  };

  return (
    <AuthContext.Provider
      value={{ adminUser, loading, unauthorizedEmail, login, forgotPassword, logout, refreshAccess }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
