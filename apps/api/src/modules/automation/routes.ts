import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';

export async function automationAndSearchRoutes(app: FastifyInstance) {
  // Automation Workflows
  app.get('/automation/workflows', { preHandler: [authenticate, requirePermission(PERMISSIONS.AUTOMATION_MANAGE)] }, async (request) => {
    const workflows = await prisma.automationWorkflow.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: workflows };
  });

  app.post('/automation/workflows', { preHandler: [authenticate, requirePermission(PERMISSIONS.AUTOMATION_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2),
        triggerEvent: z.string().min(2),
        conditionsJson: z.array(z.unknown()).default([]),
        actionsJson: z.array(z.unknown()).min(1),
        isActive: z.boolean().default(true),
      })
      .parse(request.body);

    const wf = await prisma.automationWorkflow.create({
      data: {
        organizationId: request.auth.organizationId,
        name: body.name,
        triggerEvent: body.triggerEvent,
        conditionsJson: body.conditionsJson as never,
        actionsJson: body.actionsJson as never,
        isActive: body.isActive,
      },
    });
    return reply.status(201).send({ success: true, data: wf });
  });

  // Notifications
  app.get('/notifications', { preHandler: [authenticate] }, async (request) => {
    const notifications = await prisma.notification.findMany({
      where: { organizationId: request.auth.organizationId, userId: request.auth.userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return { success: true, data: notifications };
  });

  app.post('/notifications/:id/read', { preHandler: [authenticate] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await prisma.notification.updateMany({
      where: { id, userId: request.auth.userId, organizationId: request.auth.organizationId },
      data: { isRead: true },
    });
    return { success: true, data: { read: true } };
  });

  // Global Command Center Search
  app.get('/search', { preHandler: [authenticate] }, async (request) => {
    const { q } = z.object({ q: z.string().min(1).max(80) }).parse(request.query);
    const orgId = request.auth.organizationId;

    const [products, customers, suppliers, orders] = await Promise.all([
      prisma.product.findMany({
        where: {
          organizationId: orgId,
          isArchived: false,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { sku: { contains: q, mode: 'insensitive' } },
            { barcode: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true, name: true, sku: true, salePrice: true },
        take: 5,
      }),
      prisma.customer.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true, name: true, phone: true },
        take: 5,
      }),
      prisma.supplier.findMany({
        where: { organizationId: orgId, name: { contains: q, mode: 'insensitive' } },
        select: { id: true, name: true, phone: true },
        take: 5,
      }),
      prisma.customerOrder.findMany({
        where: { organizationId: orgId, orderNumber: { contains: q, mode: 'insensitive' } },
        select: { id: true, orderNumber: true, status: true, totalAmount: true },
        take: 5,
      }),
    ]);

    return {
      success: true,
      data: { products, customers, suppliers, orders },
    };
  });
}
