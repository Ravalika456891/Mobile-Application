import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface ReconcileOrderInput {
  id: string;
  orderNumber: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalPaise: number;
}

export interface ReconcilePaymentInput {
  id: string;
  orderId: string;
  amountPaise: number;
  status: string;
  settlementId?: string | null;
}

export interface ReconcileRefundInput {
  id: string;
  orderId: string;
  amountPaise: number;
  status: string;
}

export interface ReconcileSettlementInput {
  id: string;
  settlementRef: string;
  grossPaise: number;
  feePaise: number;
  netSettledPaise: number;
}

export type DiscrepancyFlag =
  | 'matched'
  | 'missing_payment'
  | 'duplicate_payment'
  | 'amount_mismatch'
  | 'uncollected_cod'
  | 'pending_refund'
  | 'settlement_discrepancy';

export interface ReconciliationSummaryReport {
  grossOrderValuePaise: number;
  capturedPaymentsPaise: number;
  codPendingCollectionPaise: number;
  refundedPaise: number;
  netSettledRevenuePaise: number;
  discrepancies: Array<{
    orderId: string;
    orderNumber: string;
    flag: DiscrepancyFlag;
    detail: string;
  }>;
  grossEqualsSettled: boolean;
}

/**
 * Pure financial reconciliation engine comparing orders, payments, COD collections, refunds, and settlements.
 * Never classifies gross order value as settled revenue.
 */
export function reconcileFinancialRecords(
  orders: ReconcileOrderInput[],
  payments: ReconcilePaymentInput[],
  refunds: ReconcileRefundInput[],
  settlements: ReconcileSettlementInput[]
): ReconciliationSummaryReport {
  let grossOrderValuePaise = 0;
  let capturedPaymentsPaise = 0;
  let codPendingCollectionPaise = 0;
  let refundedPaise = 0;
  const discrepancies: ReconciliationSummaryReport['discrepancies'] = [];

  for (const ord of orders) {
    if (ord.status !== 'Cancelled') {
      grossOrderValuePaise += ord.totalPaise;
    }

    const ordPayments = payments.filter((p) => p.orderId === ord.id);
    const captured = ordPayments.filter((p) =>
      ['Captured', 'Partially Refunded', 'Refunded'].includes(p.status)
    );
    const ordRefunds = refunds.filter((r) => r.orderId === ord.id);

    for (const ref of ordRefunds) {
      if (ref.status === 'Processed') {
        refundedPaise += ref.amountPaise;
      } else if (ref.status === 'Initiated') {
        discrepancies.push({
          orderId: ord.id,
          orderNumber: ord.orderNumber,
          flag: 'pending_refund',
          detail: `Refund ${ref.id} (₹${Math.round(ref.amountPaise / 100)}) pending settlement.`,
        });
      }
    }

    if (captured.length > 1) {
      discrepancies.push({
        orderId: ord.id,
        orderNumber: ord.orderNumber,
        flag: 'duplicate_payment',
        detail: `${captured.length} captured payments found for order.`,
      });
    }

    const capturedSum = captured.reduce((s, p) => s + p.amountPaise, 0);
    capturedPaymentsPaise += capturedSum;

    const isCod = ord.paymentMethod.toUpperCase().includes('COD');
    if (isCod) {
      if (ord.status !== 'Cancelled' && ord.paymentStatus !== 'Paid' && ord.paymentStatus !== 'Captured') {
        codPendingCollectionPaise += ord.totalPaise;
        if (ord.status === 'Delivered') {
          discrepancies.push({
            orderId: ord.id,
            orderNumber: ord.orderNumber,
            flag: 'uncollected_cod',
            detail: 'Delivered COD order has uncollected/unconfirmed cash balance.',
          });
        }
      }
      continue;
    }

    if (ord.status !== 'Cancelled' && ord.status !== 'Pending' && ord.status !== 'Awaiting Payment') {
      if (captured.length === 0) {
        discrepancies.push({
          orderId: ord.id,
          orderNumber: ord.orderNumber,
          flag: 'missing_payment',
          detail: 'Confirmed online order has no verified captured payment.',
        });
      } else if (capturedSum !== ord.totalPaise) {
        discrepancies.push({
          orderId: ord.id,
          orderNumber: ord.orderNumber,
          flag: 'amount_mismatch',
          detail: `Captured ${capturedSum} paise vs order total ${ord.totalPaise} paise.`,
        });
      }
    }
  }

  const netSettledRevenuePaise = settlements.reduce((s, st) => s + st.netSettledPaise, 0);
  const expectedNetPaise = Math.max(0, capturedPaymentsPaise - refundedPaise);
  const grossSettlementSum = settlements.reduce((s, st) => s + st.grossPaise, 0);

  if (settlements.length > 0 && grossSettlementSum + refundedPaise < capturedPaymentsPaise) {
    discrepancies.push({
      orderId: 'SETTLEMENT_BATCH',
      orderNumber: 'BATCH',
      flag: 'settlement_discrepancy',
      detail: `Captured (${capturedPaymentsPaise}p) exceeds settled+refunded (${grossSettlementSum + refundedPaise}p; expected net ~${expectedNetPaise}p).`,
    });
  }

  return {
    grossOrderValuePaise,
    capturedPaymentsPaise,
    codPendingCollectionPaise,
    refundedPaise,
    netSettledRevenuePaise,
    discrepancies,
    grossEqualsSettled: grossOrderValuePaise === netSettledRevenuePaise,
  };
}

@Injectable()
export class ReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async runReconciliation() {
    const [orders, payments, refunds, settlements] = await Promise.all([
      this.prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 500 }),
      this.prisma.payment.findMany({ take: 500 }),
      this.prisma.refund.findMany({ take: 500 }),
      this.prisma.paymentSettlement.findMany({ take: 100 }),
    ]);

    return reconcileFinancialRecords(orders, payments, refunds, settlements);
  }
}
