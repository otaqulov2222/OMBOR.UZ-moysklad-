import type { Prisma, StockMovementType } from '@prisma/client';
import { d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import { emitOutboxEvent } from '../../lib/outbox.js';

export interface StockMovementInput {
  organizationId: string;
  warehouseId: string;
  productId: string;
  variantId?: string | null;
  movementType: StockMovementType;
  quantityDelta: string | number;
  unitCost?: string | number;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  batchNumber?: string;
  serialNumber?: string;
  expiresAt?: Date;
  notes?: string;
  createdById?: string;
}

/**
 * Atomically records an immutable StockMovement and updates StockBalance
 * inside a transaction with row-level locking and negative-stock enforcement.
 */
export async function applyStockMovement(
  tx: Prisma.TransactionClient,
  input: StockMovementInput
) {
  // 1. Idempotency check — never create duplicate movements
  const existing = await tx.stockMovement.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey,
      },
    },
  });
  if (existing) {
    return existing;
  }

  const delta = d(input.quantityDelta);
  if (delta.isZero()) {
    return null;
  }

  const org = await tx.organization.findUnique({
    where: { id: input.organizationId },
    select: { allowNegativeStock: true },
  });
  if (!org) throw new NotFoundError('Organization');

  // 2. Ensure StockBalance row exists and lock it with SELECT ... FOR UPDATE
  const variantKey = input.variantId ?? null;
  let balance = await tx.stockBalance.findFirst({
    where: {
      organizationId: input.organizationId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      variantId: variantKey,
    },
  });

  if (!balance) {
    balance = await tx.stockBalance.create({
      data: {
        organizationId: input.organizationId,
        warehouseId: input.warehouseId,
        productId: input.productId,
        variantId: variantKey,
        onHand: '0',
        reserved: '0',
        incoming: '0',
        outgoing: '0',
      },
    });
  }

  // Row-level lock to prevent concurrent oversell
  await tx.$queryRaw`SELECT id FROM "StockBalance" WHERE id = ${balance.id}::uuid FOR UPDATE`;

  const locked = await tx.stockBalance.findUniqueOrThrow({ where: { id: balance.id } });
  const currentOnHand = d(locked.onHand.toString());
  const currentReserved = d(locked.reserved.toString());
  const newOnHand = currentOnHand.plus(delta);

  if (!org.allowNegativeStock && delta.isNegative()) {
    const available = currentOnHand.minus(currentReserved);
    if (newOnHand.isNegative() || available.plus(delta).isNegative()) {
      throw new ConflictError(
        'INSUFFICIENT_STOCK',
        `Insufficient stock for product ${input.productId}. Available: ${available.toFixed(4)}, requested: ${delta.abs().toFixed(4)}`
      );
    }
  }

  // 3. Update StockBalance
  await tx.stockBalance.update({
    where: { id: balance.id },
    data: { onHand: newOnHand.toFixed(4) },
  });

  // 4. Append immutable StockMovement
  const movement = await tx.stockMovement.create({
    data: {
      organizationId: input.organizationId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      variantId: variantKey,
      movementType: input.movementType,
      quantityDelta: delta.toFixed(4),
      unitCost: d(input.unitCost ?? 0).toFixed(4),
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      batchNumber: input.batchNumber,
      serialNumber: input.serialNumber,
      expiresAt: input.expiresAt,
      notes: input.notes,
      createdById: input.createdById,
    },
  });

  // 5. Check low-stock alert via outbox
  const product = await tx.product.findUnique({
    where: { id: input.productId },
    select: { minStock: true, name: true, sku: true },
  });
  if (product && newOnHand.lessThanOrEqualTo(d(product.minStock.toString()))) {
    await emitOutboxEvent(
      input.organizationId,
      'STOCK_LOW',
      {
        productId: input.productId,
        sku: product.sku,
        name: product.name,
        warehouseId: input.warehouseId,
        onHand: newOnHand.toFixed(4),
        minStock: product.minStock.toString(),
      },
      tx
    );
  }

  return movement;
}

export async function reserveStock(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    warehouseId: string;
    productId: string;
    variantId?: string | null;
    referenceType: string;
    referenceId: string;
    quantity: string | number;
  }
) {
  const qty = d(params.quantity);
  if (qty.lessThanOrEqualTo(0)) return null;

  const existing = await tx.stockReservation.findFirst({
    where: {
      organizationId: params.organizationId,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      warehouseId: params.warehouseId,
      productId: params.productId,
      variantId: params.variantId ?? null,
    },
  });

  if (existing && existing.status === 'ACTIVE') {
    return existing; // Prevent duplicate allocation
  }

  const org = await tx.organization.findUniqueOrThrow({
    where: { id: params.organizationId },
    select: { allowNegativeStock: true },
  });

  const balance = await tx.stockBalance.findFirst({
    where: {
      organizationId: params.organizationId,
      warehouseId: params.warehouseId,
      productId: params.productId,
      variantId: params.variantId ?? null,
    },
  });

  if (!balance) {
    throw new ConflictError('INSUFFICIENT_STOCK', 'No stock balance in warehouse');
  }

  await tx.$queryRaw`SELECT id FROM "StockBalance" WHERE id = ${balance.id}::uuid FOR UPDATE`;
  const locked = await tx.stockBalance.findUniqueOrThrow({ where: { id: balance.id } });
  const available = d(locked.onHand.toString()).minus(d(locked.reserved.toString()));

  if (!org.allowNegativeStock && available.lessThan(qty)) {
    throw new ConflictError(
      'INSUFFICIENT_STOCK',
      `Cannot reserve ${qty.toFixed(4)}; only ${available.toFixed(4)} available`
    );
  }

  await tx.stockBalance.update({
    where: { id: balance.id },
    data: { reserved: d(locked.reserved.toString()).plus(qty).toFixed(4) },
  });

  return tx.stockReservation.create({
    data: {
      organizationId: params.organizationId,
      warehouseId: params.warehouseId,
      productId: params.productId,
      variantId: params.variantId ?? null,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      quantity: qty.toFixed(4),
      status: 'ACTIVE',
    },
  });
}

export async function reconcileStockBalances(organizationId: string) {
  const movements = await prisma.stockMovement.groupBy({
    by: ['warehouseId', 'productId'],
    where: { organizationId },
    _sum: { quantityDelta: true },
  });

  const balances = await prisma.stockBalance.findMany({
    where: { organizationId },
  });

  const discrepancies: Array<{
    warehouseId: string;
    productId: string;
    ledgerSum: string;
    balanceOnHand: string;
  }> = [];

  for (const b of balances) {
    const mov = movements.find(
      (m) => m.warehouseId === b.warehouseId && m.productId === b.productId
    );
    const ledgerSum = d(mov?._sum.quantityDelta?.toString() ?? '0');
    const onHand = d(b.onHand.toString());
    if (!ledgerSum.equals(onHand)) {
      discrepancies.push({
        warehouseId: b.warehouseId,
        productId: b.productId,
        ledgerSum: ledgerSum.toFixed(4),
        balanceOnHand: onHand.toFixed(4),
      });
    }
  }

  return {
    checkedBalances: balances.length,
    discrepancyCount: discrepancies.length,
    discrepancies,
  };
}
