import type { Prisma } from '@prisma/client';
import { d } from '@ombor/shared';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { applyStockMovement } from '../warehouse/service.js';

export interface PosSaleItemInput {
  productId: string;
  variantId?: string | null;
  quantity: string | number;
  unitPrice: string | number;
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
  notes?: string;
  orderDiscountPercent?: string | number;
  isOffline?: boolean;
  offlineCreatedAt?: string;
  items: PosSaleItemInput[];
  payments: PosPaymentInput[];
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

  // Fallback to any active account so financial entries are always balanced
  return tx.financialAccount.findFirst({
    where: { organizationId, isActive: true },
    orderBy: { createdAt: 'asc' },
  });
}

export async function processPosSale(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  input: CreatePosSaleInput
) {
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

  const register = await tx.posRegister.findFirst({
    where: { id: input.registerId, organizationId, isActive: true },
  });
  if (!register) throw new NotFoundError('PosRegister');

  let shift = await tx.posShift.findFirst({
    where: { id: input.shiftId, organizationId, registerId: register.id },
  });

  if (!shift && input.isOffline) {
    // Fallback to currently open shift on this register if offline shift ID wasn't found
    shift = await tx.posShift.findFirst({
      where: { organizationId, registerId: register.id, status: 'OPEN' },
      orderBy: { openedAt: 'desc' },
    });
  }
  if (!shift) throw new NotFoundError('PosShift');
  if (!input.isOffline && shift.status !== 'OPEN') {
    throw new UnprocessableError('SHIFT_NOT_OPEN', 'POS shift is not open');
  }

  let subtotal = d(0);
  let lineDiscountTotal = d(0);
  let taxTotal = d(0);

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

  for (const item of input.items) {
    const prod = await tx.product.findFirst({
      where: { id: item.productId, organizationId },
      select: { id: true, name: true, sku: true, purchasePrice: true, trackInventory: true },
    });
    if (!prod) throw new NotFoundError('Product');

    const qty = d(item.quantity);
    const price = d(item.unitPrice);
    const gross = qty.times(price);
    const discPct = d(item.discountPercent ?? 0);
    const flatDisc = d(item.discount ?? 0);
    const discAmt = discPct.greaterThan(0) ? gross.times(discPct).div(100) : flatDisc;
    const clampedDisc = discAmt.greaterThan(gross) ? gross : discAmt;
    const net = gross.minus(clampedDisc);
    const taxPct = d(item.taxPercent ?? 0);
    const taxAmt = net.times(taxPct).div(100);
    const lineTotal = net.plus(taxAmt);

    subtotal = subtotal.plus(gross);
    lineDiscountTotal = lineDiscountTotal.plus(clampedDisc);
    taxTotal = taxTotal.plus(taxAmt);

    preparedItems.push({
      productId: item.productId,
      variantId: item.variantId ?? null,
      productName: prod.name,
      sku: prod.sku,
      quantity: qty.toFixed(4),
      unitPrice: price.toFixed(4),
      discount: clampedDisc.toFixed(4),
      discountPercent: discPct.toFixed(4),
      taxPercent: taxPct.toFixed(4),
      taxAmount: taxAmt.toFixed(4),
      lineTotal: lineTotal.toFixed(4),
      trackInventory: prod.trackInventory,
      purchasePrice: prod.purchasePrice.toString(),
    });
  }

  const orderDiscPct = d(input.orderDiscountPercent ?? 0);
  const netBeforeOrderDisc = subtotal.minus(lineDiscountTotal);
  const orderDiscAmt = orderDiscPct.greaterThan(0) ? netBeforeOrderDisc.times(orderDiscPct).div(100) : d(0);
  const totalDiscount = lineDiscountTotal.plus(orderDiscAmt);
  const totalAmount = netBeforeOrderDisc.minus(orderDiscAmt).plus(taxTotal);

  let paidAmount = d(0);
  for (const p of input.payments) {
    paidAmount = paidAmount.plus(d(p.amount));
  }

  if (paidAmount.lessThan(totalAmount.minus('0.01'))) {
    throw new UnprocessableError(
      'INVALID_PAYMENT_AMOUNT',
      `Paid amount (${paidAmount.toFixed(2)}) is less than total (${totalAmount.toFixed(2)})`
    );
  }

  const changeAmount = paidAmount.greaterThan(totalAmount) ? paidAmount.minus(totalAmount) : d(0);
  const receiptNumber = await nextDocumentNumber(tx, organizationId, 'POS_SALE', 'CHK');

  const created = await tx.posSale.create({
    data: {
      organizationId,
      registerId: register.id,
      shiftId: shift.id,
      customerId: input.customerId ?? null,
      cashierId: userId,
      receiptNumber,
      idempotencyKey: input.idempotencyKey,
      subtotal: subtotal.toFixed(4),
      discountAmount: totalDiscount.toFixed(4),
      taxAmount: taxTotal.toFixed(4),
      totalAmount: totalAmount.toFixed(4),
      paidAmount: paidAmount.toFixed(4),
      changeAmount: changeAmount.toFixed(4),
      notes: input.notes,
      isOffline: Boolean(input.isOffline),
      syncStatus: 'SYNCED',
      offlineCreatedAt: input.offlineCreatedAt ? new Date(input.offlineCreatedAt) : null,
      items: {
        create: preparedItems.map(({ trackInventory: _t, purchasePrice: _p, ...rest }) => rest),
      },
    },
    include: { items: true },
  });

  // Process payments & financial ledger postings
  let remainingChange = changeAmount;
  let shiftCashDelta = d(0);
  let shiftCardDelta = d(0);
  let shiftOtherDelta = d(0);

  for (let i = 0; i < input.payments.length; i++) {
    const p = input.payments[i];
    const amt = d(p.amount);
    let netCollected = amt;
    if (p.method === 'CASH' && remainingChange.greaterThan(0)) {
      const changeDeduct = remainingChange.greaterThan(amt) ? amt : remainingChange;
      netCollected = amt.minus(changeDeduct);
      remainingChange = remainingChange.minus(changeDeduct);
    }

    let finTxId: string | null = null;
    if (netCollected.greaterThan(0) && p.method !== 'LOYALTY') {
      const account = await resolveFinancialAccount(tx, organizationId, register, p.method);
      if (account) {
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: d(account.balance.toString()).plus(netCollected).toFixed(4) },
        });
        const finTx = await tx.financialTransaction.create({
          data: {
            organizationId,
            accountId: account.id,
            type: 'INCOME',
            amount: netCollected.toFixed(4),
            currency: account.currency,
            baseAmount: netCollected.toFixed(4),
            referenceType: 'POS_SALE',
            referenceId: created.id,
            description: `POS Sale ${receiptNumber} (${p.method})`,
            idempotencyKey: `pos-fin:${created.id}:${i}`,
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
        amount: amt.toFixed(4),
        reference: p.reference,
        financialTxId: finTxId,
        status: 'COMPLETED',
      },
    });

    if (p.method === 'CASH') {
      shiftCashDelta = shiftCashDelta.plus(netCollected);
    } else if (['CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'BANK'].includes(p.method)) {
      shiftCardDelta = shiftCardDelta.plus(netCollected);
    } else {
      shiftOtherDelta = shiftOtherDelta.plus(netCollected);
    }
  }

  // Deduct stock for physical items
  for (let i = 0; i < preparedItems.length; i++) {
    const item = preparedItems[i];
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
      idempotencyKey: `pos:${created.id}:${i}`,
      createdById: userId,
    });
  }

  // Update customer stats if linked
  if (input.customerId) {
    const customer = await tx.customer.findFirst({
      where: { id: input.customerId, organizationId },
    });
    if (customer) {
      await tx.customer.update({
        where: { id: customer.id },
        data: {
          totalSpent: d(customer.totalSpent.toString()).plus(totalAmount).toFixed(4),
          ordersCount: { increment: 1 },
        },
      });
    }
  }

  // Update shift running totals
  await tx.posShift.update({
    where: { id: shift.id },
    data: {
      cashSales: d(shift.cashSales.toString()).plus(shiftCashDelta).toFixed(4),
      cardSales: d(shift.cardSales.toString()).plus(shiftCardDelta).toFixed(4),
      otherSales: d(shift.otherSales.toString()).plus(shiftOtherDelta).toFixed(4),
      totalSales: d(shift.totalSales.toString()).plus(totalAmount).toFixed(4),
      discountTotal: d(shift.discountTotal.toString()).plus(totalDiscount).toFixed(4),
      taxTotal: d(shift.taxTotal.toString()).plus(taxTotal).toFixed(4),
    },
  });

  await recordAudit(
    {
      organizationId,
      userId,
      entityType: 'PosSale',
      entityId: created.id,
      action: input.isOffline ? 'OFFLINE_SYNC_CREATE' : 'CREATE',
      afterJson: { receiptNumber, totalAmount: totalAmount.toFixed(4), shiftId: shift.id },
    },
    tx
  );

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
