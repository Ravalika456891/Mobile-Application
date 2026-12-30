import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertValidOrderTransition } from '../commerce/order-lifecycle.util';
import { ADMIN_ROLE_CODES, resolveEffectiveAdminAccess } from './rbac.util';
import { assertSafeProductImageUrl } from './image-validation.util';
import {
  AdminAdjustInventoryByProductDto,
  AdminAdjustInventoryDto,
  AdminUpdateOrderStatusDto,
  AdminUpsertCategoryDto,
  AdminUpsertCouponDto,
  AdminUpsertProductDto,
} from './dto/admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly notifications?: NotificationsService
  ) {}

  async upsertProduct(adminUserId: string, actorRole: string, dto: AdminUpsertProductDto) {
    const resolvedCat = await this.prisma.category.findFirst({
      where: { OR: [{ id: dto.categoryId }, { name: dto.categoryId }] },
      select: { id: true },
    });
    const categoryId = resolvedCat?.id || dto.categoryId;

    // Duplicate prevention: reject creating a brand-new product ID when an active
    // product with the same normalized name (and brand, if provided) already exists.
    const existingById = await this.prisma.product.findUnique({
      where: { id: dto.id },
      select: { id: true },
    });
    if (!existingById) {
      const normalizedName = String(dto.name || '').trim();
      const normalizedBrand = dto.brand ? String(dto.brand).trim() : null;
      const possibleDup = await this.prisma.product.findFirst({
        where: {
          isActive: true,
          name: { equals: normalizedName, mode: 'insensitive' },
          ...(normalizedBrand
            ? { brand: { equals: normalizedBrand, mode: 'insensitive' } }
            : {}),
        },
        select: { id: true, name: true, brand: true, categoryId: true },
      });
      if (possibleDup) {
        throw new ConflictException(
          `Duplicate product detected: active product "${possibleDup.id}" (${possibleDup.name}) already exists in category "${possibleDup.categoryId}". Update the existing product or add a variant instead.`
        );
      }
    }

    if (!Number.isInteger(dto.pricePaise) || dto.pricePaise < 100) {
      throw new BadRequestException('Selling price must be at least ₹1.00.');
    }
    if (!Number.isInteger(dto.mrpPaise) || dto.mrpPaise < dto.pricePaise) {
      throw new BadRequestException(
        `MRP (₹${(dto.mrpPaise / 100).toFixed(2)}) cannot be less than selling price (₹${(dto.pricePaise / 100).toFixed(2)}).`
      );
    }

    const safeImage = assertSafeProductImageUrl(dto.image);

    const product = await this.prisma.product.upsert({
      where: { id: dto.id },
      update: {
        categoryId,
        name: dto.name,
        brand: dto.brand || null,
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(safeImage !== undefined ? { image: safeImage || null } : {}),
        requiresPrescription: Boolean(dto.requiresPrescription),
        ...(dto.isActive !== undefined ? { isActive: Boolean(dto.isActive) } : {}),
      },
      create: {
        id: dto.id,
        categoryId,
        name: dto.name,
        brand: dto.brand || null,
        description: dto.description || null,
        image: safeImage || null,
        requiresPrescription: Boolean(dto.requiresPrescription),
        isActive: dto.isActive !== undefined ? Boolean(dto.isActive) : true,
      },
    });

    const existingVariant = await this.prisma.productVariant.findFirst({
      where: { productId: product.id },
      orderBy: { sku: 'asc' },
    });

    const variant = existingVariant
      ? await this.prisma.productVariant.update({
          where: { id: existingVariant.id },
          data: {
            pricePaise: dto.pricePaise,
            mrpPaise: dto.mrpPaise,
            weightLabel: dto.weightLabel,
          },
        })
      : await this.prisma.productVariant.upsert({
          where: { sku: dto.sku },
          update: {
            pricePaise: dto.pricePaise,
            mrpPaise: dto.mrpPaise,
            weightLabel: dto.weightLabel,
          },
          create: {
            productId: product.id,
            sku: dto.sku,
            weightLabel: dto.weightLabel,
            pricePaise: dto.pricePaise,
            mrpPaise: dto.mrpPaise,
          },
        });

    if (dto.initialStock !== undefined) {
      const wh = await this.prisma.warehouse.findFirst({
        where: { isActive: true },
        orderBy: { code: 'asc' },
      });
      if (wh) {
        await this.prisma.inventory.upsert({
          where: { warehouseId_variantId: { warehouseId: wh.id, variantId: variant.id } },
          update: { stockAvailable: Math.max(0, dto.initialStock) },
          create: {
            warehouseId: wh.id,
            variantId: variant.id,
            stockAvailable: Math.max(0, dto.initialStock),
          },
        });
      }
    }

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'ADMIN_UPSERT_PRODUCT',
      entityType: 'Product',
      entityId: product.id,
      diff: { sku: variant.sku, pricePaise: variant.pricePaise },
    });

    return { product, variant };
  }

  async toggleProductActive(adminUserId: string, actorRole: string, productId: string) {
    const existing = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!existing) throw new NotFoundException('Product not found.');

    const updated = await this.prisma.product.update({
      where: { id: productId },
      data: { isActive: !existing.isActive },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: updated.isActive ? 'PRODUCT_REACTIVATED' : 'PRODUCT_SOFT_DEACTIVATED',
      entityType: 'Product',
      entityId: productId,
      diff: { isActive: updated.isActive },
    });

    return updated;
  }

  async upsertCategory(adminUserId: string, actorRole: string, dto: AdminUpsertCategoryDto) {
    const safeImage = assertSafeProductImageUrl(dto.image);
    const category = await this.prisma.category.upsert({
      where: { id: dto.id },
      update: {
        name: dto.name,
        ...(safeImage !== undefined ? { image: safeImage || null } : {}),
        description: dto.description || null,
        ...(dto.displayOrder !== undefined ? { displayOrder: dto.displayOrder } : {}),
        ...(dto.isActive !== undefined ? { isActive: Boolean(dto.isActive) } : {}),
      },
      create: {
        id: dto.id,
        name: dto.name,
        image: safeImage || null,
        description: dto.description || null,
        displayOrder: dto.displayOrder ?? 0,
        isActive: dto.isActive !== undefined ? Boolean(dto.isActive) : true,
      },
    });

    if (Array.isArray(dto.subcategories)) {
      for (const subName of dto.subcategories.map((s) => s.trim()).filter(Boolean)) {
        const subSlug = `${category.id}_${subName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
        await this.prisma.subcategory.upsert({
          where: { categoryId_name: { categoryId: category.id, name: subName } },
          update: { isActive: true },
          create: { id: subSlug, categoryId: category.id, name: subName },
        });
      }
    }

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'CATEGORY_SAVED',
      entityType: 'Category',
      entityId: category.id,
      diff: { name: category.name },
    });

    return category;
  }

  async toggleCategoryActive(adminUserId: string, actorRole: string, categoryId: string) {
    const existing = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!existing) throw new NotFoundException('Category not found.');

    const updated = await this.prisma.category.update({
      where: { id: categoryId },
      data: { isActive: !existing.isActive },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'CATEGORY_TOGGLED',
      entityType: 'Category',
      entityId: categoryId,
      diff: { isActive: updated.isActive },
    });

    return updated;
  }

  async adjustInventoryByProduct(
    adminUserId: string,
    actorRole: string,
    dto: AdminAdjustInventoryByProductDto
  ) {
    if (!dto.deltaQuantity) {
      throw new BadRequestException('deltaQuantity must be a non-zero integer.');
    }
    const product = await this.prisma.product.findUnique({
      where: { id: dto.productId },
      include: { variants: { include: { inventories: true }, orderBy: { sku: 'asc' } } },
    });
    if (!product || product.variants.length === 0) {
      throw new NotFoundException('Product or variant not found.');
    }

    const variant = product.variants[0];
    let inv = variant.inventories[0];
    if (!inv) {
      const wh = await this.prisma.warehouse.findFirst({
        where: { isActive: true },
        orderBy: { code: 'asc' },
      });
      if (!wh) throw new NotFoundException('No active warehouse found for inventory allocation.');
      inv = await this.prisma.inventory.create({
        data: {
          warehouseId: wh.id,
          variantId: variant.id,
          stockAvailable: 0,
          lowStockThreshold: dto.lowStockThreshold ?? 5,
        },
      });
    }

    const nextAvailable = inv.stockAvailable + dto.deltaQuantity;
    if (nextAvailable < 0) {
      throw new BadRequestException(
        `Negative inventory prevented (current: ${inv.stockAvailable}, delta: ${dto.deltaQuantity}).`
      );
    }
    if (nextAvailable < inv.stockReserved) {
      throw new BadRequestException(
        `Cannot reduce stock below reserved quantity (reserved: ${inv.stockReserved}, requested available: ${nextAvailable}).`
      );
    }

    const updated = await this.prisma.inventory.update({
      where: { id: inv.id },
      data: {
        stockAvailable: nextAvailable,
        ...(dto.lowStockThreshold !== undefined
          ? { lowStockThreshold: Math.max(0, dto.lowStockThreshold) }
          : {}),
      },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'STOCK_ADJUSTED',
      entityType: 'Inventory',
      entityId: product.id,
      diff: {
        previousStock: inv.stockAvailable,
        delta: dto.deltaQuantity,
        newStock: nextAvailable,
        reason: dto.reason,
      },
    });

    const effectiveThreshold =
      dto.lowStockThreshold !== undefined ? Math.max(0, dto.lowStockThreshold) : inv.lowStockThreshold;
    const alertsEnabled = String(process.env.LOW_STOCK_ALERTS_ENABLED || 'true').trim().toLowerCase() !== 'false';
    const adminEmail = String(process.env.ADMIN_EMAIL || '').trim();
    if (alertsEnabled && nextAvailable <= effectiveThreshold && adminEmail) {
      const dayKey = new Date().toISOString().slice(0, 10);
      this.notifications
        ?.dispatchEventNotification({
          recipientEmail: adminEmail,
          channelType: 'transactional',
          category: 'admin',
          eventType: 'low_stock_alert',
          title: `Low Stock: ${product.name}`,
          body: `${product.name} (${variant.sku}) is at ${nextAvailable} available (threshold ${effectiveThreshold}).`,
          dedupeKey: `low_stock_${inv.id}_${dayKey}`,
          emailTemplate: 'low_stock_alert',
          templateData: {
            productName: product.name,
            sku: variant.sku,
            availableQty: nextAvailable,
            threshold: effectiveThreshold,
          },
          productId: product.id,
        })
        .catch(() => {});
    }

    return updated;
  }

  async adjustInventory(adminUserId: string, actorRole: string, dto: AdminAdjustInventoryDto) {
    const existing = await this.prisma.inventory.findUnique({
      where: { warehouseId_variantId: { warehouseId: dto.warehouseId, variantId: dto.variantId } },
    });
    if (!existing) throw new NotFoundException('Inventory record not found for warehouse & variant.');

    const nextAvailable = existing.stockAvailable + dto.deltaQuantity;
    if (nextAvailable < 0) {
      throw new BadRequestException('Stock adjustment cannot result in negative available inventory.');
    }
    if (nextAvailable < existing.stockReserved) {
      throw new BadRequestException(
        `Cannot reduce stock below reserved quantity (reserved: ${existing.stockReserved}, requested available: ${nextAvailable}).`
      );
    }

    const updated = await this.prisma.inventory.update({
      where: { id: existing.id },
      data: { stockAvailable: nextAvailable },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'ADMIN_INVENTORY_ADJUST',
      entityType: 'Inventory',
      entityId: updated.id,
      diff: { delta: dto.deltaQuantity, reason: dto.reason, nextAvailable },
    });

    return updated;
  }

  async updateCustomerStatus(
    adminUserId: string,
    actorRole: string,
    customerId: string,
    isActive: boolean
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        email: true,
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user) throw new NotFoundException('Customer account not found.');

    const roles = user.userRoles.map((ur) => ur.role.code);
    if (roles.some((r) => r !== 'customer' && r !== 'user')) {
      throw new BadRequestException(
        'Staff and administrative accounts cannot be modified from Customer Management. Use Staff Management instead.'
      );
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.user.update({
        where: { id: user.id },
        data: { isActive: Boolean(isActive) },
        select: { id: true, email: true, isActive: true },
      });
      if (!isActive) {
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      return next;
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: isActive ? 'CUSTOMER_REACTIVATED' : 'CUSTOMER_SUSPENDED',
      entityType: 'User',
      entityId: user.id,
      diff: { email: user.email, previousActive: user.isActive, isActive: Boolean(isActive) },
    });

    return updated;
  }

  async updateOrderStatus(adminUserId: string, actorRole: string, orderId: string, dto: AdminUpdateOrderStatusDto) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: orderId }, { orderNumber: orderId }] },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found.');

    const transition = assertValidOrderTransition({
      from: order.status,
      to: dto.status,
      actorRole,
    });
    if (!transition.ok) {
      throw new BadRequestException(transition.error);
    }

    const isCancelling = dto.status === 'Cancelled' && order.status !== 'Cancelled';
    let restoredItemsCount = 0;

    const updated = await this.prisma.$transaction(async (tx) => {
      // Atomic CAS guard prevents concurrent duplicate transitions / double stock restoration
      const claim = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: dto.status },
      });
      if (claim.count === 0) {
        throw new ConflictException(
          `Order #${order.orderNumber} status changed concurrently. Refresh and retry.`
        );
      }

      if (isCancelling) {
        for (const item of order.items || []) {
          await tx.inventory.updateMany({
            where: { warehouseId: order.warehouseId, variantId: item.variantId },
            data: { stockAvailable: { increment: item.quantity } },
          });
          restoredItemsCount += item.quantity;
        }
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: dto.status,
          actorUserId: adminUserId,
          actorRole,
          note: isCancelling
            ? `Cancelled by ${actorRole} (restored ${restoredItemsCount} unit(s) to inventory)`
            : `Updated by ${actorRole}`,
        },
      });

      return tx.order.findUniqueOrThrow({ where: { id: order.id } });
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: isCancelling ? 'ORDER_CANCELLED_BY_ADMIN' : 'ORDER_STATUS_UPDATED',
      entityType: 'Order',
      entityId: order.orderNumber,
      diff: {
        from: order.status,
        to: dto.status,
        ...(isCancelling ? { restoredUnits: restoredItemsCount } : {}),
      },
    });

    const templateForStatus =
      dto.status === 'Out for Delivery'
        ? 'order_dispatched'
        : dto.status === 'Delivered'
          ? 'order_delivered'
          : dto.status === 'Cancelled'
            ? 'order_cancelled'
            : undefined;
    this.notifications
      ?.dispatchEventNotification({
        userId: order.userId,
        channelType: 'transactional',
        category: dto.status === 'Out for Delivery' || dto.status === 'Delivered' ? 'delivery' : 'order',
        eventType: `order_status_${dto.status.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        title: `Order #${order.orderNumber}: ${dto.status}`,
        body: `Your QuickMart order #${order.orderNumber} is now ${dto.status}.`,
        dedupeKey: `order_status_${order.id}_${dto.status}`,
        emailTemplate: templateForStatus,
        templateData: { orderNumber: order.orderNumber },
        orderId: order.id,
        targetScreen: 'order',
      })
      .catch(() => {});

    return updated;
  }

  async upsertCoupon(adminUserId: string, actorRole: string, dto: AdminUpsertCouponDto) {
    const code = dto.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      throw new BadRequestException(
        'Coupon code must be 3-40 characters using only letters, numbers, hyphens, or underscores.'
      );
    }
    if (dto.discountType === 'percentage' && dto.discountValue > 100) {
      throw new BadRequestException('Percentage coupon discount cannot exceed 100%.');
    }
    const expiresAtRaw = dto.expiresAt || '2027-12-31T23:59:59.000Z';
    const expiresAtDate = new Date(expiresAtRaw);
    if (Number.isNaN(expiresAtDate.getTime())) {
      throw new BadRequestException('Invalid coupon expiry date.');
    }
    const coupon = await this.prisma.coupon.upsert({
      where: { code },
      update: {
        discountType: dto.discountType,
        discountValue: dto.discountValue,
        ...(dto.minOrderPaise !== undefined ? { minOrderPaise: dto.minOrderPaise } : {}),
        ...(dto.maxDiscPaise !== undefined ? { maxDiscPaise: dto.maxDiscPaise } : {}),
        ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
        ...(dto.expiresAt ? { expiresAt: expiresAtDate } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
      },
      create: {
        code,
        discountType: dto.discountType,
        discountValue: dto.discountValue,
        minOrderPaise: dto.minOrderPaise ?? 0,
        maxDiscPaise: dto.maxDiscPaise ?? 0,
        usageLimit: dto.usageLimit ?? 100,
        expiresAt: expiresAtDate,
        isActive: dto.isActive !== undefined ? dto.isActive : true,
        description: dto.description || null,
      },
    });

    await this.auditService.log({
      actorUserId: adminUserId,
      actorRole,
      action: 'COUPON_SAVED',
      entityType: 'Coupon',
      entityId: coupon.code,
      diff: { discountType: coupon.discountType, discountValue: coupon.discountValue },
    });

    return coupon;
  }

  async getAnalyticsSummary() {
    const [ordersCount, usersCount, paidOrders, lowStockCount] = await Promise.all([
      this.prisma.order.count(),
      this.prisma.user.count(),
      this.prisma.order.aggregate({
        where: { status: { notIn: ['Cancelled', 'Refunded'] } },
        _sum: { totalPaise: true },
      }),
      this.prisma.inventory.count({
        where: { stockAvailable: { lte: 5 } },
      }),
    ]);

    return {
      totalOrders: ordersCount,
      totalCustomers: usersCount,
      grossRevenuePaise: paidOrders._sum.totalPaise || 0,
      lowStockSkuCount: lowStockCount,
    };
  }

  listAuditLogs(limit = 50) {
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(200, Math.max(1, limit)),
    });
  }

  async getDashboardData(actorRoles: string[]) {
    const canViewFullPii =
      actorRoles.includes('super_admin') || actorRoles.includes('store_manager');

    const [
      categoryRows,
      productRows,
      orderRows,
      customerRows,
      couponRows,
      partnerRows,
      warehouseRows,
      supportRows,
      auditRows,
      inventoryAuditRows,
      campaignRows,
      settingRow,
    ] = await Promise.all([
      this.prisma.category.findMany({
        include: { subcategories: true },
        orderBy: { displayOrder: 'asc' },
      }),
      this.prisma.product.findMany({
        include: { variants: { include: { inventories: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.order.findMany({
        include: {
          items: { include: { variant: true } },
          address: true,
          user: { select: { fullName: true, phoneE164: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 250,
      }),
      this.prisma.user.findMany({
        where: {
          userRoles: { some: { role: { code: 'customer' } } },
        },
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneE164: true,
          emailVerified: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 250,
      }),
      this.prisma.coupon.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.deliveryPartner.findMany({ orderBy: { fullName: 'asc' } }),
      this.prisma.warehouse.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.supportRequest.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.auditLog.findMany({
        include: { actor: { select: { email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      this.prisma.auditLog.findMany({
        where: { entityType: 'Inventory' },
        include: { actor: { select: { email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.notificationCampaign.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.businessSetting.findUnique({ where: { key: 'default' } }),
    ]);

    const categories = categoryRows.map((c) => ({
      id: c.id,
      name: c.name,
      image: c.image || '',
      description: c.description || '',
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      subcategories: c.subcategories.map((s) => s.name),
    }));

    const products = productRows.map((p) => {
      const primaryVariant = p.variants[0];
      const invRows = primaryVariant?.inventories || [];
      const totalStock = invRows.reduce((s, r) => s + r.stockAvailable, 0);
      const totalReserved = invRows.reduce((s, r) => s + r.stockReserved, 0);
      const minThresh = invRows.length > 0 ? invRows[0].lowStockThreshold : 5;
      return {
        id: p.id,
        name: p.name,
        category: p.categoryId,
        subcategory: p.subcategoryId || '',
        description: p.description || '',
        price: primaryVariant ? primaryVariant.pricePaise / 100 : 0,
        originalPrice: primaryVariant ? primaryVariant.mrpPaise / 100 : 0,
        currency: 'INR',
        unit: primaryVariant?.weightLabel || '1 unit',
        stock: totalStock,
        reservedStock: totalReserved,
        lowStockThreshold: minThresh,
        image: p.image || '',
        featured: false,
        inStock: totalStock > 0 && p.isActive,
        isActive: p.isActive,
        updatedAt: p.updatedAt.toISOString(),
      };
    });

    const orders = orderRows.map((o) => ({
      orderId: o.orderNumber,
      userId: o.userId,
      customerName: canViewFullPii ? o.user?.fullName : 'Customer',
      customerPhone: canViewFullPii ? o.user?.phoneE164 : '****',
      items: o.items.map((it) => ({
        productId: it.productIdSnapshot,
        productName: it.productNameSnapshot,
        unit: it.variant?.weightLabel || 'unit',
        quantity: it.quantity,
        unitPrice: it.unitPricePaise / 100,
        lineTotal: (it.unitPricePaise * it.quantity) / 100,
      })),
      addressSnapshot: o.address
        ? {
            city: o.address.city,
            postalCode: o.address.postalCode,
            street: o.address.streetLine,
          }
        : undefined,
      subtotal: o.subtotalPaise / 100,
      discount: o.discountPaise / 100,
      deliveryFee: o.deliveryFeePaise / 100,
      handlingFee: o.handlingFeePaise / 100,
      tax: o.taxPaise / 100,
      totalAmount: o.totalPaise / 100,
      currency: 'INR',
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      orderStatus: o.status,
      createdAt: o.createdAt.toISOString(),
    }));

    const maskEmail = (email: string) => {
      const [u, d] = email.split('@');
      return d ? `${u.slice(0, 2)}***@${d}` : '***';
    };
    const maskPhone = (phone: string) =>
      phone.length >= 4 ? `${phone.slice(0, 3)}****${phone.slice(-3)}` : '****';

    const customers = customerRows.map((c) => ({
      uid: c.id,
      fullName: c.fullName,
      email: canViewFullPii ? c.email : maskEmail(c.email),
      phoneNumber: canViewFullPii ? c.phoneE164 : maskPhone(c.phoneE164),
      emailVerified: c.emailVerified,
      accountStatus: c.isActive ? ('Active' as const) : ('Suspended' as const),
      createdAt: c.createdAt.toISOString(),
    }));

    const coupons = couponRows.map((c) => ({
      code: c.code,
      discountType: (c.discountType === 'percentage' ? 'percentage' : 'fixed') as 'fixed' | 'percentage',
      discountValue: c.discountValue,
      minOrderValue: c.minOrderPaise / 100,
      maxDiscount: c.maxDiscPaise / 100,
      expiryDate: c.expiresAt.toISOString().slice(0, 10),
      usageLimit: c.usageLimit,
      usedCount: c.usedCount,
      isActive: c.isActive,
      isTestCoupon: c.isTestCoupon,
      description: c.description || '',
    }));

    const partners = partnerRows.map((p) => ({
      partnerId: p.id,
      name: p.fullName,
      approvedContact: p.contactPhone,
      isAvailable: p.availabilityStatus === 'available',
      isActive: p.isActive,
    }));

    const serviceAreas = warehouseRows.flatMap((wh) =>
      wh.serviceablePincodes.map((pin) => ({
        postalCode: pin,
        areaName: wh.name,
        city: wh.city,
        state: wh.state,
        isSupported: wh.isActive,
        deliveryFee: wh.deliveryFeePaise / 100,
        freeDeliveryThreshold: wh.freeThresholdPaise / 100,
        estimatedDelivery: '15-30 mins',
      }))
    );

    const normalizeTicketStatus = (
      raw: string
    ): 'Open' | 'Assigned' | 'In Progress' | 'Waiting for Customer' | 'Resolved' | 'Closed' => {
      const m: Record<string, any> = {
        open: 'Open',
        assigned: 'Assigned',
        in_progress: 'In Progress',
        waiting_for_customer: 'Waiting for Customer',
        resolved: 'Resolved',
        closed: 'Closed',
      };
      return m[raw.toLowerCase()] || (raw as any) || 'Open';
    };

    const supportMsgs =
      supportRows.length > 0
        ? await this.prisma.supportMessage.findMany({
            where: { supportRequestId: { in: supportRows.map((s) => s.id) } },
            orderBy: { createdAt: 'desc' },
          })
        : [];
    const latestReplyByTicketId = new Map<string, string>();
    const fallbackReplyByTicketId = new Map<string, string>();
    for (const msg of supportMsgs) {
      if (!fallbackReplyByTicketId.has(msg.supportRequestId)) {
        fallbackReplyByTicketId.set(msg.supportRequestId, msg.body);
      }
      if (msg.senderRole !== 'customer' && !latestReplyByTicketId.has(msg.supportRequestId)) {
        latestReplyByTicketId.set(msg.supportRequestId, msg.body);
      }
    }

    const tickets = supportRows.map((t) => ({
      ticketId: t.id,
      orderId: t.orderId || '-',
      userId: t.userId,
      category: t.requestType,
      description: t.summary,
      status: normalizeTicketStatus(t.status),
      assignedTo: t.assignedAgentId || undefined,
      lastAdminResponse:
        latestReplyByTicketId.get(t.id) ?? fallbackReplyByTicketId.get(t.id) ?? undefined,
      autoRefundApproved: false as const,
      createdAt: t.createdAt.toISOString(),
    }));

    const productNameById = new Map(productRows.map((p) => [p.id, p.name]));
    const inventoryTx = inventoryAuditRows.map((a) => {
      const diff = (a.diffJson as Record<string, unknown>) || {};
      const delta = Number(diff.delta ?? 0);
      const newStock = Number(diff.newStock ?? diff.nextAvailable ?? 0);
      const previousStock =
        diff.previousStock !== undefined
          ? Number(diff.previousStock)
          : Math.max(0, newStock - delta);
      return {
        transactionId: a.id,
        productId: a.entityId,
        productName: productNameById.get(a.entityId) || a.entityId,
        previousStock,
        delta,
        newStock,
        reason: String(diff.reason || a.action),
        adminEmail: a.actor?.email || 'system',
        adminRole: a.actorRole,
        createdAt: a.createdAt.toISOString(),
      };
    });

    const VALID_ANN_TYPES = new Set(['order', 'promotional', 'delivery', 'announcement', 'banner']);
    const announcements = campaignRows.map((c) => {
      const cat = String(c.category || '').toLowerCase();
      const type = VALID_ANN_TYPES.has(cat)
        ? (cat as 'order' | 'promotional' | 'delivery' | 'announcement' | 'banner')
        : c.channelType === 'transactional'
          ? 'order'
          : 'promotional';
      return {
        id: c.id,
        type,
        title: c.title,
        body: c.bodyTemplate,
        isActive: c.status === 'active',
        createdAt: c.createdAt.toISOString(),
      };
    });

    const auditLogs = auditRows.map((a) => ({
      logId: a.id,
      adminUid: a.actorUserId || 'system',
      adminEmail: a.actor?.email || 'system',
      adminRole: a.actorRole,
      module: a.entityType,
      action: a.action,
      targetId: a.entityId,
      details: ((a.diffJson as Record<string, unknown>) || {}),
      createdAt: a.createdAt.toISOString(),
    }));

    const roleRows = await this.prisma.role.findMany({
      where: { code: { in: [...ADMIN_ROLE_CODES] } },
      include: {
        permissions: { include: { permission: true } },
      },
    });
    const customModulesByRole: Record<string, string[]> = {};
    for (const role of roleRows) {
      const customMods = role.permissions
        .map((rp) => rp.permission)
        .filter((p) => p.resource === 'admin_module' && p.code.startsWith('module:'))
        .map((p) => p.code.slice('module:'.length));
      if (customMods.length > 0) {
        customModulesByRole[role.code] = customMods;
      }
    }

    const access = resolveEffectiveAdminAccess(actorRoles, customModulesByRole);
    const allowed = new Set(access.allowedModules);

    return {
      products,
      categories,
      orders:
        allowed.has('orders') ||
        allowed.has('picking-packing') ||
        allowed.has('delivery-exceptions') ||
        allowed.has('cod') ||
        allowed.has('returns-refunds') ||
        allowed.has('reconciliation') ||
        allowed.has('sales-analytics') ||
        allowed.has('reports')
          ? orders
          : [],
      customers:
        allowed.has('customers') || allowed.has('customer-analytics') ? customers : [],
      coupons: allowed.has('coupons') || allowed.has('marketing-loyalty') ? coupons : [],
      partners:
        allowed.has('delivery') || allowed.has('delivery-exceptions') || allowed.has('orders')
          ? partners
          : [],
      serviceAreas,
      tickets: allowed.has('support') || allowed.has('product-requests') ? tickets : [],
      inventoryTx: allowed.has('inventory') || allowed.has('reports') ? inventoryTx : [],
      announcements: allowed.has('notifications') ? announcements : [],
      auditLogs: allowed.has('audit') ? auditLogs : [],
      settings: allowed.has('settings')
        ? ((settingRow?.valueJson as Record<string, unknown>) || null)
        : null,
    };
  }
}
