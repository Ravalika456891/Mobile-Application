/**
 * QuickMart Local SQLite & SecureStore Persistence Adapter (Phase 8B)
 *
 * - Stores non-sensitive customer preferences, cached data & offline smart-living lists
 *   in local SQLite (`quickmart_local.db`) via `expo-sqlite`.
 * - Stores auth JWT access/refresh tokens strictly in encrypted OS Keychain/Keystore
 *   via `expo-secure-store` (NEVER stores passwords or tokens in plain SQLite).
 * - Falls back gracefully to an in-memory map in non-native environments (web/Node tests).
 */

const DB_NAME = 'quickmart_local.db';
const ACCESS_TOKEN_KEY = 'qm_auth_access_token';
const REFRESH_TOKEN_KEY = 'qm_auth_refresh_token';

const fallbackKv = new Map<string, string>();
let sqliteDbPromise: Promise<any | null> | null = null;

async function getSqliteDb(): Promise<any | null> {
  if (sqliteDbPromise) return sqliteDbPromise;
  sqliteDbPromise = (async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const SQLite = require('expo-sqlite');
      if (typeof SQLite?.openDatabaseAsync === 'function') {
        const db = await SQLite.openDatabaseAsync(DB_NAME);
        await db.execAsync(
          'CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL);'
        );
        return db;
      }
      return null;
    } catch {
      return null;
    }
  })();
  return sqliteDbPromise;
}

export async function saveLocalRecord<T>(key: string, value: T): Promise<void> {
  const serialized = JSON.stringify(value);
  fallbackKv.set(key, serialized);
  const db = await getSqliteDb();
  if (!db) return;
  try {
    await db.runAsync(
      'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?);',
      [key, serialized, new Date().toISOString()]
    );
  } catch {
    // Fallback map already updated cleanly
  }
}

export async function loadLocalRecord<T>(key: string): Promise<T | null> {
  const db = await getSqliteDb();
  if (db) {
    try {
      const row = await db.getFirstAsync(
        'SELECT value FROM kv_store WHERE key = ?;',
        [key]
      );
      if (row && typeof row.value === 'string') {
        fallbackKv.set(key, row.value);
        return JSON.parse(row.value) as T;
      }
    } catch {
      // Fall through to in-memory map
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
  const db = await getSqliteDb();
  if (!db) return;
  try {
    await db.runAsync('DELETE FROM kv_store WHERE key = ?;', [key]);
  } catch {
    // Ignore cleanup errors
  }
}

function getSecureStore(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-secure-store');
    if (mod && typeof mod.setItemAsync === 'function') return mod;
    return null;
  } catch {
    return null;
  }
}

const sessionMemTokens = {
  accessToken: null as string | null,
  refreshToken: null as string | null,
};

export async function saveAuthTokensSecure(
  accessToken: string,
  refreshToken: string
): Promise<void> {
  sessionMemTokens.accessToken = accessToken;
  sessionMemTokens.refreshToken = refreshToken;
  const secureStore = getSecureStore();
  if (!secureStore) return;
  try {
    await Promise.all([
      secureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken),
      secureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
    ]);
  } catch (err: any) {
    console.warn(
      '[AuthDiag] SecureStore save warning (memory tokens retained):',
      err?.code || err?.message || 'unknown'
    );
  }
}

export async function getAuthTokensSecure(): Promise<{
  accessToken: string | null;
  refreshToken: string | null;
}> {
  const secureStore = getSecureStore();
  if (!secureStore) {
    return { ...sessionMemTokens };
  }
  try {
    const [accessToken, refreshToken] = await Promise.all([
      secureStore.getItemAsync(ACCESS_TOKEN_KEY),
      secureStore.getItemAsync(REFRESH_TOKEN_KEY),
    ]);
    return {
      accessToken: accessToken || sessionMemTokens.accessToken,
      refreshToken: refreshToken || sessionMemTokens.refreshToken,
    };
  } catch {
    return { ...sessionMemTokens };
  }
}

export async function clearAuthTokensSecure(): Promise<void> {
  sessionMemTokens.accessToken = null;
  sessionMemTokens.refreshToken = null;
  const secureStore = getSecureStore();
  if (!secureStore) return;
  try {
    await Promise.all([
      secureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
      secureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    ]);
  } catch {
    // Ignore errors when deleting non-existent keys
  }
}
