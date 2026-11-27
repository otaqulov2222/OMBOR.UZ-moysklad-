import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';

export async function crmRoutes(app: FastifyInstance) {
  app.get('/crm/leads', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const leads = await prisma.lead.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: leads };
  });

  app.post('/crm/leads', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1),
        phone: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
        source: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(request.body);
    const lead = await prisma.lead.create({
      data: { organizationId: request.auth.organizationId, ...body },
    });
    return reply.status(201).send({ success: true, data: lead });
  });

  app.get('/crm/opportunities', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const data = await prisma.opportunity.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data };
  });

  app.post('/crm/opportunities', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        title: z.string().min(1),
        customerId: z.string().uuid().optional().nullable(),
        stage: z.string().default('QUALIFICATION'),
        expectedValue: z.union([z.number().min(0), z.string()]).default(0),
        probability: z.number().int().min(0).max(100).default(50),
      })
      .parse(request.body);
    const opp = await prisma.opportunity.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        expectedValue: String(body.expectedValue),
      },
    });
    return reply.status(201).send({ success: true, data: opp });
  });

  app.get('/tasks', { preHandler: [authenticate] }, async (request) => {
    const tasks = await prisma.task.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: tasks };
  });

  app.post('/tasks', { preHandler: [authenticate] }, async (request, reply) => {
    const body = z
      .object({
        title: z.string().min(1),
        description: z.string().optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
        dueDate: z.string().datetime().optional(),
      })
      .parse(request.body);
    const task = await prisma.task.create({
      data: {
        organizationId: request.auth.organizationId,
        title: body.title,
        description: body.description,
        priority: body.priority,
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
      },
    });
    return reply.status(201).send({ success: true, data: task });
  });
}
