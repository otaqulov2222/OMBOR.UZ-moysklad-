import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { env } from './config/env.js';
import { errorHandler } from './lib/errors.js';
import { iamRoutes } from './modules/iam/routes.js';
import { orgRoutes } from './modules/org/routes.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { warehouseRoutes } from './modules/warehouse/routes.js';
import { procurementRoutes } from './modules/procurement/routes.js';
import { supplierRoutes } from './modules/procurement/suppliers.routes.js';
import { salesRoutes } from './modules/sales/routes.js';
import { posRoutes } from './modules/pos/routes.js';
import { financeRoutes } from './modules/finance/routes.js';
import { crmRoutes } from './modules/crm/routes.js';
import { manufacturingRoutes } from './modules/manufacturing/routes.js';
import { analyticsRoutes } from './modules/analytics/routes.js';
import { integrationRoutes } from './modules/integrations/routes.js';
import { automationAndSearchRoutes } from './modules/automation/routes.js';

export async function buildApp() {
  const app = Fastify({ logger: env.NODE_ENV !== 'test' });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(','),
    credentials: true,
  });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(jwt, { secret: env.JWT_ACCESS_SECRET });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Ombor.uz Unified ERP API',
        description: 'Enterprise Resource Planning Platform API',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
  });

  await app.register(swaggerUi, { routePrefix: '/api/v1/docs' });

  app.setErrorHandler(errorHandler);

  app.get('/health', async () => ({
    success: true,
    data: { status: 'ok', timestamp: new Date().toISOString() },
  }));

  await app.register(
    async (api) => {
      await api.register(iamRoutes);
      await api.register(orgRoutes);
      await api.register(catalogRoutes);
      await api.register(warehouseRoutes);
      await api.register(procurementRoutes);
      await api.register(supplierRoutes);
      await api.register(salesRoutes);
      await api.register(posRoutes);
      await api.register(financeRoutes);
      await api.register(crmRoutes);
      await api.register(manufacturingRoutes);
      await api.register(analyticsRoutes);
      await api.register(integrationRoutes);
      await api.register(automationAndSearchRoutes);
    },
    { prefix: '/api/v1' }
  );

  return app;
}
