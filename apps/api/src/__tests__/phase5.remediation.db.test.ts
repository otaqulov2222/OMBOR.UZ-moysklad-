import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 5 Remediation Security, Concurrency & Financial Integrity Regression Tests', () => {
  const appPromise = buildApp();
  let ownerToken = '';
  let otherToken = '';
  let cashier1Token = '';
  let cashier2Token = '';
  let orgId = '';
  let br1 = '';
  let br2 = '';
  let wh1 = '';
  let wh2 = '';
  let reg1 = '';
  let reg2 = '';
  let cashAccId = '';
  let prodId = '';
  const sfx = Date.now().toString(36);

  beforeAll(async () => {
    const app = await appPromise;

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Rem Org ${sfx}`,
        fullName: 'Rem Owner',
        email: `rem-owner-${sfx}@ombor.uz`,
        password: 'Password123!',
      },
    });
    ownerToken = r1.json().data.accessToken;
    orgId = r1.json().data.organization.id;

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Rem Other ${sfx}`,
        fullName: 'Other Owner',
        email: `rem-other-${sfx}@ombor.uz`,
        password: 'Password123!',
      },
    });
    otherToken = r2.json().data.accessToken;

    const [whs, brs, regs, accs] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/warehouses', headers: { authorization: `Bearer ${ownerToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/branches', headers: { authorization: `Bearer ${ownerToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/pos/registers', headers: { authorization: `Bearer ${ownerToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/accounts', headers: { authorization: `Bearer ${ownerToken}` } }),
    ]);

    wh1 = whs.json().data[0].id;
    br1 = brs.json().data[0].id;
    reg1 = regs.json().data[0].id;
    cashAccId = accs.json().data[0].id;

    // Second branch, warehouse, register
    br2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/branches',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { name: 'Branch 2', code: `B2-${sfx}` },
      })
    ).json().data.id;

    wh2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/warehouses',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { name: 'WH 2', code: `W2-${sfx}`, branchId: br2 },
      })
    ).json().data.id;

    reg2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/pos/registers',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { name: 'Reg 2', branchId: br2, warehouseId: wh2, cashAccountId: cashAccId },
      })
    ).json().data.id;

    // Restricted cashier role (no discount, no price_override, no offline_sync, no x_report, no cash_io)
    const strictRole = await app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: `StrictCashier-${sfx}`,
        permissionCodes: ['pos:operate', 'pos:shift_manage', 'catalog:read'],
      },
    });
    const roleId = strictRole.json().data.id;

    await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        email: `rem-c1-${sfx}@ombor.uz`,
        fullName: 'Cashier 1',
        password: 'Password123!',
        roleId,
        branchId: br1,
      },
    });
    cashier1Token = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: `rem-c1-${sfx}@ombor.uz`, password: 'Password123!' },
      })
    ).json().data.accessToken;

    await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        email: `rem-c2-${sfx}@ombor.uz`,
        fullName: 'Cashier 2',
        password: 'Password123!',
        roleId,
        branchId: br1,
      },
    });
    cashier2Token = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: `rem-c2-${sfx}@ombor.uz`, password: 'Password123!' },
      })
    ).json().data.accessToken;

    // Create product (salePrice=100,000, minSalePrice=80,000) & receive 200 units
    prodId = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/products',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          name: 'Hardened Product',
          sku: `HRD-${sfx}`,
          purchasePrice: '60000',
          salePrice: '100000',
          minSalePrice: '80000',
        },
      })
    ).json().data.id;

    await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { warehouseId: wh1, items: [{ productId: prodId, quantity: 200, unitCost: 60000 }] },
    });
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('enforces order-discount proportional return cap (ADV-19) and analytics net revenue (ADV-43)', async () => {
    const app = await appPromise;
    const shRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { registerId: reg1, openingCash: 100000 },
    });
    const shiftId = shRes.json().data.id;

    // Buy 2 units at 100k with 50% order discount -> total paid = 100,000
    const saleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId,
        orderDiscountPercent: 50,
        items: [{ productId: prodId, quantity: 2, unitPrice: 100000 }],
        payments: [{ method: 'CASH', amount: 100000 }],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = saleRes.json().data;
    expect(Number(sale.totalAmount)).toBe(100000);
    expect(Number(sale.items[0].lineTotal)).toBe(100000);

    // Partial return 1 unit -> must refund 50,000 (NOT 100,000!)
    const ret1 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/returns',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        saleId: sale.id,
        shiftId,
        reason: 'Partial 1 of 2',
        items: [{ productId: prodId, quantity: 1 }],
      },
    });
    expect(ret1.statusCode).toBe(201);
    expect(Number(ret1.json().data.totalAmount)).toBe(50000);

    // Dashboard analytics retains remaining 50,000 from PARTIALLY_RETURNED sale
    const dash = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/dashboard',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(dash.statusCode).toBe(200);
    expect(Number(dash.json().data.kpis.totalRevenue)).toBe(50000);

    await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/close`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { closingCash: 150000 },
    });
  });

  it('prevents concurrent partial returns (ADV-16), void+return deadlocks (ADV-17), and concurrent cash-out TOCTOU (ADV-34)', async () => {
    const app = await appPromise;
    const shiftId = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/pos/shifts/open',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { registerId: reg1, openingCash: 100000 },
      })
    ).json().data.id;

    // Cash-out TOCTOU: two concurrent 100,000 withdrawals from 100,000 drawer -> only 1 succeeds
    const [co1, co2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/pos/shifts/${shiftId}/cash-out`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { amount: 100000, reason: 'Conc 1' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/pos/shifts/${shiftId}/cash-out`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { amount: 100000, reason: 'Conc 2' },
      }),
    ]);
    expect([co1.statusCode, co2.statusCode].sort()).toEqual([201, 409]);

    // Concurrent partial returns race -> only 1 succeeds
    const s1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/pos/sales',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          registerId: reg1,
          shiftId,
          items: [{ productId: prodId, quantity: 2, unitPrice: 100000 }],
          payments: [{ method: 'CASH', amount: 200000 }],
        },
      })
    ).json().data;

    const [rt1, rt2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/returns',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { saleId: s1.id, shiftId, reason: 'Race 1', items: [{ productId: prodId, quantity: 2 }] },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/returns',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { saleId: s1.id, shiftId, reason: 'Race 2', items: [{ productId: prodId, quantity: 2 }] },
      }),
    ]);
    expect([rt1.statusCode, rt2.statusCode].sort()).toEqual([201, 422]);
    expect(await prisma.posReturn.count({ where: { saleId: s1.id } })).toBe(1);

    // Concurrent void + return -> zero 500 deadlocks; clean mutual exclusion
    const s2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/pos/sales',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          registerId: reg1,
          shiftId,
          items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
          payments: [{ method: 'CASH', amount: 100000 }],
        },
      })
    ).json().data;

    const [vRes, rRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/pos/sales/${s2.id}/void`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { reason: 'Conc void' },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/returns',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { saleId: s2.id, shiftId, reason: 'Conc ret', items: [{ productId: prodId, quantity: 1 }] },
      }),
    ]);
    expect(vRes.statusCode).not.toBe(500);
    expect(rRes.statusCode).not.toBe(500);
    const vrOk = (vRes.statusCode === 200 ? 1 : 0) + (rRes.statusCode === 201 ? 1 : 0);
    expect(vrOk).toBe(1);

    await app.inject({
      method: 'POST',
      url: `/api/v1/pos/shifts/${shiftId}/close`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { closingCash: 0 },
    });
  });

  it('guarantees 20 concurrent sales exact PosShift counters (ADV-03), single open shift (ADV-32), and close+sale safety (ADV-33)', async () => {
    const app = await appPromise;

    // Concurrent shift open -> only 1 succeeds
    const [o1, o2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/shifts/open',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { registerId: reg1, openingCash: 0 },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/shifts/open',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { registerId: reg1, openingCash: 0 },
      }),
    ]);
    expect([o1.statusCode, o2.statusCode].sort()).toEqual([201, 409]);
    const shiftId = o1.statusCode === 201 ? o1.json().data.id : o2.json().data.id;

    // 20 concurrent sales -> PosShift.cashSales equals exactly 2,000,000
    const sales = await Promise.all(
      Array.from({ length: 20 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/pos/sales',
          headers: { authorization: `Bearer ${ownerToken}` },
          payload: {
            registerId: reg1,
            shiftId,
            items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
            payments: [{ method: 'CASH', amount: 100000 }],
          },
        })
      )
    );
    expect(sales.every((s) => s.statusCode === 201)).toBe(true);

    const shiftRow = await prisma.posShift.findUniqueOrThrow({ where: { id: shiftId } });
    expect(Number(shiftRow.cashSales)).toBe(2000000);
    expect(Number(shiftRow.totalSales)).toBe(2000000);

    // Concurrent close + sale: either sale commits before close (reflected in Z-report) or rejected 422
    const [closeR, lateSale] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/pos/shifts/${shiftId}/close`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: { closingCash: 2000000 },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/pos/sales',
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          registerId: reg1,
          shiftId,
          items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
          payments: [{ method: 'CASH', amount: 100000 }],
        },
      }),
    ]);
    const finalized = await prisma.posShift.findUniqueOrThrow({ where: { id: shiftId } });
    const actualCount = await prisma.posSale.count({ where: { shiftId } });
    expect(closeR.statusCode).toBe(200);
    if (lateSale.statusCode === 201) {
      expect(actualCount).toBe(21);
      expect(Number(finalized.expectedCash)).toBe(2100000);
    } else {
      expect(lateSale.statusCode).toBe(422);
      expect(actualCount).toBe(20);
      expect(Number(finalized.expectedCash)).toBe(2000000);
    }

    // Offline sync onto CLOSED shift does NOT mutate finalized Z-report (ADV-31)
    const offClosed = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/offline/sync',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        sales: [
          {
            registerId: reg1,
            shiftId,
            items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
            payments: [{ method: 'CASH', amount: 100000 }],
          },
        ],
      },
    });
    expect(offClosed.json().data.failedCount).toBe(1);
    const unchanged = await prisma.posShift.findUniqueOrThrow({ where: { id: shiftId } });
    expect(Number(unchanged.totalSales)).toBe(Number(finalized.totalSales));
  });

  it('enforces RBAC, branch/cashier isolation, strict validation, card overpayment, and concurrent offline sync', async () => {
    const app = await appPromise;

    // Strict validation rejects negative strings, zero strings, non-numeric strings (ADV-10, 11, 18, 24, 41)
    const sh1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/pos/shifts/open',
        headers: { authorization: `Bearer ${cashier1Token}` },
        payload: { registerId: reg1, openingCash: 0 },
      })
    ).json().data.id;

    const badPayStr = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
        payments: [{ method: 'CASH', amount: 150000 }, { method: 'CARD', amount: '-50000' }],
      },
    });
    expect(badPayStr.statusCode).toBe(400);

    const nanQty = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 'abc', unitPrice: 100000 }],
        payments: [{ method: 'CASH', amount: 100000 }],
      },
    });
    expect(nanQty.statusCode).toBe(400);

    // Card overpayment rejected (ADV-13)
    const cardOver = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
        payments: [{ method: 'CARD', amount: 120000 }],
      },
    });
    expect(cardOver.statusCode).toBe(422);

    // Price override without pos:price_override blocked (ADV-23) & below minSalePrice blocked
    const c1PriceOverride = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${cashier1Token}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 90000 }],
        payments: [{ method: 'CASH', amount: 90000 }],
      },
    });
    expect(c1PriceOverride.statusCode).toBe(403);

    const ownerBelowMin = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 50000 }],
        payments: [{ method: 'CASH', amount: 50000 }],
      },
    });
    expect(ownerBelowMin.statusCode).toBe(422);

    // Authorized price override >= minSalePrice creates AuditLog entry
    const ownerOverrideOk = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 85000 }],
        payments: [{ method: 'CASH', amount: 85000 }],
      },
    });
    expect(ownerOverrideOk.statusCode).toBe(201);
    const overrideAudit = await prisma.auditLog.findFirst({
      where: { organizationId: orgId, entityId: ownerOverrideOk.json().data.id, action: 'PRICE_OVERRIDE' },
    });
    expect(overrideAudit).toBeTruthy();

    // Branch isolation: Branch 1 cashier cannot open shift on Branch 2 register (ADV-28)
    const crossBranch = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${cashier1Token}` },
      payload: { registerId: reg2, openingCash: 0 },
    });
    expect(crossBranch.statusCode).toBe(403);

    // Cashier isolation: Cashier 2 cannot ring sale into Cashier 1's open shift (ADV-29)
    const crossCashier = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${cashier2Token}` },
      payload: {
        registerId: reg1,
        shiftId: sh1,
        items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
        payments: [{ method: 'CASH', amount: 100000 }],
      },
    });
    expect(crossCashier.statusCode).toBe(403);

    // Shift detail RBAC (ADV-36) and offline sync RBAC (ADV-25)
    const detailBypass = await app.inject({
      method: 'GET',
      url: `/api/v1/pos/shifts/${sh1}`,
      headers: { authorization: `Bearer ${cashier1Token}` },
    });
    expect(detailBypass.statusCode).toBe(403);

    const offlineBypass = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/offline/sync',
      headers: { authorization: `Bearer ${cashier1Token}` },
      payload: {
        sales: [
          {
            registerId: reg1,
            shiftId: sh1,
            items: [{ productId: prodId, quantity: 1, unitPrice: 100000, discountPercent: 10 }],
            payments: [{ method: 'CASH', amount: 90000 }],
          },
        ],
      },
    });
    expect(offlineBypass.statusCode).toBe(403);

    // Cross-tenant cashAccountId rejected on register create (ADV-27)
    const otherAcc = (
      await app.inject({ method: 'GET', url: '/api/v1/finance/accounts', headers: { authorization: `Bearer ${otherToken}` } })
    ).json().data[0].id;
    const crossAccReg = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/registers',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Bad Reg', branchId: br1, warehouseId: wh1, cashAccountId: otherAcc },
    });
    expect(crossAccReg.statusCode).toBe(404);

    // Concurrent offline sync preserves SYNCED status (ADV-06)
    const ik = crypto.randomUUID();
    const batch = {
      sales: [
        {
          registerId: reg1,
          shiftId: sh1,
          idempotencyKey: ik,
          items: [{ productId: prodId, quantity: 1, unitPrice: 100000 }],
          payments: [{ method: 'CASH', amount: 100000 }],
        },
      ],
    };
    const [b1, b2] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/pos/offline/sync', headers: { authorization: `Bearer ${ownerToken}` }, payload: batch }),
      app.inject({ method: 'POST', url: '/api/v1/pos/offline/sync', headers: { authorization: `Bearer ${ownerToken}` }, payload: batch }),
    ]);
    expect(b1.json().data.syncedCount).toBe(1);
    expect(b2.json().data.syncedCount).toBe(1);
    const qEntry = await prisma.posOfflineQueue.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: ik } },
    });
    expect(qEntry?.status).toBe('SYNCED');
  });
});
