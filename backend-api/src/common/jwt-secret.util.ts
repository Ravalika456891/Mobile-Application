import * as crypto from 'crypto';

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

export function resolveJwtAccessSecret(): string {
  const configured = String(process.env.JWT_ACCESS_SECRET || '').trim();
  const resolvedEnv = String(process.env.APP_ENV || process.env.NODE_ENV || '')
    .trim()
    .toLowerCase();
  const isProd = resolvedEnv === 'production' || resolvedEnv === 'prod';

  if (isProd) {
    if (
      !configured ||
      configured.length < 32 ||
      /replace_with|change_in_prod/i.test(configured)
    ) {
      throw new Error(
        'FATAL: JWT_ACCESS_SECRET must be at least 32 non-placeholder characters in production.'
      );
    }
    return configured;
  }

  return configured.length >= 16 ? configured : EPHEMERAL_DEV_SECRET;
}
