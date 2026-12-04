import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { PERMISSIONS, calcLineTotal, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { recordAudit } from '../../lib/audit.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { applyStockMovement } from '../warehouse/service.js';
import { postJournalByCodes, resolveCashOrBankCoaCode } from '../finance/accounting.service.js';

export async function procurementRoutes(app: FastifyInstance) {
  // ============================================================================
  // PURCHASE REQUESTS
  // ============================================================================
  app.get('/purchase-requests', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const requests = await prisma.purchaseRequest.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: requests };
  });

  app.post('/purchase-requests', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] }, async (request, reply) => {
    const body = z
      .object({
        warehouseId: z.string().uuid(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
        requiredDate: z.string().optional(),
        reason: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
              notes: z.string().optional(),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const reqDoc = await prisma.$transaction(async (tx) => {
      const requestNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'PURCHASE_REQUEST', 'PR');
      return tx.purchaseRequest.create({
        data: {
          organizationId: request.auth.organizationId,
          requestNumber,
          requesterId: request.auth.userId,
          warehouseId: body.warehouseId,
          priority: body.priority,
          requiredDate: body.requiredDate ? new Date(body.requiredDate) : null,
          reason: body.reason,
          notes: body.notes,
          items: {
            create: body.items.map((i) => ({
              productId: i.productId,
              quantity: String(i.quantity),
              notes: i.notes,
            })),
          },
        },
        include: { items: true },
      });
    });

    return reply.status(201).send({ success: true, data: reqDoc });
  });

  app.post('/purchase-requests/:id/submit', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const pr = await prisma.purchaseRequest.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!pr) throw new NotFoundError('PurchaseRequest');
    if (pr.status !== 'DRAFT') throw new UnprocessableError('INVALID_TRANSITION', `Cannot submit PR in status ${pr.status}`);
    const updated = await prisma.purchaseRequest.update({ where: { id }, data: { status: 'SUBMITTED' } });
    return { success: true, data: updated };
  });

  app.post('/purchase-requests/:id/approve', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const pr = await prisma.purchaseRequest.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!pr) throw new NotFoundError('PurchaseRequest');
    if (!['DRAFT', 'SUBMITTED'].includes(pr.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot approve PR in status ${pr.status}`);
    }
    const updated = await prisma.purchaseRequest.update({
      where: { id },
      data: { status: 'APPROVED', approvedById: request.auth.userId, approvedAt: new Date() },
    });
    return { success: true, data: updated };
  });

  app.post('/purchase-requests/:id/reject', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { reason } = z.object({ reason: z.string().optional() }).parse(request.body ?? {});
    const pr = await prisma.purchaseRequest.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!pr) throw new NotFoundError('PurchaseRequest');
    if (!['DRAFT', 'SUBMITTED'].includes(pr.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot reject PR in status ${pr.status}`);
    }
    const updated = await prisma.purchaseRequest.update({
      where: { id },
      data: { status: 'REJECTED', rejectedReason: reason },
    });
    return { success: true, data: updated };
  });

  app.post('/purchase-requests/:id/convert-to-po', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { supplierId } = z.object({ supplierId: z.string().uuid() }).parse(request.body);

    const po = await prisma.$transaction(async (tx) => {
      const pr = await tx.purchaseRequest.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!pr) throw new NotFoundError('PurchaseRequest');
      if (pr.status !== 'APPROVED') {
        throw new UnprocessableError('INVALID_TRANSITION', 'Only APPROVED purchase requests can be converted to PO');
      }

      const orderNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'PURCHASE_ORDER', 'PO');
      let total = d(0);
      const poItems = [];
      for (const item of pr.items) {
        const prod = await tx.product.findUnique({ where: { id: item.productId }, select: { purchasePrice: true } });
        const price = prod?.purchasePrice.toString() ?? '0';
        const lineTotal = d(item.quantity.toString()).times(price);
        total = total.plus(lineTotal);
        poItems.push({
          productId: item.productId,
          orderedQty: item.quantity,
          unitPrice: price,
          lineTotal: lineTotal.toFixed(4),
        });
      }

      const created = await tx.purchaseOrder.create({
        data: {
          organizationId: request.auth.organizationId,
          orderNumber,
          supplierId,
          warehouseId: pr.warehouseId,
          purchaseRequestId: pr.id,
          subtotal: total.toFixed(4),
          totalAmount: total.toFixed(4),
          createdById: request.auth.userId,
          items: { create: poItems },
        },
        include: { items: true },
      });

      await tx.purchaseRequest.update({ where: { id: pr.id }, data: { status: 'CONVERTED_TO_PO' } });
      return created;
    });

    return reply.status(201).send({ success: true, data: po });
  });

  // ============================================================================
  // PURCHASE ORDERS
  // ============================================================================
  app.get('/purchase-orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const { status, supplierId } = z.object({ status: z.string().optional(), supplierId: z.string().uuid().optional() }).parse(request.query);
    const orders = await prisma.purchaseOrder.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(status ? { status } : {}),
        ...(supplierId ? { supplierId } : {}),
      },
      include: {
        supplier: { select: { id: true, name: true } },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: orders };
  });

  app.get('/purchase-orders/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const po = await prisma.purchaseOrder.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        supplier: true,
        items: true,
        comments: { orderBy: { createdAt: 'desc' } },
        invoices: true,
        returns: true,
      },
    });
    if (!po) throw new NotFoundError('PurchaseOrder');
    return { success: true, data: po };
  });

  app.post('/purchase-orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] }, async (request, reply) => {
    const body = z
      .object({
        supplierId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        currency: z.string().default('UZS'),
        expectedDate: z.string().optional(),
        paymentTerms: z.string().optional(),
        deliveryTerms: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              variantId: z.string().uuid().optional(),
              supplierSku: z.string().optional(),
              quantity: z.union([z.number().positive(), z.string()]),
              unitPrice: z.union([z.number().min(0), z.string()]),
              discountPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
              taxPercent: z.union([z.number().min(0), z.string()]).default(0),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const po = await prisma.$transaction(async (tx) => {
      const orderNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'PURCHASE_ORDER', 'PO');
      let subtotal = d(0);
      let discountAmount = d(0);
      let taxAmount = d(0);
      let totalAmount = d(0);

      const lineCreates = body.items.map((item) => {
        const calc = calcLineTotal(item.quantity, item.unitPrice, item.discountPercent, item.taxPercent);
        subtotal = subtotal.plus(calc.subtotal);
        discountAmount = discountAmount.plus(calc.discountAmount);
        taxAmount = taxAmount.plus(calc.taxAmount);
        totalAmount = totalAmount.plus(calc.total);
        return {
          productId: item.productId,
          variantId: item.variantId,
          supplierSku: item.supplierSku,
          orderedQty: String(item.quantity),
          unitPrice: String(item.unitPrice),
          discountPercent: String(item.discountPercent),
          taxPercent: String(item.taxPercent),
          lineTotal: calc.total,
        };
      });

      return tx.purchaseOrder.create({
        data: {
          organizationId: request.auth.organizationId,
          orderNumber,
          supplierId: body.supplierId,
          warehouseId: body.warehouseId,
          currency: body.currency,
          subtotal: subtotal.toFixed(4),
          discountAmount: discountAmount.toFixed(4),
          taxAmount: taxAmount.toFixed(4),
          totalAmount: totalAmount.toFixed(4),
          paymentTerms: body.paymentTerms,
          deliveryTerms: body.deliveryTerms,
          expectedDate: body.expectedDate ? new Date(body.expectedDate) : null,
          notes: body.notes,
          createdById: request.auth.userId,
          items: { create: lineCreates },
        },
        include: { items: true, supplier: true },
      });
    });

    return reply.status(201).send({ success: true, data: po });
  });

  app.post('/purchase-orders/:id/submit', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!po) throw new NotFoundError('PurchaseOrder');
    if (po.status !== 'DRAFT') throw new UnprocessableError('INVALID_TRANSITION', `Cannot submit PO in status ${po.status}`);
    const updated = await prisma.purchaseOrder.update({ where: { id }, data: { status: 'PENDING_APPROVAL' } });
    return { success: true, data: updated };
  });

  app.post('/purchase-orders/:id/approve', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!po) throw new NotFoundError('PurchaseOrder');
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(po.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot approve PO in status ${po.status}`);
    }
    const updated = await prisma.purchaseOrder.update({ where: { id }, data: { status: 'APPROVED' } });
    return { success: true, data: updated };
  });

  app.post('/purchase-orders/:id/send', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_UPDATE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!po) throw new NotFoundError('PurchaseOrder');
    if (po.status !== 'APPROVED') throw new UnprocessableError('INVALID_TRANSITION', `Cannot send PO in status ${po.status}`);
    const updated = await prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'SENT_TO_SUPPLIER', sentAt: new Date() },
    });
    return { success: true, data: updated };
  });

  app.post('/purchase-orders/:id/cancel', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CANCEL)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!po) throw new NotFoundError('PurchaseOrder');
    if (['FULLY_RECEIVED', 'RECEIVED', 'COMPLETED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot cancel PO in status ${po.status}`);
    }
    const updated = await prisma.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED' } });
    return { success: true, data: updated };
  });

  // Receiving into Phase 2 WMS Stock Ledger (Idempotent, Partial/Multiple, Row-locked)
  app.post('/purchase-orders/:id/receive', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_RECEIVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        warehouseId: z.string().uuid().optional(),
        idempotencyKey: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              itemId: z.string().uuid(),
              receiveQty: z.union([z.number().positive(), z.string()]),
              batchNumber: z.string().optional(),
              expiresAt: z.string().optional(),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const idemKey = body.idempotencyKey ?? crypto.randomUUID();

    const updated = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!po) throw new NotFoundError('PurchaseOrder');
      if (!['APPROVED', 'SENT_TO_SUPPLIER', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot receive PO in status ${po.status}`);
      }

      const targetWh = body.warehouseId ?? po.warehouseId;

      // Check duplicate delivery via StockMovement idempotencyKey
      const firstIdem = `po:${po.id}:idem:${idemKey}:0`;
      const dupMov = await tx.stockMovement.findUnique({
        where: { organizationId_idempotencyKey: { organizationId: request.auth.organizationId, idempotencyKey: firstIdem } },
      });
      if (dupMov) {
        return po;
      }

      const grNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'GOODS_RECEIPT', 'GR');
      const grDoc = await tx.inventoryDocument.create({
        data: {
          organizationId: request.auth.organizationId,
          docNumber: grNumber,
          docType: 'GOODS_RECEIPT',
          status: 'POSTED',
          warehouseId: targetWh,
          notes: body.notes ?? `Receipt for ${po.orderNumber}`,
          postedAt: new Date(),
          createdById: request.auth.userId,
        },
      });

      for (let i = 0; i < body.items.length; i++) {
        const reqItem = body.items[i];
        const line = po.items.find((l) => l.id === reqItem.itemId);
        if (!line) throw new NotFoundError('PurchaseOrderItem');
        const receiveQty = d(reqItem.receiveQty);
        const remaining = d(line.orderedQty.toString()).minus(d(line.receivedQty.toString()));
        if (receiveQty.greaterThan(remaining)) {
          throw new UnprocessableError('OVER_RECEIPT', `Cannot receive ${receiveQty.toFixed(4)}; remaining is ${remaining.toFixed(4)}`);
        }

        await tx.purchaseOrderItem.update({
          where: { id: line.id },
          data: { receivedQty: d(line.receivedQty.toString()).plus(receiveQty).toFixed(4) },
        });

        await tx.inventoryDocumentItem.create({
          data: {
            documentId: grDoc.id,
            productId: line.productId,
            variantId: line.variantId,
            quantity: receiveQty.toFixed(4),
            unitCost: line.unitPrice.toString(),
            batchNumber: reqItem.batchNumber,
            expiresAt: reqItem.expiresAt ? new Date(reqItem.expiresAt) : null,
          },
        });

        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: targetWh,
          productId: line.productId,
          variantId: line.variantId,
          movementType: 'RECEIPT',
          quantityDelta: receiveQty.toFixed(4),
          unitCost: line.unitPrice.toString(),
          referenceType: 'PURCHASE_ORDER',
          referenceId: po.id,
          idempotencyKey: `po:${po.id}:idem:${idemKey}:${i}`,
          batchNumber: reqItem.batchNumber,
          expiresAt: reqItem.expiresAt ? new Date(reqItem.expiresAt) : undefined,
          createdById: request.auth.userId,
        });
      }

      const refreshedItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
      const allReceived = refreshedItems.every((l) =>
        d(l.receivedQty.toString()).greaterThanOrEqualTo(d(l.orderedQty.toString()))
      );

      return tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: allReceived ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED' },
        include: { items: true },
      });
    });

    return { success: true, data: updated };
  });

  // ============================================================================
  // SUPPLIER INVOICES
  // ============================================================================
  app.get('/supplier-invoices', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const invoices = await prisma.supplierInvoice.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { supplier: { select: { id: true, name: true } }, purchaseOrder: { select: { orderNumber: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: invoices };
  });

  app.post('/supplier-invoices', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_INVOICE)] }, async (request, reply) => {
    const body = z
      .object({
        invoiceNumber: z.string().min(1),
        supplierId: z.string().uuid(),
        purchaseOrderId: z.string().uuid().optional().nullable(),
        goodsReceiptId: z.string().uuid().optional().nullable(),
        dueDate: z.string().optional(),
        currency: z.string().default('UZS'),
        totalAmount: z.union([z.number().positive(), z.string()]),
        discrepancyNotes: z.string().optional(),
      })
      .parse(request.body);

    const dup = await prisma.supplierInvoice.findUnique({
      where: {
        organizationId_supplierId_invoiceNumber: {
          organizationId: request.auth.organizationId,
          supplierId: body.supplierId,
          invoiceNumber: body.invoiceNumber,
        },
      },
    });
    if (dup) {
      throw new ConflictError('DUPLICATE_INVOICE', `Invoice "${body.invoiceNumber}" already exists for this supplier`);
    }

    const invoice = await prisma.supplierInvoice.create({
      data: {
        organizationId: request.auth.organizationId,
        invoiceNumber: body.invoiceNumber,
        supplierId: body.supplierId,
        purchaseOrderId: body.purchaseOrderId ?? null,
        goodsReceiptId: body.goodsReceiptId ?? null,
        dueDate: body.dueDate ? new Date(body.dueDate) : null,
        currency: body.currency,
        totalAmount: d(body.totalAmount).toFixed(4),
        discrepancyNotes: body.discrepancyNotes,
        createdById: request.auth.userId,
      },
      include: { supplier: { select: { name: true } } },
    });

    return reply.status(201).send({ success: true, data: invoice });
  });

  app.post('/supplier-invoices/:id/approve', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const updated = await prisma.$transaction(async (tx) => {
      const inv = await tx.supplierInvoice.findFirst({ where: { id, organizationId: request.auth.organizationId } });
      if (!inv) throw new NotFoundError('SupplierInvoice');
      if (inv.status !== 'DRAFT') throw new UnprocessableError('INVALID_TRANSITION', `Cannot approve invoice in status ${inv.status}`);

      // Increase supplier payable balance
      await tx.supplier.update({
        where: { id: inv.supplierId },
        data: { balance: { increment: inv.totalAmount } },
      });

      const invTotal = d(inv.totalAmount.toString());
      const invTax = d(inv.taxAmount.toString());
      const invNet = invTotal.minus(invTax);
      const supLines: Array<{ code: string; debit?: string; credit?: string; description?: string }> = [
        { code: '1310', debit: (invNet.greaterThan(0) ? invNet : invTotal).toFixed(4), description: `Supplier Invoice ${inv.invoiceNumber}` },
      ];
      if (invTax.greaterThan(0) && invNet.greaterThan(0)) {
        supLines.push({ code: '1410', debit: invTax.toFixed(4), description: `Input VAT ${inv.invoiceNumber}` });
      }
      supLines.push({ code: '2110', credit: invTotal.toFixed(4), description: `Supplier Invoice ${inv.invoiceNumber}` });
      await postJournalByCodes(tx, {
        organizationId: request.auth.organizationId,
        description: `Supplier Invoice ${inv.invoiceNumber}`,
        currency: inv.currency,
        referenceType: 'SUPPLIER_INVOICE',
        referenceId: inv.id,
        idempotencyKey: `je:sup-inv:${inv.id}`,
        createdById: request.auth.userId,
        lines: supLines,
      });

      return tx.supplierInvoice.update({ where: { id }, data: { status: 'APPROVED' } });
    });
    return { success: true, data: updated };
  });

  // ============================================================================
  // PURCHASE RETURNS (Integrates with Stock Ledger RETURN_OUT + Supplier Balance)
  // ============================================================================
  app.get('/purchase-returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const returns = await prisma.purchaseReturn.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { supplier: { select: { id: true, name: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: returns };
  });

  app.post('/purchase-returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_RETURN)] }, async (request, reply) => {
    const body = z
      .object({
        supplierId: z.string().uuid(),
        purchaseOrderId: z.string().uuid().optional().nullable(),
        warehouseId: z.string().uuid(),
        reason: z.string().min(2),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
              unitPrice: z.union([z.number().min(0), z.string()]),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const ret = await prisma.$transaction(async (tx) => {
      if (body.purchaseOrderId) {
        const po = await tx.purchaseOrder.findFirst({
          where: { id: body.purchaseOrderId, organizationId: request.auth.organizationId },
          include: { items: true },
        });
        if (!po) throw new NotFoundError('PurchaseOrder');
        for (const item of body.items) {
          const poLine = po.items.find((l) => l.productId === item.productId);
          if (!poLine || d(item.quantity).greaterThan(d(poLine.receivedQty.toString()))) {
            throw new UnprocessableError('OVER_RETURN', 'Return quantity exceeds received quantity on Purchase Order');
          }
        }
      }

      const returnNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'PURCHASE_RETURN', 'PRN');
      let total = d(0);
      const itemCreates = body.items.map((i) => {
        const lineTotal = d(i.quantity).times(d(i.unitPrice));
        total = total.plus(lineTotal);
        return {
          productId: i.productId,
          quantity: String(i.quantity),
          unitPrice: String(i.unitPrice),
          lineTotal: lineTotal.toFixed(4),
        };
      });

      return tx.purchaseReturn.create({
        data: {
          organizationId: request.auth.organizationId,
          returnNumber,
          supplierId: body.supplierId,
          purchaseOrderId: body.purchaseOrderId ?? null,
          warehouseId: body.warehouseId,
          reason: body.reason,
          notes: body.notes,
          totalAmount: total.toFixed(4),
          createdById: request.auth.userId,
          items: { create: itemCreates },
        },
        include: { items: true },
      });
    });

    return reply.status(201).send({ success: true, data: ret });
  });

  app.post('/purchase-returns/:id/complete', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_RETURN)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const completed = await prisma.$transaction(async (tx) => {
      const ret = await tx.purchaseReturn.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!ret) throw new NotFoundError('PurchaseReturn');
      if (ret.status === 'COMPLETED' || ret.status === 'CANCELLED') {
        throw new UnprocessableError('INVALID_TRANSITION', `Return is already ${ret.status}`);
      }

      for (let i = 0; i < ret.items.length; i++) {
        const item = ret.items[i];
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: ret.warehouseId,
          productId: item.productId,
          movementType: 'RETURN_OUT',
          quantityDelta: `-${item.quantity.toString()}`,
          unitCost: item.unitPrice.toString(),
          referenceType: 'PURCHASE_RETURN',
          referenceId: ret.id,
          idempotencyKey: `prn:${ret.id}:${i}`,
          createdById: request.auth.userId,
        });
      }

      await tx.supplier.update({
        where: { id: ret.supplierId },
        data: { balance: { decrement: ret.totalAmount } },
      });

      const prAmt = d(ret.totalAmount.toString());
      if (prAmt.greaterThan(0)) {
        await postJournalByCodes(tx, {
          organizationId: request.auth.organizationId,
          description: `Purchase return ${ret.returnNumber}`,
          referenceType: 'PURCHASE_RETURN',
          referenceId: ret.id,
          idempotencyKey: `je:prn:${ret.id}`,
          createdById: request.auth.userId,
          lines: [
            { code: '2110', debit: prAmt.toFixed(4), description: `Purchase return ${ret.returnNumber}` },
            { code: '1310', credit: prAmt.toFixed(4), description: `Purchase return ${ret.returnNumber}` },
          ],
        });
      }

      return tx.purchaseReturn.update({ where: { id: ret.id }, data: { status: 'COMPLETED' } });
    });

    return { success: true, data: completed };
  });

  // ============================================================================
  // SUPPLIER PAYMENTS (Integrates directly with Phase 1 Financial Ledger)
  // ============================================================================
  app.get('/supplier-payments', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_PAYMENT)] }, async (request) => {
    const payments = await prisma.supplierPayment.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { supplier: { select: { id: true, name: true } }, allocations: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: payments };
  });

  app.post('/supplier-payments', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_PAYMENT)] }, async (request, reply) => {
    const body = z
      .object({
        supplierId: z.string().uuid(),
        accountId: z.string().uuid(),
        amount: z.union([z.number().positive(), z.string()]),
        notes: z.string().optional(),
        idempotencyKey: z.string().default(() => crypto.randomUUID()),
        allocations: z
          .array(
            z.object({
              supplierInvoiceId: z.string().uuid(),
              allocatedAmount: z.union([z.number().positive(), z.string()]),
            })
          )
          .default([]),
      })
      .parse(request.body);

    const payment = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplierPayment.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: request.auth.organizationId,
            idempotencyKey: body.idempotencyKey,
          },
        },
        include: { allocations: true },
      });
      if (existing) return existing;

      const account = await tx.financialAccount.findFirst({
        where: { id: body.accountId, organizationId: request.auth.organizationId },
      });
      if (!account) throw new NotFoundError('FinancialAccount');

      const amt = d(body.amount);
      let allocatedSum = d(0);
      for (const a of body.allocations) {
        allocatedSum = allocatedSum.plus(a.allocatedAmount);
      }
      if (allocatedSum.greaterThan(amt)) {
        throw new UnprocessableError('OVER_PAYMENT', 'Allocated amount exceeds payment amount');
      }

      const paymentNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'SUPPLIER_PAYMENT', 'SPAY');

      // Deduct FinancialAccount & record immutable FinancialTransaction (Phase 1 ledger)
      await tx.financialAccount.update({
        where: { id: account.id },
        data: { balance: d(account.balance.toString()).minus(amt).toFixed(4) },
      });

      const finTx = await tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: account.id,
          type: 'EXPENSE',
          amount: amt.toFixed(4),
          currency: account.currency,
          baseAmount: amt.toFixed(4),
          description: `Supplier payment ${paymentNumber}`,
          referenceType: 'SUPPLIER_PAYMENT',
          idempotencyKey: `fin:${body.idempotencyKey}`,
          createdById: request.auth.userId,
        },
      });

      const created = await tx.supplierPayment.create({
        data: {
          organizationId: request.auth.organizationId,
          paymentNumber,
          supplierId: body.supplierId,
          accountId: account.id,
          financialTxId: finTx.id,
          amount: amt.toFixed(4),
          currency: account.currency,
          notes: body.notes,
          idempotencyKey: body.idempotencyKey,
          createdById: request.auth.userId,
          allocations: {
            create: body.allocations.map((a) => ({
              supplierInvoiceId: a.supplierInvoiceId,
              allocatedAmount: d(a.allocatedAmount).toFixed(4),
            })),
          },
        },
        include: { allocations: true },
      });

      // Update allocated invoices
      for (const a of body.allocations) {
        const inv = await tx.supplierInvoice.findFirst({
          where: { id: a.supplierInvoiceId, organizationId: request.auth.organizationId },
        });
        if (!inv) throw new NotFoundError('SupplierInvoice');
        const newPaid = d(inv.paidAmount.toString()).plus(a.allocatedAmount);
        if (newPaid.greaterThan(d(inv.totalAmount.toString()))) {
          throw new UnprocessableError('OVER_PAYMENT', `Payment exceeds invoice ${inv.invoiceNumber} balance`);
        }
        const newStatus = newPaid.greaterThanOrEqualTo(d(inv.totalAmount.toString())) ? 'PAID' : 'PARTIALLY_PAID';
        await tx.supplierInvoice.update({
          where: { id: inv.id },
          data: { paidAmount: newPaid.toFixed(4), status: newStatus },
        });
      }

      // Reduce supplier payable balance
      await tx.supplier.update({
        where: { id: body.supplierId },
        data: { balance: { decrement: amt.toFixed(4) } },
      });

      const spCoaCode = await resolveCashOrBankCoaCode(tx, request.auth.organizationId, account.id);
      const spJe = await postJournalByCodes(tx, {
        organizationId: request.auth.organizationId,
        branchId: account.branchId,
        description: `Supplier payment ${paymentNumber}`,
        currency: account.currency,
        referenceType: 'SUPPLIER_PAYMENT',
        referenceId: created.id,
        idempotencyKey: `je:spay:${created.id}`,
        createdById: request.auth.userId,
        lines: [
          { code: '2110', debit: amt.toFixed(4), description: `Supplier payment ${paymentNumber}` },
          { code: spCoaCode, credit: amt.toFixed(4), description: `Supplier payment ${paymentNumber}` },
        ],
      });
      await tx.financialTransaction.update({
        where: { id: finTx.id },
        data: { journalEntryId: spJe.id },
      });

      return created;
    });

    return reply.status(201).send({ success: true, data: payment });
  });

  // ============================================================================
  // PROCUREMENT REPORTS & RULES
  // ============================================================================
  app.get('/procurement/reports', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_REPORTS)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const [poAgg, openOrders, overdueInvoices, suppliers] = await Promise.all([
      prisma.purchaseOrder.aggregate({
        where: { organizationId: orgId, status: { not: 'CANCELLED' } },
        _sum: { totalAmount: true },
        _count: true,
      }),
      prisma.purchaseOrder.count({
        where: { organizationId: orgId, status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT_TO_SUPPLIER', 'PARTIALLY_RECEIVED'] } },
      }),
      prisma.supplierInvoice.findMany({
        where: {
          organizationId: orgId,
          status: { in: ['APPROVED', 'PARTIALLY_PAID'] },
          dueDate: { lt: new Date() },
        },
        include: { supplier: { select: { name: true } } },
      }),
      prisma.supplier.findMany({
        where: { organizationId: orgId, isArchived: false },
        select: { id: true, name: true, balance: true, rating: true },
        orderBy: { balance: 'desc' },
      }),
    ]);

    let totalPayable = d(0);
    for (const s of suppliers) {
      totalPayable = totalPayable.plus(s.balance.toString());
    }

    return {
      success: true,
      data: {
        totalPurchases: d(poAgg._sum.totalAmount?.toString() ?? '0').toFixed(2),
        totalOrdersCount: poAgg._count,
        openOrdersCount: openOrders,
        overdueInvoicesCount: overdueInvoices.length,
        totalPayable: totalPayable.toFixed(2),
        overdueInvoices,
        supplierBalances: suppliers,
      },
    };
  });

  app.get('/procurement/rules', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_READ)] }, async (request) => {
    const rule = await prisma.procurementRule.findUnique({
      where: { organizationId: request.auth.organizationId },
    });
    return {
      success: true,
      data: rule ?? { requireRequestApproval: true, poApprovalThreshold: '0', autoNotifyOverdue: true },
    };
  });

  app.patch('/procurement/rules', { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_SETTINGS)] }, async (request) => {
    const body = z
      .object({
        requireRequestApproval: z.boolean().optional(),
        poApprovalThreshold: z.union([z.number().min(0), z.string()]).optional(),
        autoNotifyOverdue: z.boolean().optional(),
      })
      .parse(request.body);

    const rule = await prisma.procurementRule.upsert({
      where: { organizationId: request.auth.organizationId },
      create: {
        organizationId: request.auth.organizationId,
        requireRequestApproval: body.requireRequestApproval ?? true,
        poApprovalThreshold: body.poApprovalThreshold !== undefined ? String(body.poApprovalThreshold) : '0',
        autoNotifyOverdue: body.autoNotifyOverdue ?? true,
      },
      update: {
        ...(body.requireRequestApproval !== undefined ? { requireRequestApproval: body.requireRequestApproval } : {}),
        ...(body.poApprovalThreshold !== undefined ? { poApprovalThreshold: String(body.poApprovalThreshold) } : {}),
        ...(body.autoNotifyOverdue !== undefined ? { autoNotifyOverdue: body.autoNotifyOverdue } : {}),
      },
    });
    return { success: true, data: rule };
  });
}
