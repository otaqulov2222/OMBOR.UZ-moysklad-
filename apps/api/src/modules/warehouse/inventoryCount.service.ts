import { d, PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { recordAudit } from '../../lib/audit.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { applyStockMovement } from './service.js';

export interface AuthContextLite {
  organizationId: string;
  userId: string;
  branchId: string | null;
  permissions: string[];
}

export function isBlindMasked(
  count: { isBlind: boolean; status: string },
  auth: AuthContextLite
): boolean {
  if (!count.isBlind) return false;
  if (count.status === 'APPROVED' || count.status === 'CANCELLED') return false;
  return !auth.permissions.includes(PERMISSIONS.WAREHOUSE_COUNT_APPROVE);
}

function isOrgWideWarehouseAdmin(auth: AuthContextLite): boolean {
  return (
    auth.permissions.includes(PERMISSIONS.ORG_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.WAREHOUSE_MANAGE)
  );
}

function assertBranchAllowed(warehouseBranchId: string | null, auth: AuthContextLite) {
  if (auth.branchId && !isOrgWideWarehouseAdmin(auth) && warehouseBranchId !== auth.branchId) {
    throw new ForbiddenError('BRANCH_ACCESS_DENIED');
  }
}

export async function enrichCounts<
  T extends {
    id: string;
    isBlind: boolean;
    status: string;
    warehouse: { id: string; name: string; code?: string; branchId: string | null };
    items: Array<{
      id: string;
      productId: string;
      variantId: string | null;
      storageLocationId: string | null;
      systemQty: { toString(): string };
      countedQty: { toString(): string } | null;
      varianceQty: { toString(): string } | null;
      notes: string | null;
    }>;
  },
>(counts: T[], organizationId: string, auth: AuthContextLite) {
  const productIds = Array.from(new Set(counts.flatMap((c) => c.items.map((i) => i.productId))));
  const products =
    productIds.length > 0
      ? await prisma.product.findMany({
          where: { organizationId, id: { in: productIds } },
          select: {
            id: true,
            name: true,
            nameUz: true,
            nameRu: true,
            sku: true,
            barcode: true,
            unit: { select: { id: true, name: true, shortName: true } },
          },
        })
      : [];
  const productMap = new Map(products.map((p) => [p.id, p]));

  return counts.map((count) => {
    const masked = isBlindMasked(count, auth);
    let countedItems = 0;
    let varianceItems = 0;
    let surplusItems = 0;
    let shortageItems = 0;
    let netVariance = d(0);

    const enrichedItems = count.items.map((item) => {
      const product = productMap.get(item.productId) ?? null;
      const isCounted = item.countedQty !== null;
      if (isCounted) countedItems++;

      const varianceVal =
        item.countedQty !== null
          ? d(item.countedQty.toString()).minus(d(item.systemQty.toString()))
          : null;

      if (varianceVal && !varianceVal.isZero()) {
        varianceItems++;
        if (varianceVal.isPositive()) surplusItems++;
        else shortageItems++;
        netVariance = netVariance.plus(varianceVal);
      }

      return {
        ...item,
        product,
        systemQty: masked ? null : item.systemQty.toString(),
        countedQty: item.countedQty ? item.countedQty.toString() : null,
        varianceQty: masked ? null : varianceVal ? varianceVal.toFixed(4) : null,
      };
    });

    return {
      ...count,
      isBlindMasked: masked,
      items: enrichedItems,
      summary: {
        totalItems: count.items.length,
        countedItems,
        uncountedItems: count.items.length - countedItems,
        varianceItems: masked ? null : varianceItems,
        surplusItems: masked ? null : surplusItems,
        shortageItems: masked ? null : shortageItems,
        netVariance: masked ? null : netVariance.toFixed(4),
      },
    };
  });
}

export async function listInventoryCounts(
  auth: AuthContextLite,
  filters: { warehouseId?: string; status?: string; search?: string }
) {
  const counts = await prisma.inventoryCount.findMany({
    where: {
      organizationId: auth.organizationId,
      ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(auth.branchId && !isOrgWideWarehouseAdmin(auth) ? { warehouse: { branchId: auth.branchId } } : {}),
      ...(filters.search?.trim()
        ? {
            OR: [
              { countNumber: { contains: filters.search.trim(), mode: 'insensitive' } },
              { notes: { contains: filters.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    include: {
      warehouse: { select: { id: true, name: true, code: true, branchId: true } },
      items: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  return enrichCounts(counts, auth.organizationId, auth);
}

export async function getInventoryCountDetail(id: string, auth: AuthContextLite) {
  const count = await prisma.inventoryCount.findFirst({
    where: { id, organizationId: auth.organizationId },
    include: {
      warehouse: { select: { id: true, name: true, code: true, branchId: true } },
      items: true,
    },
  });
  if (!count) throw new NotFoundError('InventoryCount');
  assertBranchAllowed(count.warehouse.branchId, auth);

  const [enriched] = await enrichCounts([count], auth.organizationId, auth);
  return enriched;
}

export async function createInventoryCount(
  auth: AuthContextLite,
  input: {
    warehouseId: string;
    isBlind: boolean;
    includeAllProducts?: boolean;
    productIds?: string[];
    notes?: string;
  }
) {
  const warehouse = await prisma.warehouse.findFirst({
    where: { id: input.warehouseId, organizationId: auth.organizationId, isArchived: false },
    select: { id: true, name: true, code: true, branchId: true },
  });
  if (!warehouse) throw new NotFoundError('Warehouse');
  assertBranchAllowed(warehouse.branchId, auth);

  const created = await prisma.$transaction(async (tx) => {
    const countNumber = await nextDocumentNumber(tx, auth.organizationId, 'INVENTORY_COUNT', 'IC');
    const balances = await tx.stockBalance.findMany({
      where: {
        organizationId: auth.organizationId,
        warehouseId: input.warehouseId,
        ...(input.productIds && input.productIds.length > 0 ? { productId: { in: input.productIds } } : {}),
      },
    });

    const itemCreates: Array<{ productId: string; variantId: string | null; systemQty: string }> = balances.map(
      (b) => ({
        productId: b.productId,
        variantId: b.variantId,
        systemQty: b.onHand.toString(),
      })
    );

    if (input.includeAllProducts || (input.productIds && input.productIds.length > 0)) {
      const existingProductIds = new Set(itemCreates.map((i) => i.productId));
      const extraProducts = await tx.product.findMany({
        where: {
          organizationId: auth.organizationId,
          isArchived: false,
          trackInventory: true,
          ...(input.productIds && input.productIds.length > 0
            ? { id: { in: input.productIds } }
            : {}),
        },
        select: { id: true },
      });
      for (const p of extraProducts) {
        if (!existingProductIds.has(p.id)) {
          itemCreates.push({ productId: p.id, variantId: null, systemQty: '0.0000' });
        }
      }
    }

    const doc = await tx.inventoryCount.create({
      data: {
        organizationId: auth.organizationId,
        warehouseId: input.warehouseId,
        countNumber,
        isBlind: input.isBlind,
        status: 'IN_PROGRESS',
        notes: input.notes?.trim() || null,
        createdById: auth.userId,
        items: { create: itemCreates },
      },
      include: {
        items: true,
        warehouse: { select: { id: true, name: true, code: true, branchId: true } },
      },
    });

    await recordAudit(
      {
        organizationId: auth.organizationId,
        userId: auth.userId,
        entityType: 'InventoryCount',
        entityId: doc.id,
        action: 'CREATE',
        afterJson: { countNumber: doc.countNumber, warehouseId: doc.warehouseId, itemsCount: doc.items.length },
      },
      tx
    );

    return doc;
  });

  const [enriched] = await enrichCounts([created], auth.organizationId, auth);
  return enriched;
}

export async function addInventoryCountItem(
  countId: string,
  auth: AuthContextLite,
  productId: string
) {
  const product = await prisma.product.findFirst({
    where: { id: productId, organizationId: auth.organizationId, isArchived: false },
    select: { id: true },
  });
  if (!product) throw new NotFoundError('Product');

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "InventoryCount"
      WHERE id = ${countId}::uuid AND "organizationId" = ${auth.organizationId}::uuid
      FOR UPDATE
    `;
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, organizationId: auth.organizationId },
      include: { warehouse: { select: { branchId: true } }, items: true },
    });
    if (!count) throw new NotFoundError('InventoryCount');
    assertBranchAllowed(count.warehouse.branchId, auth);
    if (count.status === 'APPROVED' || count.status === 'CANCELLED') {
      throw new UnprocessableError('INVALID_TRANSITION', `Count is already ${count.status}`);
    }

    const already = count.items.find((i) => i.productId === productId && i.variantId === null);
    if (already) return;

    const bal = await tx.stockBalance.findFirst({
      where: {
        organizationId: auth.organizationId,
        warehouseId: count.warehouseId,
        productId,
        variantId: null,
      },
    });

    await tx.inventoryCountItem.create({
      data: {
        countId: count.id,
        productId,
        variantId: null,
        systemQty: bal ? bal.onHand.toString() : '0.0000',
      },
    });
  });

  return getInventoryCountDetail(countId, auth);
}

export async function saveInventoryCountLines(
  countId: string,
  auth: AuthContextLite,
  input: {
    lines: Array<{ itemId: string; countedQty: string | number | null; notes?: string | null }>;
    submitForApproval?: boolean;
    notes?: string | null;
  }
) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "InventoryCount"
      WHERE id = ${countId}::uuid AND "organizationId" = ${auth.organizationId}::uuid
      FOR UPDATE
    `;
    const existing = await tx.inventoryCount.findFirst({
      where: { id: countId, organizationId: auth.organizationId },
      include: { warehouse: { select: { branchId: true } }, items: true },
    });
    if (!existing) throw new NotFoundError('InventoryCount');
    assertBranchAllowed(existing.warehouse.branchId, auth);

    if (existing.status === 'APPROVED' || existing.status === 'CANCELLED') {
      throw new UnprocessableError('INVALID_TRANSITION', `Count is already ${existing.status}`);
    }

    const itemMap = new Map(existing.items.map((i) => [i.id, i]));
    for (const l of input.lines) {
      const item = itemMap.get(l.itemId);
      if (!item) continue;

      if (l.countedQty === null) {
        await tx.inventoryCountItem.update({
          where: { id: item.id },
          data: {
            countedQty: null,
            varianceQty: null,
            ...(l.notes !== undefined ? { notes: l.notes?.trim() || null } : {}),
          },
        });
      } else {
        const qty = d(l.countedQty);
        if (!qty.isFinite() || qty.isNegative()) {
          throw new UnprocessableError('VALIDATION_ERROR', 'Counted quantity must be non-negative');
        }
        const variance = qty.minus(d(item.systemQty.toString()));
        await tx.inventoryCountItem.update({
          where: { id: item.id },
          data: {
            countedQty: qty.toFixed(4),
            varianceQty: variance.toFixed(4),
            ...(l.notes !== undefined ? { notes: l.notes?.trim() || null } : {}),
          },
        });
      }
    }

    // Preserve backwards compatibility for callers omitting submitForApproval (Phase 2 test),
    // while allowing UI to save drafts cleanly with submitForApproval: false.
    const nextStatus = input.submitForApproval === false ? 'IN_PROGRESS' : 'PENDING_APPROVAL';
    await tx.inventoryCount.update({
      where: { id: countId },
      data: {
        status: nextStatus,
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
      },
    });
  });

  return getInventoryCountDetail(countId, auth);
}

export async function approveInventoryCount(countId: string, auth: AuthContextLite) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "InventoryCount"
      WHERE id = ${countId}::uuid AND "organizationId" = ${auth.organizationId}::uuid
      FOR UPDATE
    `;

    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, organizationId: auth.organizationId },
      include: { warehouse: { select: { branchId: true } }, items: true },
    });
    if (!count) throw new NotFoundError('InventoryCount');
    assertBranchAllowed(count.warehouse.branchId, auth);

    if (count.status === 'APPROVED') {
      throw new ConflictError('COUNT_ALREADY_APPROVED', 'Inventory count is already approved');
    }
    if (count.status === 'CANCELLED') {
      throw new UnprocessableError('COUNT_CANCELLED', 'Cancelled inventory count cannot be approved');
    }

    const countedItems = count.items.filter((i) => i.countedQty !== null);
    if (countedItems.length === 0) {
      throw new UnprocessableError('NOTHING_COUNTED', 'Count at least one item before approving');
    }

    // Sort deterministically by productId to avoid StockBalance lock deadlocks
    const sortedItems = [...countedItems].sort((a, b) => a.productId.localeCompare(b.productId));

    let adjustedLines = 0;
    for (const item of sortedItems) {
      const delta = d(item.countedQty!.toString()).minus(d(item.systemQty.toString()));
      if (delta.isZero()) continue;

      adjustedLines++;
      await applyStockMovement(tx, {
        organizationId: auth.organizationId,
        warehouseId: count.warehouseId,
        productId: item.productId,
        variantId: item.variantId,
        movementType: 'ADJUSTMENT',
        quantityDelta: delta.toFixed(4),
        referenceType: 'INVENTORY_COUNT',
        referenceId: count.id,
        idempotencyKey: `ic:${count.id}:item:${item.id}`,
        notes: `Inventory count ${count.countNumber}`,
        createdById: auth.userId,
      });
    }

    await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: 'APPROVED', approvedById: auth.userId, approvedAt: new Date() },
    });

    await recordAudit(
      {
        organizationId: auth.organizationId,
        userId: auth.userId,
        entityType: 'InventoryCount',
        entityId: count.id,
        action: 'APPROVE',
        afterJson: { countNumber: count.countNumber, countedLines: countedItems.length, adjustedLines },
      },
      tx
    );
  });

  return getInventoryCountDetail(countId, auth);
}

export async function cancelInventoryCount(countId: string, auth: AuthContextLite) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "InventoryCount"
      WHERE id = ${countId}::uuid AND "organizationId" = ${auth.organizationId}::uuid
      FOR UPDATE
    `;

    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, organizationId: auth.organizationId },
      include: { warehouse: { select: { branchId: true } } },
    });
    if (!count) throw new NotFoundError('InventoryCount');
    assertBranchAllowed(count.warehouse.branchId, auth);

    if (count.status === 'APPROVED' || count.status === 'CANCELLED') {
      throw new UnprocessableError('INVALID_TRANSITION', `Count is already ${count.status}`);
    }

    await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: 'CANCELLED' },
    });

    await recordAudit(
      {
        organizationId: auth.organizationId,
        userId: auth.userId,
        entityType: 'InventoryCount',
        entityId: count.id,
        action: 'CANCEL',
        afterJson: { countNumber: count.countNumber },
      },
      tx
    );
  });

  return getInventoryCountDetail(countId, auth);
}
