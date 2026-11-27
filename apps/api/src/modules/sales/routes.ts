import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { PERMISSIONS, calcLineTotal, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { applyStockMovement, reserveStock } from '../warehouse/service.js';

export async function salesRoutes(app: FastifyInstance) {
  // ============================================================================
  // CUSTOMERS
  // ============================================================================
  app.get('/customers', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const query = z.object({ search: z.string().optional(), archived: z.enum(['true', 'false']).default('false') }).parse(request.query);
    const customers = await prisma.customer.findMany({
      where: {
        organizationId: request.auth.organizationId,
        isArchived: query.archived === 'true',
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' } },
                { phone: { contains: query.search, mode: 'insensitive' } },
                { inn: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: customers };
  });

  app.get('/customers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const customer = await prisma.customer.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        quotations: { orderBy: { createdAt: 'desc' }, take: 20 },
        orders: { orderBy: { createdAt: 'desc' }, take: 30 },
        shipments: { orderBy: { createdAt: 'desc' }, take: 20 },
        invoices: { orderBy: { createdAt: 'desc' }, take: 30 },
        payments: { orderBy: { createdAt: 'desc' }, take: 30 },
        returns: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!customer) throw new NotFoundError('Customer');
    return { success: true, data: customer };
  });

  app.post('/customers', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request, reply) => {
    const body = z
      .object({
        type: z.enum(['INDIVIDUAL', 'COMPANY']).default('INDIVIDUAL'),
        name: z.string().min(1),
        legalName: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
        inn: z.string().optional(),
        address: z.string().optional(),
        groupName: z.string().optional(),
        priceListId: z.string().uuid().optional().nullable(),
        creditLimit: z.union([z.number().min(0), z.string()]).optional().nullable(),
        paymentTerms: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(request.body);

    const customer = await prisma.customer.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        creditLimit: body.creditLimit !== undefined && body.creditLimit !== null ? String(body.creditLimit) : null,
      },
    });
    return reply.status(201).send({ success: true, data: customer });
  });

  app.patch('/customers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CRM_WRITE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).optional(),
        legalName: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        inn: z.string().optional(),
        address: z.string().optional(),
        paymentTerms: z.string().optional(),
        creditLimit: z.union([z.number().min(0), z.string()]).optional().nullable(),
        isArchived: z.boolean().optional(),
      })
      .parse(request.body);

    const existing = await prisma.customer.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Customer');

    const updated = await prisma.customer.update({
      where: { id },
      data: {
        ...body,
        ...(body.creditLimit !== undefined ? { creditLimit: body.creditLimit !== null ? String(body.creditLimit) : null } : {}),
      },
    });
    return { success: true, data: updated };
  });

  // ============================================================================
  // QUOTATIONS / OFFERS
  // ============================================================================
  app.get('/quotations', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const quotes = await prisma.quotation.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { customer: { select: { id: true, name: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: quotes };
  });

  app.post('/quotations', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_QUOTATION)] }, async (request, reply) => {
    const body = z
      .object({
        customerId: z.string().uuid().optional().nullable(),
        warehouseId: z.string().uuid(),
        currency: z.string().default('UZS'),
        validUntil: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
              unitPrice: z.union([z.number().min(0), z.string()]).optional(),
              discountPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
              taxPercent: z.union([z.number().min(0), z.string()]).default(0),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const quote = await prisma.$transaction(async (tx) => {
      const quoteNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'QUOTATION', 'QT');
      const customer = body.customerId
        ? await tx.customer.findFirst({ where: { id: body.customerId, organizationId: request.auth.organizationId } })
        : null;

      let subtotal = d(0);
      let discountAmount = d(0);
      let taxAmount = d(0);
      let totalAmount = d(0);

      const lineCreates = [];
      for (const item of body.items) {
        let resolvedPrice = item.unitPrice;
        if (resolvedPrice === undefined) {
          if (customer?.priceListId) {
            const plPrice = await tx.productPrice.findUnique({
              where: { priceListId_productId: { priceListId: customer.priceListId, productId: item.productId } },
            });
            if (plPrice) resolvedPrice = plPrice.price.toString();
          }
          if (resolvedPrice === undefined) {
            const prod = await tx.product.findUniqueOrThrow({ where: { id: item.productId }, select: { salePrice: true } });
            resolvedPrice = prod.salePrice.toString();
          }
        }
        const calc = calcLineTotal(item.quantity, resolvedPrice, item.discountPercent, item.taxPercent);
        subtotal = subtotal.plus(calc.subtotal);
        discountAmount = discountAmount.plus(calc.discountAmount);
        taxAmount = taxAmount.plus(calc.taxAmount);
        totalAmount = totalAmount.plus(calc.total);
        lineCreates.push({
          productId: item.productId,
          quantity: String(item.quantity),
          unitPrice: String(resolvedPrice),
          discountPercent: String(item.discountPercent),
          taxPercent: String(item.taxPercent),
          lineTotal: calc.total,
        });
      }

      return tx.quotation.create({
        data: {
          organizationId: request.auth.organizationId,
          quoteNumber,
          customerId: body.customerId ?? null,
          warehouseId: body.warehouseId,
          currency: body.currency,
          validUntil: body.validUntil ? new Date(body.validUntil) : null,
          subtotal: subtotal.toFixed(4),
          discountAmount: discountAmount.toFixed(4),
          taxAmount: taxAmount.toFixed(4),
          totalAmount: totalAmount.toFixed(4),
          notes: body.notes,
          createdById: request.auth.userId,
          items: { create: lineCreates },
        },
        include: { items: true, customer: true },
      });
    });

    return reply.status(201).send({ success: true, data: quote });
  });

  app.post('/quotations/:id/accept', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_QUOTATION)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const quote = await prisma.quotation.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!quote) throw new NotFoundError('Quotation');
    if (!['DRAFT', 'SENT'].includes(quote.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot accept quotation in status ${quote.status}`);
    }
    const updated = await prisma.quotation.update({ where: { id }, data: { status: 'ACCEPTED' } });
    return { success: true, data: updated };
  });

  app.post('/quotations/:id/convert-to-order', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_CREATE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const order = await prisma.$transaction(async (tx) => {
      const quote = await tx.quotation.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!quote) throw new NotFoundError('Quotation');
      if (quote.status !== 'ACCEPTED') {
        throw new UnprocessableError('INVALID_TRANSITION', 'Only ACCEPTED quotations can be converted to an order');
      }

      const orderNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'CUSTOMER_ORDER', 'SO');
      const created = await tx.customerOrder.create({
        data: {
          organizationId: request.auth.organizationId,
          orderNumber,
          quotationId: quote.id,
          customerId: quote.customerId,
          warehouseId: quote.warehouseId,
          currency: quote.currency,
          status: 'CONFIRMED',
          subtotal: quote.subtotal,
          discountAmount: quote.discountAmount,
          taxAmount: quote.taxAmount,
          totalAmount: quote.totalAmount,
          notes: quote.notes,
          createdById: request.auth.userId,
          items: {
            create: quote.items.map((i) => ({
              productId: i.productId,
              variantId: i.variantId,
              orderedQty: i.quantity,
              unitPrice: i.unitPrice,
              discountPercent: i.discountPercent,
              taxPercent: i.taxPercent,
              lineTotal: i.lineTotal,
            })),
          },
        },
        include: { items: true, customer: true },
      });

      await tx.quotation.update({ where: { id: quote.id }, data: { status: 'CONVERTED' } });
      return created;
    });

    return reply.status(201).send({ success: true, data: order });
  });

  // ============================================================================
  // CUSTOMER ORDERS
  // ============================================================================
  app.get('/customer-orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const orders = await prisma.customerOrder.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { customer: { select: { id: true, name: true, phone: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: orders };
  });

  app.get('/customer-orders/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const order = await prisma.customerOrder.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        customer: true,
        items: true,
        shipments: { include: { items: true }, orderBy: { createdAt: 'desc' } },
        invoices: { orderBy: { createdAt: 'desc' } },
        returns: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!order) throw new NotFoundError('CustomerOrder');
    return { success: true, data: order };
  });

  app.post('/customer-orders', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_CREATE)] }, async (request, reply) => {
    const body = z
      .object({
        customerId: z.string().uuid().optional().nullable(),
        warehouseId: z.string().uuid(),
        channel: z.enum(['DIRECT', 'ONLINE', 'TELEGRAM', 'UZUM', 'WILDBERRIES', 'OZON']).default('DIRECT'),
        currency: z.string().default('UZS'),
        deliveryAddress: z.string().optional(),
        deliveryMethod: z.string().optional(),
        paymentTerms: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
              unitPrice: z.union([z.number().min(0), z.string()]),
              discountPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
              taxPercent: z.union([z.number().min(0), z.string()]).default(0),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const order = await prisma.$transaction(async (tx) => {
      const orderNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'CUSTOMER_ORDER', 'SO');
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
          orderedQty: String(item.quantity),
          unitPrice: String(item.unitPrice),
          discountPercent: String(item.discountPercent),
          taxPercent: String(item.taxPercent),
          lineTotal: calc.total,
        };
      });

      return tx.customerOrder.create({
        data: {
          organizationId: request.auth.organizationId,
          orderNumber,
          customerId: body.customerId ?? null,
          warehouseId: body.warehouseId,
          channel: body.channel,
          currency: body.currency,
          deliveryAddress: body.deliveryAddress,
          deliveryMethod: body.deliveryMethod,
          paymentTerms: body.paymentTerms,
          subtotal: subtotal.toFixed(4),
          discountAmount: discountAmount.toFixed(4),
          taxAmount: taxAmount.toFixed(4),
          totalAmount: totalAmount.toFixed(4),
          notes: body.notes,
          createdById: request.auth.userId,
          items: { create: lineCreates },
        },
        include: { items: true, customer: true },
      });
    });

    return reply.status(201).send({ success: true, data: order });
  });

  app.post('/customer-orders/:id/reserve', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.customerOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!order) throw new NotFoundError('CustomerOrder');
      if (!['DRAFT', 'CONFIRMED'].includes(order.status)) {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot reserve order in status ${order.status}`);
      }

      for (const item of order.items) {
        await reserveStock(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: order.warehouseId,
          productId: item.productId,
          referenceType: 'CUSTOMER_ORDER',
          referenceId: order.id,
          quantity: item.orderedQty.toString(),
        });
      }

      return tx.customerOrder.update({ where: { id: order.id }, data: { status: 'RESERVED' } });
    });

    return { success: true, data: updated };
  });

  app.post('/customer-orders/:id/cancel', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_APPROVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.customerOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!order) throw new NotFoundError('CustomerOrder');
      if (['SHIPPED', 'COMPLETED', 'PARTIALLY_SHIPPED'].includes(order.status)) {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot cancel order in status ${order.status}`);
      }

      // Release all active reservations
      const activeRes = await tx.stockReservation.findMany({
        where: { organizationId: request.auth.organizationId, referenceType: 'CUSTOMER_ORDER', referenceId: order.id, status: 'ACTIVE' },
      });
      for (const res of activeRes) {
        await tx.stockBalance.updateMany({
          where: { organizationId: request.auth.organizationId, warehouseId: res.warehouseId, productId: res.productId },
          data: { reserved: { decrement: res.quantity } },
        });
        await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED' } });
      }

      return tx.customerOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
    });
    return { success: true, data: updated };
  });

  // Full immediate shipment (backward-compatible)
  app.post('/customer-orders/:id/ship', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_SHIP)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.customerOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!order) throw new NotFoundError('CustomerOrder');
      if (!['DRAFT', 'CONFIRMED', 'RESERVED', 'PARTIALLY_SHIPPED'].includes(order.status)) {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot ship order in status ${order.status}`);
      }

      for (const item of order.items) {
        const remaining = d(item.orderedQty.toString()).minus(d(item.shippedQty.toString()));
        if (remaining.lessThanOrEqualTo(0)) continue;

        const res = await tx.stockReservation.findFirst({
          where: {
            organizationId: request.auth.organizationId,
            referenceType: 'CUSTOMER_ORDER',
            referenceId: order.id,
            productId: item.productId,
            status: 'ACTIVE',
          },
        });
        if (res) {
          await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'FULFILLED' } });
          await tx.stockBalance.updateMany({
            where: { organizationId: request.auth.organizationId, warehouseId: order.warehouseId, productId: item.productId },
            data: { reserved: { decrement: res.quantity } },
          });
        }

        const product = await tx.product.findUnique({ where: { id: item.productId }, select: { purchasePrice: true } });
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: order.warehouseId,
          productId: item.productId,
          movementType: 'ISSUE',
          quantityDelta: `-${remaining.toFixed(4)}`,
          unitCost: product?.purchasePrice.toString() ?? '0',
          referenceType: 'CUSTOMER_ORDER',
          referenceId: order.id,
          idempotencyKey: `so:${order.id}:ship:${item.id}`,
          createdById: request.auth.userId,
        });

        await tx.customerOrderItem.update({ where: { id: item.id }, data: { shippedQty: item.orderedQty } });
      }

      const invNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'SALES_INVOICE', 'INV');
      await tx.salesInvoice.create({
        data: {
          organizationId: request.auth.organizationId,
          invoiceNumber: invNumber,
          customerOrderId: order.id,
          customerId: order.customerId,
          totalAmount: order.totalAmount,
          currency: order.currency,
        },
      });
      if (order.customerId) {
        await tx.customer.update({
          where: { id: order.customerId },
          data: { debtBalance: { increment: order.totalAmount }, ordersCount: { increment: 1 } },
        });
      }

      return tx.customerOrder.update({ where: { id: order.id }, data: { status: 'SHIPPED' } });
    });

    return { success: true, data: updated };
  });

  // ============================================================================
  // SHIPMENTS (Partial & Multiple Deliveries)
  // ============================================================================
  app.get('/shipments', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const shipments = await prisma.shipment.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        customerOrder: { select: { orderNumber: true } },
        customer: { select: { name: true } },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: shipments };
  });

  app.post('/shipments', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_SHIP)] }, async (request, reply) => {
    const body = z
      .object({
        customerOrderId: z.string().uuid(),
        deliveryMethod: z.string().optional(),
        deliveryAddress: z.string().optional(),
        trackingNumber: z.string().optional(),
        idempotencyKey: z.string().default(() => crypto.randomUUID()),
        items: z
          .array(
            z.object({
              orderItemId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const shipment = await prisma.$transaction(async (tx) => {
      const order = await tx.customerOrder.findFirst({
        where: { id: body.customerOrderId, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!order) throw new NotFoundError('CustomerOrder');
      if (!['DRAFT', 'CONFIRMED', 'RESERVED', 'PARTIALLY_SHIPPED'].includes(order.status)) {
        throw new UnprocessableError('INVALID_TRANSITION', `Cannot ship order in status ${order.status}`);
      }

      const shipmentNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'SHIPMENT', 'SHP');
      const created = await tx.shipment.create({
        data: {
          organizationId: request.auth.organizationId,
          shipmentNumber,
          customerOrderId: order.id,
          customerId: order.customerId,
          warehouseId: order.warehouseId,
          status: 'SHIPPED',
          deliveryMethod: body.deliveryMethod,
          deliveryAddress: body.deliveryAddress ?? order.deliveryAddress,
          trackingNumber: body.trackingNumber,
          shippedAt: new Date(),
          createdById: request.auth.userId,
        },
      });

      for (let i = 0; i < body.items.length; i++) {
        const reqItem = body.items[i];
        const line = order.items.find((l) => l.id === reqItem.orderItemId);
        if (!line) throw new NotFoundError('CustomerOrderItem');

        const shipQty = d(reqItem.quantity);
        const remaining = d(line.orderedQty.toString()).minus(d(line.shippedQty.toString()));
        if (shipQty.greaterThan(remaining)) {
          throw new UnprocessableError('OVER_SHIPMENT', `Cannot ship ${shipQty.toFixed(4)}; remaining is ${remaining.toFixed(4)}`);
        }

        // Release proportional active reservation if present
        const res = await tx.stockReservation.findFirst({
          where: {
            organizationId: request.auth.organizationId,
            referenceType: 'CUSTOMER_ORDER',
            referenceId: order.id,
            productId: line.productId,
            status: 'ACTIVE',
          },
        });
        if (res) {
          const resQty = d(res.quantity.toString());
          const releaseQty = shipQty.greaterThan(resQty) ? resQty : shipQty;
          await tx.stockBalance.updateMany({
            where: { organizationId: request.auth.organizationId, warehouseId: order.warehouseId, productId: line.productId },
            data: { reserved: { decrement: releaseQty.toFixed(4) } },
          });
          const leftRes = resQty.minus(releaseQty);
          await tx.stockReservation.update({
            where: { id: res.id },
            data: {
              quantity: leftRes.toFixed(4),
              status: leftRes.lessThanOrEqualTo(0) ? 'FULFILLED' : 'ACTIVE',
            },
          });
        }

        const prod = await tx.product.findUnique({ where: { id: line.productId }, select: { purchasePrice: true } });
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: order.warehouseId,
          productId: line.productId,
          variantId: line.variantId,
          movementType: 'ISSUE',
          quantityDelta: `-${shipQty.toFixed(4)}`,
          unitCost: prod?.purchasePrice.toString() ?? '0',
          referenceType: 'SHIPMENT',
          referenceId: created.id,
          idempotencyKey: `shp:${body.idempotencyKey}:${i}`,
          createdById: request.auth.userId,
        });

        await tx.shipmentItem.create({
          data: {
            shipmentId: created.id,
            customerOrderItemId: line.id,
            productId: line.productId,
            variantId: line.variantId,
            quantity: shipQty.toFixed(4),
          },
        });

        await tx.customerOrderItem.update({
          where: { id: line.id },
          data: { shippedQty: d(line.shippedQty.toString()).plus(shipQty).toFixed(4) },
        });
      }

      const refreshed = await tx.customerOrderItem.findMany({ where: { customerOrderId: order.id } });
      const allShipped = refreshed.every((l) => d(l.shippedQty.toString()).greaterThanOrEqualTo(d(l.orderedQty.toString())));
      await tx.customerOrder.update({
        where: { id: order.id },
        data: { status: allShipped ? 'SHIPPED' : 'PARTIALLY_SHIPPED' },
      });

      return tx.shipment.findUnique({ where: { id: created.id }, include: { items: true } });
    });

    return reply.status(201).send({ success: true, data: shipment });
  });

  // ============================================================================
  // CUSTOMER INVOICES
  // ============================================================================
  app.get('/sales-invoices', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const invoices = await prisma.salesInvoice.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { customer: { select: { id: true, name: true } }, customerOrder: { select: { orderNumber: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: invoices };
  });

  app.post('/sales-invoices', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_INVOICE)] }, async (request, reply) => {
    const body = z
      .object({
        customerOrderId: z.string().uuid().optional().nullable(),
        shipmentId: z.string().uuid().optional().nullable(),
        customerId: z.string().uuid().optional().nullable(),
        totalAmount: z.union([z.number().positive(), z.string()]),
        dueDate: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(request.body);

    const invoice = await prisma.$transaction(async (tx) => {
      const invoiceNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'SALES_INVOICE', 'INV');
      const created = await tx.salesInvoice.create({
        data: {
          organizationId: request.auth.organizationId,
          invoiceNumber,
          customerOrderId: body.customerOrderId ?? null,
          shipmentId: body.shipmentId ?? null,
          customerId: body.customerId ?? null,
          totalAmount: d(body.totalAmount).toFixed(4),
          dueDate: body.dueDate ? new Date(body.dueDate) : null,
          notes: body.notes,
        },
        include: { customer: { select: { name: true } } },
      });

      if (body.customerId) {
        await tx.customer.update({
          where: { id: body.customerId },
          data: { debtBalance: { increment: d(body.totalAmount).toFixed(4) }, ordersCount: { increment: 1 } },
        });
      }

      return created;
    });

    return reply.status(201).send({ success: true, data: invoice });
  });

  // ============================================================================
  // CUSTOMER PAYMENTS (Integrates directly with Phase 1 Financial Ledger)
  // ============================================================================
  app.get('/customer-payments', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_PAYMENT)] }, async (request) => {
    const payments = await prisma.customerPayment.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { customer: { select: { id: true, name: true } }, allocations: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: payments };
  });

  app.post('/customer-payments', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_PAYMENT)] }, async (request, reply) => {
    const body = z
      .object({
        customerId: z.string().uuid(),
        accountId: z.string().uuid(),
        method: z.enum(['CASH', 'BANK', 'CARD', 'QR']).default('CASH'),
        amount: z.union([z.number().positive(), z.string()]),
        notes: z.string().optional(),
        idempotencyKey: z.string().default(() => crypto.randomUUID()),
        allocations: z
          .array(
            z.object({
              salesInvoiceId: z.string().uuid(),
              allocatedAmount: z.union([z.number().positive(), z.string()]),
            })
          )
          .default([]),
      })
      .parse(request.body);

    const payment = await prisma.$transaction(async (tx) => {
      const existing = await tx.customerPayment.findUnique({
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
      let allocSum = d(0);
      for (const a of body.allocations) allocSum = allocSum.plus(a.allocatedAmount);
      if (allocSum.greaterThan(amt)) {
        throw new UnprocessableError('OVER_PAYMENT', 'Allocated amount exceeds payment amount');
      }

      const paymentNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'CUSTOMER_PAYMENT', 'CPAY');

      await tx.financialAccount.update({
        where: { id: account.id },
        data: { balance: d(account.balance.toString()).plus(amt).toFixed(4) },
      });

      const finTx = await tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: account.id,
          type: 'INCOME',
          amount: amt.toFixed(4),
          currency: account.currency,
          baseAmount: amt.toFixed(4),
          description: `Customer payment ${paymentNumber}`,
          referenceType: 'CUSTOMER_PAYMENT',
          idempotencyKey: `fin:${body.idempotencyKey}`,
          createdById: request.auth.userId,
        },
      });

      const created = await tx.customerPayment.create({
        data: {
          organizationId: request.auth.organizationId,
          paymentNumber,
          customerId: body.customerId,
          accountId: account.id,
          financialTxId: finTx.id,
          method: body.method,
          amount: amt.toFixed(4),
          currency: account.currency,
          notes: body.notes,
          idempotencyKey: body.idempotencyKey,
          createdById: request.auth.userId,
          allocations: {
            create: body.allocations.map((a) => ({
              salesInvoiceId: a.salesInvoiceId,
              allocatedAmount: d(a.allocatedAmount).toFixed(4),
            })),
          },
        },
        include: { allocations: true },
      });

      for (const a of body.allocations) {
        const inv = await tx.salesInvoice.findFirst({
          where: { id: a.salesInvoiceId, organizationId: request.auth.organizationId },
        });
        if (!inv) throw new NotFoundError('SalesInvoice');
        const newPaid = d(inv.paidAmount.toString()).plus(a.allocatedAmount);
        if (newPaid.greaterThan(d(inv.totalAmount.toString()))) {
          throw new UnprocessableError('OVER_PAYMENT', `Allocation exceeds invoice ${inv.invoiceNumber} total`);
        }
        await tx.salesInvoice.update({
          where: { id: inv.id },
          data: {
            paidAmount: newPaid.toFixed(4),
            status: newPaid.greaterThanOrEqualTo(d(inv.totalAmount.toString())) ? 'PAID' : 'PARTIALLY_PAID',
          },
        });
      }

      await tx.customer.update({
        where: { id: body.customerId },
        data: {
          debtBalance: { decrement: amt.toFixed(4) },
          totalSpent: { increment: amt.toFixed(4) },
        },
      });

      return created;
    });

    return reply.status(201).send({ success: true, data: payment });
  });

  // ============================================================================
  // SALES RETURNS
  // ============================================================================
  app.get('/customer-returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_READ)] }, async (request) => {
    const returns = await prisma.customerReturn.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { customer: { select: { id: true, name: true } }, items: true },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: returns };
  });

  app.post('/customer-returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_RETURN)] }, async (request, reply) => {
    const body = z
      .object({
        customerId: z.string().uuid().optional().nullable(),
        customerOrderId: z.string().uuid().optional().nullable(),
        warehouseId: z.string().uuid(),
        disposition: z.enum(['RESTOCK', 'WRITE_OFF']).default('RESTOCK'),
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
      if (body.customerOrderId) {
        const order = await tx.customerOrder.findFirst({
          where: { id: body.customerOrderId, organizationId: request.auth.organizationId },
          include: { items: true },
        });
        if (!order) throw new NotFoundError('CustomerOrder');
        for (const item of body.items) {
          const line = order.items.find((l) => l.productId === item.productId);
          if (!line || d(item.quantity).greaterThan(d(line.shippedQty.toString()))) {
            throw new UnprocessableError('OVER_RETURN', 'Return quantity exceeds shipped quantity on order');
          }
        }
      }

      const returnNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'CUSTOMER_RETURN', 'CRN');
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

      return tx.customerReturn.create({
        data: {
          organizationId: request.auth.organizationId,
          returnNumber,
          customerId: body.customerId ?? null,
          customerOrderId: body.customerOrderId ?? null,
          warehouseId: body.warehouseId,
          disposition: body.disposition,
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

  app.post('/customer-returns/:id/complete', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_RETURN)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const completed = await prisma.$transaction(async (tx) => {
      const ret = await tx.customerReturn.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true },
      });
      if (!ret) throw new NotFoundError('CustomerReturn');
      if (ret.status === 'COMPLETED' || ret.status === 'CANCELLED') {
        throw new UnprocessableError('INVALID_TRANSITION', `Return is already ${ret.status}`);
      }

      if (ret.disposition === 'RESTOCK') {
        for (let i = 0; i < ret.items.length; i++) {
          const item = ret.items[i];
          const prod = await tx.product.findUnique({ where: { id: item.productId }, select: { purchasePrice: true } });
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: ret.warehouseId,
            productId: item.productId,
            movementType: 'RETURN_IN',
            quantityDelta: item.quantity.toString(),
            unitCost: prod?.purchasePrice.toString() ?? '0',
            referenceType: 'CUSTOMER_RETURN',
            referenceId: ret.id,
            idempotencyKey: `crn:${ret.id}:${i}`,
            createdById: request.auth.userId,
          });
        }
      }

      if (ret.customerId) {
        await tx.customer.update({
          where: { id: ret.customerId },
          data: { debtBalance: { decrement: ret.totalAmount } },
        });
      }

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'CustomerReturn',
          entityId: ret.id,
          action: 'COMPLETE',
          afterJson: { disposition: ret.disposition, totalAmount: ret.totalAmount.toString() },
        },
        tx
      );

      return tx.customerReturn.update({ where: { id: ret.id }, data: { status: 'COMPLETED' } });
    });

    return { success: true, data: completed };
  });

  // ============================================================================
  // SALES REPORTS
  // ============================================================================
  app.get('/sales/reports', { preHandler: [authenticate, requirePermission(PERMISSIONS.SALES_REPORTS)] }, async (request) => {
    const orgId = request.auth.organizationId;
    const [invAgg, orderCount, overdueCount, retAgg] = await Promise.all([
      prisma.salesInvoice.aggregate({
        where: { organizationId: orgId, status: { not: 'VOIDED' } },
        _sum: { totalAmount: true, paidAmount: true },
        _count: true,
      }),
      prisma.customerOrder.count({ where: { organizationId: orgId, status: { not: 'CANCELLED' } } }),
      prisma.salesInvoice.count({
        where: {
          organizationId: orgId,
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          dueDate: { lt: new Date() },
        },
      }),
      prisma.customerReturn.aggregate({
        where: { organizationId: orgId, status: 'COMPLETED' },
        _sum: { totalAmount: true },
      }),
    ]);

    const totalRevenue = d(invAgg._sum.totalAmount?.toString() ?? '0');
    const totalPaid = d(invAgg._sum.paidAmount?.toString() ?? '0');
    const returnsTotal = d(retAgg._sum.totalAmount?.toString() ?? '0');
    const netRevenue = totalRevenue.minus(returnsTotal);
    const outstandingReceivables = totalRevenue.minus(totalPaid);
    const aov = orderCount > 0 ? totalRevenue.div(orderCount) : d(0);

    return {
      success: true,
      data: {
        totalRevenue: netRevenue.toFixed(2),
        ordersCount: orderCount,
        invoicesCount: invAgg._count,
        averageOrderValue: aov.toFixed(2),
        outstandingReceivables: outstandingReceivables.toFixed(2),
        overdueInvoicesCount: overdueCount,
        returnsTotal: returnsTotal.toFixed(2),
      },
    };
  });
}
