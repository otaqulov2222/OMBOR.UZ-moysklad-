import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';

export async function analyticsRoutes(app: FastifyInstance) {
  app.get('/analytics/dashboard', { preHandler: [authenticate, requirePermission(PERMISSIONS.ANALYTICS_READ)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const query = z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
      })
      .parse(request.query);

    const dateFilter =
      query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {};

    const [
      salesInvoicesAgg,
      posSalesAgg,
      accounts,
      openOrdersCount,
      completedOrdersCount,
      financialIncomeAgg,
      financialExpenseAgg,
      stockBalances,
      issueMovements,
      returnInMovements,
      recentOrders,
    ] = await Promise.all([
      prisma.salesInvoice.aggregate({
        where: { organizationId: orgId, status: { not: 'VOIDED' }, ...dateFilter },
        _sum: { totalAmount: true, paidAmount: true },
      }),
      prisma.posSale.aggregate({
        where: { organizationId: orgId, status: { in: ['COMPLETED', 'PARTIALLY_RETURNED'] }, ...dateFilter },
        _sum: { totalAmount: true, returnedAmount: true },
        _count: true,
      }),
      prisma.financialAccount.findMany({
        where: { organizationId: orgId, isActive: true },
        select: { type: true, balance: true, currency: true },
      }),
      prisma.customerOrder.count({
        where: { organizationId: orgId, status: { in: ['DRAFT', 'CONFIRMED', 'RESERVED', 'PARTIALLY_SHIPPED'] } },
      }),
      prisma.customerOrder.count({
        where: { organizationId: orgId, status: { in: ['SHIPPED', 'COMPLETED'] } },
      }),
      prisma.financialTransaction.aggregate({
        where: {
          organizationId: orgId,
          type: 'INCOME',
          status: 'POSTED',
          OR: [{ referenceType: null }, { referenceType: { not: 'REVERSAL' } }],
          ...dateFilter,
        },
        _sum: { baseAmount: true },
      }),
      prisma.financialTransaction.aggregate({
        where: {
          organizationId: orgId,
          type: 'EXPENSE',
          status: 'POSTED',
          OR: [{ referenceType: null }, { referenceType: { not: 'REVERSAL' } }],
          ...dateFilter,
        },
        _sum: { baseAmount: true },
      }),
      prisma.stockBalance.findMany({
        where: { organizationId: orgId },
        include: { product: { select: { id: true, name: true, sku: true, purchasePrice: true, minStock: true } } },
      }),
      prisma.stockMovement.findMany({
        where: { organizationId: orgId, movementType: 'ISSUE', ...dateFilter },
        select: { quantityDelta: true, unitCost: true },
      }),
      prisma.stockMovement.findMany({
        where: { organizationId: orgId, movementType: 'RETURN_IN', ...dateFilter },
        select: { quantityDelta: true, unitCost: true },
      }),
      prisma.customerOrder.findMany({
        where: { organizationId: orgId },
        include: { customer: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    const invoiceRev = d(salesInvoicesAgg._sum.totalAmount?.toString() ?? '0');
    const invoicePaid = d(salesInvoicesAgg._sum.paidAmount?.toString() ?? '0');
    const posGross = d(posSalesAgg._sum.totalAmount?.toString() ?? '0');
    const posReturned = d(posSalesAgg._sum.returnedAmount?.toString() ?? '0');
    const posRev = posGross.minus(posReturned);
    const totalRevenue = invoiceRev.plus(posRev);
    const accountsReceivable = invoiceRev.minus(invoicePaid);

    let cogs = d(0);
    for (const m of issueMovements) {
      cogs = cogs.plus(d(m.quantityDelta.toString()).abs().times(d(m.unitCost.toString())));
    }
    for (const m of returnInMovements) {
      cogs = cogs.minus(d(m.quantityDelta.toString()).abs().times(d(m.unitCost.toString())));
    }
    if (cogs.isNegative()) cogs = d(0);

    const totalExpenses = d(financialExpenseAgg._sum.baseAmount?.toString() ?? '0');
    const grossProfit = totalRevenue.minus(cogs);
    const netProfit = grossProfit.minus(totalExpenses);

    let cashBalance = d(0);
    let bankBalance = d(0);
    for (const acc of accounts) {
      if (acc.type === 'CASH') cashBalance = cashBalance.plus(acc.balance.toString());
      if (acc.type === 'BANK') bankBalance = bankBalance.plus(acc.balance.toString());
    }

    let stockValuation = d(0);
    let lowStockCount = 0;
    let outOfStockCount = 0;
    const lowStockProducts: Array<{ id: string; name: string; sku: string; onHand: string; minStock: string }> = [];

    for (const sb of stockBalances) {
      const onHand = d(sb.onHand.toString());
      stockValuation = stockValuation.plus(onHand.times(d(sb.product.purchasePrice.toString())));
      if (onHand.lessThanOrEqualTo(0)) {
        outOfStockCount++;
      } else if (onHand.lessThanOrEqualTo(d(sb.product.minStock.toString()))) {
        lowStockCount++;
        lowStockProducts.push({
          id: sb.product.id,
          name: sb.product.name,
          sku: sb.product.sku,
          onHand: onHand.toFixed(2),
          minStock: sb.product.minStock.toString(),
        });
      }
    }

    return {
      success: true,
      data: {
        kpis: {
          totalRevenue: totalRevenue.toFixed(2),
          cogs: cogs.toFixed(2),
          grossProfit: grossProfit.toFixed(2),
          netProfit: netProfit.toFixed(2),
          totalExpenses: totalExpenses.toFixed(2),
          totalIncome: d(financialIncomeAgg._sum.baseAmount?.toString() ?? '0').toFixed(2),
          cashBalance: cashBalance.toFixed(2),
          bankBalance: bankBalance.toFixed(2),
          accountsReceivable: accountsReceivable.toFixed(2),
          stockValuation: stockValuation.toFixed(2),
          pendingOrders: openOrdersCount,
          completedOrders: completedOrdersCount,
          posSalesCount: posSalesAgg._count,
          lowStockCount,
          outOfStockCount,
        },
        lowStockProducts: lowStockProducts.slice(0, 10),
        recentOrders,
      },
    };
  });
}
