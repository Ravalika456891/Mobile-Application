import { BadRequestException } from '@nestjs/common';

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const BLOCKED_EXTENSIONS = /\.(svg|html?|xhtml|js|mjs|cjs|php|exe|sh|pdf|zip|xml|json)$/i;
const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|avif)$/i;

export interface ImageValidationResult {
  valid: boolean;
  url: string;
  reachable?: boolean;
  statusCode?: number;
  contentType?: string | null;
  error?: string;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // Block IPv4 private / loopback / link-local ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  // Block IPv6 link-local / unique-local
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  return false;
}

export function validateImageUrlFormat(rawUrl: string): { valid: true; url: string } | { valid: false; url: string; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, url: '', error: 'Image URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, url: trimmed, error: 'Enter a valid absolute HTTPS image URL (e.g. https://...).' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, url: trimmed, error: 'Only HTTPS image URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, url: trimmed, error: 'Image URLs must not contain embedded credentials.' };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return { valid: false, url: trimmed, error: 'Image host is not allowed.' };
  }
  const pathname = parsed.pathname || '';
  if (BLOCKED_EXTENSIONS.test(pathname)) {
    return { valid: false, url: trimmed, error: 'Unsupported file type. Use JPEG, PNG, WebP, GIF, or AVIF.' };
  }
  return { valid: true, url: trimmed };
}

/**
 * Synchronous guard used during product/category saves.
 * Allows empty string (when intentionally omitting/clearing) and rejects unsafe URLs.
 */
export function assertSafeProductImageUrl(rawUrl: string | undefined): string | undefined {
  if (rawUrl === undefined) return undefined;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return '';
  const check = validateImageUrlFormat(trimmed);
  if (!check.valid) {
    throw new BadRequestException(check.error);
  }
  return check.url;
}

/**
 * Checks format, SSRF safety, HTTP availability, and image MIME type.
 */
export async function validateRemoteImageUrl(rawUrl: string): Promise<ImageValidationResult> {
  const fmt = validateImageUrlFormat(rawUrl);
  if (!fmt.valid) {
    return { valid: false, url: fmt.url, reachable: false, error: fmt.error };
  }

  const probe = async (method: 'HEAD' | 'GET'): Promise<Response> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      return await fetch(fmt.url, {
        method,
        redirect: 'follow',
        signal: ctrl.signal,
        headers: method === 'GET' ? { Range: 'bytes=0-0' } : undefined,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await probe('HEAD');
    if (res.status === 405 || res.status === 403) {
      res = await probe('GET');
    }
    const contentTypeRaw = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isOk = res.status >= 200 && res.status < 300;
    if (!isOk) {
      return {
        valid: false,
        url: fmt.url,
        reachable: false,
        statusCode: res.status,
        contentType: contentTypeRaw || null,
        error: `Image URL returned HTTP ${res.status}.`,
      };
    }

    const pathname = new URL(fmt.url).pathname || '';
    const hasAllowedExt = IMAGE_EXTENSION.test(pathname);
    if (contentTypeRaw && !ALLOWED_IMAGE_MIME_TYPES.has(contentTypeRaw)) {
      return {
        valid: false,
        url: fmt.url,
        reachable: true,
        statusCode: res.status,
        contentType: contentTypeRaw,
        error: `Unsupported Content-Type "${contentTypeRaw}". Use JPEG, PNG, WebP, GIF, or AVIF.`,
      };
    }
    if (!contentTypeRaw && !hasAllowedExt) {
      return {
        valid: false,
        url: fmt.url,
        reachable: true,
        statusCode: res.status,
        contentType: null,
        error: 'Could not verify image file type (missing Content-Type and image extension).',
      };
    }

    return {
      valid: true,
      url: fmt.url,
      reachable: true,
      statusCode: res.status,
      contentType: contentTypeRaw || null,
    };
  } catch (err) {
    const msg = (err as { name?: string; message?: string })?.name === 'AbortError'
      ? 'Image URL timed out after 5 seconds.'
      : `Could not reach image URL: ${(err as { message?: string })?.message || 'network error'}`;
    return { valid: false, url: fmt.url, reachable: false, error: msg };
  }
}
