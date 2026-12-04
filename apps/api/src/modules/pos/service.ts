import { Prisma } from '@prisma/client';
import { PERMISSIONS, d } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { applyStockMovement } from '../warehouse/service.js';
import {
  lockCustomerForUpdate,
  processPosLoyaltyEarn,
  processPosLoyaltyRedeem,
} from '../crm/loyalty.service.js';
import { postJournalByCodes, resolveCashOrBankCoaCode } from '../finance/accounting.service.js';

export interface PosSaleItemInput {
  productId: string;
  variantId?: string | null;
  quantity: string | number;
  unitPrice?: string | number;
  discount?: string | number;
  discountPercent?: string | number;
  taxPercent?: string | number;
}

export interface PosPaymentInput {
  method: 'CASH' | 'CARD' | 'QR' | 'PAYME' | 'CLICK' | 'UZUM' | 'LOYALTY' | 'BANK';
  amount: string | number;
  reference?: string;
}

export interface CreatePosSaleInput {
  registerId: string;
  shiftId: string;
  customerId?: string | null;
  idempotencyKey: string;
  deviceId?: string;
  notes?: string;
  orderDiscountPercent?: string | number;
  isOffline?: boolean;
  offlineCreatedAt?: string;
  items: PosSaleItemInput[];
  payments: PosPaymentInput[];
}

export function isOrgWidePosAdmin(auth: AuthContext): boolean {
  return (
    auth.permissions.includes(PERMISSIONS.ORG_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.POS_SETTINGS)
  );
}

export function assertBranchAccess(auth: AuthContext, targetBranchId: string) {
  if (auth.branchId && !isOrgWidePosAdmin(auth) && auth.branchId !== targetBranchId) {
    throw new ForbiddenError('Access denied for register or shift in another branch');
  }
}

export function assertShiftCashierAccess(auth: AuthContext, shiftCashierId: string) {
  if (shiftCashierId !== auth.userId && !isOrgWidePosAdmin(auth)) {
    throw new ForbiddenError('This open shift belongs to another cashier');
  }
}

/**
 * Global Lock Order: PosShift -> PosSale -> StockBalance (sorted by productId) -> FinancialAccount (sorted by id)
 * Consistently acquiring locks in this order prevents AB-BA deadlocks across sales, returns, voids, cash I/O, and shift closes.
 */
export async function lockShiftForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  shiftId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "PosShift"
    WHERE id = ${shiftId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.posShift.findUnique({
    where: { id: shiftId },
    include: { register: true },
  });
}

export async function lockSaleForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  saleId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "PosSale"
    WHERE id = ${saleId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.posSale.findUnique({
    where: { id: saleId },
    include: { items: true, payments: true, register: true, shift: true },
  });
}

export async function lockFinancialAccountForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  accountId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "FinancialAccount"
    WHERE id = ${accountId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.financialAccount.findUnique({ where: { id: accountId } });
}

export async function resolveFinancialAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  register: { cashAccountId?: string | null; cardAccountId?: string | null },
  method: string
) {
  if (method === 'LOYALTY') return null;

  if (method === 'CASH') {
    if (register.cashAccountId) {
      const acc = await tx.financialAccount.findFirst({
        where: { id: register.cashAccountId, organizationId, isActive: true },
      });
      if (acc) return acc;
    }
    const cashAcc = await tx.financialAccount.findFirst({
      where: { organizationId, type: 'CASH', isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (cashAcc) return cashAcc;
  } else {
    if (register.cardAccountId) {
      const acc = await tx.financialAccount.findFirst({
        where: { id: register.cardAccountId, organizationId, isActive: true },
      });
      if (acc) return acc;
    }
    const bankAcc = await tx.financialAccount.findFirst({
      where: { organizationId, type: { in: ['BANK', 'PAYMENT_SYSTEM'] }, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (bankAcc) return bankAcc;
  }

  return tx.financialAccount.findFirst({
    where: { organizationId, isActive: true },
    orderBy: { createdAt: 'asc' },
  });
}

export async function processPosSale(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  input: CreatePosSaleInput
) {
  const { organizationId, userId } = auth;

  const existing = await tx.posSale.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId,
        idempotencyKey: input.idempotencyKey,
      },
    },
    include: { items: true, payments: true, customer: { select: { id: true, name: true, phone: true } } },
  });
  if (existing) return existing;

  // Enforce offline & discount permissions inside service layer as well
  if (input.isOffline && !auth.permissions.includes(PERMISSIONS.POS_OFFLINE_SYNC)) {
    throw new ForbiddenError('Missing required permission: pos:offline_sync');
  }
  const hasAnyDiscount =
    d(input.orderDiscountPercent ?? 0).greaterThan(0) ||
    input.items.some((i) => d(i.discount ?? 0).greaterThan(0) || d(i.discountPercent ?? 0).greaterThan(0));
  if (hasAnyDiscount && !auth.permissions.includes(PERMISSIONS.POS_DISCOUNT)) {
    throw new ForbiddenError('Missing required permission: pos:discount');
  }

  const register = await tx.posRegister.findFirst({
    where: { id: input.registerId, organizationId, isActive: true },
  });
  if (!register) throw new NotFoundError('PosRegister');
  assertBranchAccess(auth, register.branchId);

  // Lock PosShift FIRST (Global Lock Order #1)
  let shift = await lockShiftForUpdate(tx, organizationId, input.shiftId);
  let reconciliationNote: string | null = null;

  if (!shift || shift.registerId !== register.id) {
    if (!input.isOffline) throw new NotFoundError('PosShift');
    // Offline fallback: route ONLY to an active OPEN shift on this register
    const fallbackOpen = await tx.posShift.findFirst({
      where: { organizationId, registerId: register.id, status: 'OPEN' },
      orderBy: { openedAt: 'desc' },
    });
    if (!fallbackOpen) throw new NotFoundError('PosShift');
    shift = await lockShiftForUpdate(tx, organizationId, fallbackOpen.id);
    if (!shift) throw new NotFoundError('PosShift');
    reconciliationNote = `[Offline reconciled to open shift ${shift.shiftNumber ?? shift.id}]`;
  }

  if (shift.status !== 'OPEN') {
    if (!input.isOffline) {
      throw new UnprocessableError('SHIFT_NOT_OPEN', 'POS shift is not open');
    }
    // Never mutate an already finalized CLOSED shift (ADV-31)
    const activeOpen = await tx.posShift.findFirst({
      where: { organizationId, registerId: register.id, status: 'OPEN' },
      orderBy: { openedAt: 'desc' },
    });
    if (!activeOpen) {
      throw new UnprocessableError(
        'SHIFT_NOT_OPEN',
        'Original shift is closed and no open shift is active on this register'
      );
    }
    const closedShiftNum = shift.shiftNumber ?? shift.id;
    shift = await lockShiftForUpdate(tx, organizationId, activeOpen.id);
    if (!shift || shift.status !== 'OPEN') {
      throw new UnprocessableError('SHIFT_NOT_OPEN', 'POS shift is not open');
    }
    reconciliationNote = `[Offline sale from closed shift ${closedShiftNum} reconciled to ${shift.shiftNumber ?? shift.id}]`;
  }

  assertShiftCashierAccess(auth, shift.cashierId);

  const canPriceOverride = auth.permissions.includes(PERMISSIONS.POS_PRICE_OVERRIDE);
  const priceAuditLogs: Array<{
    action: string;
    productId: string;
    sku: string;
    catalogPrice: string;
    appliedPrice: string;
  }> = [];

  let subtotal = d(0);
  let lineDiscountTotal = d(0);
  let hasPriceVariance = false;
  const priceVarianceNotes: string[] = [];

  interface IntermediateLine {
    productId: string;
    variantId: string | null;
    productName: string;
    sku: string;
    quantity: string;
    unitPrice: string;
    gross: Prisma.Decimal;
    lineDisc: Prisma.Decimal;
    lineDiscPct: Prisma.Decimal;
    netAfterLine: Prisma.Decimal;
    taxPct: Prisma.Decimal;
    trackInventory: boolean;
    purchasePrice: string;
  }

  const intermediateLines: IntermediateLine[] = [];

  for (const item of input.items) {
    const prod = await tx.product.findFirst({
      where: { id: item.productId, organizationId },
      include: { taxRate: { select: { ratePercent: true } } },
    });
    if (!prod) throw new NotFoundError('Product');

    const qty = d(item.quantity);
    if (qty.lessThanOrEqualTo(0)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Item quantity must be positive');
    }

    const catalogPrice = d(prod.salePrice.toString());
    const minPrice = d(prod.minSalePrice.toString());
    const configuredTax = d(prod.taxRate?.ratePercent?.toString() ?? '0');

    const requestedPrice = item.unitPrice !== undefined ? d(item.unitPrice) : catalogPrice;
    if (requestedPrice.isNegative()) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Unit price cannot be negative');
    }

    if (!requestedPrice.equals(catalogPrice)) {
      if (!canPriceOverride) {
        if (!input.isOffline) {
          throw new ForbiddenError('Missing required permission: pos:price_override');
        }
        // Offline tampering protection: block below-minimum or zero-price overrides
        if (
          (minPrice.greaterThan(0) && requestedPrice.lessThan(minPrice)) ||
          (catalogPrice.greaterThan(0) && requestedPrice.lessThanOrEqualTo(0))
        ) {
          throw new UnprocessableError(
            'PRICE_BELOW_MINIMUM',
            `Offline price ${requestedPrice.toFixed(2)} violates minimum allowed price for ${prod.sku}`
          );
        }
        hasPriceVariance = true;
        priceVarianceNotes.push(
          `${prod.sku}: offline ${requestedPrice.toFixed(2)} vs catalog ${catalogPrice.toFixed(2)}`
        );
        priceAuditLogs.push({
          action: 'OFFLINE_PRICE_VARIANCE',
          productId: prod.id,
          sku: prod.sku,
          catalogPrice: catalogPrice.toFixed(4),
          appliedPrice: requestedPrice.toFixed(4),
        });
      } else {
        if (minPrice.greaterThan(0) && requestedPrice.lessThan(minPrice)) {
          throw new UnprocessableError(
            'PRICE_BELOW_MINIMUM',
            `Price ${requestedPrice.toFixed(2)} is below minimum sale price (${minPrice.toFixed(2)})`
          );
        }
        priceAuditLogs.push({
          action: 'PRICE_OVERRIDE',
          productId: prod.id,
          sku: prod.sku,
          catalogPrice: catalogPrice.toFixed(4),
          appliedPrice: requestedPrice.toFixed(4),
        });
      }
    }

    const requestedTax = item.taxPercent !== undefined ? d(item.taxPercent) : configuredTax;
    if (requestedTax.isNegative() || requestedTax.greaterThan(100)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Tax percent must be between 0 and 100');
    }
    if (!requestedTax.equals(configuredTax) && !canPriceOverride) {
      throw new ForbiddenError('Missing required permission: pos:price_override');
    }

    const gross = qty.times(requestedPrice);
    const discPct = d(item.discountPercent ?? 0);
    const flatDisc = d(item.discount ?? 0);
    if (discPct.isNegative() || discPct.greaterThan(100) || flatDisc.isNegative()) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Discount cannot be negative or > 100%');
    }
    const rawDisc = discPct.greaterThan(0) ? gross.times(discPct).div(100) : flatDisc;
    const clampedLineDisc = rawDisc.greaterThan(gross) ? gross : rawDisc;
    const netAfterLine = gross.minus(clampedLineDisc);

    subtotal = subtotal.plus(gross);
    lineDiscountTotal = lineDiscountTotal.plus(clampedLineDisc);

    intermediateLines.push({
      productId: item.productId,
      variantId: item.variantId ?? null,
      productName: prod.name,
      sku: prod.sku,
      quantity: qty.toFixed(4),
      unitPrice: requestedPrice.toFixed(4),
      gross,
      lineDisc: clampedLineDisc,
      lineDiscPct: discPct,
      netAfterLine,
      taxPct: requestedTax,
      trackInventory: prod.trackInventory,
      purchasePrice: prod.purchasePrice.toString(),
    });
  }

  // Proportionally allocate order-level discount across items BEFORE tax (ADV-19 & MED-02)
  const orderDiscPct = d(input.orderDiscountPercent ?? 0);
  if (orderDiscPct.isNegative() || orderDiscPct.greaterThan(100)) {
    throw new UnprocessableError('VALIDATION_ERROR', 'Order discount must be between 0 and 100%');
  }
  const netBeforeOrderDisc = subtotal.minus(lineDiscountTotal);
  const orderDiscTotal = orderDiscPct.greaterThan(0)
    ? new Prisma.Decimal(netBeforeOrderDisc.times(orderDiscPct).div(100).toFixed(4))
    : new Prisma.Decimal('0');

  let remainingOrderDisc = d(orderDiscTotal.toString());
  let taxTotal = d(0);
  let totalAmount = d(0);

  const preparedItems: Array<{
    productId: string;
    variantId: string | null;
    productName: string;
    sku: string;
    quantity: string;
    unitPrice: string;
    discount: string;
    discountPercent: string;
    taxPercent: string;
    taxAmount: string;
    lineTotal: string;
    trackInventory: boolean;
    purchasePrice: string;
  }> = [];

  for (let idx = 0; idx < intermediateLines.length; idx++) {
    const line = intermediateLines[idx];
    let itemOrderDisc = d(0);
    if (orderDiscTotal.greaterThan(0) && netBeforeOrderDisc.greaterThan(0)) {
      if (idx === intermediateLines.length - 1) {
        itemOrderDisc = remainingOrderDisc;
      } else {
        itemOrderDisc = d(
          d(orderDiscTotal.toString())
            .times(line.netAfterLine)
            .div(netBeforeOrderDisc)
            .toFixed(4)
        );
        if (itemOrderDisc.greaterThan(remainingOrderDisc)) {
          itemOrderDisc = remainingOrderDisc;
        }
        remainingOrderDisc = remainingOrderDisc.minus(itemOrderDisc);
      }
    }

    const totalLineDiscount = line.lineDisc.plus(itemOrderDisc);
    const netAfterAllDiscounts = line.netAfterLine.minus(itemOrderDisc);
    const taxAmt = netAfterAllDiscounts.times(line.taxPct).div(100);
    const lineTotal = netAfterAllDiscounts.plus(taxAmt);

    taxTotal = taxTotal.plus(taxAmt);
    totalAmount = totalAmount.plus(lineTotal);

    preparedItems.push({
      productId: line.productId,
      variantId: line.variantId,
      productName: line.productName,
      sku: line.sku,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discount: totalLineDiscount.toFixed(4),
      discountPercent: line.lineDiscPct.toFixed(4),
      taxPercent: line.taxPct.toFixed(4),
      taxAmount: taxAmt.toFixed(4),
      lineTotal: lineTotal.toFixed(4),
      trackInventory: line.trackInventory,
      purchasePrice: line.purchasePrice,
    });
  }

  const totalDiscount = lineDiscountTotal.plus(orderDiscTotal.toString());

  // Payment validation (ADV-08, ADV-13)
  let paidAmount = d(0);
  let cashPaid = d(0);
  let nonCashPaid = d(0);
  for (const p of input.payments) {
    const amt = d(p.amount);
    if (amt.lessThanOrEqualTo(0)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Payment amount must be positive');
    }
    paidAmount = paidAmount.plus(amt);
    if (p.method === 'CASH') cashPaid = cashPaid.plus(amt);
    else nonCashPaid = nonCashPaid.plus(amt);
  }

  if (paidAmount.lessThan(totalAmount.minus('0.01'))) {
    throw new UnprocessableError(
      'INVALID_PAYMENT_AMOUNT',
      `Paid amount (${paidAmount.toFixed(2)}) is less than total (${totalAmount.toFixed(2)})`
    );
  }
  if (nonCashPaid.greaterThan(totalAmount.plus('0.01'))) {
    throw new UnprocessableError(
      'INVALID_PAYMENT_AMOUNT',
      `Non-cash payments (${nonCashPaid.toFixed(2)}) cannot exceed sale total (${totalAmount.toFixed(2)})`
    );
  }

  const changeAmount = paidAmount.greaterThan(totalAmount) ? paidAmount.minus(totalAmount) : d(0);
  if (changeAmount.greaterThan(cashPaid.plus('0.01'))) {
    throw new UnprocessableError(
      'INVALID_PAYMENT_AMOUNT',
      'Change cannot exceed cash tendered'
    );
  }

  const hasLoyaltyPay = input.payments.some((p) => p.method === 'LOYALTY');
  if (hasLoyaltyPay && !input.customerId) {
    throw new UnprocessableError('CUSTOMER_REQUIRED_FOR_LOYALTY', 'Customer must be selected for LOYALTY payment');
  }
  if (input.customerId) {
    const custExists = await tx.customer.findFirst({
      where: { id: input.customerId, organizationId },
      select: { id: true },
    });
    if (!custExists) throw new NotFoundError('Customer');
  }

  const receiptNumber = await nextDocumentNumber(tx, organizationId, 'POS_SALE', 'CHK');
  const mergedNotes = [input.notes, reconciliationNote].filter(Boolean).join(' ') || null;

  const created = await tx.posSale.create({
    data: {
      organizationId,
      registerId: register.id,
      shiftId: shift.id,
      customerId: input.customerId ?? null,
      cashierId: userId,
      receiptNumber,
      idempotencyKey: input.idempotencyKey,
      deviceId: input.deviceId ?? null,
      subtotal: subtotal.toFixed(4),
      discountAmount: totalDiscount.toFixed(4),
      taxAmount: taxTotal.toFixed(4),
      totalAmount: totalAmount.toFixed(4),
      paidAmount: paidAmount.toFixed(4),
      changeAmount: changeAmount.toFixed(4),
      notes: mergedNotes,
      isOffline: Boolean(input.isOffline),
      syncStatus: 'SYNCED',
      offlineCreatedAt: input.offlineCreatedAt ? new Date(input.offlineCreatedAt) : null,
      hasPriceVariance,
      priceVarianceNotes: priceVarianceNotes.length > 0 ? priceVarianceNotes.join('; ') : null,
      items: {
        create: preparedItems.map(({ trackInventory: _t, purchasePrice: _p, ...rest }) => rest),
      },
    },
    include: { items: true },
  });

  // Global Lock Order #2.5: Lock Customer FOR UPDATE before StockBalance & FinancialAccount
  let loyaltyRedeemedAmount = d(0);
  if (input.customerId) {
    await lockCustomerForUpdate(tx, organizationId, input.customerId);
    for (let i = 0; i < input.payments.length; i++) {
      const p = input.payments[i];
      if (p.method !== 'LOYALTY') continue;
      const amt = d(p.amount);
      loyaltyRedeemedAmount = loyaltyRedeemedAmount.plus(amt);
      await processPosLoyaltyRedeem(tx, {
        organizationId,
        branchId: register.branchId,
        customerId: input.customerId,
        saleId: created.id,
        receiptNumber,
        saleTotal: totalAmount.toFixed(4),
        loyaltyAmount: amt.toFixed(4),
        paymentIdx: i,
        userId,
      });
    }
  }

  // Global Lock Order #3: StockBalance sorted deterministically by productId
  const sortedStockItems = [...preparedItems].sort((a, b) => a.productId.localeCompare(b.productId));
  for (let i = 0; i < sortedStockItems.length; i++) {
    const item = sortedStockItems[i];
    if (!item.trackInventory) continue;
    await applyStockMovement(tx, {
      organizationId,
      warehouseId: register.warehouseId,
      productId: item.productId,
      variantId: item.variantId,
      movementType: 'ISSUE',
      quantityDelta: `-${item.quantity}`,
      unitCost: item.purchasePrice,
      referenceType: 'POS_SALE',
      referenceId: created.id,
      idempotencyKey: `pos:${created.id}:${item.productId}:${i}`,
      createdById: userId,
    });
  }

  // Global Lock Order #4: Resolve & lock FinancialAccount sorted by accountId
  let remainingChange = changeAmount;
  let shiftCashDelta = d(0);
  let shiftCardDelta = d(0);
  let shiftOtherDelta = d(0);

  const preparedPayments: Array<{
    idx: number;
    method: PosPaymentInput['method'];
    amt: ReturnType<typeof d>;
    netCollected: ReturnType<typeof d>;
    reference?: string;
    accountId: string | null;
  }> = [];

  for (let i = 0; i < input.payments.length; i++) {
    const p = input.payments[i];
    const amt = d(p.amount);
    let netCollected = amt;
    if (p.method === 'CASH' && remainingChange.greaterThan(0)) {
      const changeDeduct = remainingChange.greaterThan(amt) ? amt : remainingChange;
      netCollected = amt.minus(changeDeduct);
      remainingChange = remainingChange.minus(changeDeduct);
    }
    const acc =
      netCollected.greaterThan(0) && p.method !== 'LOYALTY'
        ? await resolveFinancialAccount(tx, organizationId, register, p.method)
        : null;

    preparedPayments.push({
      idx: i,
      method: p.method,
      amt,
      netCollected,
      reference: p.reference,
      accountId: acc?.id ?? null,
    });

    if (p.method === 'CASH') shiftCashDelta = shiftCashDelta.plus(netCollected);
    else if (['CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'BANK'].includes(p.method)) {
      shiftCardDelta = shiftCardDelta.plus(netCollected);
    } else {
      shiftOtherDelta = shiftOtherDelta.plus(netCollected);
    }
  }

  // Sort by accountId before locking FinancialAccount rows
  const sortedPayments = [...preparedPayments].sort((a, b) =>
    (a.accountId ?? '').localeCompare(b.accountId ?? '')
  );

  for (const p of sortedPayments) {
    let finTxId: string | null = null;
    if (p.accountId && p.netCollected.greaterThan(0)) {
      const lockedAcc = await lockFinancialAccountForUpdate(tx, organizationId, p.accountId);
      if (lockedAcc) {
        await tx.financialAccount.update({
          where: { id: lockedAcc.id },
          data: { balance: { increment: p.netCollected.toFixed(4) } },
        });
        const finTx = await tx.financialTransaction.create({
          data: {
            organizationId,
            accountId: lockedAcc.id,
            type: 'INCOME',
            amount: p.netCollected.toFixed(4),
            currency: lockedAcc.currency,
            baseAmount: p.netCollected.toFixed(4),
            referenceType: 'POS_SALE',
            referenceId: created.id,
            description: `POS Sale ${receiptNumber} (${p.method})`,
            idempotencyKey: `pos-fin:${created.id}:${p.idx}`,
            createdById: userId,
          },
        });
        finTxId = finTx.id;
      }
    }

    await tx.posPayment.create({
      data: {
        posSaleId: created.id,
        method: p.method,
        amount: p.amt.toFixed(4),
        reference: p.reference,
        financialTxId: finTxId,
        status: 'COMPLETED',
      },
    });
  }

  // Update customer stats & award loyalty points if linked (Customer row already locked FOR UPDATE)
  if (input.customerId) {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, organizationId },
    });
    if (customer) {
      await tx.customer.update({
        where: { id: customer.id },
        data: {
          totalSpent: { increment: totalAmount.toFixed(4) },
          ordersCount: { increment: 1 },
          lastPurchaseAt: new Date(),
        },
      });
      await processPosLoyaltyEarn(tx, {
        organizationId,
        branchId: register.branchId,
        customerId: customer.id,
        saleId: created.id,
        receiptNumber,
        totalAmount: totalAmount.toFixed(4),
        loyaltyRedeemedAmount: loyaltyRedeemedAmount.toFixed(4),
        userId,
      });
    }
  }

  // Atomic SQL increment on locked PosShift (ADV-03)
  await tx.posShift.update({
    where: { id: shift.id },
    data: {
      cashSales: { increment: shiftCashDelta.toFixed(4) },
      cardSales: { increment: shiftCardDelta.toFixed(4) },
      otherSales: { increment: shiftOtherDelta.toFixed(4) },
      totalSales: { increment: totalAmount.toFixed(4) },
      discountTotal: { increment: totalDiscount.toFixed(4) },
      taxTotal: { increment: taxTotal.toFixed(4) },
    },
  });

  for (const log of priceAuditLogs) {
    await recordAudit(
      {
        organizationId,
        userId,
        entityType: 'PosSale',
        entityId: created.id,
        action: log.action,
        beforeJson: { productId: log.productId, sku: log.sku, salePrice: log.catalogPrice },
        afterJson: { receiptNumber, appliedPrice: log.appliedPrice, isOffline: Boolean(input.isOffline) },
      },
      tx
    );
  }

  await recordAudit(
    {
      organizationId,
      userId,
      entityType: 'PosSale',
      entityId: created.id,
      action: input.isOffline ? 'OFFLINE_SYNC_CREATE' : 'CREATE',
      afterJson: {
        receiptNumber,
        totalAmount: totalAmount.toFixed(4),
        shiftId: shift.id,
        deviceId: input.deviceId ?? null,
      },
    },
    tx
  );

  // Double-Entry Accounting Journal for POS Sale (Cash/Bank/PaymentSystem/Loyalty -> SalesRevenue + VAT + COGS)
  const jeLines: Array<{ code: string; debit?: string; credit?: string; description?: string }> = [];
  let sumPaymentsDr = d(0);
  for (const p of sortedPayments) {
    if (p.method === 'LOYALTY') {
      const lAmt = d(p.amt.toFixed(4));
      if (lAmt.greaterThan(0)) {
        jeLines.push({ code: '2310', debit: lAmt.toFixed(4), description: `Loyalty redeem ${receiptNumber}` });
        sumPaymentsDr = sumPaymentsDr.plus(lAmt);
      }
      continue;
    }
    const netDr = d(p.netCollected.toFixed(4));
    if (netDr.greaterThan(0)) {
      const code = p.accountId
        ? await resolveCashOrBankCoaCode(tx, organizationId, p.accountId)
        : ['PAYME', 'CLICK', 'UZUM', 'QR'].includes(p.method)
          ? '1030'
          : ['CARD', 'BANK'].includes(p.method)
            ? '1020'
            : '1010';
      jeLines.push({ code, debit: netDr.toFixed(4), description: `POS ${p.method} ${receiptNumber}` });
      sumPaymentsDr = sumPaymentsDr.plus(netDr);
    }
  }

  if (sumPaymentsDr.greaterThan(0)) {
    const roundedTax = d(taxTotal.toFixed(4));
    const effectiveTax = roundedTax.greaterThan(0) && roundedTax.lessThanOrEqualTo(sumPaymentsDr) ? roundedTax : d(0);
    const effectiveRev = sumPaymentsDr.minus(effectiveTax);
    if (effectiveRev.greaterThan(0)) {
      jeLines.push({ code: '4010', credit: effectiveRev.toFixed(4), description: `POS Revenue ${receiptNumber}` });
    }
    if (effectiveTax.greaterThan(0)) {
      jeLines.push({ code: '2210', credit: effectiveTax.toFixed(4), description: `POS Output VAT ${receiptNumber}` });
    }
  }

  let totalCogs = d(0);
  for (const item of sortedStockItems) {
    if (item.trackInventory && d(item.purchasePrice).greaterThan(0)) {
      totalCogs = totalCogs.plus(d(item.quantity).times(d(item.purchasePrice)));
    }
  }
  const roundedCogs = d(totalCogs.toFixed(4));
  if (roundedCogs.greaterThan(0)) {
    jeLines.push({ code: '5010', debit: roundedCogs.toFixed(4), description: `POS COGS ${receiptNumber}` });
    jeLines.push({ code: '1310', credit: roundedCogs.toFixed(4), description: `POS Inventory issue ${receiptNumber}` });
  }

  if (jeLines.length >= 2) {
    await postJournalByCodes(tx, {
      organizationId,
      branchId: register.branchId,
      entryDate: created.offlineCreatedAt ?? new Date(),
      description: `POS Sale ${receiptNumber}`,
      referenceType: 'POS_SALE',
      referenceId: created.id,
      idempotencyKey: `je:pos-sale:${created.id}`,
      createdById: userId,
      lines: jeLines,
    });
  }

  return tx.posSale.findUniqueOrThrow({
    where: { id: created.id },
    include: {
      items: true,
      payments: true,
      customer: { select: { id: true, name: true, phone: true } },
    },
  });
}

export async function buildShiftReport(tx: Prisma.TransactionClient, organizationId: string, shiftId: string) {
  const shift = await tx.posShift.findFirst({
    where: { id: shiftId, organizationId },
    include: {
      register: {
        include: {
          branch: { select: { id: true, name: true } },
          warehouse: { select: { id: true, name: true } },
        },
      },
      sales: {
        include: { payments: true },
        orderBy: { createdAt: 'desc' },
      },
      cashMovements: {
        orderBy: { createdAt: 'desc' },
      },
      returns: {
        where: { status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!shift) throw new NotFoundError('PosShift');

  const cashier = await tx.user.findUnique({
    where: { id: shift.cashierId },
    select: { id: true, fullName: true, email: true },
  });

  const paymentBreakdown: Record<string, string> = {
    CASH: '0.0000',
    CARD: '0.0000',
    QR: '0.0000',
    PAYME: '0.0000',
    CLICK: '0.0000',
    UZUM: '0.0000',
    BANK: '0.0000',
    LOYALTY: '0.0000',
  };

  let grossSales = d(0);
  let discountTotal = d(0);
  let taxTotal = d(0);
  let activeSalesCount = 0;
  let voidedCount = 0;
  let voidedTotal = d(0);

  for (const sale of shift.sales) {
    if (sale.status === 'VOIDED') {
      voidedCount++;
      voidedTotal = voidedTotal.plus(sale.totalAmount.toString());
      continue;
    }
    activeSalesCount++;
    grossSales = grossSales.plus(sale.totalAmount.toString());
    discountTotal = discountTotal.plus(sale.discountAmount.toString());
    taxTotal = taxTotal.plus(sale.taxAmount.toString());

    let remChange = d(sale.changeAmount.toString());
    for (const p of sale.payments) {
      if (p.status === 'REVERSED') continue;
      let net = d(p.amount.toString());
      if (p.method === 'CASH' && remChange.greaterThan(0)) {
        const deduct = remChange.greaterThan(net) ? net : remChange;
        net = net.minus(deduct);
        remChange = remChange.minus(deduct);
      }
      const prev = d(paymentBreakdown[p.method] ?? '0');
      paymentBreakdown[p.method] = prev.plus(net).toFixed(4);
    }
  }

  let cashReturns = d(0);
  let otherReturns = d(0);
  for (const ret of shift.returns) {
    if (ret.refundMethod === 'CASH') {
      cashReturns = cashReturns.plus(ret.totalAmount.toString());
    } else {
      otherReturns = otherReturns.plus(ret.totalAmount.toString());
    }
  }
  const totalReturns = cashReturns.plus(otherReturns);

  let cashIns = d(0);
  let cashOuts = d(0);
  for (const cm of shift.cashMovements) {
    if (cm.type === 'CASH_IN') {
      cashIns = cashIns.plus(cm.amount.toString());
    } else {
      cashOuts = cashOuts.plus(cm.amount.toString());
    }
  }

  const cashSales = d(paymentBreakdown.CASH);
  const openingCash = d(shift.openingCash.toString());
  const expectedCash = openingCash.plus(cashSales).plus(cashIns).minus(cashOuts).minus(cashReturns);
  const netSales = grossSales.minus(totalReturns);
  const avgTransaction = activeSalesCount > 0 ? grossSales.div(activeSalesCount) : d(0);

  return {
    shiftId: shift.id,
    shiftNumber: shift.shiftNumber,
    status: shift.status,
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    register: shift.register,
    cashier,
    openingCash: openingCash.toFixed(4),
    closingCash: shift.closingCash?.toString() ?? null,
    actualCash: shift.actualCash?.toString() ?? null,
    expectedCash: expectedCash.toFixed(4),
    discrepancy: shift.discrepancy?.toString() ?? null,
    discrepancyReason: shift.discrepancyReason ?? null,
    grossSales: grossSales.toFixed(4),
    totalReturns: totalReturns.toFixed(4),
    cashReturns: cashReturns.toFixed(4),
    otherReturns: otherReturns.toFixed(4),
    netSales: netSales.toFixed(4),
    discountTotal: discountTotal.toFixed(4),
    taxTotal: taxTotal.toFixed(4),
    cashIns: cashIns.toFixed(4),
    cashOuts: cashOuts.toFixed(4),
    voidedCount,
    voidedTotal: voidedTotal.toFixed(4),
    transactionCount: activeSalesCount,
    returnsCount: shift.returns.length,
    averageTransaction: avgTransaction.toFixed(4),
    paymentBreakdown,
    cashMovements: shift.cashMovements,
  };
}

export function assertSufficientDrawerCash(expectedCash: string, withdrawAmount: string) {
  if (d(withdrawAmount).greaterThan(d(expectedCash))) {
    throw new ConflictError(
      'INSUFFICIENT_CASH',
      `Insufficient cash in register drawer. Expected: ${d(expectedCash).toFixed(2)}, requested: ${d(withdrawAmount).toFixed(2)}`
    );
  }
}
