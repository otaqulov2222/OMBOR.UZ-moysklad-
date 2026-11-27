import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export async function emitOutboxEvent(
  organizationId: string,
  eventType: string,
  payload: Prisma.InputJsonValue,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  await client.outboxEvent.create({
    data: {
      organizationId,
      eventType,
      payload,
      status: 'PENDING',
    },
  });
}
