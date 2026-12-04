import { Prisma } from '@prisma/client';
import {
  computeLoyaltyEarnPoints,
  computeProportionalLoyaltyClawback,
  d,
} from '@ombor/shared';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

export type LoyaltyTxType = 'EARN' | 'REDEEM' | 'REVERSAL' | 'EXPIRED' | 'ADJUSTMENT';
export type LoyaltyRefType =
  | 'POS_SALE'
  | 'POS_RETURN'
  | 'POS_VOID'
  | 'CUSTOMER_ORDER'
  | 'CUSTOMER_PAYMENT'
  | 'CUSTOMER_RETURN'
  | 'MANUAL';

export async function lockCustomerForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  customerId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Customer"
    WHERE id = ${customerId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.customer.findUnique({ where: { id: customerId } });
}

export async function lockCustomersForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  customerIds: string[]
) {
  const sorted = [...new Set(customerIds)].sort((a, b) => a.localeCompare(b));
  for (const id of sorted) {
    const found = await lockCustomerForUpdate(tx, organizationId, id);
    if (!found) throw new NotFoundError('Customer');
  }
}

export async function getOrCreateLoyaltyProgram(
  tx: Prisma.TransactionClient,
  organizationId: string
) {
  const existing = await tx.loyaltyProgram.findUnique({ where: { organizationId } });
  if (existing) return existing;
  return tx.loyaltyProgram.create({
    data: {
      organizationId,
      name: 'Ombor Bonus',
      isEnabled: false,
      earnPercent: '5.0000',
      redeemRate: '1.0000',
      maxRedeemPercent: '50.0000',
      minPurchaseAmount: '0.0000',
    },
  });
}

function getEffectiveEarnPercent(
  program: { earnPercent: Prisma.Decimal; groupRates: Prisma.JsonValue },
  customerGroupName?: string | null
): string {
  const rates =
    program.groupRates && typeof program.groupRates === 'object' && !Array.isArray(program.groupRates)
      ? (program.groupRates as Record<string, unknown>)
      : {};
  if (customerGroupName && rates[customerGroupName] !== undefined && rates[customerGroupName] !== null) {
    const val = d(String(rates[customerGroupName]));
    if (!val.isNegative()) return val.toFixed(4);
  }
  return d(program.earnPercent.toString()).toFixed(4);
}

/**
 * Atomic immutable Loyalty Ledger append.
 * Single source of truth: locks Customer row FOR UPDATE, verifies idempotency,
 * forbids negative balance on debits, inserts LoyaltyTransaction, updates Customer.loyaltyPoints.
 */
export async function applyLoyaltyTransaction(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId?: string | null;
    customerId: string;
    programId?: string | null;
    type: LoyaltyTxType;
    pointsDelta: string; // signed Decimal string (+ earn, - redeem)
    referenceType: LoyaltyRefType;
    referenceId?: string | null;
    sourceDocumentNumber?: string | null;
    expiresAt?: Date | null;
    notes?: string | null;
    idempotencyKey: string;
    createdById?: string | null;
    allowNegativeFloorToZero?: boolean;
  }
) {
  const existing = await tx.loyaltyTransaction.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId: params.organizationId,
        idempotencyKey: params.idempotencyKey,
      },
    },
  });
  if (existing) return existing;

  const customer = await lockCustomerForUpdate(tx, params.organizationId, params.customerId);
  if (!customer) throw new NotFoundError('Customer');

  const currentBal = d(customer.loyaltyPoints.toString());
  let delta = d(params.pointsDelta);
  if (delta.isZero()) return null;

  let nextBal = currentBal.plus(delta);
  if (nextBal.lessThan(0)) {
    if (params.allowNegativeFloorToZero) {
      // Used strictly during return/void clawback if earned points were already partially spent
      delta = currentBal.negated();
      if (delta.isZero()) return null;
      nextBal = d(0);
    } else {
      throw new ConflictError(
        'INSUFFICIENT_LOYALTY_BALANCE',
        `Insufficient bonus points balance (${currentBal.toFixed(2)} available, ${delta.abs().toFixed(2)} requested)`
      );
    }
  }

  const created = await tx.loyaltyTransaction.create({
    data: {
      organizationId: params.organizationId,
      branchId: params.branchId ?? customer.branchId ?? null,
      customerId: customer.id,
      programId: params.programId ?? null,
      type: params.type,
      points: delta.toFixed(4),
      balanceAfter: nextBal.toFixed(4),
      referenceType: params.referenceType,
      referenceId: params.referenceId ?? null,
      sourceDocumentNumber: params.sourceDocumentNumber ?? null,
      expiresAt: params.expiresAt ?? null,
      notes: params.notes ?? null,
      idempotencyKey: params.idempotencyKey,
      createdById: params.createdById ?? null,
    },
  });

  await tx.customer.update({
    where: { id: customer.id },
    data: { loyaltyPoints: nextBal.toFixed(4) },
  });

  return created;
}

export async function processPosLoyaltyRedeem(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId: string;
    customerId: string;
    saleId: string;
    receiptNumber: string;
    saleTotal: string;
    loyaltyAmount: string;
    paymentIdx: number;
    userId: string;
  }
) {
  const program = await tx.loyaltyProgram.findUnique({
    where: { organizationId: params.organizationId },
  });
  if (!program || !program.isEnabled) {
    throw new UnprocessableError('LOYALTY_NOT_ENABLED', 'Loyalty program is not enabled for this organization');
  }
  if (
    program.applicableBranchIds.length > 0 &&
    !program.applicableBranchIds.includes(params.branchId)
  ) {
    throw new UnprocessableError('LOYALTY_BRANCH_EXCLUDED', 'Loyalty program is not active in this branch');
  }

  const redeemAmt = d(params.loyaltyAmount);
  const saleTotal = d(params.saleTotal);
  const redeemRate = d(program.redeemRate.toString());
  if (redeemRate.lessThanOrEqualTo(0)) {
    throw new UnprocessableError('VALIDATION_ERROR', 'Invalid loyalty redeem rate');
  }
  const maxRedeemPct = d(program.maxRedeemPercent.toString());
  const maxAllowedAmount = saleTotal.times(maxRedeemPct).div(100);
  if (redeemAmt.greaterThan(maxAllowedAmount.plus('0.01'))) {
    throw new UnprocessableError(
      'LOYALTY_REDEEM_LIMIT_EXCEEDED',
      `Loyalty redemption (${redeemAmt.toFixed(2)}) exceeds ${maxRedeemPct.toFixed(0)}% cap (${maxAllowedAmount.toFixed(2)})`
    );
  }

  const pointsNeeded = redeemAmt.div(redeemRate);
  return applyLoyaltyTransaction(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    customerId: params.customerId,
    programId: program.id,
    type: 'REDEEM',
    pointsDelta: pointsNeeded.negated().toFixed(4),
    referenceType: 'POS_SALE',
    referenceId: params.saleId,
    sourceDocumentNumber: params.receiptNumber,
    notes: `POS Redemption ${params.receiptNumber}`,
    idempotencyKey: `loy-redeem:${params.saleId}:${params.paymentIdx}`,
    createdById: params.userId,
  });
}

export async function processPosLoyaltyEarn(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId: string;
    customerId: string;
    saleId: string;
    receiptNumber: string;
    totalAmount: string;
    loyaltyRedeemedAmount: string;
    userId: string;
  }
) {
  const program = await tx.loyaltyProgram.findUnique({
    where: { organizationId: params.organizationId },
  });
  if (!program || !program.isEnabled) return null;
  if (
    program.applicableBranchIds.length > 0 &&
    !program.applicableBranchIds.includes(params.branchId)
  ) {
    return null;
  }

  const customer = await lockCustomerForUpdate(tx, params.organizationId, params.customerId);
  if (!customer) return null;

  const earnPercent = getEffectiveEarnPercent(program, customer.groupName);
  const eligibleAmount = d(params.totalAmount).minus(params.loyaltyRedeemedAmount);
  const earned = computeLoyaltyEarnPoints({
    eligibleAmount,
    totalAmount: params.totalAmount,
    minPurchaseAmount: program.minPurchaseAmount.toString(),
    earnPercent,
  });
  if (d(earned).lessThanOrEqualTo(0)) return null;

  const expiresAt = program.pointsExpiryDays
    ? new Date(Date.now() + program.pointsExpiryDays * 86400 * 1000)
    : null;

  return applyLoyaltyTransaction(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    customerId: customer.id,
    programId: program.id,
    type: 'EARN',
    pointsDelta: earned,
    referenceType: 'POS_SALE',
    referenceId: params.saleId,
    sourceDocumentNumber: params.receiptNumber,
    expiresAt,
    notes: `POS Sale ${params.receiptNumber} (${d(earnPercent).toFixed(2)}%)`,
    idempotencyKey: `loy-earn:${params.saleId}`,
    createdById: params.userId,
  });
}

export async function reversePosSaleLoyaltyOnVoid(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId: string;
    customerId: string;
    saleId: string;
    receiptNumber: string;
    userId: string;
  }
) {
  const originalTxs = await tx.loyaltyTransaction.findMany({
    where: {
      organizationId: params.organizationId,
      referenceType: 'POS_SALE',
      referenceId: params.saleId,
      type: { in: ['EARN', 'REDEEM'] },
    },
    orderBy: { createdAt: 'asc' },
  });

  // Reverse REDEEM first (restore spent points), then claw back EARN
  const ordered = [
    ...originalTxs.filter((t) => t.type === 'REDEEM'),
    ...originalTxs.filter((t) => t.type === 'EARN'),
  ];

  for (const orig of ordered) {
    const revDelta = d(orig.points.toString()).negated();
    await applyLoyaltyTransaction(tx, {
      organizationId: params.organizationId,
      branchId: params.branchId,
      customerId: params.customerId,
      programId: orig.programId,
      type: 'REVERSAL',
      pointsDelta: revDelta.toFixed(4),
      referenceType: 'POS_VOID',
      referenceId: params.saleId,
      sourceDocumentNumber: params.receiptNumber,
      notes: `Void ${params.receiptNumber} (${orig.type})`,
      idempotencyKey: `loy-void:${params.saleId}:${orig.id}`,
      createdById: params.userId,
      allowNegativeFloorToZero: orig.type === 'EARN',
    });
  }
}

export async function reversePosSaleLoyaltyOnReturn(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId: string;
    customerId: string;
    saleId: string;
    returnId: string;
    returnNumber: string;
    saleTotal: string;
    refundAmount: string;
    isFullReturn: boolean;
    refundMethod: string;
    userId: string;
  }
) {
  const earnedTx = await tx.loyaltyTransaction.findFirst({
    where: {
      organizationId: params.organizationId,
      referenceType: 'POS_SALE',
      referenceId: params.saleId,
      type: 'EARN',
    },
  });

  if (earnedTx) {
    const priorReversals = await tx.loyaltyTransaction.findMany({
      where: {
        organizationId: params.organizationId,
        referenceType: 'POS_RETURN',
        type: 'REVERSAL',
        notes: { contains: `[SALE:${params.saleId}]` },
        points: { lt: 0 },
      },
    });
    const alreadyReversed = priorReversals.reduce(
      (acc, r) => acc.plus(d(r.points.toString()).abs()),
      d(0)
    );
    const clawback = computeProportionalLoyaltyClawback({
      originalEarnedPoints: earnedTx.points.toString(),
      alreadyReversedPoints: alreadyReversed,
      refundAmount: params.refundAmount,
      originalSaleTotal: params.saleTotal,
      isFullReturn: params.isFullReturn,
    });
    if (d(clawback).greaterThan(0)) {
      await applyLoyaltyTransaction(tx, {
        organizationId: params.organizationId,
        branchId: params.branchId,
        customerId: params.customerId,
        programId: earnedTx.programId,
        type: 'REVERSAL',
        pointsDelta: d(clawback).negated().toFixed(4),
        referenceType: 'POS_RETURN',
        referenceId: params.returnId,
        sourceDocumentNumber: params.returnNumber,
        notes: `Return ${params.returnNumber} [SALE:${params.saleId}]`,
        idempotencyKey: `loy-ret-clawback:${params.returnId}`,
        createdById: params.userId,
        allowNegativeFloorToZero: true,
      });
    }
  }

  // If return itself restores points to customer bonus balance (e.g. refundMethod === 'LOYALTY')
  if (params.refundMethod === 'LOYALTY') {
    const program = await tx.loyaltyProgram.findUnique({
      where: { organizationId: params.organizationId },
    });
    const rate = d(program?.redeemRate.toString() ?? '1');
    const restorePts = rate.greaterThan(0) ? d(params.refundAmount).div(rate) : d(params.refundAmount);
    if (restorePts.greaterThan(0)) {
      await applyLoyaltyTransaction(tx, {
        organizationId: params.organizationId,
        branchId: params.branchId,
        customerId: params.customerId,
        programId: program?.id ?? null,
        type: 'REVERSAL',
        pointsDelta: restorePts.toFixed(4),
        referenceType: 'POS_RETURN',
        referenceId: params.returnId,
        sourceDocumentNumber: params.returnNumber,
        notes: `Loyalty Refund ${params.returnNumber}`,
        idempotencyKey: `loy-ret-restore:${params.returnId}`,
        createdById: params.userId,
      });
    }
  }
}

export async function processCustomerPaymentLoyaltyEarn(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    customerId: string;
    paymentId: string;
    paymentNumber: string;
    amount: string;
    userId: string;
  }
) {
  const program = await tx.loyaltyProgram.findUnique({
    where: { organizationId: params.organizationId },
  });
  if (!program || !program.isEnabled) return null;

  const customer = await lockCustomerForUpdate(tx, params.organizationId, params.customerId);
  if (!customer) return null;

  const earnPercent = getEffectiveEarnPercent(program, customer.groupName);
  const earned = computeLoyaltyEarnPoints({
    eligibleAmount: params.amount,
    totalAmount: params.amount,
    minPurchaseAmount: program.minPurchaseAmount.toString(),
    earnPercent,
  });
  if (d(earned).lessThanOrEqualTo(0)) return null;

  return applyLoyaltyTransaction(tx, {
    organizationId: params.organizationId,
    branchId: customer.branchId ?? null,
    customerId: customer.id,
    programId: program.id,
    type: 'EARN',
    pointsDelta: earned,
    referenceType: 'CUSTOMER_PAYMENT',
    referenceId: params.paymentId,
    sourceDocumentNumber: params.paymentNumber,
    notes: `Customer Payment ${params.paymentNumber}`,
    idempotencyKey: `loy-cpay:${params.paymentId}`,
    createdById: params.userId,
  });
}

export async function recordLoyaltyAudit(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  customerId: string,
  action: string,
  afterJson: Record<string, unknown>
) {
  await recordAudit(
    {
      organizationId,
      userId,
      entityType: 'CustomerLoyalty',
      entityId: customerId,
      action,
      afterJson: afterJson as Prisma.InputJsonValue,
    },
    tx
  );
}
