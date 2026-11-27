import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { encryptSecret } from '../../lib/crypto.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { NotFoundError } from '../../lib/errors.js';

export async function integrationRoutes(app: FastifyInstance) {
  app.get('/integrations', { preHandler: [authenticate, requirePermission(PERMISSIONS.INTEGRATIONS_MANAGE)] }, async (request) => {
    const integrations = await prisma.integration.findMany({
      where: { organizationId: request.auth.organizationId },
      select: {
        id: true,
        provider: true,
        name: true,
        isEnabled: true,
        settings: true,
        lastSyncAt: true,
        createdAt: true,
        // Explicitly omit credentialsEnc so secrets are never exposed
      },
      orderBy: { provider: 'asc' },
    });
    return { success: true, data: integrations };
  });

  app.post('/integrations', { preHandler: [authenticate, requirePermission(PERMISSIONS.INTEGRATIONS_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        provider: z.enum([
          'MOYSKLAD',
          'UZUM_MARKET',
          'WILDBERRIES',
          'OZON',
          'TELEGRAM',
          'PAYME',
          'CLICK',
          'ASL_BELGISI',
          'DIDOX',
        ]),
        name: z.string().min(2),
        isEnabled: z.boolean().default(false),
        credentials: z.record(z.string()).optional(),
        settings: z.record(z.unknown()).default({}),
      })
      .parse(request.body);

    const credentialsEnc = body.credentials ? encryptSecret(JSON.stringify(body.credentials)) : null;

    const integration = await prisma.integration.create({
      data: {
        organizationId: request.auth.organizationId,
        provider: body.provider,
        name: body.name,
        isEnabled: body.isEnabled,
        credentialsEnc,
        settings: body.settings as never,
      },
      select: {
        id: true,
        provider: true,
        name: true,
        isEnabled: true,
        settings: true,
        createdAt: true,
      },
    });

    return reply.status(201).send({ success: true, data: integration });
  });

  app.get('/integrations/:id/logs', { preHandler: [authenticate, requirePermission(PERMISSIONS.INTEGRATIONS_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const integration = await prisma.integration.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!integration) throw new NotFoundError('Integration');

    const logs = await prisma.integrationLog.findMany({
      where: { integrationId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { success: true, data: logs };
  });
}
