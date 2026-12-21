import deliveryConfigData from '../data/deliveryOptionsConfig.json';
import {
  CartItem,
  DeliveryType,
  PackagingPreference,
  ServiceabilityEvaluation,
} from '../types';
import { containsSensitiveSecret } from './supportAssistantService';
import { sanitizeUntrustedInput } from './voiceAndScanService';

export interface ScheduledSlotOption {
  id: string;
  label: string;
  startHour: number;
  endHour: number;
  available: boolean;
  disabledReason?: string;
}

export interface DeliveryOptionDescriptor {
  id: DeliveryType;
  label: string;
  subtitle: string;
  etaDisplay: string | null;
  feePaise: number;
  available: boolean;
  unavailableReason?: string;
  isDefaultRecommended: boolean;
  conditionNote: string;
  isLocalPrototype: true;
}

export interface PackagingOptionDescriptor {
  id: PackagingPreference;
  label: string;
  description: string;
  feePaise: number;
}

export const DELIVERY_CONFIG = deliveryConfigData;

export const PACKAGING_OPTIONS: PackagingOptionDescriptor[] =
  DELIVERY_CONFIG.packagingOptions as PackagingOptionDescriptor[];

export const PACKAGING_HYGIENE_NOTICE =
  'Food hygiene and leak/damage protection remain active on all orders; minimal packaging skips optional extra carry bags only.';

export const GIFT_WRAP_FEE_PAISE = Number(DELIVERY_CONFIG.giftOptions?.giftWrapFeePaise ?? 2900);

const isPharmacyOrRxItem = (item: CartItem): boolean => {
  const p = item.product;
  if (!p) return false;
  if ((p as any).prescriptionRequired || (p as any).isPrescriptionRequired) return true;
  const cat = String(p.category || '').toLowerCase();
  return cat === 'pharmacy' || cat === 'pharmacy-healthcare';
};

const isFreshCafeItem = (item: CartItem): boolean => {
  const cat = String(item.product?.category || '').toLowerCase();
  return cat === 'cafe' || cat === 'cafe-food' || cat === 'bakery';
};

/**
 * Validate requested deliveryType safely against whitelist to prevent client fee manipulation.
 */
export const normalizeDeliveryType = (raw?: string | null): DeliveryType => {
  if (raw === 'express' || raw === 'standard' || raw === 'saver' || raw === 'scheduled') {
    return raw;
  }
  return 'standard';
};

export const normalizePackagingPreference = (raw?: string | null): PackagingPreference => {
  if (raw === 'minimal_no_bag' || raw === 'reusable_where_available' || raw === 'standard') {
    return raw;
  }
  return 'standard';
};

/**
 * Format Date as YYYY-MM-DD in local calendar.
 */
export const formatLocalYmd = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/**
 * Return upcoming selectable dates (today + horizonDays) for Scheduled Delivery.
 */
export const getSelectableScheduledDates = (
  now: Date = new Date()
): Array<{ ymd: string; label: string }> => {
  const horizon = Math.max(1, Math.min(14, Number(DELIVERY_CONFIG.scheduled.horizonDays || 7)));
  const out: Array<{ ymd: string; label: string }> = [];
  for (let offset = 0; offset < horizon; offset += 1) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const ymd = formatLocalYmd(dt);
    const label =
      offset === 0
        ? 'Today'
        : offset === 1
        ? 'Tomorrow'
        : dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    out.push({ ymd, label });
  }
  return out;
};

/**
 * Evaluate available scheduled delivery slots for a given YYYY-MM-DD date.
 * Strictly blocks past dates and slots starting within `minLeadMinutes` (60 min) of `now`.
 */
export const getAvailableTimeSlotsForDate = (
  dateYmd: string,
  now: Date = new Date()
): ScheduledSlotOption[] => {
  const todayYmd = formatLocalYmd(now);
  const isPastDate = dateYmd < todayYmd;
  const isToday = dateYmd === todayYmd;
  const leadMs = Number(DELIVERY_CONFIG.scheduled.minLeadMinutes || 60) * 60 * 1000;

  return (DELIVERY_CONFIG.scheduled.timeSlots || []).map((slot) => {
    if (isPastDate) {
      return {
        ...slot,
        available: false,
        disabledReason: 'Past date cannot be scheduled',
      };
    }
    if (isToday) {
      const slotStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        slot.startHour,
        0,
        0,
        0
      );
      if (slotStart.getTime() <= now.getTime() + leadMs) {
        return {
          ...slot,
          available: false,
          disabledReason: 'Slot passed or within 60-min cutoff',
        };
      }
    }
    return { ...slot, available: true };
  });
};

export const validateScheduledSelection = (
  dateYmd?: string | null,
  slotIdOrLabel?: string | null,
  now: Date = new Date()
): { valid: boolean; error?: string; slotLabel?: string } => {
  const cleanDate = String(dateYmd || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    return { valid: false, error: 'Please select a valid delivery date.' };
  }
  const todayYmd = formatLocalYmd(now);
  if (cleanDate < todayYmd) {
    return { valid: false, error: 'Past delivery dates cannot be selected.' };
  }
  const maxDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + Number(DELIVERY_CONFIG.scheduled.horizonDays || 7)
  );
  if (cleanDate > formatLocalYmd(maxDate)) {
    return { valid: false, error: 'Selected date exceeds scheduled delivery window.' };
  }

  const slots = getAvailableTimeSlotsForDate(cleanDate, now);
  const matched = slots.find(
    (s) => s.id === slotIdOrLabel || s.label === slotIdOrLabel
  );
  if (!matched) {
    return { valid: false, error: 'Please choose a valid delivery time slot.' };
  }
  if (!matched.available) {
    return {
      valid: false,
      error: matched.disabledReason || 'Selected time slot is no longer available.',
    };
  }
  return { valid: true, slotLabel: matched.label };
};

/**
 * Compute authoritative integer-paise delivery and optional gift wrap fees
 * from config + cart + serviceability (prevents arbitrary client-side price tampering).
 */
export const computeValidatedDeliveryAndGiftFees = (params: {
  deliveryType?: DeliveryType | null;
  baseStandardFeePaise: number;
  subtotalPaise: number;
  isServiceable: boolean;
  hasCartItems: boolean;
  cart?: CartItem[];
  isGift?: boolean;
  giftWrapEnabled?: boolean;
}): {
  deliveryType: DeliveryType;
  deliveryFeePaise: number;
  giftPackagingFeePaise: number;
} => {
  const type = normalizeDeliveryType(params.deliveryType);
  if (!params.hasCartItems || params.subtotalPaise <= 0) {
    return { deliveryType: type, deliveryFeePaise: 0, giftPackagingFeePaise: 0 };
  }

  const hasRx = (params.cart || []).some(isPharmacyOrRxItem);
  const stdFee = Math.max(0, Math.round(params.baseStandardFeePaise));
  let fee = stdFee;

  if (type === 'express') {
    fee = hasRx ? stdFee : stdFee + Number(DELIVERY_CONFIG.express.surchargePaise || 1500);
  } else if (type === 'saver') {
    if (stdFee > 0) {
      const reduced = stdFee - Number(DELIVERY_CONFIG.saver.discountOffStandardPaise || 1000);
      fee = Math.max(Number(DELIVERY_CONFIG.saver.minFeePaise || 1000), reduced);
    } else {
      fee = 0;
    }
  } else if (type === 'scheduled') {
    fee = stdFee + Number(DELIVERY_CONFIG.scheduled.surchargePaise || 0);
  }

  const giftPackagingFeePaise =
    Boolean(params.isGift) && Boolean(params.giftWrapEnabled) ? GIFT_WRAP_FEE_PAISE : 0;

  return {
    deliveryType: type,
    deliveryFeePaise: Math.max(0, fee),
    giftPackagingFeePaise,
  };
};

/**
 * Retrieve all supported flexible delivery options with eligibility checks and honest
 * ETA display (never invents delivery times if zone config has `estimatedDelivery: null`).
 */
export const getAvailableDeliveryOptions = (params: {
  cart: CartItem[];
  serviceability?: ServiceabilityEvaluation | null;
  baseStandardFeePaise: number;
  itemSubtotalPaise: number;
}): DeliveryOptionDescriptor[] => {
  const serviceable = Boolean(params.serviceability?.isServiceable);
  const zoneEta = params.serviceability?.estimatedDelivery || null;
  const hasRx = (params.cart || []).some(isPharmacyOrRxItem);
  const hasCafe = (params.cart || []).some(isFreshCafeItem);

  const expressFee = computeValidatedDeliveryAndGiftFees({
    deliveryType: 'express',
    baseStandardFeePaise: params.baseStandardFeePaise,
    subtotalPaise: params.itemSubtotalPaise,
    isServiceable: serviceable,
    hasCartItems: params.cart.length > 0,
    cart: params.cart,
  }).deliveryFeePaise;

  const saverFee = computeValidatedDeliveryAndGiftFees({
    deliveryType: 'saver',
    baseStandardFeePaise: params.baseStandardFeePaise,
    subtotalPaise: params.itemSubtotalPaise,
    isServiceable: serviceable,
    hasCartItems: params.cart.length > 0,
    cart: params.cart,
  }).deliveryFeePaise;

  const scheduledFee = computeValidatedDeliveryAndGiftFees({
    deliveryType: 'scheduled',
    baseStandardFeePaise: params.baseStandardFeePaise,
    subtotalPaise: params.itemSubtotalPaise,
    isServiceable: serviceable,
    hasCartItems: params.cart.length > 0,
    cart: params.cart,
  }).deliveryFeePaise;

  return [
    {
      id: 'standard',
      label: DELIVERY_CONFIG.standard.label,
      subtitle: DELIVERY_CONFIG.standard.subtitle,
      etaDisplay: zoneEta,
      feePaise: params.baseStandardFeePaise,
      available: serviceable,
      unavailableReason: serviceable ? undefined : 'Select a serviceable delivery PIN code',
      isDefaultRecommended: serviceable,
      conditionNote: 'Default standard dispatch for this service zone',
      isLocalPrototype: true,
    },
    {
      id: 'express',
      label: DELIVERY_CONFIG.express.label,
      subtitle: DELIVERY_CONFIG.express.subtitle,
      etaDisplay: zoneEta ? `Priority (${zoneEta})` : null,
      feePaise: expressFee,
      available: serviceable && !hasRx,
      unavailableReason: !serviceable
        ? 'Select a serviceable PIN code'
        : hasRx
        ? 'Rx medicines require verification before dispatch'
        : undefined,
      isDefaultRecommended: false,
      conditionNote: 'Priority surge applies (prototype configuration)',
      isLocalPrototype: true,
    },
    {
      id: 'saver',
      label: DELIVERY_CONFIG.saver.label,
      subtitle: DELIVERY_CONFIG.saver.subtitle,
      etaDisplay: null,
      feePaise: saverFee,
      available: serviceable,
      unavailableReason: serviceable ? undefined : 'Select a serviceable PIN code',
      isDefaultRecommended: false,
      conditionNote:
        params.baseStandardFeePaise === 0
          ? 'Already FREE above threshold'
          : 'Flexible non-priority delivery window lowers standard fee',
      isLocalPrototype: true,
    },
    {
      id: 'scheduled',
      label: DELIVERY_CONFIG.scheduled.label,
      subtitle: DELIVERY_CONFIG.scheduled.subtitle,
      etaDisplay: 'Selected date & slot',
      feePaise: scheduledFee,
      available: serviceable && !hasCafe,
      unavailableReason: !serviceable
        ? 'Select a serviceable PIN code'
        : hasCafe
        ? 'Fresh Café items require immediate dispatch'
        : undefined,
      isDefaultRecommended: false,
      conditionNote: '60-minute advance booking required; local prototype schedule',
      isLocalPrototype: true,
    },
  ];
};

export interface ValidatedGiftOrder {
  isGift: boolean;
  giftRecipient: string | null;
  giftMessage: string | null;
  giftWrapEnabled: boolean;
  giftHidePrices: boolean;
  giftPackagingFeePaise: number;
  invoiceRetained: true;
  noRecipientPromotions: true;
}

export const validateGiftOrderInput = (params: {
  isGift: boolean;
  giftRecipient?: string | null;
  giftMessage?: string | null;
  giftWrapEnabled?: boolean;
  giftHidePrices?: boolean;
}): { valid: boolean; error?: string; value: ValidatedGiftOrder } => {
  if (!params.isGift) {
    return {
      valid: true,
      value: {
        isGift: false,
        giftRecipient: null,
        giftMessage: null,
        giftWrapEnabled: false,
        giftHidePrices: false,
        giftPackagingFeePaise: 0,
        invoiceRetained: true,
        noRecipientPromotions: true,
      },
    };
  }

  const maxLen = Number(DELIVERY_CONFIG.giftOptions?.maxMessageLength || 160);
  const recipient = sanitizeUntrustedInput(params.giftRecipient || '', 60);
  const message = sanitizeUntrustedInput(params.giftMessage || '', maxLen);

  if (recipient.length < 2) {
    return {
      valid: false,
      error: 'Please enter the gift recipient name (at least 2 characters).',
      value: {
        isGift: true,
        giftRecipient: null,
        giftMessage: null,
        giftWrapEnabled: false,
        giftHidePrices: Boolean(params.giftHidePrices),
        giftPackagingFeePaise: 0,
        invoiceRetained: true,
        noRecipientPromotions: true,
      },
    };
  }

  const secretCheck = containsSensitiveSecret(`${recipient} ${message}`);
  if (secretCheck.hasSecret) {
    return {
      valid: false,
      error: `Gift note cannot contain sensitive details (${secretCheck.label}).`,
      value: {
        isGift: true,
        giftRecipient: recipient,
        giftMessage: null,
        giftWrapEnabled: false,
        giftHidePrices: Boolean(params.giftHidePrices),
        giftPackagingFeePaise: 0,
        invoiceRetained: true,
        noRecipientPromotions: true,
      },
    };
  }

  const giftWrapEnabled = Boolean(params.giftWrapEnabled);
  return {
    valid: true,
    value: {
      isGift: true,
      giftRecipient: recipient,
      giftMessage: message || null,
      giftWrapEnabled,
      giftHidePrices: Boolean(params.giftHidePrices),
      giftPackagingFeePaise: giftWrapEnabled ? GIFT_WRAP_FEE_PAISE : 0,
      invoiceRetained: true,
      noRecipientPromotions: true,
    },
  };
};
