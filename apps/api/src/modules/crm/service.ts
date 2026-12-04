import { Prisma } from '@prisma/client';
import {
  computeRfmEvaluation,
  d,
  DEFAULT_RFM_RULES,
  findDuplicateCustomer,
  normalizePhone,
  PERMISSIONS,
  type RfmRuleConfig,
} from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { lockCustomersForUpdate, lockCustomerForUpdate } from './loyalty.service.js';

export function isOrgWideCrmAdmin(auth: AuthContext): boolean {
  return (
    auth.permissions.includes(PERMISSIONS.ORG_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.IAM_MANAGE)
  );
}

export function assertCrmBranchScope(auth: AuthContext, recordBranchId?: string | null) {
  if (auth.branchId && !isOrgWideCrmAdmin(auth)) {
    if (recordBranchId && recordBranchId !== auth.branchId) {
      throw new ForbiddenError('Access denied for CRM record in another branch');
    }
  }
}

export function buildBranchFilter(auth: AuthContext) {
  if (auth.branchId && !isOrgWideCrmAdmin(auth)) {
    return { OR: [{ branchId: auth.branchId }, { branchId: null }] };
  }
  return {};
}

export async function validateForeignRefs(
  tx: Prisma.TransactionClient,
  organizationId: string,
  refs: {
    branchId?: string | null;
    priceListId?: string | null;
    responsibleEmployeeId?: string | null;
    customerId?: string | null;
    leadId?: string | null;
    opportunityId?: string | null;
    assignedToId?: string | null;
  }
) {
  if (refs.branchId) {
    const b = await tx.branch.findFirst({ where: { id: refs.branchId, organizationId } });
    if (!b) throw new NotFoundError('Branch');
  }
  if (refs.priceListId) {
    const pl = await tx.priceList.findFirst({ where: { id: refs.priceListId, organizationId } });
    if (!pl) throw new NotFoundError('PriceList');
  }
  if (refs.responsibleEmployeeId) {
    const emp = await tx.employee.findFirst({ where: { id: refs.responsibleEmployeeId, organizationId } });
    if (!emp) throw new NotFoundError('Employee');
  }
  if (refs.assignedToId) {
    const emp = await tx.employee.findFirst({
      where: { organizationId, OR: [{ id: refs.assignedToId }, { userId: refs.assignedToId }] },
    });
    if (!emp) {
      const usr = await tx.user.findUnique({ where: { id: refs.assignedToId } });
      if (!usr) throw new NotFoundError('Assignee');
    }
  }
  if (refs.customerId) {
    const c = await tx.customer.findFirst({ where: { id: refs.customerId, organizationId } });
    if (!c) throw new NotFoundError('Customer');
  }
  if (refs.leadId) {
    const l = await tx.lead.findFirst({ where: { id: refs.leadId, organizationId } });
    if (!l) throw new NotFoundError('Lead');
  }
  if (refs.opportunityId) {
    const o = await tx.opportunity.findFirst({ where: { id: refs.opportunityId, organizationId } });
    if (!o) throw new NotFoundError('Opportunity');
  }
}

export const DEFAULT_PIPELINE_STAGES = [
  { code: 'QUALIFICATION', name: 'Kvalifikatsiya', nameUz: 'Kvalifikatsiya', nameRu: 'Квалификация', sortOrder: 1, probability: 20, isWon: false, isLost: false, color: 'slate' },
  { code: 'PROPOSAL', name: 'Taklif', nameUz: 'Taklif', nameRu: 'Предложение', sortOrder: 2, probability: 50, isWon: false, isLost: false, color: 'indigo' },
  { code: 'NEGOTIATION', name: 'Muzokara', nameUz: 'Muzokara', nameRu: 'Переговоры', sortOrder: 3, probability: 75, isWon: false, isLost: false, color: 'amber' },
  { code: 'WON', name: 'Yutildi', nameUz: 'Yutildi', nameRu: 'Выиграна', sortOrder: 4, probability: 100, isWon: true, isLost: false, color: 'emerald' },
  { code: 'LOST', name: 'Yutqazildi', nameUz: 'Yutqazildi', nameRu: 'Проиграна', sortOrder: 5, probability: 0, isWon: false, isLost: true, color: 'rose' },
];

export async function ensureDefaultPipeline(tx: Prisma.TransactionClient, organizationId: string) {
  const existing = await tx.salesPipeline.findFirst({
    where: { organizationId, isDefault: true },
    include: { stages: { orderBy: { sortOrder: 'asc' } } },
  });
  if (existing) return existing;

  const anyPipeline = await tx.salesPipeline.findFirst({
    where: { organizationId },
    include: { stages: { orderBy: { sortOrder: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  });
  if (anyPipeline) return anyPipeline;

  return tx.salesPipeline.create({
    data: {
      organizationId,
      name: 'Asosiy savdo voronkasi',
      nameUz: 'Asosiy savdo voronkasi',
      nameRu: 'Основная воронка продаж',
      isDefault: true,
      stages: {
        create: DEFAULT_PIPELINE_STAGES.map((s) => ({
          organizationId,
          ...s,
        })),
      },
    },
    include: { stages: { orderBy: { sortOrder: 'asc' } } },
  });
}

export async function checkDuplicateCustomerOrThrow(
  tx: Prisma.TransactionClient,
  organizationId: string,
  params: { phone?: string | null; inn?: string | null; email?: string | null; excludeId?: string; allowDuplicate?: boolean }
) {
  if (params.allowDuplicate) return;
  const { phoneE164 } = normalizePhone(params.phone);
  const inn = params.inn?.trim() || null;
  const email = params.email?.trim() || null;
  if (!phoneE164 && !inn && !email) return;

  const orConds: Prisma.CustomerWhereInput[] = [];
  if (phoneE164) {
    orConds.push({ phoneE164 }, { normalizedPhone: phoneE164 });
  }
  if (inn) orConds.push({ inn });
  if (email) orConds.push({ email: { equals: email, mode: 'insensitive' } });

  const candidates = await tx.customer.findMany({
    where: {
      organizationId,
      isArchived: false,
      ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
      OR: orConds,
    },
    select: {
      id: true,
      name: true,
      phone: true,
      normalizedPhone: true,
      phoneE164: true,
      inn: true,
      email: true,
      isArchived: true,
    },
  });

  const dup = findDuplicateCustomer(candidates, params);
  if (dup) {
    throw new ConflictError('DUPLICATE_CUSTOMER', `Duplicate customer matched by ${dup.reason}`, {
      reason: dup.reason,
      existingCustomer: {
        id: dup.match.id,
        name: dup.match.name,
        phone: dup.match.phone,
        inn: dup.match.inn,
        email: dup.match.email,
      },
    });
  }
}

export async function recomputeCustomerStatsFromLedger(
  tx: Prisma.TransactionClient,
  organizationId: string,
  customerId: string
) {
  const [invoices, customerPayments, customerReturns, posSales, loyaltyAgg, salesOrders] = await Promise.all([
    tx.salesInvoice.findMany({
      where: { organizationId, customerId, status: { not: 'VOIDED' } },
      select: { totalAmount: true, paidAmount: true, createdAt: true },
    }),
    tx.customerPayment.findMany({
      where: { organizationId, customerId },
      select: { amount: true, createdAt: true },
    }),
    tx.customerReturn.findMany({
      where: { organizationId, customerId, status: 'COMPLETED' },
      select: { totalAmount: true },
    }),
    tx.posSale.findMany({
      where: { organizationId, customerId, status: { not: 'VOIDED' } },
      select: { totalAmount: true, returnedAmount: true, createdAt: true },
    }),
    tx.loyaltyTransaction.aggregate({
      where: { organizationId, customerId },
      _sum: { points: true },
    }),
    tx.customerOrder.findMany({
      where: { organizationId, customerId, status: { not: 'CANCELLED' } },
      select: { createdAt: true },
    }),
  ]);

  let invoiceTotal = d(0);
  let lastPurchaseAt: Date | null = null;
  for (const inv of invoices) {
    invoiceTotal = invoiceTotal.plus(inv.totalAmount.toString());
    if (!lastPurchaseAt || inv.createdAt > lastPurchaseAt) lastPurchaseAt = inv.createdAt;
  }

  let paymentsTotal = d(0);
  for (const p of customerPayments) {
    paymentsTotal = paymentsTotal.plus(p.amount.toString());
  }

  let returnsTotal = d(0);
  for (const r of customerReturns) {
    returnsTotal = returnsTotal.plus(r.totalAmount.toString());
  }

  let posNetSpent = d(0);
  for (const s of posSales) {
    const net = d(s.totalAmount.toString()).minus(s.returnedAmount.toString());
    if (net.greaterThan(0)) posNetSpent = posNetSpent.plus(net);
    if (!lastPurchaseAt || s.createdAt > lastPurchaseAt) lastPurchaseAt = s.createdAt;
  }
  for (const o of salesOrders) {
    if (!lastPurchaseAt || o.createdAt > lastPurchaseAt) lastPurchaseAt = o.createdAt;
  }

  const debtBalance = invoiceTotal.minus(paymentsTotal).minus(returnsTotal);
  const clampedDebt = debtBalance.greaterThan(0) ? debtBalance : d(0);
  const totalSpent = paymentsTotal.plus(posNetSpent);
  const ordersCount = invoices.length + posSales.length;
  const loyaltyPoints = d(loyaltyAgg._sum.points?.toString() ?? '0');

  await tx.customer.update({
    where: { id: customerId },
    data: {
      totalSpent: totalSpent.toFixed(4),
      ordersCount,
      debtBalance: clampedDebt.toFixed(4),
      loyaltyPoints: loyaltyPoints.toFixed(4),
      lastPurchaseAt,
    },
  });

  return {
    totalSpent: totalSpent.toFixed(4),
    ordersCount,
    debtBalance: clampedDebt.toFixed(4),
    loyaltyPoints: loyaltyPoints.toFixed(4),
    lastPurchaseAt,
  };
}

export async function mergeCustomersAtomic(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  sourceId: string,
  targetId: string
) {
  if (sourceId === targetId) {
    throw new UnprocessableError('INVALID_MERGE', 'Source and target customers must be different');
  }

  await lockCustomersForUpdate(tx, auth.organizationId, [sourceId, targetId]);

  const [source, target] = await Promise.all([
    tx.customer.findFirst({ where: { id: sourceId, organizationId: auth.organizationId } }),
    tx.customer.findFirst({ where: { id: targetId, organizationId: auth.organizationId } }),
  ]);
  if (!source || !target) throw new NotFoundError('Customer');
  if (source.isArchived) {
    throw new ConflictError('CUSTOMER_ALREADY_ARCHIVED', 'Source customer is already archived');
  }
  if (target.isArchived) {
    throw new UnprocessableError('TARGET_ARCHIVED', 'Cannot merge into an archived customer');
  }

  assertCrmBranchScope(auth, source.branchId);
  assertCrmBranchScope(auth, target.branchId);

  const whereSrc = { organizationId: auth.organizationId, customerId: sourceId };
  await Promise.all([
    tx.quotation.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.customerOrder.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.shipment.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.salesInvoice.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.customerPayment.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.customerReturn.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.posSale.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.opportunity.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.crmInteraction.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.task.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.task.updateMany({
      where: { organizationId: auth.organizationId, referenceType: 'CUSTOMER', referenceId: sourceId },
      data: { referenceId: targetId },
    }),
    tx.customerContact.updateMany({ where: whereSrc, data: { customerId: targetId, isPrimary: false } }),
    tx.customerAddress.updateMany({ where: whereSrc, data: { customerId: targetId, isDefault: false } }),
    tx.customerDocument.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.loyaltyTransaction.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.customerRfmSnapshot.updateMany({ where: whereSrc, data: { customerId: targetId } }),
    tx.lead.updateMany({
      where: { organizationId: auth.organizationId, convertedCustomerId: sourceId },
      data: { convertedCustomerId: targetId },
    }),
  ]);

  // Preserve target attributes, backfill missing contact metadata from source, merge unique tags
  const mergedTags = Array.from(new Set([...(target.tags ?? []), ...(source.tags ?? [])]));
  const mergedNotes = [target.notes, source.notes ? `[Merged from ${source.name}]: ${source.notes}` : null]
    .filter(Boolean)
    .join('\n') || null;

  await tx.customer.update({
    where: { id: targetId },
    data: {
      phone: target.phone ?? source.phone,
      normalizedPhone: target.normalizedPhone ?? source.normalizedPhone,
      phoneE164: target.phoneE164 ?? source.phoneE164,
      email: target.email ?? source.email,
      inn: target.inn ?? source.inn,
      address: target.address ?? source.address,
      telegramHandle: target.telegramHandle ?? source.telegramHandle,
      tags: mergedTags,
      notes: mergedNotes,
    },
  });

  // Archive source and zero out its rolled-up cached counters so totals are never double counted
  await tx.customer.update({
    where: { id: sourceId },
    data: {
      isArchived: true,
      loyaltyPoints: '0.0000',
      totalSpent: '0.0000',
      ordersCount: 0,
      debtBalance: '0.0000',
      notes: [source.notes, `[Merged into ${targetId}]`].filter(Boolean).join('\n'),
    },
  });

  const stats = await recomputeCustomerStatsFromLedger(tx, auth.organizationId, targetId);

  await recordAudit(
    {
      organizationId: auth.organizationId,
      userId: auth.userId,
      entityType: 'Customer',
      entityId: targetId,
      action: 'MERGE',
      beforeJson: { sourceId, sourceName: source.name },
      afterJson: { targetId, targetName: target.name, ...stats },
    },
    tx
  );

  return tx.customer.findUniqueOrThrow({ where: { id: targetId } });
}

export async function getCustomer360Profile(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  customerId: string
) {
  const organizationId = auth.organizationId;
  const customer = await tx.customer.findFirst({
    where: { id: customerId, organizationId },
    include: {
      contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
      addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
      documents: { orderBy: { createdAt: 'desc' } },
      quotations: { orderBy: { createdAt: 'desc' }, take: 50 },
      orders: { orderBy: { createdAt: 'desc' }, take: 50, include: { items: true } },
      shipments: { orderBy: { createdAt: 'desc' }, take: 50 },
      invoices: { orderBy: { createdAt: 'desc' }, take: 50 },
      payments: { orderBy: { createdAt: 'desc' }, take: 50, include: { allocations: true } },
      returns: { orderBy: { createdAt: 'desc' }, take: 50 },
      posSales: {
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { items: true, payments: true, returns: true },
      },
      opportunities: {
        orderBy: { createdAt: 'desc' },
        include: { pipeline: { select: { name: true } }, pipelineStage: { select: { name: true, code: true } } },
      },
      interactions: { orderBy: { occurredAt: 'desc' }, take: 100 },
      loyaltyTransactions: { orderBy: { createdAt: 'desc' }, take: 100 },
      rfmSnapshots: { orderBy: { calculatedAt: 'desc' }, take: 10 },
      branch: { select: { id: true, name: true, code: true } },
    },
  });
  if (!customer) throw new NotFoundError('Customer');
  assertCrmBranchScope(auth, customer.branchId);

  const tasks = await tx.task.findMany({
    where: {
      organizationId,
      OR: [{ customerId }, { referenceType: 'CUSTOMER', referenceId: customerId }],
    },
    orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { createdAt: 'desc' }],
  });

  // Compute exact 360 KPIs directly from persisted DB rows using Decimal
  let posGross = d(0);
  let posReturnsTotal = d(0);
  let posCount = 0;
  let lastPurchaseAt: Date | null = null;

  for (const s of customer.posSales) {
    if (s.status === 'VOIDED') continue;
    posCount++;
    posGross = posGross.plus(s.totalAmount.toString());
    posReturnsTotal = posReturnsTotal.plus(s.returnedAmount.toString());
    if (!lastPurchaseAt || s.createdAt > lastPurchaseAt) lastPurchaseAt = s.createdAt;
  }

  let salesInvoicedTotal = d(0);
  let salesPaidOnInvoices = d(0);
  let salesInvoiceCount = 0;
  for (const inv of customer.invoices) {
    if (inv.status === 'VOIDED') continue;
    salesInvoiceCount++;
    salesInvoicedTotal = salesInvoicedTotal.plus(inv.totalAmount.toString());
    salesPaidOnInvoices = salesPaidOnInvoices.plus(inv.paidAmount.toString());
    if (!lastPurchaseAt || inv.createdAt > lastPurchaseAt) lastPurchaseAt = inv.createdAt;
  }

  let salesReturnsTotal = d(0);
  for (const r of customer.returns) {
    if (r.status === 'COMPLETED') {
      salesReturnsTotal = salesReturnsTotal.plus(r.totalAmount.toString());
    }
  }

  const totalReturns = posReturnsTotal.plus(salesReturnsTotal);
  const grossPurchases = posGross.plus(salesInvoicedTotal);
  const netRevenue = grossPurchases.minus(totalReturns);
  const purchaseCount = posCount + salesInvoiceCount;
  const averageCheck = purchaseCount > 0 ? netRevenue.div(purchaseCount) : d(0);
  const debtBalance = d(customer.debtBalance.toString());
  const creditLimit = customer.creditLimit ? d(customer.creditLimit.toString()) : null;
  const creditUtilizationPercent =
    creditLimit && creditLimit.greaterThan(0)
      ? debtBalance.div(creditLimit).times(100).toFixed(2)
      : '0.00';

  const timeline: Array<{
    id: string;
    kind: string;
    title: string;
    status: string;
    amount?: string;
    date: Date;
    meta?: string;
  }> = [
    ...customer.posSales.map((s) => ({
      id: s.id,
      kind: 'POS_SALE',
      title: s.receiptNumber,
      status: s.status,
      amount: s.totalAmount.toString(),
      date: s.createdAt,
    })),
    ...customer.orders.map((o) => ({
      id: o.id,
      kind: 'CUSTOMER_ORDER',
      title: o.orderNumber,
      status: o.status,
      amount: o.totalAmount.toString(),
      date: o.createdAt,
    })),
    ...customer.payments.map((p) => ({
      id: p.id,
      kind: 'CUSTOMER_PAYMENT',
      title: p.paymentNumber,
      status: p.method,
      amount: p.amount.toString(),
      date: p.createdAt,
    })),
    ...customer.returns.map((r) => ({
      id: r.id,
      kind: 'CUSTOMER_RETURN',
      title: r.returnNumber,
      status: r.status,
      amount: r.totalAmount.toString(),
      date: r.createdAt,
    })),
    ...customer.interactions.map((i) => ({
      id: i.id,
      kind: `INTERACTION_${i.channel}`,
      title: i.subject || i.summary,
      status: i.direction,
      date: i.occurredAt,
      meta: i.outcome ?? undefined,
    })),
    ...customer.loyaltyTransactions.map((l) => ({
      id: l.id,
      kind: 'LOYALTY',
      title: l.sourceDocumentNumber || l.type,
      status: l.type,
      amount: l.points.toString(),
      date: l.createdAt,
      meta: l.notes ?? undefined,
    })),
    ...customer.opportunities.map((op) => ({
      id: op.id,
      kind: 'OPPORTUNITY',
      title: op.title,
      status: op.stage,
      amount: op.expectedValue.toString(),
      date: op.createdAt,
    })),
    ...tasks.map((tk) => ({
      id: tk.id,
      kind: 'TASK',
      title: tk.title,
      status: tk.status,
      date: tk.dueDate ?? tk.createdAt,
      meta: tk.priority,
    })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return {
    customer,
    tasks,
    metrics: {
      totalPurchases: grossPurchases.toFixed(2),
      netRevenue: netRevenue.toFixed(2),
      averageCheck: averageCheck.toFixed(2),
      purchaseCount,
      lastPurchaseAt,
      returnsTotal: totalReturns.toFixed(2),
      debtBalance: debtBalance.toFixed(2),
      creditLimit: creditLimit ? creditLimit.toFixed(2) : null,
      creditUtilizationPercent,
      loyaltyPoints: d(customer.loyaltyPoints.toString()).toFixed(2),
      rfmSegment: customer.rfmSegment,
      rfmScore: customer.rfmScore,
      salesPaidOnInvoices: salesPaidOnInvoices.toFixed(2),
    },
    timeline,
  };
}

export async function recalculateOrganizationRfm(
  tx: Prisma.TransactionClient,
  organizationId: string,
  config: RfmRuleConfig = DEFAULT_RFM_RULES
) {
  const now = new Date();
  const customers = await tx.customer.findMany({
    where: { organizationId, isArchived: false },
    select: { id: true, name: true },
  });
  if (customers.length === 0) return [];

  const [posSales, invoices, customerReturns] = await Promise.all([
    tx.posSale.findMany({
      where: { organizationId, customerId: { not: null }, status: { not: 'VOIDED' } },
      select: { customerId: true, totalAmount: true, returnedAmount: true, createdAt: true },
    }),
    tx.salesInvoice.findMany({
      where: { organizationId, customerId: { not: null }, status: { not: 'VOIDED' } },
      select: { customerId: true, totalAmount: true, createdAt: true },
    }),
    tx.customerReturn.findMany({
      where: { organizationId, customerId: { not: null }, status: 'COMPLETED' },
      select: { customerId: true, totalAmount: true },
    }),
  ]);

  const aggMap = new Map<
    string,
    { frequency: number; gross: ReturnType<typeof d>; returns: ReturnType<typeof d>; lastPurchaseAt: Date | null }
  >();
  for (const c of customers) {
    aggMap.set(c.id, { frequency: 0, gross: d(0), returns: d(0), lastPurchaseAt: null });
  }

  for (const s of posSales) {
    if (!s.customerId) continue;
    const rec = aggMap.get(s.customerId);
    if (!rec) continue;
    const netSale = d(s.totalAmount.toString()).minus(s.returnedAmount.toString());
    if (netSale.greaterThan(0)) {
      rec.gross = rec.gross.plus(s.totalAmount.toString());
      rec.returns = rec.returns.plus(s.returnedAmount.toString());
      rec.frequency += 1;
      if (!rec.lastPurchaseAt || s.createdAt > rec.lastPurchaseAt) rec.lastPurchaseAt = s.createdAt;
    }
  }

  for (const inv of invoices) {
    if (!inv.customerId) continue;
    const rec = aggMap.get(inv.customerId);
    if (!rec) continue;
    rec.gross = rec.gross.plus(inv.totalAmount.toString());
    rec.frequency += 1;
    if (!rec.lastPurchaseAt || inv.createdAt > rec.lastPurchaseAt) rec.lastPurchaseAt = inv.createdAt;
  }

  for (const ret of customerReturns) {
    if (!ret.customerId) continue;
    const rec = aggMap.get(ret.customerId);
    if (!rec) continue;
    rec.returns = rec.returns.plus(ret.totalAmount.toString());
  }

  const results: Array<{
    customerId: string;
    segment: string;
    rfmCode: string;
    recencyDays: number;
    frequency: number;
    monetary: string;
  }> = [];

  for (const c of customers) {
    const rec = aggMap.get(c.id)!;
    const netMonetary = rec.gross.minus(rec.returns);
    const evalRes = computeRfmEvaluation(
      {
        lastPurchaseAt: rec.lastPurchaseAt,
        frequency: rec.frequency,
        netMonetary,
        now,
      },
      config
    );

    await tx.customer.update({
      where: { id: c.id },
      data: {
        rfmSegment: evalRes.segment,
        rfmScore: evalRes.rfmCode,
        rfmRecencyDays: evalRes.recencyDays,
        rfmCalculatedAt: now,
        lastPurchaseAt: rec.lastPurchaseAt,
      },
    });

    await tx.customerRfmSnapshot.create({
      data: {
        organizationId,
        customerId: c.id,
        segment: evalRes.segment,
        rScore: evalRes.rScore,
        fScore: evalRes.fScore,
        mScore: evalRes.mScore,
        rfmCode: evalRes.rfmCode,
        recencyDays: evalRes.recencyDays,
        frequency: evalRes.frequency,
        monetary: evalRes.monetary,
        rulesVersion: evalRes.rulesVersion,
        calculatedAt: now,
      },
    });

    results.push({
      customerId: c.id,
      segment: evalRes.segment,
      rfmCode: evalRes.rfmCode,
      recencyDays: evalRes.recencyDays,
      frequency: evalRes.frequency,
      monetary: evalRes.monetary,
    });
  }

  return results;
}

export async function convertLeadAtomic(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  leadId: string,
  input: {
    customerId?: string | null;
    createOpportunity?: boolean;
    opportunityTitle?: string;
    expectedValue?: string | number;
    pipelineId?: string | null;
    closeDate?: string | null;
  }
) {
  const organizationId = auth.organizationId;

  // Row lock Lead to serialize concurrent conversion calls
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Lead"
    WHERE id = ${leadId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (locked.length === 0) throw new NotFoundError('Lead');

  const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId } });
  assertCrmBranchScope(auth, lead.branchId);

  if (lead.status === 'CONVERTED') {
    throw new ConflictError('LEAD_ALREADY_CONVERTED', 'Lead has already been converted');
  }

  let customerId = input.customerId ?? null;
  let customerRecord;

  if (customerId) {
    customerRecord = await lockCustomerForUpdate(tx, organizationId, customerId);
    if (!customerRecord) throw new NotFoundError('Customer');
    assertCrmBranchScope(auth, customerRecord.branchId);
  } else {
    const { normalizedPhone, phoneE164 } = normalizePhone(lead.phone);
    // Re-use existing non-archived customer if phone matches cleanly, otherwise create new
    if (phoneE164) {
      customerRecord = await tx.customer.findFirst({
        where: {
          organizationId,
          isArchived: false,
          OR: [{ phoneE164 }, { normalizedPhone: phoneE164 }],
        },
      });
    }
    if (!customerRecord) {
      customerRecord = await tx.customer.create({
        data: {
          organizationId,
          branchId: lead.branchId ?? auth.branchId ?? null,
          type: lead.companyName ? 'COMPANY' : 'INDIVIDUAL',
          name: lead.companyName || lead.name,
          legalName: lead.companyName || null,
          phone: lead.phone,
          normalizedPhone,
          phoneE164,
          email: lead.email || null,
          responsibleEmployeeId: lead.assignedToId ?? null,
          notes: lead.notes,
        },
      });
    }
    customerId = customerRecord.id;
  }

  let opportunityRecord = null;
  if (input.createOpportunity !== false) {
    const pipeline = input.pipelineId
      ? await tx.salesPipeline.findFirst({
          where: { id: input.pipelineId, organizationId },
          include: { stages: { orderBy: { sortOrder: 'asc' } } },
        })
      : await ensureDefaultPipeline(tx, organizationId);

    if (!pipeline) throw new NotFoundError('SalesPipeline');
    const initialStage = pipeline.stages.find((s) => !s.isWon && !s.isLost) ?? pipeline.stages[0];

    const est =
      input.expectedValue !== undefined
        ? d(input.expectedValue).toFixed(4)
        : lead.estimatedValue?.toString() ?? '0.0000';

    opportunityRecord = await tx.opportunity.create({
      data: {
        organizationId,
        branchId: lead.branchId ?? auth.branchId ?? null,
        pipelineId: pipeline.id,
        stageId: initialStage?.id ?? null,
        title: input.opportunityTitle?.trim() || `${customerRecord.name} — Deal`,
        customerId,
        sourceLeadId: lead.id,
        stage: initialStage?.code ?? 'QUALIFICATION',
        expectedValue: est,
        probability: initialStage?.probability ?? 20,
        assignedToId: lead.assignedToId ?? null,
        closeDate: input.closeDate ? new Date(input.closeDate) : null,
        notes: lead.notes,
      },
    });
  }

  const now = new Date();
  const updatedLead = await tx.lead.update({
    where: { id: lead.id },
    data: {
      status: 'CONVERTED',
      convertedCustomerId: customerId,
      convertedOpportunityId: opportunityRecord?.id ?? null,
      convertedAt: now,
    },
  });

  // Link lead's past interactions and tasks to newly converted customer/opportunity
  await tx.crmInteraction.updateMany({
    where: { organizationId, leadId: lead.id, customerId: null },
    data: { customerId, opportunityId: opportunityRecord?.id ?? null },
  });
  await tx.task.updateMany({
    where: { organizationId, leadId: lead.id, customerId: null },
    data: { customerId, opportunityId: opportunityRecord?.id ?? null },
  });

  await recordAudit(
    {
      organizationId,
      userId: auth.userId,
      entityType: 'Lead',
      entityId: lead.id,
      action: 'CONVERT',
      beforeJson: { status: lead.status },
      afterJson: {
        status: 'CONVERTED',
        customerId,
        opportunityId: opportunityRecord?.id ?? null,
      },
    },
    tx
  );

  return {
    lead: updatedLead,
    customer: customerRecord,
    opportunity: opportunityRecord,
  };
}
