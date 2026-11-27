import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

const supplierSchema = z.object({
  name: z.string().min(1).max(200),
  legalName: z.string().optional(),
  nameUz: z.string().optional(),
  nameRu: z.string().optional(),
  code: z.string().optional(),
  inn: z.string().optional(),
  vatNumber: z.string().optional(),
  contactName: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  website: z.string().optional(),
  country: z.string().default('UZ'),
  currency: z.string().default('UZS'),
  address: z.string().optional(),
  legalAddress: z.string().optional(),
  actualAddress: z.string().optional(),
  paymentTerms: z.string().optional(),
  creditLimit: z.union([z.number().min(0), z.string()]).optional().nullable(),
  groupName: z.string().optional(),
  bankAccount: z.string().optional(),
  notes: z.string().optional(),
  rating: z.number().int().min(1).max(5).default(5),
});

export async function supplierRoutes(app: FastifyInstance) {
  app.get('/suppliers', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_READ)] }, async (request) => {
    const query = z
      .object({
        search: z.string().optional(),
        groupName: z.string().optional(),
        archived: z.enum(['true', 'false']).default('false'),
      })
      .parse(request.query);

    const canViewFinance = request.auth.permissions.includes(PERMISSIONS.SUPPLIER_FINANCE);

    const suppliers = await prisma.supplier.findMany({
      where: {
        organizationId: request.auth.organizationId,
        isArchived: query.archived === 'true',
        ...(query.groupName ? { groupName: query.groupName } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' } },
                { nameUz: { contains: query.search, mode: 'insensitive' } },
                { nameRu: { contains: query.search, mode: 'insensitive' } },
                { inn: { contains: query.search, mode: 'insensitive' } },
                { phone: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { _count: { select: { purchaseOrders: true, invoices: true, contracts: true } } },
      orderBy: { name: 'asc' },
    });

    const sanitized = suppliers.map((s) => ({
      ...s,
      balance: canViewFinance ? s.balance : undefined,
      creditLimit: canViewFinance ? s.creditLimit : undefined,
    }));

    return { success: true, data: sanitized };
  });

  app.get('/suppliers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const supplier = await prisma.supplier.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        contacts: true,
        contracts: { orderBy: { startDate: 'desc' } },
        priceLists: true,
        purchaseOrders: { orderBy: { createdAt: 'desc' }, take: 30 },
        invoices: { orderBy: { createdAt: 'desc' }, take: 30 },
        payments: { orderBy: { createdAt: 'desc' }, take: 30 },
        returns: { orderBy: { createdAt: 'desc' }, take: 30 },
      },
    });
    if (!supplier) throw new NotFoundError('Supplier');
    return { success: true, data: supplier };
  });

  app.post('/suppliers', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_MANAGE)] }, async (request, reply) => {
    const body = supplierSchema.parse(request.body);
    const supplier = await prisma.supplier.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        nameUz: body.nameUz ?? body.name,
        nameRu: body.nameRu ?? body.name,
        creditLimit: body.creditLimit !== undefined && body.creditLimit !== null ? String(body.creditLimit) : null,
      },
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Supplier',
      entityId: supplier.id,
      action: 'CREATE',
      afterJson: { name: supplier.name, inn: supplier.inn },
    });

    return reply.status(201).send({ success: true, data: supplier });
  });

  app.patch('/suppliers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = supplierSchema.partial().parse(request.body);

    const existing = await prisma.supplier.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('Supplier');

    const updated = await prisma.supplier.update({
      where: { id },
      data: {
        ...body,
        ...(body.creditLimit !== undefined
          ? { creditLimit: body.creditLimit !== null ? String(body.creditLimit) : null }
          : {}),
      },
    });
    return { success: true, data: updated };
  });

  app.post('/suppliers/:id/archive', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const existing = await prisma.supplier.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('Supplier');
    const updated = await prisma.supplier.update({
      where: { id },
      data: { isArchived: !existing.isArchived },
    });
    return { success: true, data: updated };
  });

  // Contacts
  app.post('/suppliers/:id/contacts', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1),
        position: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
        isPrimary: z.boolean().default(false),
      })
      .parse(request.body);

    const sup = await prisma.supplier.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!sup) throw new NotFoundError('Supplier');

    const contact = await prisma.supplierContact.create({
      data: { supplierId: id, ...body },
    });
    return reply.status(201).send({ success: true, data: contact });
  });

  // Contracts
  app.post('/suppliers/:id/contracts', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_CONTRACTS)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        contractNumber: z.string().min(1),
        title: z.string().min(1),
        startDate: z.string(),
        endDate: z.string().optional(),
        currency: z.string().default('UZS'),
        paymentTerms: z.string().optional(),
        deliveryTerms: z.string().optional(),
      })
      .parse(request.body);

    const contract = await prisma.supplierContract.create({
      data: {
        organizationId: request.auth.organizationId,
        supplierId: id,
        contractNumber: body.contractNumber,
        title: body.title,
        startDate: new Date(body.startDate),
        endDate: body.endDate ? new Date(body.endDate) : null,
        currency: body.currency,
        paymentTerms: body.paymentTerms,
        deliveryTerms: body.deliveryTerms,
      },
    });
    return reply.status(201).send({ success: true, data: contract });
  });

  // Supplier Price Lists (does NOT overwrite product selling price)
  app.post('/suppliers/:id/price-lists', { preHandler: [authenticate, requirePermission(PERMISSIONS.SUPPLIER_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        productId: z.string().uuid(),
        supplierSku: z.string().optional(),
        purchasePrice: z.union([z.number().min(0), z.string()]),
        currency: z.string().default('UZS'),
        minQty: z.union([z.number().positive(), z.string()]).default(1),
      })
      .parse(request.body);

    const price = await prisma.supplierPriceList.upsert({
      where: {
        organizationId_supplierId_productId_minQty: {
          organizationId: request.auth.organizationId,
          supplierId: id,
          productId: body.productId,
          minQty: String(body.minQty),
        },
      },
      create: {
        organizationId: request.auth.organizationId,
        supplierId: id,
        productId: body.productId,
        supplierSku: body.supplierSku,
        purchasePrice: String(body.purchasePrice),
        currency: body.currency,
        minQty: String(body.minQty),
      },
      update: {
        supplierSku: body.supplierSku,
        purchasePrice: String(body.purchasePrice),
        currency: body.currency,
      },
    });
    return reply.status(201).send({ success: true, data: price });
  });

  // Compare supplier prices for a product
  app.get('/procurement/price-comparison/:productId', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const { productId } = z.object({ productId: z.string().uuid() }).parse(request.params);
    const prices = await prisma.supplierPriceList.findMany({
      where: { organizationId: request.auth.organizationId, productId },
      include: { supplier: { select: { id: true, name: true, rating: true, paymentTerms: true } } },
      orderBy: { purchasePrice: 'asc' },
    });
    return { success: true, data: prices };
  });
}
