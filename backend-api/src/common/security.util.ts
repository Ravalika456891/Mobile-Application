export const validateStrongPassword = (
  password: string
): { valid: boolean; reason?: string } => {
  if (!password || password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password must not exceed 128 characters.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one lowercase letter.' };
  }
  if (!/\d/.test(password)) {
    return { valid: false, reason: 'Password must include at least one digit.' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one special character.' };
  }
  return { valid: true };
};

export const sanitizeText = (raw: string, maxLen = 500): string => {
  return String(raw || '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
};

export const containsSensitivePaymentSecret = (text: string): boolean => {
  const s = String(text || '').toLowerCase();
  if (/\b(?:\d[ -]?){13,19}\b/.test(s)) return true; // Credit/debit PAN pattern
  if (/\b(?:cvv|cvc|upi\s*pin|atm\s*pin|otp)\b[:\s-]*(?:\d{3,6})?\b/i.test(s) && /\d{3,6}/.test(s)) {
    return true;
  }
  if (/\bmy\s+(?:otp|cvv|pin)\s+is\b/i.test(s)) return true;
  return false;
};

export const isValidIndianPincode = (pin: string): boolean => /^[1-9][0-9]{5}$/.test(String(pin || '').trim());
