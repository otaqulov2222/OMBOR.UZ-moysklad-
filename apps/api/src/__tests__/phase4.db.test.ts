import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 4 Sales Management & Revenue Operations Integration Tests', () => {
  const appPromise = buildApp();
  let token = '';
  let otherToken = '';
  let warehouseId = '';
  let productId = '';
  let customerId = '';
  let accountId = '';
  const suffix = Date.now().toString(36);

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase4 Org ${suffix}`,
        fullName: 'Phase4 Owner',
        email: `p4-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    token = reg.json().data.accessToken;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase4 Other ${suffix}`,
        fullName: 'Other Owner',
        email: `p4-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    otherToken = reg2.json().data.accessToken;

    const whs = await app.inject({
      method: 'GET',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${token}` },
    });
    warehouseId = whs.json().data[0].id;

    const prod = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'POS Terminal Pro',
        sku: `POS-${suffix}`,
        purchasePrice: '100000',
        salePrice: '150000',
      },
    });
    productId = prod.json().data.id;

    // Receive 20 units into stock
    await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId,
        items: [{ productId, quantity: 20, unitCost: 100000 }],
      },
    });

    const accs = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${token}` },
    });
    accountId = accs.json().data[0].id;
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('creates customer, enforces tenant isolation, and releases reservation on order cancel', async () => {
    const app = await appPromise;
    const cust = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: `Anvar Retail ${suffix}`, type: 'COMPANY', inn: '987654321' },
    });
    expect(cust.statusCode).toBe(201);
    customerId = cust.json().data.id;

    const cross = await app.inject({
      method: 'GET',
      url: `/api/v1/customers/${customerId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(cross.statusCode).toBe(404);

    // Order + reserve + cancel releases reservation
    const ord = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-orders',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        warehouseId,
        items: [{ productId, quantity: 5, unitPrice: 150000 }],
      },
    });
    const ordId = ord.json().data.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/customer-orders/${ordId}/reserve`,
      headers: { authorization: `Bearer ${token}` },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/customer-orders/${ordId}/cancel`,
      headers: { authorization: `Bearer ${token}` },
    });

    const bal = await app.inject({
      method: 'GET',
      url: `/api/v1/stock/balances?warehouseId=${warehouseId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(bal.json().data[0].reserved)).toBe(0);
    expect(Number(bal.json().data[0].available)).toBe(20);
  });

  it('executes full Quotation -> Order -> Reserve -> Partial/Full Shipment -> Invoice -> Partial/Full Payment -> Return -> Reports', async () => {
    const app = await appPromise;

    // 1. Quotation -> Accept -> Convert to Order (10 units @ 150,000 = 1,500,000)
    const qt = await app.inject({
      method: 'POST',
      url: '/api/v1/quotations',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        warehouseId,
        items: [{ productId, quantity: 10, unitPrice: 150000 }],
      },
    });
    expect(qt.statusCode).toBe(201);
    const qtId = qt.json().data.id;

    await app.inject({ method: 'POST', url: `/api/v1/quotations/${qtId}/accept`, headers: { authorization: `Bearer ${token}` } });
    const conv = await app.inject({ method: 'POST', url: `/api/v1/quotations/${qtId}/convert-to-order`, headers: { authorization: `Bearer ${token}` } });
    expect(conv.statusCode).toBe(201);
    const orderId = conv.json().data.id;
    const orderItemId = conv.json().data.items[0].id;

    // 2. Reserve
    const res = await app.inject({ method: 'POST', url: `/api/v1/customer-orders/${orderId}/reserve`, headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('RESERVED');

    // 3. Partial Shipment (4 units)
    const shp1 = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      headers: { authorization: `Bearer ${token}` },
      payload: { customerOrderId: orderId, items: [{ orderItemId, quantity: 4 }] },
    });
    expect(shp1.statusCode).toBe(201);

    // Over-shipment (7 > 6 remaining) rejected
    const shpOver = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      headers: { authorization: `Bearer ${token}` },
      payload: { customerOrderId: orderId, items: [{ orderItemId, quantity: 7 }] },
    });
    expect(shpOver.statusCode).toBe(422);
    expect(shpOver.json().error.code).toBe('OVER_SHIPMENT');

    // Remaining 6 units -> SHIPPED
    const shp2 = await app.inject({
      method: 'POST',
      url: '/api/v1/shipments',
      headers: { authorization: `Bearer ${token}` },
      payload: { customerOrderId: orderId, items: [{ orderItemId, quantity: 6 }] },
    });
    expect(shp2.statusCode).toBe(201);

    // 4. Create Invoice (1,500,000) & Partial Payment (600,000) + Idempotency + Remaining (900,000)
    const inv = await app.inject({
      method: 'POST',
      url: '/api/v1/sales-invoices',
      headers: { authorization: `Bearer ${token}` },
      payload: { customerId, customerOrderId: orderId, totalAmount: '1500000' },
    });
    expect(inv.statusCode).toBe(201);
    const invId = inv.json().data.id;

    const payIdem = `cpay-${suffix}`;
    const p1 = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        accountId,
        method: 'CASH',
        amount: '600000',
        idempotencyKey: payIdem,
        allocations: [{ salesInvoiceId: invId, allocatedAmount: '600000' }],
      },
    });
    expect(p1.statusCode).toBe(201);

    // Duplicate idempotency key returns same payment
    const pDup = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        accountId,
        method: 'CASH',
        amount: '600000',
        idempotencyKey: payIdem,
      },
    });
    expect(pDup.json().data.id).toBe(p1.json().data.id);

    // Remaining 900,000 -> Invoice PAID
    const p2 = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        accountId,
        method: 'BANK',
        amount: '900000',
        allocations: [{ salesInvoiceId: invId, allocatedAmount: '900000' }],
      },
    });
    expect(p2.statusCode).toBe(201);

    // 5. Partial Customer Return (2 units @ 150,000 = 300,000, RESTOCK)
    const retOver = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        customerOrderId: orderId,
        warehouseId,
        reason: 'Over-return check',
        items: [{ productId, quantity: 11, unitPrice: '150000' }],
      },
    });
    expect(retOver.statusCode).toBe(422);

    const ret = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId,
        customerOrderId: orderId,
        warehouseId,
        disposition: 'RESTOCK',
        reason: 'Customer returned 2 units',
        items: [{ productId, quantity: 2, unitPrice: '150000' }],
      },
    });
    expect(ret.statusCode).toBe(201);

    const retComp = await app.inject({
      method: 'POST',
      url: `/api/v1/customer-returns/${ret.json().data.id}/complete`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(retComp.statusCode).toBe(200);

    // Stock should be 20 - 10 + 2 = 12, and ledger reconciles
    const rec = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reconcile',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rec.json().data.discrepancyCount).toBe(0);

    const bal = await app.inject({
      method: 'GET',
      url: `/api/v1/stock/balances?warehouseId=${warehouseId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(bal.json().data[0].onHand)).toBe(12);

    // Sales report: 1,500,000 - 300,000 = 1,200,000 net revenue
    const rep = await app.inject({
      method: 'GET',
      url: '/api/v1/sales/reports',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rep.statusCode).toBe(200);
    expect(Number(rep.json().data.totalRevenue)).toBe(1200000);
  });
});
