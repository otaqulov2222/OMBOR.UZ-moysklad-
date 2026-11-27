import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 3 Procurement & Supplier Integration Tests', () => {
  const appPromise = buildApp();
  let token = '';
  let otherToken = '';
  let warehouseId = '';
  let productId = '';
  let supplierId = '';
  let accountId = '';
  const suffix = Date.now().toString(36);

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase3 Org ${suffix}`,
        fullName: 'Phase3 Owner',
        email: `p3-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    token = reg.json().data.accessToken;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase3 Other ${suffix}`,
        fullName: 'Other Owner',
        email: `p3-other-${suffix}@ombor.uz`,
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
        name: 'Thermal Paper 80mm',
        sku: `PAP-${suffix}`,
        purchasePrice: '12000',
        salePrice: '18000',
      },
    });
    productId = prod.json().data.id;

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

  it('creates supplier, contract, price list (without overwriting product salePrice), and enforces tenant isolation', async () => {
    const app = await appPromise;
    const sup = await app.inject({
      method: 'POST',
      url: '/api/v1/suppliers',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: `Tashkent Supply ${suffix}`,
        nameUz: `Toshkent Ta'minot ${suffix}`,
        nameRu: `Ташкент Снаб ${suffix}`,
        inn: '123456789',
        paymentTerms: 'NET30',
      },
    });
    expect(sup.statusCode).toBe(201);
    supplierId = sup.json().data.id;

    // Tenant isolation
    const cross = await app.inject({
      method: 'GET',
      url: `/api/v1/suppliers/${supplierId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(cross.statusCode).toBe(404);

    // Contract & Price list
    const contract = await app.inject({
      method: 'POST',
      url: `/api/v1/suppliers/${supplierId}/contracts`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        contractNumber: `CNT-${suffix}`,
        title: 'Annual Supply Agreement',
        startDate: new Date().toISOString(),
      },
    });
    expect(contract.statusCode).toBe(201);

    const spl = await app.inject({
      method: 'POST',
      url: `/api/v1/suppliers/${supplierId}/price-lists`,
      headers: { authorization: `Bearer ${token}` },
      payload: { productId, purchasePrice: '11000', minQty: 10 },
    });
    expect(spl.statusCode).toBe(201);

    // Product salePrice must remain 18000
    const prodCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/products/${productId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(prodCheck.json().data.salePrice)).toBe(18000);
  });

  it('executes Purchase Request -> Approval -> Convert to PO -> Partial & Full Receipt -> Over-receipt guard -> Stock Reconciliation', async () => {
    const app = await appPromise;

    const pr = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-requests',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId,
        priority: 'HIGH',
        items: [{ productId, quantity: 10 }],
      },
    });
    expect(pr.statusCode).toBe(201);
    const prId = pr.json().data.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-requests/${prId}/submit`,
      headers: { authorization: `Bearer ${token}` },
    });

    const prApp = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-requests/${prId}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(prApp.statusCode).toBe(200);
    expect(prApp.json().data.status).toBe('APPROVED');

    const conv = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-requests/${prId}/convert-to-po`,
      headers: { authorization: `Bearer ${token}` },
      payload: { supplierId },
    });
    expect(conv.statusCode).toBe(201);
    const poId = conv.json().data.id;
    const itemId = conv.json().data.items[0].id;

    // Approve & Send PO
    await app.inject({ method: 'POST', url: `/api/v1/purchase-orders/${poId}/approve`, headers: { authorization: `Bearer ${token}` } });
    await app.inject({ method: 'POST', url: `/api/v1/purchase-orders/${poId}/send`, headers: { authorization: `Bearer ${token}` } });

    // Partial Receipt (4 of 10) with idempotency key
    const idem = `recv-p3-${suffix}`;
    const r1 = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/receive`,
      headers: { authorization: `Bearer ${token}` },
      payload: { idempotencyKey: idem, items: [{ itemId, receiveQty: 4 }] },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().data.status).toBe('PARTIALLY_RECEIVED');

    // Duplicate delivery with same idempotencyKey must NOT double-receive
    const rDup = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/receive`,
      headers: { authorization: `Bearer ${token}` },
      payload: { idempotencyKey: idem, items: [{ itemId, receiveQty: 4 }] },
    });
    expect(rDup.statusCode).toBe(200);

    // Over-receipt (7 > 6 remaining) must fail with 422 OVER_RECEIPT
    const rOver = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/receive`,
      headers: { authorization: `Bearer ${token}` },
      payload: { items: [{ itemId, receiveQty: 7 }] },
    });
    expect(rOver.statusCode).toBe(422);
    expect(rOver.json().error.code).toBe('OVER_RECEIPT');

    // Remaining 6 -> FULLY_RECEIVED
    const r2 = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-orders/${poId}/receive`,
      headers: { authorization: `Bearer ${token}` },
      payload: { items: [{ itemId, receiveQty: 6 }] },
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().data.status).toBe('FULLY_RECEIVED');

    // Reconcile stock ledger
    const rec = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reconcile',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rec.json().data.discrepancyCount).toBe(0);
  });

  it('validates Supplier Invoice duplicate check, Supplier Payment allocation with Financial Ledger, and Purchase Return', async () => {
    const app = await appPromise;

    const inv = await app.inject({
      method: 'POST',
      url: '/api/v1/supplier-invoices',
      headers: { authorization: `Bearer ${token}` },
      payload: { invoiceNumber: `SINV-${suffix}`, supplierId, totalAmount: '120000' },
    });
    expect(inv.statusCode).toBe(201);
    const invId = inv.json().data.id;

    // Duplicate invoice number for same supplier rejected
    const dupInv = await app.inject({
      method: 'POST',
      url: '/api/v1/supplier-invoices',
      headers: { authorization: `Bearer ${token}` },
      payload: { invoiceNumber: `SINV-${suffix}`, supplierId, totalAmount: '120000' },
    });
    expect(dupInv.statusCode).toBe(409);
    expect(dupInv.json().error.code).toBe('DUPLICATE_INVOICE');

    // Approve invoice (supplier balance becomes 120000)
    await app.inject({
      method: 'POST',
      url: `/api/v1/supplier-invoices/${invId}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });

    // Supplier payment (partial 50000) with idempotency
    const payIdem = `pay-p3-${suffix}`;
    const pay = await app.inject({
      method: 'POST',
      url: '/api/v1/supplier-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        supplierId,
        accountId,
        amount: '50000',
        idempotencyKey: payIdem,
        allocations: [{ supplierInvoiceId: invId, allocatedAmount: '50000' }],
      },
    });
    expect(pay.statusCode).toBe(201);

    // Purchase Return (2 units @ 12000 = 24000)
    const ret = await app.inject({
      method: 'POST',
      url: '/api/v1/purchase-returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        supplierId,
        warehouseId,
        reason: 'Damaged packaging',
        items: [{ productId, quantity: 2, unitPrice: '12000' }],
      },
    });
    expect(ret.statusCode).toBe(201);
    const retComp = await app.inject({
      method: 'POST',
      url: `/api/v1/purchase-returns/${ret.json().data.id}/complete`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(retComp.statusCode).toBe(200);
    expect(retComp.json().data.status).toBe('COMPLETED');

    // Supplier balance = 120000 - 50000 - 24000 = 46000
    const supCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/suppliers/${supplierId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(supCheck.json().data.balance)).toBe(46000);

    // Procurement reports
    const rep = await app.inject({
      method: 'GET',
      url: '/api/v1/procurement/reports',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rep.statusCode).toBe(200);
    expect(Number(rep.json().data.totalPayable)).toBe(46000);
  });
});
