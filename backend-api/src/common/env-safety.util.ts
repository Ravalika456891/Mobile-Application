import { resolveJwtAccessSecret } from './jwt-secret.util';

export type AppEnv = 'development' | 'staging' | 'production';

export interface EnvValidationResult {
  valid: boolean;
  env: AppEnv;
  errors: string[];
  warnings: string[];
}

export function resolveAppEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const explicit = String(env.APP_ENV || env.NODE_ENV || 'development')
    .trim()
    .toLowerCase();
  if (explicit === 'production' || explicit === 'prod') return 'production';
  if (explicit === 'staging' || explicit === 'stage') return 'staging';
  return 'development';
}

function isLocalhostUrl(raw: string): boolean {
  return /\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/i.test(String(raw || ''));
}

function isPlaceholderSecret(raw: string): boolean {
  const s = String(raw || '').trim();
  return !s || s.length < 32 || /replace_with|change_in_prod|change_me|placeholder/i.test(s);
}

export function validateEnvironmentSafety(
  env: NodeJS.ProcessEnv = process.env
): EnvValidationResult {
  const appEnv = resolveAppEnv(env);
  const errors: string[] = [];
  const warnings: string[] = [];

  const razorpayKeyId = String(env.RAZORPAY_KEY_ID || '').trim();
  const razorpayMode = String(env.RAZORPAY_MODE || 'test').trim().toLowerCase();
  const allowLiveRazorpay = String(env.ALLOW_LIVE_RAZORPAY || '').trim().toLowerCase() === 'true';

  if (appEnv !== 'production') {
    if (allowLiveRazorpay || razorpayMode === 'live' || razorpayKeyId.startsWith('rzp_live_')) {
      errors.push(
        `Live Razorpay keys, RAZORPAY_MODE=live, or ALLOW_LIVE_RAZORPAY=true are strictly blocked in ${appEnv} environment.`
      );
    }
  } else {
    try {
      resolveJwtAccessSecret();
    } catch (err: any) {
      errors.push(err?.message || 'Invalid JWT_ACCESS_SECRET for production.');
    }

    const refreshSecret = String(env.JWT_REFRESH_SECRET || '').trim();
    if (isPlaceholderSecret(refreshSecret)) {
      errors.push(
        'JWT_REFRESH_SECRET must be at least 32 non-placeholder characters in production.'
      );
    }

    const dbUrl = String(env.DATABASE_URL || '').trim();
    const allowLocalProdTest = String(env.ALLOW_LOCAL_PROD_TEST || '').trim().toLowerCase() === 'true';
    if (!dbUrl) {
      errors.push('DATABASE_URL is required in production.');
    } else {
      if (dbUrl.includes('quickmart_dev_change_me')) {
        errors.push('Production DATABASE_URL must not use default development password.');
      }
      if (!allowLocalProdTest && isLocalhostUrl(dbUrl)) {
        errors.push('Production DATABASE_URL must not target localhost or 127.0.0.1.');
      }
    }

    const corsOrigin = String(env.CORS_ORIGIN || '').trim();
    if (!corsOrigin) {
      errors.push('Explicit CORS_ORIGIN allowlist is required in production.');
    } else if (!allowLocalProdTest && isLocalhostUrl(corsOrigin)) {
      errors.push('Production CORS_ORIGIN must not allow localhost origins.');
    }

    if (razorpayKeyId.startsWith('rzp_test_') && allowLiveRazorpay) {
      errors.push('ALLOW_LIVE_RAZORPAY=true conflicts with a rzp_test_* RAZORPAY_KEY_ID.');
    }
    if (!allowLiveRazorpay && razorpayKeyId.startsWith('rzp_test_')) {
      warnings.push('Razorpay remains in Test Mode in production until explicit live approval.');
    }
  }

  return {
    valid: errors.length === 0,
    env: appEnv,
    errors,
    warnings,
  };
}

export function assertEnvironmentSafetyOnBoot(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const result = validateEnvironmentSafety(env);
  if (!result.valid) {
    throw new Error(
      `[QuickMart EnvSafety] Invalid ${result.env} configuration: ${result.errors.join(' | ')}`
    );
  }
  for (const w of result.warnings) {
    console.warn(`[QuickMart EnvSafety] ${w}`);
  }
  return result.env;
}

export const STAGING_ADMIN_PORTAL_ORIGIN = 'https://quickmart-admin-staging.vercel.app';
export const STAGING_CUSTOMER_PREVIEW_ORIGIN =
  'https://quickmart-pmz40vubq-ravalika456891.vercel.app';

export function resolveCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const appEnv = resolveAppEnv(env);
  const raw = String(env.CORS_ORIGIN || '').trim();
  const parsed = raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (parsed.length > 0) {
    if (appEnv === 'staging') {
      const merged = [...parsed];
      if (!merged.includes(STAGING_ADMIN_PORTAL_ORIGIN)) {
        merged.push(STAGING_ADMIN_PORTAL_ORIGIN);
      }
      if (!merged.includes(STAGING_CUSTOMER_PREVIEW_ORIGIN)) {
        merged.push(STAGING_CUSTOMER_PREVIEW_ORIGIN);
      }
      return merged;
    }
    return parsed;
  }

  if (appEnv === 'production') {
    throw new Error('[QuickMart EnvSafety] CORS_ORIGIN must be explicitly set in production.');
  }

  return [
    'http://localhost:5173',
    'http://localhost:8081',
    STAGING_ADMIN_PORTAL_ORIGIN,
    STAGING_CUSTOMER_PREVIEW_ORIGIN,
  ];
}
