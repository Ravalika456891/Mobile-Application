import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import {
  AnalyticsOrderInput,
  AnalyticsTimeframe,
  EXPENSE_CATEGORIES,
  computeDeliveryPerformanceReport,
  computePrivacySafeCustomerAnalytics,
  computeProductPerformanceReport,
  computeProfitAndLossReport,
  computeSalesAndRevenueReport,
  resolveTimeframeBounds,
} from './analytics.util';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  private async loadNormalizedOrders(opts: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
    warehouseId?: string;
    orderStatus?: string;
    paymentStatus?: string;
  }): Promise<AnalyticsOrderInput[]> {
    const timeframe = opts.timeframe || 'monthly';
    const { startMs, endMs } = resolveTimeframeBounds({
      timeframe,
      fromDate: opts.fromDate,
      toDate: opts.toDate,
    });

    const orders = await this.prisma.order.findMany({
      where: {
        createdAt: {
          gte: new Date(startMs),
          lte: new Date(endMs),
        },
        ...(opts.warehouseId ? { warehouseId: opts.warehouseId } : {}),
        ...(opts.orderStatus ? { status: opts.orderStatus } : {}),
        ...(opts.paymentStatus ? { paymentStatus: opts.paymentStatus } : {}),
      },
      include: {
        warehouse: true,
        address: true,
        items: {
          include: {
            variant: {
              include: {
                product: true,
              },
            },
          },
        },
        payments: true,
        refunds: true,
        delivery: true,
        reconciliation: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return orders.map((ord) => {
      const refundedPaise = ord.refunds
        .filter((r) => r.status === 'Processed')
        .reduce((sum, r) => sum + r.amountPaise, 0);
      const capturedPaise = ord.payments
        .filter((p) => p.status === 'Captured' || p.status === 'Partially Refunded')
        .reduce((sum, p) => sum + p.amountPaise, 0);

      const categoryIds = ord.items.map((i) => i.variant?.product?.categoryId || 'uncategorized');
      let channelType: AnalyticsOrderInput['channelType'] = 'standard';
      if (categoryIds.some((c) => c.toLowerCase().includes('cafe'))) {
        channelType = 'cafe';
      } else if (categoryIds.some((c) => c.toLowerCase().includes('print'))) {
        channelType = 'print';
      }

      return {
        id: ord.id,
        userId: ord.userId,
        warehouseId: ord.warehouseId,
        city: ord.address?.city || ord.warehouse?.city,
        status: ord.status,
        paymentMethod: ord.paymentMethod,
        paymentStatus: ord.paymentStatus,
        subtotalPaise: ord.subtotalPaise,
        discountPaise: ord.discountPaise,
        deliveryFeePaise: ord.deliveryFeePaise,
        giftFeePaise: ord.giftFeePaise,
        taxPaise: ord.taxPaise,
        totalPaise: ord.totalPaise,
        refundedPaise,
        capturedPaise,
        settledPaise: ord.reconciliation?.settledPaise ?? 0,
        paymentProviderFeePaise: 0,
        channelType,
        isTestOrder: false,
        createdAt: ord.createdAt,
        deliveredAt: ord.delivery?.deliveredAt ?? null,
        promisedMins: ord.deliveryType === 'express' ? 25 : 90,
        items: ord.items.map((it) => ({
          productId: it.productIdSnapshot,
          productName: it.productNameSnapshot,
          categoryId: it.variant?.product?.categoryId || 'uncategorized',
          quantity: it.quantity,
          unitPricePaise: it.unitPricePaise,
          mrpPaise: it.mrpPaise,
          cogsUnitPaise: 0,
        })),
      };
    });
  }

  async getSalesAndRevenue(query: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
    warehouseId?: string;
    categoryId?: string;
    productId?: string;
    orderStatus?: string;
    paymentStatus?: string;
  }) {
    const orders = await this.loadNormalizedOrders(query);
    return computeSalesAndRevenueReport(orders, {
      timeframe: query.timeframe || 'monthly',
      fromDate: query.fromDate,
      toDate: query.toDate,
      warehouseId: query.warehouseId,
      categoryId: query.categoryId,
      productId: query.productId,
      orderStatus: query.orderStatus,
      paymentStatus: query.paymentStatus,
    });
  }

  async getProfitAndLoss(query: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
    warehouseId?: string;
  }) {
    const timeframe = query.timeframe || 'monthly';
    const { startMs, endMs } = resolveTimeframeBounds({
      timeframe,
      fromDate: query.fromDate,
      toDate: query.toDate,
    });
    const startIso = new Date(startMs).toISOString().slice(0, 10);
    const endIso = new Date(endMs).toISOString().slice(0, 10);

    const [sales, expenses] = await Promise.all([
      this.getSalesAndRevenue(query),
      this.prisma.businessExpense.findMany({
        where: {
          expenseDate: { gte: startIso, lte: endIso },
          ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        },
      }),
    ]);

    return {
      timeframe,
      periodStart: startIso,
      periodEnd: endIso,
      expenseCategories: EXPENSE_CATEGORIES,
      ...computeProfitAndLossReport({
        netSalesPaise: sales.netSalesPaise,
        cogsPaise: sales.soldCogsPaise,
        expenses,
      }),
    };
  }

  async getCustomerAnalytics(query: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
  }) {
    const timeframe = query.timeframe || 'monthly';
    const { startMs, endMs } = resolveTimeframeBounds({
      timeframe,
      fromDate: query.fromDate,
      toDate: query.toDate,
    });

    const [orders, totalRegisteredCustomers, newUsers, feedbackAgg] = await Promise.all([
      this.loadNormalizedOrders(query),
      this.prisma.user.count({
        where: {
          userRoles: {
            some: { role: { code: 'customer' } },
          },
        },
      }),
      this.prisma.user.findMany({
        where: {
          createdAt: { gte: new Date(startMs), lte: new Date(endMs) },
          userRoles: { some: { role: { code: 'customer' } } },
        },
        select: { id: true },
      }),
      this.prisma.customerFeedback.aggregate({
        _avg: { rating: true },
      }),
    ]);

    return computePrivacySafeCustomerAnalytics({
      totalRegisteredCustomers,
      newCustomerIdsInPeriod: newUsers.map((u) => u.id),
      completedOrders: orders,
      averageRating: feedbackAgg._avg.rating ? Math.round(feedbackAgg._avg.rating * 100) / 100 : null,
    });
  }

  async getProductAndWarehouseAnalytics(query: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
    warehouseId?: string;
  }) {
    const [orders, inventories, lowStockInventories, nearExpiryBatches] = await Promise.all([
      this.loadNormalizedOrders(query),
      this.prisma.inventory.findMany({
        where: query.warehouseId ? { warehouseId: query.warehouseId } : undefined,
        include: { variant: true },
      }),
      this.prisma.inventory.findMany({
        where: query.warehouseId ? { warehouseId: query.warehouseId } : undefined,
        include: {
          warehouse: true,
          variant: { include: { product: true } },
        },
      }),
      this.prisma.inventoryBatch.findMany({
        where: {
          status: 'active',
          qtyAvailable: { gt: 0 },
          expiryDate: {
            lte: new Date(Date.now() + 14 * 86400_000),
          },
          ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        },
        include: {
          warehouse: true,
          variant: { include: { product: true } },
        },
      }),
    ]);

    const stockByProduct = new Map<string, number>();
    for (const inv of inventories) {
      const pid = inv.variant.productId;
      stockByProduct.set(pid, (stockByProduct.get(pid) || 0) + inv.stockAvailable);
    }

    const lowStockAlerts = lowStockInventories
      .filter((inv) => inv.stockAvailable <= inv.lowStockThreshold)
      .map((inv) => ({
        warehouseId: inv.warehouseId,
        warehouseCode: inv.warehouse.code,
        variantId: inv.variantId,
        productName: inv.variant.product.name,
        stockAvailable: inv.stockAvailable,
        lowStockThreshold: inv.lowStockThreshold,
      }));

    return {
      ...computeProductPerformanceReport({ orders, stockByProduct }),
      lowStockAlerts,
      expiringSoonBatches: nearExpiryBatches.map((b) => ({
        batchNumber: b.batchNumber,
        warehouseCode: b.warehouse.code,
        productName: b.variant.product.name,
        qtyAvailable: b.qtyAvailable,
        expiryDate: b.expiryDate,
      })),
    };
  }

  async getDeliveryAnalytics(query: {
    timeframe?: AnalyticsTimeframe;
    fromDate?: string;
    toDate?: string;
    warehouseId?: string;
  }) {
    const orders = await this.loadNormalizedOrders(query);
    return computeDeliveryPerformanceReport(orders);
  }

  async logReportExport(params: {
    actorUserId: string;
    actorRole: string;
    reportType: string;
    filters: Record<string, unknown>;
  }) {
    await this.audit.log({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'EXPORT_ANALYTICS_REPORT',
      entityType: 'AnalyticsReport',
      entityId: params.reportType,
      diff: { filters: params.filters },
    });
    return { logged: true, reportType: params.reportType, exportedAt: new Date().toISOString() };
  }
}
