import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { applyStockMovement } from '../warehouse/service.js';

export async function manufacturingRoutes(app: FastifyInstance) {
  app.get('/manufacturing/boms', { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] }, async (request) => {
    const boms = await prisma.billOfMaterials.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { product: { select: { id: true, name: true, sku: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: boms };
  });

  app.post('/manufacturing/boms', { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        productId: z.string().uuid(),
        name: z.string().min(1),
        outputQty: z.union([z.number().positive(), z.string()]).default(1),
        overheadCost: z.union([z.number().min(0), z.string()]).default(0),
        items: z
          .array(
            z.object({
              materialId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
              scrapPct: z.union([z.number().min(0).max(100), z.string()]).default(0),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const bom = await prisma.billOfMaterials.create({
      data: {
        organizationId: request.auth.organizationId,
        productId: body.productId,
        name: body.name,
        outputQty: String(body.outputQty),
        overheadCost: String(body.overheadCost),
        items: {
          create: body.items.map((i) => ({
            materialId: i.materialId,
            quantity: String(i.quantity),
            scrapPct: String(i.scrapPct),
          })),
        },
      },
      include: { items: true },
    });
    return reply.status(201).send({ success: true, data: bom });
  });

  app.get('/manufacturing/orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] }, async (request) => {
    const orders = await prisma.productionOrder.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { bom: { include: { product: { select: { id: true, name: true, sku: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: orders };
  });

  app.post('/manufacturing/orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        bomId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        plannedQty: z.union([z.number().positive(), z.string()]),
      })
      .parse(request.body);

    const order = await prisma.$transaction(async (tx) => {
      const orderNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'PRODUCTION_ORDER', 'MO');
      return tx.productionOrder.create({
        data: {
          organizationId: request.auth.organizationId,
          orderNumber,
          bomId: body.bomId,
          warehouseId: body.warehouseId,
          plannedQty: String(body.plannedQty),
        },
      });
    });
    return reply.status(201).send({ success: true, data: order });
  });

  app.post('/manufacturing/orders/:id/complete', { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const completed = await prisma.$transaction(async (tx) => {
      const order = await tx.productionOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { bom: { include: { items: true } } },
      });
      if (!order) throw new NotFoundError('ProductionOrder');
      if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        throw new UnprocessableError('INVALID_TRANSITION', `Order already ${order.status}`);
      }

      const ratio = d(order.plannedQty.toString()).div(d(order.bom.outputQty.toString()));
      let totalMaterialCost = d(0);

      for (const item of order.bom.items) {
        const scrapMult = d(1).plus(d(item.scrapPct.toString()).div(100));
        const consumeQty = d(item.quantity.toString()).times(ratio).times(scrapMult);
        const mat = await tx.product.findUnique({ where: { id: item.materialId }, select: { purchasePrice: true } });
        const matCost = d(mat?.purchasePrice.toString() ?? '0');
        totalMaterialCost = totalMaterialCost.plus(consumeQty.times(matCost));

        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: order.warehouseId,
          productId: item.materialId,
          movementType: 'PRODUCTION_OUT',
          quantityDelta: `-${consumeQty.toFixed(4)}`,
          unitCost: matCost.toFixed(4),
          referenceType: 'PRODUCTION_ORDER',
          referenceId: order.id,
          idempotencyKey: `mo:${order.id}:out:${item.id}`,
          createdById: request.auth.userId,
        });
      }

      const totalCost = totalMaterialCost.plus(d(order.bom.overheadCost.toString()));
      const unitCost = totalCost.div(d(order.plannedQty.toString()));

      await applyStockMovement(tx, {
        organizationId: request.auth.organizationId,
        warehouseId: order.warehouseId,
        productId: order.bom.productId,
        movementType: 'PRODUCTION_IN',
        quantityDelta: order.plannedQty.toString(),
        unitCost: unitCost.toFixed(4),
        referenceType: 'PRODUCTION_ORDER',
        referenceId: order.id,
        idempotencyKey: `mo:${order.id}:in`,
        createdById: request.auth.userId,
      });

      return tx.productionOrder.update({
        where: { id: order.id },
        data: {
          status: 'COMPLETED',
          completedQty: order.plannedQty,
          unitCost: unitCost.toFixed(4),
        },
      });
    });

    return { success: true, data: completed };
  });
}
