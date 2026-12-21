import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { fromPaise } from '../common/money.util';
import { MergeGuestCartDto, UpsertCartItemDto } from './dto/cart.dto';

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensurePersonalCart(userId: string) {
    try {
      return await this.prisma.cart.upsert({
        where: { userId_cartType: { userId, cartType: 'personal' } },
        update: {},
        create: { userId, cartType: 'personal' },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = await this.prisma.cart.findUnique({
          where: { userId_cartType: { userId, cartType: 'personal' } },
        });
        if (existing) return existing;
      }
      throw err;
    }
  }

  private async resolveVariant(identifier: string) {
    const clean = String(identifier || '').trim();
    if (!clean) return null;

    let variant = await this.prisma.productVariant.findUnique({
      where: { id: clean },
      include: { product: true, inventories: true },
    });
    if (!variant) {
      variant = await this.prisma.productVariant.findFirst({
        where: {
          OR: [{ sku: clean }, { productId: clean }],
          isActive: true,
        },
        include: { product: true, inventories: true },
      });
    }
    return variant;
  }

  async getCart(userId: string) {
    const cart = await this.ensurePersonalCart(userId);
    const items = await this.prisma.cartItem.findMany({
      where: { cartId: cart.id },
      orderBy: { updatedAt: 'asc' },
      include: {
        variant: {
          include: {
            product: true,
            inventories: true,
          },
        },
      },
    });

    let subtotalPaise = 0;
    const enriched = items
      .filter((item) => item.variant?.isActive && item.variant?.product?.isActive)
      .map((item) => {
        const lineTotalPaise = item.variant.pricePaise * item.quantity;
        subtotalPaise += lineTotalPaise;
        const availableStock = item.variant.inventories.reduce(
          (sum, inv) => sum + Math.max(0, inv.stockAvailable - inv.stockReserved),
          0
        );
        return {
          id: item.id,
          variantId: item.variantId,
          sku: item.variant.sku,
          productId: item.variant.productId,
          productName: item.variant.product.name,
          weightLabel: item.variant.weightLabel,
          quantity: item.quantity,
          unitPricePaise: item.variant.pricePaise,
          lineTotalPaise,
          availableStock,
          requiresPrescription: item.variant.product.requiresPrescription,
        };
      });

    return {
      cartId: cart.id,
      items: enriched,
      subtotalPaise,
      subtotalRupees: fromPaise(subtotalPaise),
    };
  }

  async upsertItem(userId: string, dto: UpsertCartItemDto) {
    const cart = await this.ensurePersonalCart(userId);
    const variant = await this.resolveVariant(dto.variantId);
    const resolvedVariantId = variant?.id || dto.variantId;

    if (dto.quantity <= 0) {
      await this.prisma.cartItem.deleteMany({
        where: {
          cartId: cart.id,
          OR: [{ variantId: resolvedVariantId }, { variantId: dto.variantId }],
        },
      });
      return this.getCart(userId);
    }

    if (!variant || !variant.isActive || !variant.product?.isActive) {
      throw new NotFoundException('Product variant not available.');
    }

    const totalStock = variant.inventories.reduce(
      (sum, inv) => sum + Math.max(0, inv.stockAvailable - inv.stockReserved),
      0
    );
    if (totalStock <= 0) {
      throw new BadRequestException('This item is currently out of stock.');
    }
    if (dto.quantity > totalStock) {
      throw new BadRequestException(`Only ${totalStock} unit(s) currently available.`);
    }

    await this.prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId: resolvedVariantId } },
      update: { quantity: dto.quantity, addedByUserId: userId },
      create: {
        cartId: cart.id,
        variantId: resolvedVariantId,
        quantity: dto.quantity,
        addedByUserId: userId,
      },
    });

    return this.getCart(userId);
  }

  async removeItem(userId: string, variantId: string) {
    const cart = await this.ensurePersonalCart(userId);
    const variant = await this.resolveVariant(variantId);
    const resolvedVariantId = variant?.id || variantId;

    await this.prisma.cartItem.deleteMany({
      where: {
        cartId: cart.id,
        OR: [{ variantId: resolvedVariantId }, { variantId }],
      },
    });
    return this.getCart(userId);
  }

  async clearCart(userId: string) {
    const cart = await this.ensurePersonalCart(userId);
    await this.prisma.cartItem.deleteMany({
      where: { cartId: cart.id },
    });
    return this.getCart(userId);
  }

  async mergeGuestCart(userId: string, dto: MergeGuestCartDto) {
    const cart = await this.ensurePersonalCart(userId);
    for (const incoming of dto.items) {
      if (incoming.quantity <= 0) continue;
      const variant = await this.resolveVariant(incoming.variantId);
      if (!variant || !variant.isActive || !variant.product?.isActive) continue;
      const resolvedVariantId = variant.id;

      const existing = await this.prisma.cartItem.findUnique({
        where: { cartId_variantId: { cartId: cart.id, variantId: resolvedVariantId } },
      });
      const stock = variant.inventories.reduce(
        (s, i) => s + Math.max(0, i.stockAvailable - i.stockReserved),
        0
      );
      if (stock <= 0) continue;
      const nextQty = Math.min(99, stock, (existing?.quantity || 0) + incoming.quantity);
      await this.prisma.cartItem.upsert({
        where: { cartId_variantId: { cartId: cart.id, variantId: resolvedVariantId } },
        update: { quantity: nextQty },
        create: {
          cartId: cart.id,
          variantId: resolvedVariantId,
          quantity: nextQty,
          addedByUserId: userId,
        },
      });
    }
    return this.getCart(userId);
  }
}
