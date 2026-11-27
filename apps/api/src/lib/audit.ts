import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export interface AuditInput {
  organizationId: string;
  userId?: string;
  entityType: string;
  entityId: string;
  action: string;
  beforeJson?: Prisma.InputJsonValue;
  afterJson?: Prisma.InputJsonValue;
  ipAddress?: string;
  userAgent?: string;
}

export async function recordAudit(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  await client.auditLog.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      beforeJson: input.beforeJson,
      afterJson: input.afterJson,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    },
  });
}
