import * as crypto from 'crypto';

export type PaymentEnvironment = 'test' | 'live';

export interface RazorpayServerConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  environment: PaymentEnvironment;
  allowSamplePricesForTestMode: boolean;
}

const SENSITIVE_KEY_PATTERN =
  /secret|token|signature|authorization|password|cvv|card|pin|otp|keysecret|webhooksecret|prescription|diagnosis|medical|protectedfixtureref/i;

/**
 * Redact sensitive fields recursively before writing any structured server log.
 */
export function redactSensitiveData(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input.length > 256 ? `${input.slice(0, 64)}...[REDACTED_LONG]` : input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v);
      }
    }
    return out;
  }
  return input;
}

/**
 * Load & validate server-side Razorpay configuration from environment variables.
 * Enforces strict Test Mode isolation so live payments can NEVER be enabled accidentally.
 */
export function loadRazorpayServerConfig(
  env: Record<string, string | undefined> = process.env
): RazorpayServerConfig {
  const environment: PaymentEnvironment =
    env.PAYMENT_ENVIRONMENT === 'live' ? 'live' : 'test';
  const keyId = String(env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = String(env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const allowSamplePricesForTestMode =
    environment === 'test' && String(env.ALLOW_SAMPLE_PRICES_FOR_TEST_MODE || 'true') === 'true';

  if (!keyId || !keySecret) {
    throw new Error(
      'SERVER_CONFIG_ERROR: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be configured on the server.'
    );
  }

  // Strict test/live credential separation (Task 13)
  if (environment === 'test' && !keyId.startsWith('rzp_test_')) {
    throw new Error(
      'SECURITY_VIOLATION: Test environment requires a Razorpay Test Key ID (rzp_test_*). Live keys are blocked.'
    );
  }
  if (environment === 'live' && !keyId.startsWith('rzp_live_')) {
    throw new Error(
      'SECURITY_VIOLATION: Live environment requires an approved Razorpay Live Key ID (rzp_live_*).'
    );
  }

  return {
    keyId,
    keySecret,
    webhookSecret,
    environment,
    allowSamplePricesForTestMode,
  };
}

/**
 * Constant-time hex digest comparison to prevent timing attacks.
 */
export function timingSafeHexEquals(expectedHex: string, providedHex: string): boolean {
  if (!expectedHex || !providedHex) return false;
  const a = Buffer.from(expectedHex.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(providedHex.trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Generate & verify Razorpay Standard Checkout HMAC SHA-256 signature.
 * MUST use the original `serverRazorpayOrderId` stored on the server — never trust client order_id!
 */
export function generatePaymentSignature(
  serverRazorpayOrderId: string,
  razorpayPaymentId: string,
  keySecret: string
): string {
  return crypto
    .createHmac('sha256', keySecret)
    .update(`${serverRazorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
}

export function verifyPaymentSignature(params: {
  serverRazorpayOrderId: string;
  razorpayPaymentId: string;
  providedSignature: string;
  keySecret: string;
}): boolean {
  const expected = generatePaymentSignature(
    params.serverRazorpayOrderId,
    params.razorpayPaymentId,
    params.keySecret
  );
  return timingSafeHexEquals(expected, params.providedSignature);
}

/**
 * Generate & verify Razorpay Webhook HMAC SHA-256 signature against the EXACT raw request body bytes.
 */
export function generateWebhookSignature(
  rawBody: Buffer | string,
  webhookSecret: string
): string {
  return crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(params: {
  rawBody: Buffer | string;
  providedSignature: string;
  webhookSecret: string;
}): boolean {
  if (!params.webhookSecret || !params.providedSignature) return false;
  const expected = generateWebhookSignature(params.rawBody, params.webhookSecret);
  return timingSafeHexEquals(expected, params.providedSignature);
}

/**
 * Firestore-backed sliding-window rate limiter for payment endpoints (Task 13).
 */
export async function enforceRateLimit(
  db: FirebaseFirestore.Firestore,
  bucketKey: string,
  maxRequests: number = 15,
  windowMs: number = 60_000
): Promise<void> {
  const now = Date.now();
  const ref = db.collection('rateLimits').doc(bucketKey.replace(/[^a-zA-Z0-9_-]/g, '_'));

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() || {} : {};
    const windowStart = Number(data.windowStartMs || 0);
    const count = Number(data.count || 0);

    if (now - windowStart > windowMs) {
      tx.set(ref, { windowStartMs: now, count: 1, updatedAtMs: now });
      return;
    }

    if (count >= maxRequests) {
      throw new Error('RATE_LIMITED: Too many payment requests. Please wait a minute and retry.');
    }

    tx.update(ref, { count: count + 1, updatedAtMs: now });
  });
}

/**
 * Firebase App Check readiness flag (Phase 11):
 * Keep `false` until Play Integrity (Android), App Attest (iOS), and reCAPTCHA Enterprise (Web)
 * are verified in staging so legitimate clients are never locked out.
 */
export const APP_CHECK_ENFORCE_READY = false;

/**
 * Reject oversized JSON payloads before database reads/writes to prevent DoS / memory abuse.
 */
export function assertSafePayloadSize(
  payload: unknown,
  maxBytes: number = 65_536
): void {
  const serialized = JSON.stringify(payload ?? {});
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > maxBytes) {
    throw new Error(
      `PAYLOAD_TOO_LARGE: Request payload (${byteLength} bytes) exceeds allowed limit of ${maxBytes} bytes.`
    );
  }
}
