/**
 * QuickMart Web Persistence Adapter
 *
 * Used automatically by Metro/Expo on web (`-p web`) so native `expo-sqlite` WASM
 * workers are never required in browser bundles.
 * - Non-sensitive preferences & offline caches -> `window.localStorage` (+ memory fallback)
 * - Customer JWT tokens -> `window.sessionStorage` (+ memory fallback; never persisted in localStorage)
 */

const ACCESS_TOKEN_KEY = 'qm_auth_access_token';
const REFRESH_TOKEN_KEY = 'qm_auth_refresh_token';

const fallbackKv = new Map<string, string>();
const sessionMemTokens = {
  accessToken: null as string | null,
  refreshToken: null as string | null,
};

function getWebLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getWebSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export async function saveLocalRecord<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);
  fallbackKv.set(key, serialized);
  const ls = getWebLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(key, serialized);
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export async function loadLocalRecord<T>(key: string): Promise<T | null> {
  const ls = getWebLocalStorage();
  if (ls) {
    try {
      const raw = ls.getItem(key);
      if (typeof raw === 'string') {
        fallbackKv.set(key, raw);
        return JSON.parse(raw) as T;
      }
    } catch {
      // Fall through to memory cache
    }
  }
  const mem = fallbackKv.get(key);
  if (!mem) return null;
  try {
    return JSON.parse(mem) as T;
  } catch {
    return null;
  }
}

export async function deleteLocalRecord(key: string): Promise<void> {
  fallbackKv.delete(key);
  const ls = getWebLocalStorage();
  if (!ls) return;
  try {
    ls.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

export async function saveAuthTokensSecure(
  accessToken: string,
  refreshToken: string
): Promise<void> {
  sessionMemTokens.accessToken = accessToken;
  sessionMemTokens.refreshToken = refreshToken;
  const ss = getWebSessionStorage();
  if (!ss) return;
  try {
    ss.setItem(ACCESS_TOKEN_KEY, accessToken);
    ss.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch {
    // Ignore storage errors
  }
}

export async function getAuthTokensSecure(): Promise<{
  accessToken: string | null;
  refreshToken: string | null;
}> {
  const ss = getWebSessionStorage();
  if (!ss) {
    return { ...sessionMemTokens };
  }
  try {
    return {
      accessToken: ss.getItem(ACCESS_TOKEN_KEY) || sessionMemTokens.accessToken,
      refreshToken: ss.getItem(REFRESH_TOKEN_KEY) || sessionMemTokens.refreshToken,
    };
  } catch {
    return { ...sessionMemTokens };
  }
}

export async function clearAuthTokensSecure(): Promise<void> {
  sessionMemTokens.accessToken = null;
  sessionMemTokens.refreshToken = null;
  const ss = getWebSessionStorage();
  if (!ss) return;
  try {
    ss.removeItem(ACCESS_TOKEN_KEY);
    ss.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // Ignore cleanup errors
  }
}
