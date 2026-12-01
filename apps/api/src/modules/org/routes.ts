import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

export async function orgRoutes(app: FastifyInstance) {
  app.get('/organization', { preHandler: [authenticate, requirePermission(PERMISSIONS.ORG_READ)] }, async (request) => {
    const org = await prisma.organization.findUnique({
      where: { id: request.auth.organizationId },
      include: { legalEntities: true, branches: true, warehouses: true },
    });
    if (!org) throw new NotFoundError('Organization');
    return { success: true, data: org };
  });

  app.patch('/organization', { preHandler: [authenticate, requirePermission(PERMISSIONS.ORG_MANAGE)] }, async (request) => {
    const body = z
      .object({
        name: z.string().min(2).optional(),
        defaultCurrency: z.enum(['UZS', 'USD', 'EUR']).optional(),
        locale: z.enum(['uz', 'ru', 'en']).optional(),
        timezone: z.string().optional(),
        allowNegativeStock: z.boolean().optional(),
      })
      .parse(request.body);

    const updated = await prisma.organization.update({
      where: { id: request.auth.organizationId },
      data: body,
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Organization',
      entityId: updated.id,
      action: 'UPDATE',
      afterJson: body,
    });

    return { success: true, data: updated };
  });

  // Branches
  app.get('/branches', { preHandler: [authenticate, requirePermission(PERMISSIONS.ORG_READ)] }, async (request) => {
    const branches = await prisma.branch.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: branches };
  });

  app.post('/branches', { preHandler: [authenticate, requirePermission(PERMISSIONS.ORG_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2),
        code: z.string().min(2).max(20),
        address: z.string().optional(),
        phone: z.string().optional(),
      })
      .parse(request.body);

    const branch = await prisma.branch.create({
      data: { organizationId: request.auth.organizationId, ...body },
    });
    return reply.status(201).send({ success: true, data: branch });
  });

  // Warehouses (with valuation & stats)
  app.get('/warehouses', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const warehouses = await prisma.warehouse.findMany({
      where: { organizationId: request.auth.organizationId, isArchived: false },
      include: {
        branch: { select: { id: true, name: true } },
        zones: true,
        locations: true,
        stockBalances: { include: { product: { select: { purchasePrice: true } } } },
      },
      orderBy: { name: 'asc' },
    });

    const enriched = warehouses.map((w) => {
      let valuation = d(0);
      let totalOnHand = d(0);
      let totalReserved = d(0);
      for (const b of w.stockBalances) {
        const onHand = d(b.onHand.toString());
        totalOnHand = totalOnHand.plus(onHand);
        totalReserved = totalReserved.plus(b.reserved.toString());
        valuation = valuation.plus(onHand.times(b.product.purchasePrice.toString()));
      }
      return {
        ...w,
        stats: {
          productCount: w.stockBalances.length,
          totalOnHand: totalOnHand.toFixed(2),
          totalReserved: totalReserved.toFixed(2),
          available: totalOnHand.minus(totalReserved).toFixed(2),
          valuation: valuation.toFixed(2),
        },
      };
    });

    return { success: true, data: enriched };
  });

  app.get('/warehouses/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const warehouse = await prisma.warehouse.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        branch: true,
        zones: { orderBy: { code: 'asc' } },
        locations: { include: { zoneRef: { select: { id: true, name: true, code: true } } }, orderBy: { code: 'asc' } },
        stockBalances: { include: { product: { select: { id: true, name: true, nameUz: true, nameRu: true, sku: true, purchasePrice: true } } } },
        stockMovements: { include: { product: { select: { name: true, nameUz: true, nameRu: true, sku: true } } }, orderBy: { createdAt: 'desc' }, take: 30 },
        inventoryCounts: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!warehouse) throw new NotFoundError('Warehouse');
    return { success: true, data: warehouse };
  });

  app.post('/warehouses', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2),
        nameUz: z.string().optional(),
        nameRu: z.string().optional(),
        code: z.string().min(2).max(20),
        branchId: z.string().uuid().optional(),
        type: z.enum(['MAIN', 'RETAIL', 'TRANSIT', 'MANUFACTURING']).default('MAIN'),
        address: z.string().optional(),
        contactPhone: z.string().optional(),
        responsibleEmployeeId: z.string().uuid().optional().nullable(),
        isDefault: z.boolean().default(false),
      })
      .parse(request.body);

    const warehouse = await prisma.warehouse.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        nameUz: body.nameUz ?? body.name,
        nameRu: body.nameRu ?? body.name,
      },
    });
    return reply.status(201).send({ success: true, data: warehouse });
  });

  app.patch('/warehouses/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(2).optional(),
        nameUz: z.string().optional(),
        nameRu: z.string().optional(),
        address: z.string().optional(),
        contactPhone: z.string().optional(),
        isActive: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(request.body);

    const existing = await prisma.warehouse.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Warehouse');

    const updated = await prisma.warehouse.update({ where: { id }, data: body });
    return { success: true, data: updated };
  });

  app.delete('/warehouses/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const [balCount, movCount] = await Promise.all([
      prisma.stockBalance.count({ where: { warehouseId: id, organizationId: request.auth.organizationId } }),
      prisma.stockMovement.count({ where: { warehouseId: id, organizationId: request.auth.organizationId } }),
    ]);
    if (balCount > 0 || movCount > 0) {
      throw new ConflictError('WAREHOUSE_HAS_HISTORY', 'Cannot delete warehouse with stock or movement history');
    }
    await prisma.warehouse.deleteMany({ where: { id, organizationId: request.auth.organizationId } });
    return { success: true, data: { deleted: true } };
  });

  // Warehouse Zones
  app.get('/warehouses/:id/zones', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const zones = await prisma.warehouseZone.findMany({
      where: { warehouseId: id, organizationId: request.auth.organizationId },
      orderBy: { code: 'asc' },
    });
    return { success: true, data: zones };
  });

  app.post('/warehouses/:id/zones', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_ZONES_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1),
        nameUz: z.string().optional(),
        nameRu: z.string().optional(),
        code: z.string().min(1).max(20),
        type: z.enum(['RECEIVING', 'STORAGE', 'PICKING', 'PACKING', 'DISPATCH', 'QUARANTINE', 'RETURNS', 'CUSTOM']).default('STORAGE'),
      })
      .parse(request.body);

    const zone = await prisma.warehouseZone.create({
      data: {
        organizationId: request.auth.organizationId,
        warehouseId: id,
        ...body,
        nameUz: body.nameUz ?? body.name,
        nameRu: body.nameRu ?? body.name,
      },
    });
    return reply.status(201).send({ success: true, data: zone });
  });

  // Storage Locations / Bins
  app.get('/warehouses/:id/locations', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const locations = await prisma.storageLocation.findMany({
      where: { warehouseId: id, organizationId: request.auth.organizationId },
      include: { zoneRef: { select: { id: true, name: true, code: true } } },
      orderBy: { code: 'asc' },
    });
    return { success: true, data: locations };
  });

  app.post('/warehouses/:id/locations', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_LOCATIONS_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        zoneId: z.string().uuid().optional(),
        zone: z.string().default('MAIN'),
        aisle: z.string().optional(),
        rack: z.string().optional(),
        shelf: z.string().optional(),
        bin: z.string().optional(),
        code: z.string().min(1).max(40),
        name: z.string().optional(),
        type: z.string().default('BIN'),
        capacity: z.union([z.number().positive(), z.string()]).optional(),
        barcode: z.string().optional(),
        isActive: z.boolean().default(true),
      })
      .parse(request.body);

    const location = await prisma.storageLocation.create({
      data: {
        organizationId: request.auth.organizationId,
        warehouseId: id,
        ...body,
        capacity: body.capacity !== undefined ? String(body.capacity) : null,
      },
    });
    return reply.status(201).send({ success: true, data: location });
  });

  app.patch('/locations/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_LOCATIONS_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ isActive: z.boolean().optional(), name: z.string().optional() }).parse(request.body);
    const existing = await prisma.storageLocation.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('StorageLocation');
    const updated = await prisma.storageLocation.update({ where: { id }, data: body });
    return { success: true, data: updated };
  });
}
