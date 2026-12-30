/**
 * Controlled Staging-Only Cleanup for Leftover Phase 93 Test Data (`p93_verify_*@example.invalid`)
 *
 * Guarantees:
 * - Staging-only: refuses to run unless APP_ENV === 'staging' (never production).
 * - Defaults to DRY-RUN (zero database writes).
 * - Never hard-deletes any User, Order, OrderStatusHistory, or AuditLog rows.
 * - Cancels non-cancelled orders using the exact existing cancellation workflow:
 *   atomic CAS update -> status='Cancelled' + restore warehouse stockAvailable + OrderStatusHistory + AuditLog.
 * - Soft-suspends active test user accounts and revokes all RefreshToken rows.
 * - Prints post-cleanup database integrity and statistics.
 *
 * Usage (from /home/site/wwwroot on Azure SSH):
 *   node prisma/cleanup_p93_test_data.js                         # dry-run (default)
 *   CONFIRM_P93_CLEANUP=YES node prisma/cleanup_p93_test_data.js --apply
 */

const CANCELLABLE_STATUSES = new Set([
  'Pending',
  'Confirmed',
  'Placed',
  'Accepted',
  'Packed',
  'Processing',
]);

async function printDbStats(prisma, label) {
  const [
    totalProducts,
    activeProducts,
    activeCategories,
    activeCoupons,
    totalOrders,
    totalUsers,
    negativeStockRows,
  ] = await Promise.all([
    prisma.product.count(),
    prisma.product.count({ where: { isActive: true } }),
    prisma.category.count({ where: { isActive: true } }),
    prisma.coupon.count({ where: { isActive: true } }),
    prisma.order.count(),
    prisma.user.count(),
    prisma.inventory.count({ where: { stockAvailable: { lt: 0 } } }),
  ]);

  console.log(`\n[P93 Cleanup] Database Integrity & Stats (${label}):`);
  console.table({
    totalProducts,
    activeProducts,
    activeCategories,
    activeCoupons,
    totalOrders,
    totalUsers,
    negativeStockRows,
  });
}

async function main() {
  const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    console.error(`[P93 Cleanup] REFUSED: APP_ENV must be 'staging' (got '${appEnv || '(unset)'}').`);
    process.exit(1);
  }

  const isApply = process.argv.includes('--apply');
  if (isApply && process.env.CONFIRM_P93_CLEANUP !== 'YES') {
    console.error('[P93 Cleanup] REFUSED: --apply requires CONFIRM_P93_CLEANUP=YES.');
    process.exit(1);
  }

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    console.log(`[P93 Cleanup] Mode: ${isApply ? 'APPLY' : 'DRY-RUN (read-only)'} | APP_ENV=${appEnv}`);

    const users = await prisma.user.findMany({
      where: {
        email: {
          startsWith: 'p93_verify_',
          endsWith: '@example.invalid',
        },
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        createdAt: true,
        orders: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            paymentMethod: true,
            paymentStatus: true,
            warehouseId: true,
            totalPaise: true,
            createdAt: true,
            items: {
              select: {
                id: true,
                variantId: true,
                productNameSnapshot: true,
                quantity: true,
              },
            },
          },
        },
      },
    });

    console.log(`[P93 Cleanup] Matching test users found: ${users.length}`);
    if (users.length === 0) {
      await printDbStats(prisma, 'NO-OP');
      return;
    }

    const inventoryImpacts = [];
    for (const u of users) {
      console.log(`\n- User: ${u.id} | email=${u.email} | isActive=${u.isActive} | orders=${u.orders.length}`);
      for (const o of u.orders) {
        const cancellable = CANCELLABLE_STATUSES.has(o.status);
        console.log(
          `  - Order: ${o.id} | #${o.orderNumber} | status=${o.status} | method=${o.paymentMethod} | total=₹${(o.totalPaise / 100).toFixed(2)} | warehouse=${o.warehouseId} | willCancel=${cancellable}`
        );
        for (const item of o.items) {
          const inv = await prisma.inventory.findFirst({
            where: { warehouseId: o.warehouseId, variantId: item.variantId },
            select: { stockAvailable: true, stockReserved: true },
          });
          const before = inv ? inv.stockAvailable : null;
          const after = before !== null && cancellable ? before + item.quantity : before;
          inventoryImpacts.push({
            orderNumber: o.orderNumber,
            variantId: item.variantId,
            productName: item.productNameSnapshot,
            qty: item.quantity,
            warehouseId: o.warehouseId,
            stockBefore: before,
            stockAfter: after,
            action: cancellable ? 'RESTORE' : 'NO_CHANGE',
          });
        }
      }
    }

    console.log('\n[P93 Cleanup] Planned Inventory Impact:');
    if (inventoryImpacts.length > 0) {
      console.table(inventoryImpacts);
    } else {
      console.log('  (none)');
    }

    if (!isApply) {
      await printDbStats(prisma, 'DRY-RUN');
      console.log('\n[P93 Cleanup] DRY-RUN COMPLETE — ZERO database records modified.');
      console.log('[P93 Cleanup] Review above and run with CONFIRM_P93_CLEANUP=YES --apply only after approval.');
      return;
    }

    // APPLY MODE: Atomic cancellation + inventory restore + soft-suspend + token revoke (no hard deletes)
    let cancelledOrders = 0;
    let suspendedUsers = 0;
    let revokedTokens = 0;

    for (const u of users) {
      for (const o of u.orders) {
        if (!CANCELLABLE_STATUSES.has(o.status)) continue;

        const didCancel = await prisma.$transaction(async (tx) => {
          const guard = await tx.order.updateMany({
            where: { id: o.id, status: o.status },
            data: { status: 'Cancelled' },
          });
          if (guard.count !== 1) return false;

          for (const item of o.items) {
            await tx.inventory.updateMany({
              where: { warehouseId: o.warehouseId, variantId: item.variantId },
              data: { stockAvailable: { increment: item.quantity } },
            });
          }

          await tx.orderStatusHistory.create({
            data: {
              orderId: o.id,
              fromStatus: o.status,
              toStatus: 'Cancelled',
              actorUserId: u.id,
              actorRole: 'system_staging_cleanup',
              note: 'Option A controlled Phase 93 staging test cleanup (inventory restored).',
            },
          });

          await tx.auditLog.create({
            data: {
              actor: { connect: { id: u.id } },
              actorRole: 'system_staging_cleanup',
              action: 'ORDER_CANCELLED',
              entityType: 'Order',
              entityId: o.id,
              diffJson: {
                reason: 'Option A controlled Phase 93 staging test cleanup',
                fromStatus: o.status,
                toStatus: 'Cancelled',
                itemsRestored: o.items.map((it) => ({ variantId: it.variantId, qty: it.quantity })),
              },
            },
          });

          return true;
        });

        if (didCancel) {
          cancelledOrders++;
          console.log(`[P93 Cleanup] CANCELLED order #${o.orderNumber} (${o.id}) and restored inventory.`);
        } else {
          console.log(`[P93 Cleanup] SKIPPED order #${o.orderNumber} (${o.id}) — status changed concurrently.`);
        }
      }

      const revokeRes = await prisma.refreshToken.updateMany({
        where: { userId: u.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      revokedTokens += revokeRes.count;

      if (u.isActive) {
        await prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: u.id },
            data: { isActive: false },
          });
          await tx.auditLog.create({
            data: {
              actor: { connect: { id: u.id } },
              actorRole: 'system_staging_cleanup',
              action: 'USER_STATUS_UPDATED',
              entityType: 'User',
              entityId: u.id,
              diffJson: {
                fromIsActive: true,
                toIsActive: false,
                reason: 'Option A controlled Phase 93 staging test cleanup (no hard delete)',
              },
            },
          });
        });
        suspendedUsers++;
        console.log(`[P93 Cleanup] SOFT-DEACTIVATED test user ${u.email} (${u.id}); audit history preserved.`);
      }
    }

    console.log(
      `\n[P93 Cleanup] APPLY SUMMARY: cancelledOrders=${cancelledOrders} | suspendedUsers=${suspendedUsers} | revokedTokens=${revokedTokens} | hardDeletes=0`
    );
    await printDbStats(prisma, 'POST-CLEANUP');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[P93 Cleanup] ERROR:', err.message);
  process.exit(1);
});
