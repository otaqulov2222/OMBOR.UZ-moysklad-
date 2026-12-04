import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { d, normalizePhone, PERMISSIONS, type RfmRuleConfig } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import {
  assertCrmBranchScope,
  buildBranchFilter,
  checkDuplicateCustomerOrThrow,
  convertLeadAtomic,
  ensureDefaultPipeline,
  getCustomer360Profile,
  mergeCustomersAtomic,
  recalculateOrganizationRfm,
  validateForeignRefs,
} from './service.js';
import {
  applyLoyaltyTransaction,
  getOrCreateLoyaltyProgram,
  recordLoyaltyAudit,
} from './loyalty.service.js';

const numericInput = z.union([
  z.number().finite(),
  z.string().regex(/^-?\d+(\.\d+)?$/, 'Invalid decimal format'),
]);

const nonNegativeNumeric = z.union([
  z.number().min(0).finite(),
  z.string().regex(/^\d+(\.\d+)?$/, 'Invalid non-negative decimal format'),
]);

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function crmRoutes(app: FastifyInstance) {
  // ============================================================================
  // CUSTOMERS, GROUPS, CONTACTS, ADDRESSES, DOCUMENTS, MERGE & IMPORT/EXPORT
  // ============================================================================
  app.get('/customers', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        search: z.string().optional(),
        archived: z.enum(['true', 'false', 'all']).default('false'),
        type: z.enum(['INDIVIDUAL', 'COMPANY']).optional(),
        groupName: z.string().optional(),
        rfmSegment: z.string().optional(),
        hasDebt: z.enum(['true', 'false']).optional(),
        tag: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(500).default(200),
      })
      .parse(request.query);

    const orgId = request.auth.organizationId;
    const andFilters: Prisma.CustomerWhereInput[] = [buildBranchFilter(request.auth)];

    if (query.archived !== 'all') {
      andFilters.push({ isArchived: query.archived === 'true' });
    }
    if (query.type) andFilters.push({ type: query.type });
    if (query.groupName) andFilters.push({ groupName: query.groupName });
    if (query.rfmSegment) andFilters.push({ rfmSegment: query.rfmSegment });
    if (query.tag) andFilters.push({ tags: { has: query.tag } });
    if (query.hasDebt === 'true') andFilters.push({ debtBalance: { gt: 0 } });
    if (query.hasDebt === 'false') andFilters.push({ debtBalance: { lte: 0 } });

    if (query.search?.trim()) {
      const s = query.search.trim();
      const { phoneE164 } = normalizePhone(s);
      andFilters.push({
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { legalName: { contains: s, mode: 'insensitive' } },
          { phone: { contains: s, mode: 'insensitive' } },
          ...(phoneE164 ? [{ phoneE164: { contains: phoneE164 } }, { normalizedPhone: { contains: phoneE164 } }] : []),
          { inn: { contains: s, mode: 'insensitive' } },
          { email: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.CustomerWhereInput = { organizationId: orgId, AND: andFilters };
    const [customers, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.customer.count({ where }),
    ]);

    return {
      success: true,
      data: customers,
      meta: { total, page: query.page, limit: query.limit },
    };
  });

  app.get('/customers/groups', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const groups = await prisma.customerGroup.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: groups };
  });

  app.post('/customers/groups', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        color: z.string().max(32).optional(),
        discountPercent: nonNegativeNumeric.default(0),
        description: z.string().max(500).optional(),
      })
      .parse(request.body);
    const pct = d(body.discountPercent);
    if (pct.greaterThan(100)) throw new UnprocessableError('VALIDATION_ERROR', 'Discount percent cannot exceed 100');
    const created = await prisma.customerGroup.create({
      data: {
        organizationId: request.auth.organizationId,
        name: body.name.trim(),
        color: body.color,
        discountPercent: pct.toFixed(4),
        description: body.description,
      },
    });
    return reply.status(201).send({ success: true, data: created });
  });

  app.get('/customers/export', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_EXPORT)] }, async (request, reply) => {
    const customers = await prisma.customer.findMany({
      where: {
        organizationId: request.auth.organizationId,
        AND: [buildBranchFilter(request.auth)],
      },
      orderBy: { createdAt: 'desc' },
    });

    const header = [
      'id',
      'type',
      'name',
      'legalName',
      'phone',
      'phoneE164',
      'email',
      'inn',
      'groupName',
      'rfmSegment',
      'loyaltyPoints',
      'totalSpent',
      'debtBalance',
      'ordersCount',
      'isArchived',
    ].join(',');
    const rows = customers.map((c) =>
      [
        csvCell(c.id),
        csvCell(c.type),
        csvCell(c.name),
        csvCell(c.legalName),
        csvCell(c.phone),
        csvCell(c.phoneE164),
        csvCell(c.email),
        csvCell(c.inn),
        csvCell(c.groupName),
        csvCell(c.rfmSegment),
        csvCell(c.loyaltyPoints.toString()),
        csvCell(c.totalSpent.toString()),
        csvCell(c.debtBalance.toString()),
        csvCell(c.ordersCount),
        csvCell(c.isArchived ? 'true' : 'false'),
      ].join(',')
    );

    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'CustomerExport',
      entityId: request.auth.organizationId,
      action: 'EXPORT',
      afterJson: { count: customers.length },
    });

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="customers.csv"');
    return reply.send(csv);
  });

  app.post('/customers/import', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        rows: z
          .array(
            z.object({
              type: z.enum(['INDIVIDUAL', 'COMPANY']).default('INDIVIDUAL'),
              name: z.string().min(1),
              legalName: z.string().optional(),
              phone: z.string().optional(),
              email: z.string().email().optional().or(z.literal('')),
              inn: z.string().optional(),
              address: z.string().optional(),
              groupName: z.string().optional(),
              notes: z.string().optional(),
            })
          )
          .min(1)
          .max(500),
        skipDuplicates: z.boolean().default(true),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const summary = await prisma.$transaction(async (tx) => {
      let createdCount = 0;
      let skippedDuplicates = 0;
      const createdIds: string[] = [];

      for (const row of body.rows) {
        const { normalizedPhone, phoneE164 } = normalizePhone(row.phone);
        try {
          await checkDuplicateCustomerOrThrow(tx, orgId, {
            phone: row.phone,
            inn: row.inn,
            email: row.email || null,
            allowDuplicate: !body.skipDuplicates,
          });
        } catch {
          skippedDuplicates++;
          continue;
        }
        const created = await tx.customer.create({
          data: {
            organizationId: orgId,
            branchId: request.auth.branchId ?? null,
            type: row.type,
            name: row.name.trim(),
            legalName: row.legalName?.trim() || null,
            phone: row.phone?.trim() || null,
            normalizedPhone,
            phoneE164,
            email: row.email?.trim() || null,
            inn: row.inn?.trim() || null,
            address: row.address?.trim() || null,
            groupName: row.groupName?.trim() || null,
            notes: row.notes?.trim() || null,
          },
        });
        createdCount++;
        createdIds.push(created.id);
      }

      return { createdCount, skippedDuplicates, createdIds };
    });

    return reply.status(201).send({ success: true, data: summary });
  });

  app.post('/customers/merge', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_DELETE)] }, async (request) => {
    const body = z
      .object({
        sourceId: z.string().uuid(),
        targetId: z.string().uuid(),
      })
      .parse(request.body);

    const merged = await prisma.$transaction((tx) =>
      mergeCustomersAtomic(tx, request.auth, body.sourceId, body.targetId)
    );
    return { success: true, data: merged };
  });

  app.post('/customers/recalculate-rfm', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const body = z
      .object({
        rulesVersion: z.string().min(1).max(32).optional(),
        recencyThresholdsDays: z.tuple([z.number().int().positive(), z.number().int().positive(), z.number().int().positive(), z.number().int().positive()]).optional(),
        frequencyThresholds: z.tuple([z.number().int().positive(), z.number().int().positive(), z.number().int().positive(), z.number().int().positive()]).optional(),
        monetaryThresholds: z.tuple([z.number().positive(), z.number().positive(), z.number().positive(), z.number().positive()]).optional(),
      })
      .optional()
      .parse(request.body ?? {});

    const rules: RfmRuleConfig | undefined =
      body && (body.recencyThresholdsDays || body.frequencyThresholds || body.monetaryThresholds || body.rulesVersion)
        ? {
            rulesVersion: body.rulesVersion ?? 'custom-v1',
            recencyThresholdsDays: body.recencyThresholdsDays ?? [30, 60, 90, 180],
            frequencyThresholds: body.frequencyThresholds ?? [10, 6, 3, 2],
            monetaryThresholds: body.monetaryThresholds ?? [5_000_000, 2_000_000, 500_000, 100_000],
          }
        : undefined;

    const results = await prisma.$transaction((tx) =>
      recalculateOrganizationRfm(tx, request.auth.organizationId, rules)
    );

    return {
      success: true,
      data: {
        processedCount: results.length,
        results,
      },
    };
  });

  app.get('/customers/rfm-summary', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const [customers, recentSnapshots] = await Promise.all([
      prisma.customer.findMany({
        where: { organizationId: orgId, isArchived: false, AND: [buildBranchFilter(request.auth)] },
        select: {
          id: true,
          name: true,
          phone: true,
          rfmSegment: true,
          rfmScore: true,
          rfmRecencyDays: true,
          rfmCalculatedAt: true,
          totalSpent: true,
          ordersCount: true,
          loyaltyPoints: true,
        },
        orderBy: { totalSpent: 'desc' },
      }),
      prisma.customerRfmSnapshot.findMany({
        where: { organizationId: orgId },
        orderBy: { calculatedAt: 'desc' },
        take: 100,
        include: { customer: { select: { name: true } } },
      }),
    ]);

    const buckets: Record<string, { segment: string; count: number; totalSpent: string }> = {};
    for (const c of customers) {
      const seg = c.rfmSegment || 'UNASSIGNED';
      if (!buckets[seg]) buckets[seg] = { segment: seg, count: 0, totalSpent: '0.00' };
      buckets[seg].count += 1;
      buckets[seg].totalSpent = d(buckets[seg].totalSpent).plus(c.totalSpent.toString()).toFixed(2);
    }

    return {
      success: true,
      data: {
        segments: Object.values(buckets),
        customers,
        snapshots: recentSnapshots,
      },
    };
  });

  app.get('/customers/:id/360', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const data = await prisma.$transaction((tx) => getCustomer360Profile(tx, request.auth, id));
    return { success: true, data };
  });

  app.get('/customers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const customer = await prisma.customer.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
        documents: { orderBy: { createdAt: 'desc' } },
        quotations: { orderBy: { createdAt: 'desc' }, take: 20 },
        orders: { orderBy: { createdAt: 'desc' }, take: 30 },
        shipments: { orderBy: { createdAt: 'desc' }, take: 20 },
        invoices: { orderBy: { createdAt: 'desc' }, take: 30 },
        payments: { orderBy: { createdAt: 'desc' }, take: 30 },
        returns: { orderBy: { createdAt: 'desc' }, take: 20 },
        posSales: { orderBy: { createdAt: 'desc' }, take: 30 },
        opportunities: { orderBy: { createdAt: 'desc' }, take: 20 },
        interactions: { orderBy: { occurredAt: 'desc' }, take: 30 },
        loyaltyTransactions: { orderBy: { createdAt: 'desc' }, take: 30 },
      },
    });
    if (!customer) throw new NotFoundError('Customer');
    assertCrmBranchScope(request.auth, customer.branchId);
    return { success: true, data: customer };
  });

  app.post('/customers', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        type: z.enum(['INDIVIDUAL', 'COMPANY']).default('INDIVIDUAL'),
        name: z.string().min(1).max(200),
        legalName: z.string().max(250).optional().nullable(),
        phone: z.string().max(64).optional().nullable(),
        email: z.string().email().optional().or(z.literal('')).nullable(),
        inn: z.string().max(32).optional().nullable(),
        address: z.string().max(500).optional().nullable(),
        groupName: z.string().max(100).optional().nullable(),
        priceListId: z.string().uuid().optional().nullable(),
        creditLimit: nonNegativeNumeric.optional().nullable(),
        paymentTerms: z.string().max(200).optional().nullable(),
        responsibleEmployeeId: z.string().uuid().optional().nullable(),
        branchId: z.string().uuid().optional().nullable(),
        birthDate: z.string().optional().nullable(),
        telegramHandle: z.string().max(100).optional().nullable(),
        tags: z.array(z.string().max(64)).max(30).optional(),
        customFields: z.record(z.unknown()).optional(),
        notes: z.string().max(2000).optional().nullable(),
        allowDuplicate: z.boolean().default(false),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
    assertCrmBranchScope(request.auth, effectiveBranchId);

    const customer = await prisma.$transaction(async (tx) => {
      await validateForeignRefs(tx, orgId, {
        branchId: effectiveBranchId,
        priceListId: body.priceListId,
        responsibleEmployeeId: body.responsibleEmployeeId,
      });
      await checkDuplicateCustomerOrThrow(tx, orgId, {
        phone: body.phone,
        inn: body.inn,
        email: body.email || null,
        allowDuplicate: body.allowDuplicate,
      });

      const { normalizedPhone, phoneE164 } = normalizePhone(body.phone);
      const created = await tx.customer.create({
        data: {
          organizationId: orgId,
          branchId: effectiveBranchId,
          type: body.type,
          name: body.name.trim(),
          legalName: body.legalName?.trim() || null,
          phone: body.phone?.trim() || null,
          normalizedPhone,
          phoneE164,
          email: body.email?.trim() || null,
          inn: body.inn?.trim() || null,
          address: body.address?.trim() || null,
          groupName: body.groupName?.trim() || null,
          priceListId: body.priceListId ?? null,
          creditLimit: body.creditLimit !== undefined && body.creditLimit !== null ? d(body.creditLimit).toFixed(4) : null,
          paymentTerms: body.paymentTerms?.trim() || null,
          responsibleEmployeeId: body.responsibleEmployeeId ?? null,
          birthDate: body.birthDate ? new Date(body.birthDate) : null,
          telegramHandle: body.telegramHandle?.trim() || null,
          tags: body.tags ?? [],
          customFields: (body.customFields ?? {}) as Prisma.InputJsonValue,
          notes: body.notes?.trim() || null,
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'Customer',
          entityId: created.id,
          action: 'CREATE',
          afterJson: { name: created.name, type: created.type, phoneE164: created.phoneE164 },
        },
        tx
      );
      return created;
    });

    return reply.status(201).send({ success: true, data: customer });
  });

  app.patch('/customers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        type: z.enum(['INDIVIDUAL', 'COMPANY']).optional(),
        name: z.string().min(1).max(200).optional(),
        legalName: z.string().max(250).optional().nullable(),
        phone: z.string().max(64).optional().nullable(),
        email: z.string().email().optional().or(z.literal('')).nullable(),
        inn: z.string().max(32).optional().nullable(),
        address: z.string().max(500).optional().nullable(),
        groupName: z.string().max(100).optional().nullable(),
        priceListId: z.string().uuid().optional().nullable(),
        paymentTerms: z.string().max(200).optional().nullable(),
        creditLimit: nonNegativeNumeric.optional().nullable(),
        responsibleEmployeeId: z.string().uuid().optional().nullable(),
        branchId: z.string().uuid().optional().nullable(),
        birthDate: z.string().optional().nullable(),
        telegramHandle: z.string().max(100).optional().nullable(),
        tags: z.array(z.string().max(64)).max(30).optional(),
        customFields: z.record(z.unknown()).optional(),
        notes: z.string().max(2000).optional().nullable(),
        isArchived: z.boolean().optional(),
        allowDuplicate: z.boolean().default(false),
      })
      .strict()
      .parse(request.body);

    if (body.isArchived !== undefined && !request.auth.permissions.includes(PERMISSIONS.CRM_DELETE)) {
      throw new ForbiddenError('Missing required permission: crm:delete');
    }

    const orgId = request.auth.organizationId;
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Customer');
      assertCrmBranchScope(request.auth, existing.branchId);

      await validateForeignRefs(tx, orgId, {
        branchId: body.branchId,
        priceListId: body.priceListId,
        responsibleEmployeeId: body.responsibleEmployeeId,
      });

      if (body.phone !== undefined || body.inn !== undefined || body.email !== undefined) {
        await checkDuplicateCustomerOrThrow(tx, orgId, {
          phone: body.phone !== undefined ? body.phone : existing.phone,
          inn: body.inn !== undefined ? body.inn : existing.inn,
          email: body.email !== undefined ? body.email : existing.email,
          excludeId: id,
          allowDuplicate: body.allowDuplicate,
        });
      }

      const phonePatch =
        body.phone !== undefined
          ? {
              phone: body.phone?.trim() || null,
              ...normalizePhone(body.phone),
            }
          : {};

      const res = await tx.customer.update({
        where: { id },
        data: {
          ...(body.type !== undefined ? { type: body.type } : {}),
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.legalName !== undefined ? { legalName: body.legalName?.trim() || null } : {}),
          ...phonePatch,
          ...(body.email !== undefined ? { email: body.email?.trim() || null } : {}),
          ...(body.inn !== undefined ? { inn: body.inn?.trim() || null } : {}),
          ...(body.address !== undefined ? { address: body.address?.trim() || null } : {}),
          ...(body.groupName !== undefined ? { groupName: body.groupName?.trim() || null } : {}),
          ...(body.priceListId !== undefined ? { priceListId: body.priceListId } : {}),
          ...(body.paymentTerms !== undefined ? { paymentTerms: body.paymentTerms?.trim() || null } : {}),
          ...(body.creditLimit !== undefined
            ? { creditLimit: body.creditLimit !== null ? d(body.creditLimit).toFixed(4) : null }
            : {}),
          ...(body.responsibleEmployeeId !== undefined ? { responsibleEmployeeId: body.responsibleEmployeeId } : {}),
          ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
          ...(body.birthDate !== undefined ? { birthDate: body.birthDate ? new Date(body.birthDate) : null } : {}),
          ...(body.telegramHandle !== undefined ? { telegramHandle: body.telegramHandle?.trim() || null } : {}),
          ...(body.tags !== undefined ? { tags: body.tags } : {}),
          ...(body.customFields !== undefined ? { customFields: body.customFields as Prisma.InputJsonValue } : {}),
          ...(body.notes !== undefined ? { notes: body.notes?.trim() || null } : {}),
          ...(body.isArchived !== undefined ? { isArchived: body.isArchived } : {}),
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'Customer',
          entityId: id,
          action: body.isArchived !== undefined ? (body.isArchived ? 'ARCHIVE' : 'RESTORE') : 'UPDATE',
          beforeJson: { name: existing.name, isArchived: existing.isArchived },
          afterJson: { name: res.name, isArchived: res.isArchived },
        },
        tx
      );
      return res;
    });

    return { success: true, data: updated };
  });

  app.post('/customers/:id/archive', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_DELETE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ isArchived: z.boolean().default(true) }).parse(request.body ?? {});
    const existing = await prisma.customer.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Customer');
    assertCrmBranchScope(request.auth, existing.branchId);

    const updated = await prisma.customer.update({
      where: { id },
      data: { isArchived: body.isArchived },
    });
    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Customer',
      entityId: id,
      action: body.isArchived ? 'ARCHIVE' : 'RESTORE',
    });
    return { success: true, data: updated };
  });

  // Customer Contacts / Addresses / Documents
  app.post('/customers/:id/contacts', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).max(120),
        position: z.string().max(120).optional(),
        phone: z.string().max(64).optional(),
        email: z.string().email().optional().or(z.literal('')),
        isPrimary: z.boolean().default(false),
        notes: z.string().max(500).optional(),
      })
      .parse(request.body);

    const customer = await prisma.customer.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!customer) throw new NotFoundError('Customer');
    assertCrmBranchScope(request.auth, customer.branchId);

    const { phoneE164 } = normalizePhone(body.phone);
    const contact = await prisma.$transaction(async (tx) => {
      if (body.isPrimary) {
        await tx.customerContact.updateMany({ where: { customerId: id }, data: { isPrimary: false } });
      }
      return tx.customerContact.create({
        data: {
          organizationId: request.auth.organizationId,
          customerId: id,
          name: body.name.trim(),
          position: body.position?.trim() || null,
          phone: body.phone?.trim() || null,
          phoneE164,
          email: body.email?.trim() || null,
          isPrimary: body.isPrimary,
          notes: body.notes?.trim() || null,
        },
      });
    });
    return reply.status(201).send({ success: true, data: contact });
  });

  app.delete('/customers/:id/contacts/:contactId', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const { id, contactId } = z.object({ id: z.string().uuid(), contactId: z.string().uuid() }).parse(request.params);
    const existing = await prisma.customerContact.findFirst({
      where: { id: contactId, customerId: id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('CustomerContact');
    await prisma.customerContact.delete({ where: { id: contactId } });
    return { success: true, data: { deleted: true } };
  });

  app.post('/customers/:id/addresses', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        label: z.enum(['LEGAL', 'BILLING', 'DELIVERY', 'OFFICE']).default('DELIVERY'),
        address: z.string().min(1).max(500),
        city: z.string().max(100).optional(),
        region: z.string().max(100).optional(),
        postalCode: z.string().max(32).optional(),
        isDefault: z.boolean().default(false),
      })
      .parse(request.body);

    const customer = await prisma.customer.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!customer) throw new NotFoundError('Customer');
    assertCrmBranchScope(request.auth, customer.branchId);

    const addr = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.customerAddress.updateMany({ where: { customerId: id }, data: { isDefault: false } });
      }
      return tx.customerAddress.create({
        data: {
          organizationId: request.auth.organizationId,
          customerId: id,
          label: body.label,
          address: body.address.trim(),
          city: body.city?.trim() || null,
          region: body.region?.trim() || null,
          postalCode: body.postalCode?.trim() || null,
          isDefault: body.isDefault,
        },
      });
    });
    return reply.status(201).send({ success: true, data: addr });
  });

  app.post('/customers/:id/documents', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        title: z.string().min(1).max(200),
        fileName: z.string().min(1).max(255),
        mimeType: z.string().max(120).optional(),
        fileSize: z.number().int().min(0).optional(),
        fileUrl: z.string().max(1000).optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(request.body);

    const customer = await prisma.customer.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!customer) throw new NotFoundError('Customer');
    assertCrmBranchScope(request.auth, customer.branchId);

    const doc = await prisma.customerDocument.create({
      data: {
        organizationId: request.auth.organizationId,
        customerId: id,
        title: body.title.trim(),
        fileName: body.fileName.trim(),
        mimeType: body.mimeType,
        fileSize: body.fileSize,
        fileUrl: body.fileUrl,
        notes: body.notes?.trim() || null,
        uploadedById: request.auth.userId,
      },
    });
    return reply.status(201).send({ success: true, data: doc });
  });

  // ============================================================================
  // LEADS & CONVERSION
  // ============================================================================
  app.get('/crm/leads', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        search: z.string().optional(),
        status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST', 'CONVERTED']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        assignedToId: z.string().uuid().optional(),
      })
      .parse(request.query);

    const andFilters: Prisma.LeadWhereInput[] = [buildBranchFilter(request.auth)];
    if (query.status) andFilters.push({ status: query.status });
    if (query.priority) andFilters.push({ priority: query.priority });
    if (query.assignedToId) andFilters.push({ assignedToId: query.assignedToId });
    if (query.search?.trim()) {
      const s = query.search.trim();
      andFilters.push({
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { companyName: { contains: s, mode: 'insensitive' } },
          { phone: { contains: s, mode: 'insensitive' } },
          { source: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    const leads = await prisma.lead.findMany({
      where: { organizationId: request.auth.organizationId, AND: andFilters },
      include: {
        convertedCustomer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: leads };
  });

  app.post('/crm/leads', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(200),
        companyName: z.string().max(200).optional(),
        phone: z.string().max(64).optional(),
        email: z.string().email().optional().or(z.literal('')),
        source: z.string().max(100).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
        assignedToId: z.string().uuid().optional().nullable(),
        nextContactAt: z.string().optional().nullable(),
        estimatedValue: nonNegativeNumeric.optional().nullable(),
        branchId: z.string().uuid().optional().nullable(),
        notes: z.string().max(2000).optional(),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
    assertCrmBranchScope(request.auth, effectiveBranchId);

    const lead = await prisma.$transaction(async (tx) => {
      await validateForeignRefs(tx, orgId, {
        branchId: effectiveBranchId,
        assignedToId: body.assignedToId,
      });
      const { normalizedPhone, phoneE164 } = normalizePhone(body.phone);
      const created = await tx.lead.create({
        data: {
          organizationId: orgId,
          branchId: effectiveBranchId,
          name: body.name.trim(),
          companyName: body.companyName?.trim() || null,
          phone: body.phone?.trim() || null,
          normalizedPhone,
          phoneE164,
          email: body.email?.trim() || null,
          source: body.source?.trim() || null,
          priority: body.priority,
          assignedToId: body.assignedToId ?? null,
          nextContactAt: body.nextContactAt ? new Date(body.nextContactAt) : null,
          estimatedValue: body.estimatedValue !== undefined && body.estimatedValue !== null ? d(body.estimatedValue).toFixed(4) : null,
          notes: body.notes?.trim() || null,
        },
      });
      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'Lead',
          entityId: created.id,
          action: 'CREATE',
          afterJson: { name: created.name, status: created.status, source: created.source },
        },
        tx
      );
      return created;
    });

    return reply.status(201).send({ success: true, data: lead });
  });

  app.patch('/crm/leads/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).max(200).optional(),
        companyName: z.string().max(200).optional().nullable(),
        phone: z.string().max(64).optional().nullable(),
        email: z.string().email().optional().or(z.literal('')).nullable(),
        source: z.string().max(100).optional().nullable(),
        status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        assignedToId: z.string().uuid().optional().nullable(),
        nextContactAt: z.string().optional().nullable(),
        estimatedValue: nonNegativeNumeric.optional().nullable(),
        lostReason: z.string().max(500).optional().nullable(),
        notes: z.string().max(2000).optional().nullable(),
      })
      .strict()
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.lead.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) throw new NotFoundError('Lead');
      assertCrmBranchScope(request.auth, existing.branchId);
      if (existing.status === 'CONVERTED') {
        throw new UnprocessableError('LEAD_ALREADY_CONVERTED', 'Converted lead cannot be modified');
      }
      if (body.status === 'LOST' && !body.lostReason?.trim() && !existing.lostReason) {
        throw new UnprocessableError('LOST_REASON_REQUIRED', 'Lost reason is required when marking a lead LOST');
      }
      await validateForeignRefs(tx, orgId, { assignedToId: body.assignedToId });

      const phonePatch =
        body.phone !== undefined ? { phone: body.phone?.trim() || null, ...normalizePhone(body.phone) } : {};

      const next = await tx.lead.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.companyName !== undefined ? { companyName: body.companyName?.trim() || null } : {}),
          ...phonePatch,
          ...(body.email !== undefined ? { email: body.email?.trim() || null } : {}),
          ...(body.source !== undefined ? { source: body.source?.trim() || null } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          ...(body.assignedToId !== undefined ? { assignedToId: body.assignedToId } : {}),
          ...(body.nextContactAt !== undefined ? { nextContactAt: body.nextContactAt ? new Date(body.nextContactAt) : null } : {}),
          ...(body.estimatedValue !== undefined
            ? { estimatedValue: body.estimatedValue !== null ? d(body.estimatedValue).toFixed(4) : null }
            : {}),
          ...(body.lostReason !== undefined ? { lostReason: body.lostReason?.trim() || null } : {}),
          ...(body.notes !== undefined ? { notes: body.notes?.trim() || null } : {}),
        },
      });

      if (body.status && body.status !== existing.status) {
        await recordAudit(
          {
            organizationId: orgId,
            userId: request.auth.userId,
            entityType: 'Lead',
            entityId: id,
            action: 'STATUS_CHANGE',
            beforeJson: { status: existing.status },
            afterJson: { status: next.status, lostReason: next.lostReason },
          },
          tx
        );
      }
      return next;
    });

    return { success: true, data: updated };
  });

  app.delete('/crm/leads/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_DELETE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const existing = await prisma.lead.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Lead');
    assertCrmBranchScope(request.auth, existing.branchId);
    await prisma.lead.delete({ where: { id } });
    return { success: true, data: { deleted: true } };
  });

  app.post('/crm/leads/:id/convert', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        customerId: z.string().uuid().optional().nullable(),
        createOpportunity: z.boolean().default(true),
        opportunityTitle: z.string().max(200).optional(),
        expectedValue: nonNegativeNumeric.optional(),
        pipelineId: z.string().uuid().optional().nullable(),
        closeDate: z.string().optional().nullable(),
      })
      .parse(request.body ?? {});

    const res = await prisma.$transaction((tx) => convertLeadAtomic(tx, request.auth, id, body));
    return reply.status(201).send({ success: true, data: res });
  });

  // ============================================================================
  // SALES PIPELINES & OPPORTUNITIES
  // ============================================================================
  app.get('/crm/pipelines', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const pipelines = await prisma.$transaction(async (tx) => {
      await ensureDefaultPipeline(tx, request.auth.organizationId);
      return tx.salesPipeline.findMany({
        where: { organizationId: request.auth.organizationId, isActive: true },
        include: { stages: { orderBy: { sortOrder: 'asc' } } },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });
    });
    return { success: true, data: pipelines };
  });

  app.post('/crm/pipelines', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_PIPELINE_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(120),
        nameUz: z.string().max(120).optional(),
        nameRu: z.string().max(120).optional(),
        stages: z
          .array(
            z.object({
              code: z.string().min(1).max(40),
              name: z.string().min(1).max(80),
              nameUz: z.string().max(80).optional(),
              nameRu: z.string().max(80).optional(),
              sortOrder: z.number().int().min(0),
              probability: z.number().int().min(0).max(100),
              isWon: z.boolean().default(false),
              isLost: z.boolean().default(false),
              color: z.string().max(32).optional(),
            })
          )
          .min(2),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const created = await prisma.salesPipeline.create({
      data: {
        organizationId: orgId,
        name: body.name.trim(),
        nameUz: body.nameUz?.trim() || body.name.trim(),
        nameRu: body.nameRu?.trim() || body.name.trim(),
        stages: {
          create: body.stages.map((s) => ({
            organizationId: orgId,
            code: s.code.trim().toUpperCase(),
            name: s.name.trim(),
            nameUz: s.nameUz?.trim() || s.name.trim(),
            nameRu: s.nameRu?.trim() || s.name.trim(),
            sortOrder: s.sortOrder,
            probability: s.probability,
            isWon: s.isWon,
            isLost: s.isLost,
            color: s.color,
          })),
        },
      },
      include: { stages: { orderBy: { sortOrder: 'asc' } } },
    });
    return reply.status(201).send({ success: true, data: created });
  });

  app.patch('/crm/pipelines/:pipelineId/stages/:stageId', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_PIPELINE_MANAGE)] }, async (request) => {
    const { pipelineId, stageId } = z.object({ pipelineId: z.string().uuid(), stageId: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).max(80).optional(),
        nameUz: z.string().max(80).optional(),
        nameRu: z.string().max(80).optional(),
        probability: z.number().int().min(0).max(100).optional(),
        sortOrder: z.number().int().min(0).optional(),
        color: z.string().max(32).optional(),
      })
      .parse(request.body);

    const existing = await prisma.pipelineStage.findFirst({
      where: { id: stageId, pipelineId, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('PipelineStage');
    const updated = await prisma.pipelineStage.update({ where: { id: stageId }, data: body });
    return { success: true, data: updated };
  });

  app.get('/crm/opportunities', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        pipelineId: z.string().uuid().optional(),
        stage: z.string().optional(),
        customerId: z.string().uuid().optional(),
        assignedToId: z.string().uuid().optional(),
      })
      .parse(request.query);

    const andFilters: Prisma.OpportunityWhereInput[] = [buildBranchFilter(request.auth)];
    if (query.pipelineId) andFilters.push({ pipelineId: query.pipelineId });
    if (query.stage) andFilters.push({ stage: query.stage });
    if (query.customerId) andFilters.push({ customerId: query.customerId });
    if (query.assignedToId) andFilters.push({ assignedToId: query.assignedToId });

    const data = await prisma.opportunity.findMany({
      where: { organizationId: request.auth.organizationId, AND: andFilters },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        pipeline: { select: { id: true, name: true } },
        pipelineStage: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data };
  });

  app.post('/crm/opportunities', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        title: z.string().min(1).max(200),
        customerId: z.string().uuid().optional().nullable(),
        pipelineId: z.string().uuid().optional().nullable(),
        stage: z.string().default('QUALIFICATION'),
        expectedValue: nonNegativeNumeric.default(0),
        probability: z.number().int().min(0).max(100).optional(),
        assignedToId: z.string().uuid().optional().nullable(),
        closeDate: z.string().optional().nullable(),
        branchId: z.string().uuid().optional().nullable(),
        notes: z.string().max(2000).optional(),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
    assertCrmBranchScope(request.auth, effectiveBranchId);

    const opp = await prisma.$transaction(async (tx) => {
      await validateForeignRefs(tx, orgId, {
        branchId: effectiveBranchId,
        customerId: body.customerId,
        assignedToId: body.assignedToId,
      });

      const pipeline = body.pipelineId
        ? await tx.salesPipeline.findFirst({
            where: { id: body.pipelineId, organizationId: orgId },
            include: { stages: { orderBy: { sortOrder: 'asc' } } },
          })
        : await ensureDefaultPipeline(tx, orgId);
      if (!pipeline) throw new NotFoundError('SalesPipeline');

      const matchedStage =
        pipeline.stages.find((s) => s.code === body.stage) ?? pipeline.stages[0];

      const created = await tx.opportunity.create({
        data: {
          organizationId: orgId,
          branchId: effectiveBranchId,
          pipelineId: pipeline.id,
          stageId: matchedStage?.id ?? null,
          title: body.title.trim(),
          customerId: body.customerId ?? null,
          stage: matchedStage?.code ?? body.stage,
          expectedValue: d(body.expectedValue).toFixed(4),
          probability: body.probability ?? matchedStage?.probability ?? 50,
          assignedToId: body.assignedToId ?? null,
          closeDate: body.closeDate ? new Date(body.closeDate) : null,
          notes: body.notes?.trim() || null,
        },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          pipelineStage: true,
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'Opportunity',
          entityId: created.id,
          action: 'CREATE',
          afterJson: {
            title: created.title,
            stage: created.stage,
            expectedValue: created.expectedValue.toString(),
          },
        },
        tx
      );
      return created;
    });

    return reply.status(201).send({ success: true, data: opp });
  });

  app.patch('/crm/opportunities/:id/stage', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_PIPELINE_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        stage: z.string().min(1),
        stageId: z.string().uuid().optional(),
        lostReason: z.string().max(500).optional().nullable(),
        probability: z.number().int().min(0).max(100).optional(),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.opportunity.findFirst({
        where: { id, organizationId: orgId },
        include: { pipeline: { include: { stages: true } } },
      });
      if (!existing) throw new NotFoundError('Opportunity');
      assertCrmBranchScope(request.auth, existing.branchId);

      const pipeline = existing.pipeline ?? (await ensureDefaultPipeline(tx, orgId));
      const targetStage =
        (body.stageId
          ? pipeline.stages.find((s) => s.id === body.stageId)
          : pipeline.stages.find((s) => s.code === body.stage)) ?? null;

      const stageCode = targetStage?.code ?? body.stage.trim().toUpperCase();
      const isWon = targetStage?.isWon ?? stageCode === 'WON';
      const isLost = targetStage?.isLost ?? stageCode === 'LOST';

      if (isLost && !body.lostReason?.trim() && !existing.lostReason) {
        throw new UnprocessableError('LOST_REASON_REQUIRED', 'Lost reason is required when marking opportunity LOST');
      }

      const now = new Date();
      const next = await tx.opportunity.update({
        where: { id },
        data: {
          pipelineId: pipeline.id,
          stageId: targetStage?.id ?? existing.stageId,
          stage: stageCode,
          probability: body.probability ?? targetStage?.probability ?? (isWon ? 100 : isLost ? 0 : existing.probability),
          wonAt: isWon ? existing.wonAt ?? now : null,
          lostAt: isLost ? existing.lostAt ?? now : null,
          lostReason: isLost ? (body.lostReason?.trim() ?? existing.lostReason) : null,
        },
        include: { customer: { select: { id: true, name: true, phone: true } }, pipelineStage: true },
      });

      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'Opportunity',
          entityId: id,
          action: 'STAGE_CHANGE',
          beforeJson: { stage: existing.stage, probability: existing.probability },
          afterJson: { stage: next.stage, probability: next.probability, lostReason: next.lostReason },
        },
        tx
      );
      return next;
    });

    return { success: true, data: updated };
  });

  app.get('/crm/pipeline/summary', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z.object({ pipelineId: z.string().uuid().optional() }).parse(request.query);
    const orgId = request.auth.organizationId;

    const { pipeline, opps } = await prisma.$transaction(async (tx) => {
      const pip = query.pipelineId
        ? await tx.salesPipeline.findFirst({
            where: { id: query.pipelineId, organizationId: orgId },
            include: { stages: { orderBy: { sortOrder: 'asc' } } },
          })
        : await ensureDefaultPipeline(tx, orgId);
      if (!pip) throw new NotFoundError('SalesPipeline');

      const list = await tx.opportunity.findMany({
        where: { organizationId: orgId, pipelineId: pip.id, AND: [buildBranchFilter(request.auth)] },
      });
      return { pipeline: pip, opps: list };
    });

    const staleCutoff = new Date(Date.now() - 14 * 86400 * 1000);
    let totalExpected = d(0);
    let weightedForecast = d(0);
    let wonValue = d(0);
    let openCount = 0;
    let staleCount = 0;

    const stageBuckets = pipeline.stages.map((st) => {
      const stageOpps = opps.filter((o) => o.stageId === st.id || o.stage === st.code);
      let stageTotal = d(0);
      let stageWeighted = d(0);
      for (const o of stageOpps) {
        const val = d(o.expectedValue.toString());
        const w = val.times(o.probability).div(100);
        stageTotal = stageTotal.plus(val);
        stageWeighted = stageWeighted.plus(w);
        if (st.isWon) {
          wonValue = wonValue.plus(val);
        } else if (!st.isLost) {
          openCount++;
          totalExpected = totalExpected.plus(val);
          weightedForecast = weightedForecast.plus(w);
          if (o.updatedAt < staleCutoff) staleCount++;
        }
      }
      return {
        stageId: st.id,
        code: st.code,
        name: st.name,
        nameUz: st.nameUz,
        nameRu: st.nameRu,
        probability: st.probability,
        isWon: st.isWon,
        isLost: st.isLost,
        count: stageOpps.length,
        totalValue: stageTotal.toFixed(2),
        weightedValue: stageWeighted.toFixed(2),
      };
    });

    return {
      success: true,
      data: {
        pipeline,
        openCount,
        staleCount,
        totalOpenExpectedValue: totalExpected.toFixed(2),
        weightedForecast: weightedForecast.toFixed(2),
        wonValue: wonValue.toFixed(2),
        stages: stageBuckets,
      },
    };
  });

  // ============================================================================
  // INTERACTIONS & TASKS (ACTIVITIES)
  // ============================================================================
  app.get('/crm/interactions', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        customerId: z.string().uuid().optional(),
        leadId: z.string().uuid().optional(),
        opportunityId: z.string().uuid().optional(),
        channel: z.enum(['CALL', 'MEETING', 'NOTE', 'EMAIL', 'SMS', 'TELEGRAM']).optional(),
      })
      .parse(request.query);

    const data = await prisma.crmInteraction.findMany({
      where: {
        organizationId: request.auth.organizationId,
        AND: [buildBranchFilter(request.auth)],
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.leadId ? { leadId: query.leadId } : {}),
        ...(query.opportunityId ? { opportunityId: query.opportunityId } : {}),
        ...(query.channel ? { channel: query.channel } : {}),
      },
      include: {
        customer: { select: { id: true, name: true } },
        lead: { select: { id: true, name: true } },
        opportunity: { select: { id: true, title: true } },
      },
      orderBy: { occurredAt: 'desc' },
      take: 200,
    });
    return { success: true, data };
  });

  app.post('/crm/interactions', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        customerId: z.string().uuid().optional().nullable(),
        leadId: z.string().uuid().optional().nullable(),
        opportunityId: z.string().uuid().optional().nullable(),
        channel: z.enum(['CALL', 'MEETING', 'NOTE', 'EMAIL', 'SMS', 'TELEGRAM']),
        direction: z.enum(['INBOUND', 'OUTBOUND', 'INTERNAL']).default('OUTBOUND'),
        subject: z.string().max(200).optional(),
        summary: z.string().min(1).max(2000),
        outcome: z.string().max(500).optional(),
        durationSec: z.number().int().min(0).optional().nullable(),
        nextFollowUpAt: z.string().optional().nullable(),
        occurredAt: z.string().optional(),
        branchId: z.string().uuid().optional().nullable(),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
    assertCrmBranchScope(request.auth, effectiveBranchId);

    const created = await prisma.$transaction(async (tx) => {
      await validateForeignRefs(tx, orgId, {
        branchId: effectiveBranchId,
        customerId: body.customerId,
        leadId: body.leadId,
        opportunityId: body.opportunityId,
      });

      const interaction = await tx.crmInteraction.create({
        data: {
          organizationId: orgId,
          branchId: effectiveBranchId,
          customerId: body.customerId ?? null,
          leadId: body.leadId ?? null,
          opportunityId: body.opportunityId ?? null,
          channel: body.channel,
          direction: body.direction,
          subject: body.subject?.trim() || null,
          summary: body.summary.trim(),
          outcome: body.outcome?.trim() || null,
          durationSec: body.durationSec ?? null,
          nextFollowUpAt: body.nextFollowUpAt ? new Date(body.nextFollowUpAt) : null,
          occurredAt: body.occurredAt ? new Date(body.occurredAt) : new Date(),
          createdById: request.auth.userId,
        },
        include: {
          customer: { select: { id: true, name: true } },
          lead: { select: { id: true, name: true } },
          opportunity: { select: { id: true, title: true } },
        },
      });

      if (body.opportunityId) {
        await tx.opportunity.update({ where: { id: body.opportunityId }, data: { updatedAt: new Date() } });
      }
      if (body.leadId && body.nextFollowUpAt) {
        await tx.lead.update({ where: { id: body.leadId }, data: { nextContactAt: new Date(body.nextFollowUpAt) } });
      }
      return interaction;
    });

    return reply.status(201).send({ success: true, data: created });
  });

  app.get('/tasks', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        type: z.enum(['TASK', 'CALL', 'MEETING', 'REMINDER', 'FOLLOW_UP']).optional(),
        customerId: z.string().uuid().optional(),
        assignedToId: z.string().uuid().optional(),
        overdue: z.enum(['true', 'false']).optional(),
      })
      .parse(request.query);

    const andFilters: Prisma.TaskWhereInput[] = [buildBranchFilter(request.auth)];
    if (query.status) andFilters.push({ status: query.status });
    if (query.priority) andFilters.push({ priority: query.priority });
    if (query.type) andFilters.push({ type: query.type });
    if (query.customerId) andFilters.push({ customerId: query.customerId });
    if (query.assignedToId) andFilters.push({ assignedToId: query.assignedToId });
    if (query.overdue === 'true') {
      andFilters.push({
        status: { in: ['TODO', 'IN_PROGRESS'] },
        dueDate: { lt: new Date() },
      });
    }

    const tasks = await prisma.task.findMany({
      where: { organizationId: request.auth.organizationId, AND: andFilters },
      orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { createdAt: 'desc' }],
    });
    return { success: true, data: tasks };
  });

  app.post('/tasks', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        title: z.string().min(1).max(200),
        description: z.string().max(2000).optional(),
        type: z.enum(['TASK', 'CALL', 'MEETING', 'REMINDER', 'FOLLOW_UP']).default('TASK'),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
        dueDate: z.string().optional().nullable(),
        assignedToId: z.string().uuid().optional().nullable(),
        customerId: z.string().uuid().optional().nullable(),
        leadId: z.string().uuid().optional().nullable(),
        opportunityId: z.string().uuid().optional().nullable(),
        branchId: z.string().uuid().optional().nullable(),
        referenceType: z.string().max(40).optional(),
        referenceId: z.string().uuid().optional().nullable(),
      })
      .parse(request.body);

    const orgId = request.auth.organizationId;
    const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
    assertCrmBranchScope(request.auth, effectiveBranchId);

    const task = await prisma.$transaction(async (tx) => {
      await validateForeignRefs(tx, orgId, {
        branchId: effectiveBranchId,
        customerId: body.customerId,
        leadId: body.leadId,
        opportunityId: body.opportunityId,
        assignedToId: body.assignedToId,
      });

      return tx.task.create({
        data: {
          organizationId: orgId,
          branchId: effectiveBranchId,
          title: body.title.trim(),
          description: body.description?.trim() || null,
          type: body.type,
          priority: body.priority,
          dueDate: body.dueDate ? new Date(body.dueDate) : null,
          assignedToId: body.assignedToId ?? request.auth.userId,
          createdById: request.auth.userId,
          customerId: body.customerId ?? null,
          leadId: body.leadId ?? null,
          opportunityId: body.opportunityId ?? null,
          referenceType: body.referenceType ?? (body.customerId ? 'CUSTOMER' : null),
          referenceId: body.referenceId ?? body.customerId ?? null,
        },
      });
    });
    return reply.status(201).send({ success: true, data: task });
  });

  app.patch('/tasks/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).optional().nullable(),
        type: z.enum(['TASK', 'CALL', 'MEETING', 'REMINDER', 'FOLLOW_UP']).optional(),
        status: z.enum(['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        dueDate: z.string().optional().nullable(),
        assignedToId: z.string().uuid().optional().nullable(),
      })
      .strict()
      .parse(request.body);

    const existing = await prisma.task.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Task');
    assertCrmBranchScope(request.auth, existing.branchId);

    const updated = await prisma.task.update({
      where: { id },
      data: {
        ...(body.title !== undefined ? { title: body.title.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description?.trim() || null } : {}),
        ...(body.type !== undefined ? { type: body.type } : {}),
        ...(body.status !== undefined
          ? { status: body.status, completedAt: body.status === 'DONE' ? new Date() : null }
          : {}),
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
        ...(body.dueDate !== undefined ? { dueDate: body.dueDate ? new Date(body.dueDate) : null } : {}),
        ...(body.assignedToId !== undefined ? { assignedToId: body.assignedToId } : {}),
      },
    });
    return { success: true, data: updated };
  });

  app.delete('/tasks/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_DELETE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const existing = await prisma.task.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Task');
    assertCrmBranchScope(request.auth, existing.branchId);
    await prisma.task.delete({ where: { id } });
    return { success: true, data: { deleted: true } };
  });

  // ============================================================================
  // LOYALTY PROGRAM & LEDGER
  // ============================================================================
  app.get('/crm/loyalty/settings', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const program = await prisma.$transaction((tx) => getOrCreateLoyaltyProgram(tx, request.auth.organizationId));
    return { success: true, data: program };
  });

  app.put('/crm/loyalty/settings', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_LOYALTY_MANAGE)] }, async (request) => {
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        isEnabled: z.boolean().optional(),
        earnPercent: nonNegativeNumeric.optional(),
        redeemRate: nonNegativeNumeric.optional(),
        maxRedeemPercent: nonNegativeNumeric.optional(),
        minPurchaseAmount: nonNegativeNumeric.optional(),
        pointsExpiryDays: z.number().int().min(1).max(3650).nullable().optional(),
        applicableBranchIds: z.array(z.string().uuid()).optional(),
        groupRates: z.record(nonNegativeNumeric).optional(),
      })
      .strict()
      .parse(request.body);

    const orgId = request.auth.organizationId;
    if (body.earnPercent !== undefined && d(body.earnPercent).greaterThan(100)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'earnPercent cannot exceed 100');
    }
    if (body.maxRedeemPercent !== undefined && d(body.maxRedeemPercent).greaterThan(100)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'maxRedeemPercent cannot exceed 100');
    }
    if (body.redeemRate !== undefined && d(body.redeemRate).lessThanOrEqualTo(0)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'redeemRate must be positive');
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (body.applicableBranchIds && body.applicableBranchIds.length > 0) {
        const count = await tx.branch.count({
          where: { organizationId: orgId, id: { in: body.applicableBranchIds } },
        });
        if (count !== body.applicableBranchIds.length) throw new NotFoundError('Branch');
      }

      const program = await getOrCreateLoyaltyProgram(tx, orgId);
      const next = await tx.loyaltyProgram.update({
        where: { id: program.id },
        data: {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
          ...(body.earnPercent !== undefined ? { earnPercent: d(body.earnPercent).toFixed(4) } : {}),
          ...(body.redeemRate !== undefined ? { redeemRate: d(body.redeemRate).toFixed(4) } : {}),
          ...(body.maxRedeemPercent !== undefined ? { maxRedeemPercent: d(body.maxRedeemPercent).toFixed(4) } : {}),
          ...(body.minPurchaseAmount !== undefined ? { minPurchaseAmount: d(body.minPurchaseAmount).toFixed(4) } : {}),
          ...(body.pointsExpiryDays !== undefined ? { pointsExpiryDays: body.pointsExpiryDays } : {}),
          ...(body.applicableBranchIds !== undefined ? { applicableBranchIds: body.applicableBranchIds } : {}),
          ...(body.groupRates !== undefined
            ? {
                groupRates: Object.fromEntries(
                  Object.entries(body.groupRates).map(([k, v]) => [k, d(v).toFixed(4)])
                ) as Prisma.InputJsonValue,
              }
            : {}),
        },
      });

      await recordAudit(
        {
          organizationId: orgId,
          userId: request.auth.userId,
          entityType: 'LoyaltyProgram',
          entityId: next.id,
          action: 'UPDATE',
          afterJson: {
            isEnabled: next.isEnabled,
            earnPercent: next.earnPercent.toString(),
            redeemRate: next.redeemRate.toString(),
            maxRedeemPercent: next.maxRedeemPercent.toString(),
          },
        },
        tx
      );
      return next;
    });

    return { success: true, data: updated };
  });

  app.get('/crm/loyalty/transactions', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z
      .object({
        customerId: z.string().uuid().optional(),
        type: z.enum(['EARN', 'REDEEM', 'REVERSAL', 'EXPIRED', 'ADJUSTMENT']).optional(),
      })
      .parse(request.query);

    const txs = await prisma.loyaltyTransaction.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.type ? { type: query.type } : {}),
      },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return { success: true, data: txs };
  });

  app.post('/crm/customers/:id/loyalty/adjust', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_LOYALTY_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        pointsDelta: numericInput,
        notes: z.string().min(1).max(500),
        idempotencyKey: z.string().min(1).max(120).default(() => crypto.randomUUID()),
      })
      .parse(request.body);

    const delta = d(body.pointsDelta);
    if (delta.isZero()) throw new UnprocessableError('VALIDATION_ERROR', 'pointsDelta cannot be zero');

    const txRecord = await prisma.$transaction(async (tx) => {
      const program = await getOrCreateLoyaltyProgram(tx, request.auth.organizationId);
      const created = await applyLoyaltyTransaction(tx, {
        organizationId: request.auth.organizationId,
        customerId: id,
        programId: program.id,
        type: 'ADJUSTMENT',
        pointsDelta: delta.toFixed(4),
        referenceType: 'MANUAL',
        referenceId: id,
        notes: body.notes.trim(),
        idempotencyKey: `loy-adj:${body.idempotencyKey}`,
        createdById: request.auth.userId,
      });
      await recordLoyaltyAudit(tx, request.auth.organizationId, request.auth.userId, id, 'ADJUST', {
        pointsDelta: delta.toFixed(4),
        notes: body.notes.trim(),
      });
      return created;
    });

    return reply.status(201).send({ success: true, data: txRecord });
  });

  app.post('/crm/loyalty/expire', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_LOYALTY_MANAGE)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const now = new Date();
    const expiredCount = await prisma.$transaction(async (tx) => {
      const dueBatches = await tx.loyaltyTransaction.findMany({
        where: {
          organizationId: orgId,
          type: 'EARN',
          expiresAt: { lt: now },
        },
        orderBy: { createdAt: 'asc' },
      });
      let count = 0;
      for (const batch of dueBatches) {
        const res = await applyLoyaltyTransaction(tx, {
          organizationId: orgId,
          branchId: batch.branchId,
          customerId: batch.customerId,
          programId: batch.programId,
          type: 'EXPIRED',
          pointsDelta: d(batch.points.toString()).negated().toFixed(4),
          referenceType: 'MANUAL',
          referenceId: batch.id,
          sourceDocumentNumber: batch.sourceDocumentNumber,
          notes: `Expired points from ${batch.sourceDocumentNumber ?? batch.id}`,
          idempotencyKey: `loy-expire:${batch.id}`,
          createdById: request.auth.userId,
          allowNegativeFloorToZero: true,
        });
        if (res) count++;
      }
      return count;
    });
    return { success: true, data: { expiredCount } };
  });

  // ============================================================================
  // CRM DASHBOARD & REPORTS
  // ============================================================================
  app.get('/crm/reports', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const branchScope = buildBranchFilter(request.auth);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400 * 1000);

    const [
      totalCustomers,
      activeCustomers,
      newCustomers30d,
      debtAgg,
      leadsByStatus,
      opps,
      overdueTasksCount,
      loyaltyAgg,
    ] = await Promise.all([
      prisma.customer.count({ where: { organizationId: orgId, AND: [branchScope] } }),
      prisma.customer.count({ where: { organizationId: orgId, isArchived: false, AND: [branchScope] } }),
      prisma.customer.count({ where: { organizationId: orgId, isArchived: false, createdAt: { gte: thirtyDaysAgo }, AND: [branchScope] } }),
      prisma.customer.aggregate({
        where: { organizationId: orgId, isArchived: false, AND: [branchScope] },
        _sum: { debtBalance: true, loyaltyPoints: true, totalSpent: true },
      }),
      prisma.lead.groupBy({
        by: ['status'],
        where: { organizationId: orgId, AND: [branchScope] },
        _count: true,
      }),
      prisma.opportunity.findMany({
        where: { organizationId: orgId, AND: [branchScope] },
        select: { stage: true, expectedValue: true, probability: true },
      }),
      prisma.task.count({
        where: { organizationId: orgId, status: { in: ['TODO', 'IN_PROGRESS'] }, dueDate: { lt: new Date() }, AND: [branchScope] },
      }),
      prisma.loyaltyTransaction.groupBy({
        by: ['type'],
        where: { organizationId: orgId },
        _sum: { points: true },
        _count: true,
      }),
    ]);

    let openPipelineValue = d(0);
    let weightedForecast = d(0);
    let wonValue = d(0);
    for (const o of opps) {
      const val = d(o.expectedValue.toString());
      if (o.stage === 'WON') {
        wonValue = wonValue.plus(val);
      } else if (o.stage !== 'LOST') {
        openPipelineValue = openPipelineValue.plus(val);
        weightedForecast = weightedForecast.plus(val.times(o.probability).div(100));
      }
    }

    return {
      success: true,
      data: {
        totalCustomers,
        activeCustomers,
        newCustomers30d,
        totalDebtBalance: d(debtAgg._sum.debtBalance?.toString() ?? '0').toFixed(2),
        totalLoyaltyBalance: d(debtAgg._sum.loyaltyPoints?.toString() ?? '0').toFixed(2),
        totalCustomerRevenue: d(debtAgg._sum.totalSpent?.toString() ?? '0').toFixed(2),
        leadsByStatus: leadsByStatus.map((l) => ({ status: l.status, count: l._count })),
        openPipelineValue: openPipelineValue.toFixed(2),
        weightedForecast: weightedForecast.toFixed(2),
        wonPipelineValue: wonValue.toFixed(2),
        overdueTasksCount,
        loyaltySummary: loyaltyAgg.map((l) => ({
          type: l.type,
          count: l._count,
          points: d(l._sum.points?.toString() ?? '0').toFixed(2),
        })),
      },
    };
  });
}
