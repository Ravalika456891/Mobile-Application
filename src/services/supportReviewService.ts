/**
 * QuickMart Customer Support Tickets & Order Reviews Service (Phase 8 — Tasks 10 & 11)
 *
 * - Support Tickets stored at `supportTickets/{ticketId}` with unique ID & status tracking.
 *   Never automatically approves refunds based on customer complaints (`autoRefundApproved: false`).
 * - Order Reviews stored at `reviews/{reviewId}` using deterministic ID `rev_{orderId}_{uid}`
 *   to prevent duplicate reviews for the same order, allowed ONLY for verified delivered orders.
 */

import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from '@react-native-firebase/firestore';
import { getFirebaseFirestore } from './firebase';
import { OrderReview, SupportTicket, SupportTicketCategory } from '../types';

export const SUPPORT_TICKET_CATEGORIES: SupportTicketCategory[] = [
  'Order not received',
  'Missing products',
  'Damaged products',
  'Incorrect products',
  'Payment issues',
  'Refund issues',
  'Delivery delays',
  'Cancellation requests',
];

export const PRODUCT_QUALITY_ISSUES = [
  'Damaged packaging',
  'Expired or stale item',
  'Wrong weight / quantity',
  'Missing item',
  'Temperature / freshness issue',
];

const toIso = (val: any): string => {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
};

export const generateSupportTicketId = (): string => {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TKT-${ts}-${rand}`;
};

export const buildDeterministicReviewId = (orderId: string, uid: string): string => {
  const cleanOrder = orderId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `rev_${cleanOrder}_${cleanUid}`;
};

/**
 * Create a customer support ticket in Firestore `supportTickets/{ticketId}`.
 */
export const createSupportTicketInFirestore = async (params: {
  uid: string;
  orderId: string;
  category: SupportTicketCategory;
  description: string;
}): Promise<SupportTicket> => {
  const cleanDesc = params.description.trim();
  if (cleanDesc.length < 5) {
    throw new Error('Please enter at least 5 characters describing your issue.');
  }

  const ticketId = generateSupportTicketId();
  const nowIso = new Date().toISOString();
  const ticket: SupportTicket = {
    ticketId,
    orderId: params.orderId,
    userId: params.uid,
    category: params.category,
    description: cleanDesc.slice(0, 1000),
    status: 'Open',
    autoRefundApproved: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const db = getFirebaseFirestore();
  if (db && params.uid && !params.uid.startsWith('guest')) {
    await setDoc(doc(db, 'supportTickets', ticketId), {
      ticketId,
      orderId: params.orderId,
      userId: params.uid,
      category: params.category,
      description: ticket.description,
      status: 'Open',
      autoRefundApproved: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  return ticket;
};

export const subscribeToCustomerSupportTickets = (
  uid: string,
  onTickets: (tickets: SupportTicket[]) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  if (!db || !uid) {
    onTickets([]);
    return () => {};
  }

  const q = query(collection(db, 'supportTickets'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap: any) => {
      const list: SupportTicket[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          ticketId: String(d.ticketId || dSnap.id),
          orderId: String(d.orderId || ''),
          userId: String(d.userId || uid),
          category: d.category as SupportTicketCategory,
          description: String(d.description || ''),
          status: d.status || 'Open',
          autoRefundApproved: false,
          createdAt: toIso(d.createdAt),
          updatedAt: toIso(d.updatedAt),
        });
      });
      list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onTickets(list);
    },
    () => {}
  );
};

/**
 * Submit a customer rating & review for a DELIVERED order only.
 * Prevents duplicate reviews using deterministic document ID `rev_{orderId}_{uid}`.
 */
export const submitOrderReviewInFirestore = async (params: {
  uid: string;
  orderId: string;
  orderStatus: string;
  orderRating: number;
  deliveryRating: number;
  feedback: string;
  qualityIssues: string[];
}): Promise<OrderReview> => {
  const normalizedStatus = params.orderStatus.trim().toUpperCase();
  if (normalizedStatus !== 'DELIVERED') {
    throw new Error('Ratings and reviews can only be submitted after your order is Delivered.');
  }
  if (params.orderRating < 1 || params.orderRating > 5) {
    throw new Error('Order rating must be between 1 and 5 stars.');
  }
  if (params.deliveryRating < 1 || params.deliveryRating > 5) {
    throw new Error('Delivery rating must be between 1 and 5 stars.');
  }

  const reviewId = buildDeterministicReviewId(params.orderId, params.uid);
  const nowIso = new Date().toISOString();

  const db = getFirebaseFirestore();
  if (db && params.uid && !params.uid.startsWith('guest')) {
    const ref = doc(db, 'reviews', reviewId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      throw new Error('You have already submitted a review for this order.');
    }

    await setDoc(ref, {
      reviewId,
      orderId: params.orderId,
      userId: params.uid,
      orderRating: Math.round(params.orderRating),
      deliveryRating: Math.round(params.deliveryRating),
      feedback: params.feedback.trim().slice(0, 1000),
      qualityIssues: params.qualityIssues.slice(0, 10),
      createdAt: serverTimestamp(),
    });
  }

  return {
    reviewId,
    orderId: params.orderId,
    userId: params.uid,
    orderRating: Math.round(params.orderRating),
    deliveryRating: Math.round(params.deliveryRating),
    feedback: params.feedback.trim().slice(0, 1000),
    qualityIssues: params.qualityIssues.slice(0, 10),
    createdAt: nowIso,
  };
};

export const subscribeToCustomerReviews = (
  uid: string,
  onReviews: (reviews: OrderReview[]) => void
): (() => void) => {
  const db = getFirebaseFirestore();
  if (!db || !uid) {
    onReviews([]);
    return () => {};
  }

  const q = query(collection(db, 'reviews'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap: any) => {
      const list: OrderReview[] = [];
      snap.forEach((dSnap: any) => {
        const d = dSnap.data() || {};
        list.push({
          reviewId: String(d.reviewId || dSnap.id),
          orderId: String(d.orderId || ''),
          userId: String(d.userId || uid),
          orderRating: Number(d.orderRating || 5),
          deliveryRating: Number(d.deliveryRating || 5),
          feedback: String(d.feedback || ''),
          qualityIssues: Array.isArray(d.qualityIssues) ? d.qualityIssues : [],
          createdAt: toIso(d.createdAt),
        });
      });
      onReviews(list);
    },
    () => {}
  );
};
