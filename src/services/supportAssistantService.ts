import supportKBData from '../data/supportKnowledgeBase.json';
import { Order, SupportTicket, SupportTicketCategory } from '../types';
import { sanitizeUntrustedInput } from './voiceAndScanService';

export interface SupportKBTopic {
  id: string;
  title: string;
  keywords: string[];
  answer: string;
  suggestedCategory: SupportTicketCategory | null;
  requiresOrderCheck: boolean;
}

export const SUPPORT_KB_TOPICS: SupportKBTopic[] = supportKBData.topics as SupportKBTopic[];

export interface SupportTicketDraft {
  suggestedOrderId: string;
  category: SupportTicketCategory;
  description: string;
  requiresCustomerConfirmation: true;
}

export interface SupportAssistantReply {
  query: string;
  matchedTopic: SupportKBTopic | null;
  verifiedOrderSummary: string | null;
  verifiedTicketSummary: string | null;
  answer: string;
  sensitiveDataBlocked: boolean;
  escalationSuggested: boolean;
  ticketDraft: SupportTicketDraft | null;
  note: string;
}

/**
 * Detect attempts by user text to share OTP, CVV, PIN, passwords, or raw card numbers.
 */
export const containsSensitiveSecret = (
  rawText: string
): { hasSecret: boolean; label: string | null } => {
  const text = String(rawText || '');
  if (/\b(?:otp|cvv|pin|password|passcode)\s*(?:is|:|=)?\s*\d{3,8}/i.test(text)) {
    return { hasSecret: true, label: 'OTP / CVV / PIN / Password' };
  }
  if (/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(text)) {
    return { hasSecret: true, label: 'Card Number' };
  }
  if (/my\s+(?:password|cvv|otp|atm\s+pin)\b/i.test(text)) {
    return { hasSecret: true, label: 'Account Credential' };
  }
  return { hasSecret: false, label: null };
};

export const resolveSupportQuery = (params: {
  query: string;
  orders: Order[];
  tickets: SupportTicket[];
  selectedOrderId?: string;
}): SupportAssistantReply => {
  const clean = sanitizeUntrustedInput(params.query, 450);

  // Never collect or echo OTP/CVV/password/card numbers
  const secretCheck = containsSensitiveSecret(clean);
  if (secretCheck.hasSecret) {
    return {
      query: '[REDACTED FOR SECURITY]',
      matchedTopic: null,
      verifiedOrderSummary: null,
      verifiedTicketSummary: null,
      answer:
        'Security Warning: Never share your OTP, CVV, PIN, password, or full card number in support messages. QuickMart Support will NEVER ask for these details.',
      sensitiveDataBlocked: true,
      escalationSuggested: false,
      ticketDraft: null,
      note: `Blocked sensitive credential pattern (${secretCheck.label}).`,
    };
  }

  if (!clean) {
    return {
      query: '',
      matchedTopic: null,
      verifiedOrderSummary: null,
      verifiedTicketSummary: null,
      answer:
        'Describe your issue (e.g., delivery timing, missing/damaged item, refund policy, coupon eligibility, or payment hold).',
      sensitiveDataBlocked: false,
      escalationSuggested: false,
      ticketDraft: null,
      note: 'Deterministic QuickMart Support Knowledge Base.',
    };
  }

  const lower = clean.toLowerCase();

  // Score KB topics by keyword hits
  let bestTopic: SupportKBTopic | null = null;
  let bestScore = 0;
  for (const topic of SUPPORT_KB_TOPICS) {
    let score = 0;
    for (const kw of topic.keywords) {
      if (lower.includes(kw.toLowerCase())) {
        score += kw.includes(' ') ? 3 : 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestTopic = topic;
    }
  }

  // Locate verified order either explicitly named, selected in UI, or most recent when order check is helpful
  const matchedKnownOrder = params.orders.find((o) =>
    clean.toLowerCase().includes(o.id.toLowerCase())
  );
  const orderIdMatch = clean.match(/\b((?:ORD|QM)[-_][A-Za-z0-9-]+|(?:ORD|QM)\d+)\b/i);
  const targetOrder: Order | undefined = matchedKnownOrder
    ? matchedKnownOrder
    : orderIdMatch
    ? params.orders.find((o) => o.id.toLowerCase() === orderIdMatch[1].toLowerCase())
    : params.selectedOrderId
    ? params.orders.find((o) => o.id === params.selectedOrderId)
    : bestTopic?.requiresOrderCheck
    ? params.orders[0]
    : undefined;

  const verifiedOrderSummary = targetOrder
    ? `Verified Order ${targetOrder.id}: Status "${targetOrder.status}", Total ₹${targetOrder.total}, ${targetOrder.items.length} item(s).`
    : orderIdMatch
    ? `Order ID "${orderIdMatch[1]}" was not found in your verified order history.`
    : null;

  // Locate matching verified support ticket status
  const activeTicket = targetOrder
    ? params.tickets.find((t) => t.orderId === targetOrder.id)
    : params.tickets[0];
  const verifiedTicketSummary = activeTicket
    ? `Existing Ticket ${activeTicket.ticketId} (${activeTicket.category}): Status "${activeTicket.status}" — Auto-refund approval: Disabled.`
    : null;

  const isEscalationAsk =
    /(escalate|ticket|human|agent|complaint|missing|damaged|incorrect|wrong|not received|refund|cancel|payment fail|debited)/i.test(
      lower
    );

  const suggestedCategory: SupportTicketCategory =
    bestTopic?.suggestedCategory || 'Order not received';

  const ticketDraft: SupportTicketDraft | null =
    isEscalationAsk && targetOrder
      ? {
          suggestedOrderId: targetOrder.id,
          category: suggestedCategory,
          description: `[Via Support Assistant] ${clean}`,
          requiresCustomerConfirmation: true,
        }
      : null;

  let answer = bestTopic
    ? bestTopic.answer
    : 'I checked QuickMart support policies. If your query relates to a specific order, select the order below to inspect verified status or submit an official Support Ticket.';

  if (verifiedOrderSummary) {
    answer = `${answer}\n\n${verifiedOrderSummary}`;
  }
  if (verifiedTicketSummary && (bestTopic?.requiresOrderCheck || /ticket|status|refund/i.test(lower))) {
    answer = `${answer}\n${verifiedTicketSummary}`;
  }
  if (isEscalationAsk && !targetOrder && params.orders.length === 0) {
    answer = `${answer}\n\nNo past orders are linked to this account yet, so an order-specific ticket cannot be created.`;
  }

  return {
    query: clean,
    matchedTopic: bestTopic,
    verifiedOrderSummary,
    verifiedTicketSummary,
    answer,
    sensitiveDataBlocked: false,
    escalationSuggested: isEscalationAsk && Boolean(targetOrder),
    ticketDraft,
    note: 'Verified deterministic support policy • Refunds and order changes always require manual review and confirmation.',
  };
};
