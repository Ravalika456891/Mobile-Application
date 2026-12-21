import * as crypto from 'crypto';

export const DEFAULT_FIREBASE_PROJECT_ID = 'quickmart-9d228';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let cacheExpiresAtMs = 0;

export class FirebaseCertFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirebaseCertFetchError';
  }
}

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  fullName?: string;
  phoneNumber?: string;
  isAdminClaim: boolean;
}

function decodeBase64UrlJson<T = any>(segment: string): T {
  const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cacheExpiresAtMs > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  let res: Response;
  try {
    res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, { method: 'GET' });
  } catch (err: any) {
    throw new FirebaseCertFetchError(
      `Unable to reach Firebase public key service: ${err?.message || 'network error'}`
    );
  }
  if (!res.ok) {
    throw new FirebaseCertFetchError(
      `Unable to fetch Firebase public keys (HTTP ${res.status}).`
    );
  }

  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  cachedCerts = certs;
  cacheExpiresAtMs = now + maxAgeSec * 1000;
  return cachedCerts;
}

/**
 * Cryptographically verifies a Firebase Authentication ID token against Google's X.509 certificates
 * for the configured Firebase project (`quickmart-9d228`).
 */
export async function verifyFirebaseIdToken(
  idToken: string,
  options?: {
    projectId?: string;
    certsOverride?: Record<string, string>;
    nowSec?: number;
  }
): Promise<VerifiedFirebaseToken> {
  const raw = String(idToken || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, any>;
  try {
    header = decodeBase64UrlJson(headerSeg);
    payload = decodeBase64UrlJson(payloadSeg);
  } catch {
    throw new Error('Invalid Firebase ID token encoding.');
  }

  if (header?.alg !== 'RS256' || !header?.kid) {
    throw new Error('Unsupported Firebase ID token header.');
  }

  let certPem: string | undefined;
  if (options?.certsOverride) {
    certPem = options.certsOverride[header.kid];
  } else {
    let certs = await fetchGooglePublicCerts(false);
    certPem = certs[header.kid];
    if (!certPem) {
      certs = await fetchGooglePublicCerts(true);
      certPem = certs[header.kid];
    }
  }

  if (!certPem) {
    throw new Error('Firebase signing key was not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const signatureValid = verifier.verify(certPem, Buffer.from(sigSeg, 'base64url'));
  if (!signatureValid) {
    throw new Error('Firebase ID token signature verification failed.');
  }

  const projectId = String(
    options?.projectId || process.env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID
  ).trim();
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error(`Firebase token audience mismatch (expected ${projectId}).`);
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error(`Firebase token issuer mismatch (expected ${expectedIssuer}).`);
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Firebase token subject (uid) is missing or invalid.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued-at timestamp is invalid.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('Firebase auth_time timestamp is invalid.');
  }

  const isAdminClaim = Boolean(
    payload.admin === true ||
      (Array.isArray(payload.roles) &&
        payload.roles.some((r: unknown) => String(r) !== 'customer'))
  );

  return {
    uid: payload.sub.trim(),
    email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
    emailVerified: Boolean(payload.email_verified),
    fullName: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    phoneNumber: typeof payload.phone_number === 'string' ? payload.phone_number.trim() : undefined,
    isAdminClaim,
  };
}
