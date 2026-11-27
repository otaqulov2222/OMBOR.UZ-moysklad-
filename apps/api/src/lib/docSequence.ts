import type { Prisma } from '@prisma/client';

export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  organizationId: string,
  docType: string,
  defaultPrefix: string
): Promise<string> {
  const seq = await tx.documentSequence.upsert({
    where: { organizationId_docType: { organizationId, docType } },
    create: { organizationId, docType, prefix: defaultPrefix, nextNumber: 2 },
    update: { nextNumber: { increment: 1 } },
  });
  const num = seq.nextNumber - 1;
  return `${seq.prefix}-${String(num).padStart(6, '0')}`;
}
