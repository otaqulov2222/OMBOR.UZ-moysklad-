import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 5 POS, Cash Management & Offline Sync Integration Tests', () => {
  const appPromise = buildApp();
  let token = '';
  let otherToken = '';
  let warehouseId = '';
  let branchId = '';
  let registerId = '';
  let cashAccountId = '';
  let cardAccountId = '';
  let productId = '';
  const suffix = Date.now().toString(36);
  const barcode = `47800${Date.now().toString().slice(-8)}`;

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase5 POS Org ${suffix}`,
        fullName: 'POS Owner',
        email: `p5-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    token = reg.json().data.accessToken;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase5 Other ${suffix}`,
        fullName: 'Other Owner',
        email: `p5-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    otherToken = reg2.json().data.accessToken;

    const [whs, branches, regs, accs] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/warehouses', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/branches', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/pos/registers', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/accounts', headers: { authorization: `Bearer ${token}` } }),
    ]);

    warehouseId = whs.json().data[0].id;
    branchId = branches.json().data[0].id;
    registerId = regs.json().data[0].id;
    cashAccountId = accs.json().data[0].id;

    // Create a card/bank financial account and link it to register
    const cardAcc = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Terminal Card Account', type: 'BANK', currency: 'UZS' },
    });
    cardAccountId = cardAcc.json().data.id;

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/pos/registers/${registerId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { cardAccountId, receiptHeader: 'OMBOR POS', receiptFooter: 'Rahmat!' },
    });

    // Create product with barcode and receive 15 units
    const prod = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Pos Beverage',
        sku: `BEV-${suffix}`,
        barcode,
        purchasePrice: '6000',
        salePrice: '10000',
      },
    });
    productId = prod.json().data.id;

    await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId, items: [{ productId, quantity: 15, unitCost: 6000 }] },
    });
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('supports register lookup, shift lifecycle, cash-in/out guards, and tenant isolation', async () => {
    const app = await appPromise;

    // Barcode lookup finds the product with available=15.00
    const lookup = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/lookup?q=${barcode}&warehouseId=${warehouseId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(lookup.statusCode).toBe(200);
    expect(lookup.json().data).toHaveLength(1);
    expect(Number(lookup.json().data[0].available)).toBe(15);

    // Create a second register
    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/registers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Kassa #2', code: 'POS-02', branchId, warehouseId, cashAccountId },
    });
    expect(reg2.statusCode).toBe(201);

    // Open shift on main register with 100,000 opening cash
    const open = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${token}` },
      payload: { registerId, openingCash: 100000 },
    });
    expect(open.statusCode).toBe(201);
    const shiftId = open.json().data.id;
    expect(open.json().data.shiftNumber).toMatch(/^SHF-/);

    // Second open shift on same register is rejected
    const dupOpen = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${token}` },
      payload: { registerId, openingCash: 0 },
    });
    expect(dupOpen.statusCode).toBe(409);

    // Cash-in 50,000
    const cashIn = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/cash-in`,
      headers: { authorization: `Bearer ${token}` },
      payload: { amount: 50000, reason: 'Change float addition' },
    });
    expect(cashIn.statusCode).toBe(201);

    // Cash-out exceeding drawer cash (expected = 150,000) is rejected
    const overOut = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/cash-out`,
      headers: { authorization: `Bearer ${token}` },
      payload: { amount: 200000, reason: 'Too much' },
    });
    expect(overOut.statusCode).toBe(409);

    // Cash-out 20,000 succeeds -> expected = 130,000
    const cashOut = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/cash-out`,
      headers: { authorization: `Bearer ${token}` },
      payload: { amount: 20000, reason: 'Courier payout' },
    });
    expect(cashOut.statusCode).toBe(201);

    // Cross-tenant isolation check on X-report
    const cross = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/shifts/${shiftId}/x-report`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(cross.statusCode).toBe(404);
  });

  it('processes split-payment sales, idempotency, oversell guard, voids, partial returns, offline sync, and Z-report', async () => {
    const app = await appPromise;

    const regs = await app.inject({
      method: 'GET',
      url: '/api/v1/pos/registers',
      headers: { authorization: `Bearer ${token}` },
    });
    const shiftId = regs.json().data[0].shifts[0].id;

    // 1. Split payment sale: 5 units * 10,000 with 10% discount = 45,000
    // Paid: 30,000 CASH (customer gives 35,000 -> 5,000 change) + 15,000 CLICK
    // Wait: 35,000 CASH + 15,000 CLICK = 50,000 paid -> 5,000 change -> net CASH = 30,000, net CLICK = 15,000
    const idemKey = crypto.randomUUID();
    const sale1 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        idempotencyKey: idemKey,
        items: [{ productId, quantity: 5, unitPrice: 10000, discountPercent: 10 }],
        payments: [
          { method: 'CASH', amount: 35000 },
          { method: 'CLICK', amount: 15000, reference: 'CLK-101' },
        ],
      },
    });
    expect(sale1.statusCode).toBe(201);
    const s1 = sale1.json().data;
    expect(Number(s1.totalAmount)).toBe(45000);
    expect(Number(s1.changeAmount)).toBe(5000);

    // Idempotency retry returns exact same receipt
    const retry1 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        idempotencyKey: idemKey,
        items: [{ productId, quantity: 5, unitPrice: 10000, discountPercent: 10 }],
        payments: [
          { method: 'CASH', amount: 35000 },
          { method: 'CLICK', amount: 15000 },
        ],
      },
    });
    expect(retry1.json().data.id).toBe(s1.id);

    // Stock should now be 10 (15 - 5)
    const balAfterSale1 = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/lookup?q=${barcode}&warehouseId=${warehouseId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(balAfterSale1.json().data[0].available)).toBe(10);

    // 2. Oversell prevention: selling 15 units when 10 available fails
    const oversell = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        items: [{ productId, quantity: 15, unitPrice: 10000 }],
        payments: [{ method: 'CASH', amount: 150000 }],
      },
    });
    expect(oversell.statusCode).toBe(409);

    // 3. Create sale2 (2 units = 20,000 CARD) and void it
    const sale2 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        items: [{ productId, quantity: 2, unitPrice: 10000 }],
        payments: [{ method: 'CARD', amount: 20000 }],
      },
    });
    expect(sale2.statusCode).toBe(201);
    const s2Id = sale2.json().data.id;

    const voidRes = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${s2Id}/void`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Customer changed mind' },
    });
    expect(voidRes.statusCode).toBe(200);
    expect(voidRes.json().data.status).toBe('VOIDED');

    // Double void prevented
    const dupVoid = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${s2Id}/void`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Twice' },
    });
    expect(dupVoid.statusCode).toBe(422);

    // 4. Partial return of 2 units from sale1 (effective unit = 9,000 -> refund 18,000 CASH)
    const ret = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        saleId: s1.id,
        shiftId,
        reason: 'Wrong flavor',
        disposition: 'RESTOCK',
        refundMethod: 'CASH',
        items: [{ productId, quantity: 2 }],
      },
    });
    expect(ret.statusCode).toBe(201);
    expect(Number(ret.json().data.totalAmount)).toBe(18000);

    // Over-return (> remaining 3) rejected
    const overRet = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        saleId: s1.id,
        shiftId,
        reason: 'Too many',
        disposition: 'RESTOCK',
        refundMethod: 'CASH',
        items: [{ productId, quantity: 4 }],
      },
    });
    expect(overRet.statusCode).toBe(422);

    // 5. Offline batch sync (1 unit = 10,000 CASH) + duplicate idempotency check
    const offlineKey = crypto.randomUUID();
    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/offline/sync',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        sales: [
          {
            registerId,
            shiftId,
            idempotencyKey: offlineKey,
            isOffline: true,
            offlineCreatedAt: new Date().toISOString(),
            items: [{ productId, quantity: 1, unitPrice: 10000 }],
            payments: [{ method: 'CASH', amount: 10000 }],
          },
        ],
      },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().data.syncedCount).toBe(1);

    // Stock: 15 - 5(sale1) - 2(sale2) + 2(void sale2) + 2(return sale1) - 1(offline) = 11
    const balFinal = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/lookup?q=${barcode}&warehouseId=${warehouseId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Number(balFinal.json().data[0].available)).toBe(11);

    // 6. X-Report verification before closing
    // Expected Cash = 100,000 (open) + 30,000 (sale1 cash) + 10,000 (offline cash) + 50,000 (cash-in) - 20,000 (cash-out) - 18,000 (cash return) = 152,000
    const xRep = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/shifts/${shiftId}/x-report`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(xRep.statusCode).toBe(200);
    expect(Number(xRep.json().data.expectedCash)).toBe(152000);
    expect(Number(xRep.json().data.paymentBreakdown.CLICK)).toBe(15000);
    expect(Number(xRep.json().data.grossSales)).toBe(55000);
    expect(Number(xRep.json().data.totalReturns)).toBe(18000);
    expect(Number(xRep.json().data.netSales)).toBe(37000);

    // 7. Close shift with 150,000 counted cash -> discrepancy = -2,000
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/close`,
      headers: { authorization: `Bearer ${token}` },
      payload: { closingCash: 150000, discrepancyReason: 'Small rounding shortage' },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().data.status).toBe('CLOSED');
    expect(Number(closeRes.json().data.expectedCash)).toBe(152000);
    expect(Number(closeRes.json().data.discrepancy)).toBe(-2000);

    // Z-Report endpoint returns finalized shift report
    const zRep = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/shifts/${shiftId}/z-report`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(zRep.statusCode).toBe(200);
    expect(zRep.json().data.reportType).toBe('Z_REPORT');
  });
});
