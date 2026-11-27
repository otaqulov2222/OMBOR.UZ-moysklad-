import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { PERMISSIONS, calcAvailableStock, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { recordAudit } from '../../lib/audit.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { applyStockMovement, reconcileStockBalances, reserveStock } from './service.js';

const stockItemsSchema = z.object({
  warehouseId: z.string().uuid(),
  targetWarehouseId: z.string().uuid().optional(),
  sourceLocationId: z.string().uuid().optional(),
  targetLocationId: z.string().uuid().optional(),
  reason: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(['DRAFT', 'POSTED']).default('POSTED'),
  idempotencyKey: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        variantId: z.string().uuid().optional(),
        storageLocationId: z.string().uuid().optional(),
        quantity: z.union([z.number().positive(), z.string()]),
        unitCost: z.union([z.number().min(0), z.string()]).default(0),
        batchNumber: z.string().optional(),
        serialNumber: z.string().optional(),
        manufactureDate: z.string().datetime().optional(),
        expiresAt: z.string().datetime().optional(),
      })
    )
    .min(1),
});

export async function warehouseRoutes(app: FastifyInstance) {
  // Balances & Ledger
  app.get('/stock/balances', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const query = z
      .object({
        warehouseId: z.string().uuid().optional(),
        search: z.string().optional(),
      })
      .parse(request.query);

    const balances = await prisma.stockBalance.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
        ...(query.search
          ? {
              product: {
                OR: [
                  { name: { contains: query.search, mode: 'insensitive' } },
                  { sku: { contains: query.search, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      },
      include: {
        warehouse: { select: { id: true, name: true, code: true } },
        product: { select: { id: true, name: true, nameUz: true, nameRu: true, sku: true, barcode: true, minStock: true, salePrice: true, purchasePrice: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const data = balances.map((b) => ({
      ...b,
      available: calcAvailableStock(b.onHand.toString(), b.reserved.toString()),
    }));

    return { success: true, data };
  });

  app.get('/stock/movements', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const query = z
      .object({
        warehouseId: z.string().uuid().optional(),
        productId: z.string().uuid().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(request.query);

    const where = {
      organizationId: request.auth.organizationId,
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.productId ? { productId: query.productId } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        include: {
          warehouse: { select: { id: true, name: true } },
          product: { select: { id: true, name: true, sku: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.stockMovement.count({ where }),
    ]);

    return {
      success: true,
      data: items,
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
    };
  });

  // Inventory Documents List
  app.get('/stock/documents', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const { docType } = z.object({ docType: z.string().optional() }).parse(request.query);
    const docs = await prisma.inventoryDocument.findMany({
      where: { organizationId: request.auth.organizationId, ...(docType ? { docType } : {}) },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { success: true, data: docs };
  });

  // Goods Receipt (supports DRAFT or immediate POSTED, plus batch/serial/location)
  app.post('/stock/receipts', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_RECEIPT)] }, async (request, reply) => {
    const body = stockItemsSchema.parse(request.body);
    const idemBase = body.idempotencyKey ?? crypto.randomUUID();

    const doc = await prisma.$transaction(async (tx) => {
      for (const item of body.items) {
        if (item.storageLocationId) {
          const loc = await tx.storageLocation.findFirst({
            where: { id: item.storageLocationId, organizationId: request.auth.organizationId },
          });
          if (!loc || !loc.isActive) {
            throw new UnprocessableError('LOCATION_INACTIVE', 'Selected storage location is inactive or invalid');
          }
        }
      }

      const docNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'GOODS_RECEIPT', 'GR');
      const created = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber,
          docType: 'GOODS_RECEIPT',
          status: body.status,
          warehouseId: body.warehouseId,
          notes: body.notes,
          postedAt: body.status === 'POSTED' ? new Date() : null,
          createdById: request.auth.userId,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              storageLocationId: item.storageLocationId,
              quantity: String(item.quantity),
              unitCost: String(item.unitCost),
              batchNumber: item.batchNumber,
              serialNo: item.serialNumber,
              manufactureDate: item.manufactureDate ? new Date(item.manufactureDate) : null,
              expiresAt: item.expiresAt ? new Date(item.expiresAt) : null,
            })),
          },
        },
        include: { items: true },
      });

      if (body.status === 'POSTED') {
        for (let i = 0; i < body.items.length; i++) {
          const item = body.items[i];
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: body.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: 'RECEIPT',
            quantityDelta: item.quantity,
            unitCost: item.unitCost,
            referenceType: 'GOODS_RECEIPT',
            referenceId: created.id,
            idempotencyKey: `${idemBase}:receipt:${i}`,
            batchNumber: item.batchNumber,
            serialNumber: item.serialNumber,
            expiresAt: item.expiresAt ? new Date(item.expiresAt) : undefined,
            createdById: request.auth.userId,
          });

          if (item.batchNumber) {
            await tx.stockBatch.upsert({
              where: {
                organizationId_warehouseId_productId_batchNumber: {
                  organizationId: request.auth.organizationId,
                  warehouseId: body.warehouseId,
                  productId: item.productId,
                  batchNumber: item.batchNumber,
                },
              },
              create: {
                organizationId: request.auth.organizationId,
                warehouseId: body.warehouseId,
                productId: item.productId,
                variantId: item.variantId,
                batchNumber: item.batchNumber,
                manufactureDate: item.manufactureDate ? new Date(item.manufactureDate) : null,
                expiryDate: item.expiresAt ? new Date(item.expiresAt) : null,
                qtyReceived: String(item.quantity),
                qtyRemaining: String(item.quantity),
              },
              update: {
                qtyReceived: { increment: Number(item.quantity) },
                qtyRemaining: { increment: Number(item.quantity) },
              },
            });
          }

          if (item.serialNumber) {
            await tx.serialNumber.create({
              data: {
                organizationId: request.auth.organizationId,
                warehouseId: body.warehouseId,
                productId: item.productId,
                variantId: item.variantId,
                serialNumber: item.serialNumber,
                batchNumber: item.batchNumber,
                status: 'IN_STOCK',
              },
            });
          }
        }
      }

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'InventoryDocument',
          entityId: created.id,
          action: `GOODS_RECEIPT_${body.status}`,
          afterJson: { docNumber, itemCount: body.items.length },
        },
        tx
      );

      return created;
    });

    return reply.status(201).send({ success: true, data: doc });
  });

  // Confirm a DRAFT Receipt or Issue
  app.post('/stock/documents/:id/confirm', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const updated = await prisma.$transaction(async (tx) => {
      const doc = await tx.inventoryDocument.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!doc) throw new NotFoundError('InventoryDocument');
      if (doc.status !== 'DRAFT') {
        throw new UnprocessableError('INVALID_TRANSITION', `Document is already ${doc.status}`);
      }

      const isReceipt = doc.docType === 'GOODS_RECEIPT';
      for (let i = 0; i < doc.items.length; i++) {
        const item = doc.items[i];
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: doc.warehouseId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: isReceipt ? 'RECEIPT' : 'ISSUE',
          quantityDelta: isReceipt ? item.quantity.toString() : `-${item.quantity.toString()}`,
          unitCost: item.unitCost.toString(),
          referenceType: doc.docType,
          referenceId: doc.id,
          idempotencyKey: `${doc.id}:confirm:${i}`,
          createdById: request.auth.userId,
        });
      }

      return tx.inventoryDocument.update({
        where: { id: doc.id },
        data: { status: 'POSTED', postedAt: new Date() },
        include: { items: true },
      });
    });
    return { success: true, data: updated };
  });

  // Immediate Atomic Transfer (Phase 1 compatibility) OR Staged Transfer (DRAFT -> DISPATCHED -> RECEIVED)
  app.post('/stock/transfers', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_TRANSFER)] }, async (request, reply) => {
    const body = stockItemsSchema
      .extend({
        staged: z.boolean().default(false),
      })
      .parse(request.body);
    if (!body.targetWarehouseId || body.targetWarehouseId === body.warehouseId) {
      throw new UnprocessableError('INVALID_WAREHOUSE', 'Valid targetWarehouseId different from source is required');
    }
    const idemBase = body.idempotencyKey ?? crypto.randomUUID();

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'TRANSFER', 'TR');
      const initialStatus = body.staged ? 'DRAFT' : 'POSTED';
      const created = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber,
          docType: 'TRANSFER',
          status: initialStatus,
          warehouseId: body.warehouseId,
          targetWarehouseId: body.targetWarehouseId,
          sourceLocationId: body.sourceLocationId,
          targetLocationId: body.targetLocationId,
          notes: body.notes,
          postedAt: body.staged ? null : new Date(),
          createdById: request.auth.userId,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              quantity: String(item.quantity),
              unitCost: String(item.unitCost),
            })),
          },
        },
        include: { items: true },
      });

      if (!body.staged) {
        for (let i = 0; i < body.items.length; i++) {
          const item = body.items[i];
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: body.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: 'TRANSFER_OUT',
            quantityDelta: `-${item.quantity}`,
            unitCost: item.unitCost,
            referenceType: 'TRANSFER',
            referenceId: created.id,
            idempotencyKey: `${idemBase}:tr_out:${i}`,
            createdById: request.auth.userId,
          });
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: body.targetWarehouseId!,
            productId: item.productId,
            variantId: item.variantId,
            movementType: 'TRANSFER_IN',
            quantityDelta: item.quantity,
            unitCost: item.unitCost,
            referenceType: 'TRANSFER',
            referenceId: created.id,
            idempotencyKey: `${idemBase}:tr_in:${i}`,
            createdById: request.auth.userId,
          });
        }
      }

      return created;
    });

    return reply.status(201).send({ success: true, data: doc });
  });

  // Staged Transfer: Dispatch (DRAFT -> DISPATCHED)
  app.post('/stock/transfers/:id/dispatch', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_TRANSFER)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const updated = await prisma.$transaction(async (tx) => {
      const doc = await tx.inventoryDocument.findFirst({
        where: { id, organizationId: request.auth.organizationId, docType: 'TRANSFER' },
        include: { items: true },
      });
      if (!doc) throw new NotFoundError('Transfer');
      if (doc.status !== 'DRAFT') {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot dispatch transfer in status ${doc.status}`);
      }
      for (let i = 0; i < doc.items.length; i++) {
        const item = doc.items[i];
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: doc.warehouseId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: 'TRANSFER_OUT',
          quantityDelta: `-${item.quantity.toString()}`,
          unitCost: item.unitCost.toString(),
          referenceType: 'TRANSFER',
          referenceId: doc.id,
          idempotencyKey: `${doc.id}:dispatch:${i}`,
          createdById: request.auth.userId,
        });
        await tx.inventoryDocumentItem.update({
          where: { id: item.id },
          data: { dispatchedQty: item.quantity },
        });
      }
      return tx.inventoryDocument.update({
        where: { id: doc.id },
        data: { status: 'DISPATCHED', dispatchedAt: new Date() },
        include: { items: true },
      });
    });
    return { success: true, data: updated };
  });

  // Staged Transfer: Receive (DISPATCHED -> RECEIVED, prevents double receive)
  app.post('/stock/transfers/:id/receive', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_TRANSFER)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const updated = await prisma.$transaction(async (tx) => {
      const doc = await tx.inventoryDocument.findFirst({
        where: { id, organizationId: request.auth.organizationId, docType: 'TRANSFER' },
        include: { items: true },
      });
      if (!doc || !doc.targetWarehouseId) throw new NotFoundError('Transfer');
      if (doc.status !== 'DISPATCHED') {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot receive transfer in status ${doc.status}`);
      }
      for (let i = 0; i < doc.items.length; i++) {
        const item = doc.items[i];
        const qty = item.dispatchedQty ?? item.quantity;
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: doc.targetWarehouseId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: 'TRANSFER_IN',
          quantityDelta: qty.toString(),
          unitCost: item.unitCost.toString(),
          referenceType: 'TRANSFER',
          referenceId: doc.id,
          idempotencyKey: `${doc.id}:receive:${i}`,
          createdById: request.auth.userId,
        });
        await tx.inventoryDocumentItem.update({
          where: { id: item.id },
          data: { receivedQty: qty },
        });
      }
      return tx.inventoryDocument.update({
        where: { id: doc.id },
        data: { status: 'RECEIVED', receivedAt: new Date(), postedAt: new Date() },
        include: { items: true },
      });
    });
    return { success: true, data: updated };
  });

  // Write-off & Issues & Adjustments
  app.post('/stock/write-offs', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_ADJUST)] }, async (request, reply) => {
    const body = stockItemsSchema.parse(request.body);
    const idemBase = body.idempotencyKey ?? crypto.randomUUID();

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'WRITE_OFF', 'WO');
      const created = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber,
          docType: 'WRITE_OFF',
          status: 'POSTED',
          warehouseId: body.warehouseId,
          reason: body.reason,
          notes: body.notes,
          postedAt: new Date(),
          createdById: request.auth.userId,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              quantity: String(item.quantity),
              unitCost: String(item.unitCost),
            })),
          },
        },
      });

      for (let i = 0; i < body.items.length; i++) {
        const item = body.items[i];
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: body.warehouseId,
          productId: item.productId,
          movementType: 'WRITE_OFF',
          quantityDelta: `-${item.quantity}`,
          unitCost: item.unitCost,
          referenceType: 'WRITE_OFF',
          referenceId: created.id,
          idempotencyKey: `${idemBase}:wo:${i}`,
          createdById: request.auth.userId,
        });
      }
      return created;
    });

    return reply.status(201).send({ success: true, data: doc });
  });

  app.post('/stock/issues', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_ISSUE)] }, async (request, reply) => {
    const body = stockItemsSchema.parse(request.body);
    const idemBase = body.idempotencyKey ?? crypto.randomUUID();

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'GOODS_ISSUE', 'GI');
      const created = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber,
          docType: 'GOODS_ISSUE',
          status: body.status,
          warehouseId: body.warehouseId,
          reason: body.reason,
          notes: body.notes,
          postedAt: body.status === 'POSTED' ? new Date() : null,
          createdById: request.auth.userId,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              variantId: item.variantId,
              quantity: String(item.quantity),
              unitCost: String(item.unitCost),
            })),
          },
        },
      });

      if (body.status === 'POSTED') {
        for (let i = 0; i < body.items.length; i++) {
          const item = body.items[i];
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: body.warehouseId,
            productId: item.productId,
            variantId: item.variantId,
            movementType: 'ISSUE',
            quantityDelta: `-${item.quantity}`,
            unitCost: item.unitCost,
            referenceType: 'GOODS_ISSUE',
            referenceId: created.id,
            idempotencyKey: `${idemBase}:issue:${i}`,
            createdById: request.auth.userId,
          });
        }
      }
      return created;
    });

    return reply.status(201).send({ success: true, data: doc });
  });

  app.post('/stock/adjustments', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_ADJUST)] }, async (request, reply) => {
    const body = z
      .object({
        warehouseId: z.string().uuid(),
        reason: z.string().optional(),
        notes: z.string().optional(),
        idempotencyKey: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantityDelta: z.union([z.number(), z.string()]),
              unitCost: z.union([z.number().min(0), z.string()]).default(0),
            })
          )
          .min(1),
      })
      .parse(request.body);
    const idemBase = body.idempotencyKey ?? crypto.randomUUID();

    const doc = await prisma.$transaction(async (tx) => {
      const docNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'ADJUSTMENT', 'ADJ');
      const created = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber,
          docType: 'ADJUSTMENT',
          status: 'POSTED',
          warehouseId: body.warehouseId,
          reason: body.reason,
          notes: body.notes,
          postedAt: new Date(),
          createdById: request.auth.userId,
          items: {
            create: body.items.map((item) => ({
              productId: item.productId,
              quantity: String(item.quantityDelta),
              unitCost: String(item.unitCost),
            })),
          },
        },
      });

      for (let i = 0; i < body.items.length; i++) {
        const item = body.items[i];
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: body.warehouseId,
          productId: item.productId,
          movementType: 'ADJUSTMENT',
          quantityDelta: item.quantityDelta,
          unitCost: item.unitCost,
          referenceType: 'ADJUSTMENT',
          referenceId: created.id,
          idempotencyKey: `${idemBase}:adj:${i}`,
          createdById: request.auth.userId,
        });
      }
      return created;
    });

    return reply.status(201).send({ success: true, data: doc });
  });

  // Reservations
  app.get('/stock/reservations', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const reservations = await prisma.stockReservation.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { warehouse: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { success: true, data: reservations };
  });

  app.post('/stock/reservations', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_RESERVE)] }, async (request, reply) => {
    const body = z
      .object({
        warehouseId: z.string().uuid(),
        productId: z.string().uuid(),
        referenceType: z.string().default('MANUAL'),
        referenceId: z.string().default(() => crypto.randomUUID()),
        quantity: z.union([z.number().positive(), z.string()]),
      })
      .parse(request.body);

    const reservation = await prisma.$transaction((tx) =>
      reserveStock(tx, { organizationId: request.auth.organizationId, ...body })
    );
    return reply.status(201).send({ success: true, data: reservation });
  });

  app.post('/stock/reservations/:id/release', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_RESERVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const released = await prisma.$transaction(async (tx) => {
      const res = await tx.stockReservation.findFirst({
        where: { id, organizationId: request.auth.organizationId, status: 'ACTIVE' },
      });
      if (!res) return null;
      await tx.stockBalance.updateMany({
        where: {
          organizationId: request.auth.organizationId,
          warehouseId: res.warehouseId,
          productId: res.productId,
          variantId: res.variantId,
        },
        data: { reserved: { decrement: res.quantity } },
      });
      return tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
    });
    return { success: true, data: released };
  });

  // ============================================================================
  // INVENTORY COUNTS (DRAFT -> COUNT -> APPROVE -> ADJUSTMENT MOVEMENTS)
  // ============================================================================
  app.get('/inventory-counts', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const counts = await prisma.inventoryCount.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { warehouse: { select: { id: true, name: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: counts };
  });

  app.post('/inventory-counts', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_COUNT)] }, async (request, reply) => {
    const body = z
      .object({
        warehouseId: z.string().uuid(),
        isBlind: z.boolean().default(false),
        productIds: z.array(z.string().uuid()).optional(),
        notes: z.string().optional(),
      })
      .parse(request.body);

    const count = await prisma.$transaction(async (tx) => {
      const countNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'INVENTORY_COUNT', 'IC');
      const balances = await tx.stockBalance.findMany({
        where: {
          organizationId: request.auth.organizationId,
          warehouseId: body.warehouseId,
          ...(body.productIds && body.productIds.length > 0 ? { productId: { in: body.productIds } } : {}),
        },
      });

      return tx.inventoryCount.create({
        data: {
          organizationId: request.auth.organizationId,
          warehouseId: body.warehouseId,
          countNumber,
          isBlind: body.isBlind,
          status: 'IN_PROGRESS',
          notes: body.notes,
          createdById: request.auth.userId,
          items: {
            create: balances.map((b) => ({
              productId: b.productId,
              variantId: b.variantId,
              systemQty: b.onHand,
            })),
          },
        },
        include: { items: true, warehouse: { select: { name: true } } },
      });
    });

    return reply.status(201).send({ success: true, data: count });
  });

  app.patch('/inventory-counts/:id/lines', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_COUNT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        lines: z.array(
          z.object({
            itemId: z.string().uuid(),
            countedQty: z.union([z.number().min(0), z.string()]),
          })
        ),
      })
      .parse(request.body);

    const existing = await prisma.inventoryCount.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: { items: true },
    });
    if (!existing) throw new NotFoundError('InventoryCount');
    if (existing.status === 'APPROVED' || existing.status === 'CANCELLED') {
      throw new UnprocessableError('INVALID_TRANSITION', `Count is already ${existing.status}`);
    }

    await prisma.$transaction(async (tx) => {
      for (const l of body.lines) {
        const item = existing.items.find((i) => i.id === l.itemId);
        if (!item) continue;
        const variance = d(l.countedQty).minus(d(item.systemQty.toString()));
        await tx.inventoryCountItem.update({
          where: { id: item.id },
          data: { countedQty: String(l.countedQty), varianceQty: variance.toFixed(4) },
        });
      }
      await tx.inventoryCount.update({ where: { id }, data: { status: 'PENDING_APPROVAL' } });
    });

    const updated = await prisma.inventoryCount.findUnique({ where: { id }, include: { items: true } });
    return { success: true, data: updated };
  });

  app.post('/inventory-counts/:id/approve', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_COUNT_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const approved = await prisma.$transaction(async (tx) => {
      const count = await tx.inventoryCount.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!count) throw new NotFoundError('InventoryCount');
      if (count.status === 'APPROVED') {
        throw new ConflictError('INVALID_TRANSITION', 'Count already approved');
      }

      for (let i = 0; i < count.items.length; i++) {
        const item = count.items[i];
        if (item.countedQty === null) continue;
        const delta = d(item.countedQty.toString()).minus(d(item.systemQty.toString()));
        if (delta.isZero()) continue;

        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: count.warehouseId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: 'ADJUSTMENT',
          quantityDelta: delta.toFixed(4),
          referenceType: 'INVENTORY_COUNT',
          referenceId: count.id,
          idempotencyKey: `ic:${count.id}:item:${item.id}`,
          notes: `Inventory count ${count.countNumber}`,
          createdById: request.auth.userId,
        });
      }

      return tx.inventoryCount.update({
        where: { id: count.id },
        data: { status: 'APPROVED', approvedById: request.auth.userId, approvedAt: new Date() },
        include: { items: true },
      });
    });

    return { success: true, data: approved };
  });

  // ============================================================================
  // BATCHES, SERIALS, EXPIRY & INVENTORY REPORTS
  // ============================================================================
  app.get('/stock/batches', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const batches = await prisma.stockBatch.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        product: { select: { id: true, name: true, sku: true } },
        warehouse: { select: { id: true, name: true } },
      },
      orderBy: { expiryDate: 'asc' },
    });
    return { success: true, data: batches };
  });

  app.get('/stock/serials', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const serials = await prisma.serialNumber.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        product: { select: { id: true, name: true, sku: true } },
        warehouse: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { success: true, data: serials };
  });

  app.get('/stock/reports', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_REPORTS)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const [balances, batches] = await Promise.all([
      prisma.stockBalance.findMany({
        where: { organizationId: orgId },
        include: {
          warehouse: { select: { id: true, name: true } },
          product: { select: { id: true, name: true, sku: true, purchasePrice: true, salePrice: true, minStock: true } },
        },
      }),
      prisma.stockBatch.findMany({
        where: { organizationId: orgId, qtyRemaining: { gt: 0 }, expiryDate: { not: null } },
        include: { product: { select: { name: true, sku: true } }, warehouse: { select: { name: true } } },
        orderBy: { expiryDate: 'asc' },
      }),
    ]);

    const now = new Date();
    const soon = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const lowStock = balances.filter((b) => d(b.onHand.toString()).gt(0) && d(b.onHand.toString()).lte(b.product.minStock.toString()));
    const outOfStock = balances.filter((b) => d(b.onHand.toString()).lte(0));
    const reserved = balances.filter((b) => d(b.reserved.toString()).gt(0));
    const expired = batches.filter((b) => b.expiryDate && b.expiryDate < now);
    const expiringSoon = batches.filter((b) => b.expiryDate && b.expiryDate >= now && b.expiryDate <= soon);

    let totalValuation = d(0);
    for (const b of balances) {
      totalValuation = totalValuation.plus(d(b.onHand.toString()).times(b.product.purchasePrice.toString()));
    }

    return {
      success: true,
      data: {
        totalValuation: totalValuation.toFixed(2),
        lowStockCount: lowStock.length,
        outOfStockCount: outOfStock.length,
        reservedCount: reserved.length,
        expiredCount: expired.length,
        expiringSoonCount: expiringSoon.length,
        lowStock,
        outOfStock,
        reserved,
        expired,
        expiringSoon,
      },
    };
  });

  app.get('/stock/reconcile', { preHandler: [authenticate, requirePermission(PERMISSIONS.WAREHOUSE_READ)] }, async (request) => {
    const result = await reconcileStockBalances(request.auth.organizationId);
    return { success: true, data: result };
  });
}
