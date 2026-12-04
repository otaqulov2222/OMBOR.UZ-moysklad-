import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { d } from '@ombor/shared';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 6 CRM, 360°, Pipeline, RFM, Loyalty & Security Integration Tests', () => {
  const appPromise = buildApp();
  const suffix = Date.now().toString(36);
  let token = '';
  let orgId = '';
  let otherToken = '';
  let cashierToken = '';
  let branchUserToken = '';
  let warehouseId = '';
  let branchId = '';
  let secondBranchId = '';
  let registerId = '';
  let shiftId = '';
  let productId = '';

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase6 CRM Org ${suffix}`,
        fullName: 'CRM Owner',
        email: `p6-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    token = reg.json().data.accessToken;
    orgId = reg.json().data.organization.id;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase6 Foreign Org ${suffix}`,
        fullName: 'Foreign Owner',
        email: `p6-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    otherToken = reg2.json().data.accessToken;

    const [whs, branches, regs] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/warehouses', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/branches', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/pos/registers', headers: { authorization: `Bearer ${token}` } }),
    ]);
    warehouseId = whs.json().data[0].id;
    branchId = branches.json().data[0].id;
    registerId = regs.json().data[0].id;

    // Create a second branch for branch-scope tests
    const br2 = await app.inject({
      method: 'POST',
      url: '/api/v1/branches',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Second Branch', code: `BR2-${suffix}` },
    });
    secondBranchId = br2.json().data.id;

    // Create a Cashier user & Salesperson restricted to secondBranchId
    const [cashierRole, salesRole] = await Promise.all([
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Cashier' } }),
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Salesperson' } }),
    ]);

    const pwdHash = await bcrypt.hash('Password123!', 10);
    const cashierUser = await prisma.user.create({
      data: { email: `p6-cashier-${suffix}@ombor.uz`, passwordHash: pwdHash, fullName: 'P6 Cashier' },
    });
    await prisma.employee.create({
      data: {
        organizationId: orgId,
        userId: cashierUser.id,
        roleId: cashierRole.id,
        branchId,
      },
    });
    const cLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: cashierUser.email, password: 'Password123!' },
    });
    cashierToken = cLogin.json().data.accessToken;

    const brUser = await prisma.user.create({
      data: { email: `p6-branch-${suffix}@ombor.uz`, passwordHash: pwdHash, fullName: 'Branch Rep' },
    });
    await prisma.employee.create({
      data: {
        organizationId: orgId,
        userId: brUser.id,
        roleId: salesRole.id,
        branchId: secondBranchId,
      },
    });
    const bLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: brUser.email, password: 'Password123!' },
    });
    branchUserToken = bLogin.json().data.accessToken;

    // Create product and stock 50 units
    const prod = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'CRM Coffee',
        sku: `COF-${suffix}`,
        purchasePrice: '10000',
        salePrice: '20000',
        minSalePrice: '15000',
        trackInventory: true,
      },
    });
    productId = prod.json().data.id;

    const rcpt = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId, items: [{ productId, quantity: 50, unitCost: 10000 }] },
    });
    expect(rcpt.statusCode).toBe(201);

    // Open POS shift on default register
    const sh = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${token}` },
      payload: { registerId, openingCash: 100000 },
    });
    shiftId = sh.json().data.id;

    // Enable Loyalty Program (10% earn, 1 point = 1 UZS, 100% max redeem)
    await app.inject({
      method: 'PUT',
      url: '/api/v1/crm/loyalty/settings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        isEnabled: true,
        name: 'Gold Bonus',
        earnPercent: 10,
        redeemRate: 1,
        maxRedeemPercent: 100,
        minPurchaseAmount: 10000,
      },
    });
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('normalizes phoneE164, rejects duplicates (409), supports Customer 360° and atomic merge', async () => {
    const app = await appPromise;

    const c1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Akmal Karimov',
        phone: '90 123 45 67',
        inn: `301${suffix.slice(-6)}`,
        groupName: 'VIP',
        tags: ['retail', 'vip'],
      },
    });
    expect(c1Res.statusCode).toBe(201);
    const c1 = c1Res.json().data;
    expect(c1.phoneE164).toBe('+998901234567');
    expect(c1.normalizedPhone).toBe('+998901234567');

    // Duplicate phone with different spacing triggers 409 DUPLICATE_CUSTOMER
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Akmal Duplicate', phone: '+998 (90) 123-45-67' },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error.code).toBe('DUPLICATE_CUSTOMER');

    // Create second separate customer cleanly to test merge conservation
    const c2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Akmal Office', phone: '+998917776655', branchId },
    });
    expect(c2Res.statusCode).toBe(201);
    const c2 = c2Res.json().data;

    // Make POS sale on c1 (100,000 UZS -> earns 10,000 points) and POS sale on c2 (40,000 UZS -> earns 4,000 points)
    const sale1 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        customerId: c1.id,
        idempotencyKey: crypto.randomUUID(),
        items: [{ productId, quantity: 5 }],
        payments: [{ method: 'CASH', amount: 100000 }],
      },
    });
    expect(sale1.statusCode).toBe(201);

    const sale2 = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        customerId: c2.id,
        idempotencyKey: crypto.randomUUID(),
        items: [{ productId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: 40000 }],
      },
    });
    expect(sale2.statusCode).toBe(201);

    // Log interaction & contact on c2
    await app.inject({
      method: 'POST',
      url: '/api/v1/crm/interactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { customerId: c2.id, channel: 'CALL', summary: 'Follow-up call' },
    });

    // Merge c2 into c1
    const mergeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/merge',
      headers: { authorization: `Bearer ${token}` },
      payload: { sourceId: c2.id, targetId: c1.id },
    });
    expect(mergeRes.statusCode).toBe(200);
    const merged = mergeRes.json().data;
    expect(Number(merged.totalSpent)).toBe(140000);
    expect(merged.ordersCount).toBe(2);
    expect(Number(merged.loyaltyPoints)).toBe(14000);

    // Source customer must be archived with zeroed rolled-up counters
    const c2After = await prisma.customer.findUniqueOrThrow({ where: { id: c2.id } });
    expect(c2After.isArchived).toBe(true);
    expect(Number(c2After.loyaltyPoints)).toBe(0);

    // Customer 360 reflects combined metrics + timeline
    const res360 = await app.inject({
      method: 'GET',
      url: `/api/v1/customers/${c1.id}/360`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res360.statusCode).toBe(200);
    const body360 = res360.json().data;
    expect(Number(body360.metrics.totalPurchases)).toBe(140000);
    expect(Number(body360.metrics.loyaltyPoints)).toBe(14000);
    expect(body360.timeline.some((t: { kind: string }) => t.kind === 'INTERACTION_CALL')).toBe(true);
  });

  it('prevents concurrent duplicate Lead conversion (409) and computes decimal weighted pipeline forecast', async () => {
    const app = await appPromise;

    const leadRes = await app.inject({
      method: 'POST',
      url: '/api/v1/crm/leads',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Dilshod Lead',
        companyName: 'Dilshod LLC',
        phone: '+998935554433',
        source: 'Telegram',
        estimatedValue: '1000000',
      },
    });
    expect(leadRes.statusCode).toBe(201);
    const leadId = leadRes.json().data.id;

    // 2 concurrent convert requests
    const [convA, convB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/crm/leads/${leadId}/convert`,
        headers: { authorization: `Bearer ${token}` },
        payload: { createOpportunity: true, opportunityTitle: 'Dilshod Contract', expectedValue: 1000000 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/crm/leads/${leadId}/convert`,
        headers: { authorization: `Bearer ${token}` },
        payload: { createOpportunity: true, opportunityTitle: 'Dilshod Contract', expectedValue: 1000000 },
      }),
    ]);

    const codes = [convA.statusCode, convB.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const winner = convA.statusCode === 201 ? convA.json().data : convB.json().data;
    const oppId = winner.opportunity.id;

    // Moving to LOST without lostReason fails with 422
    const badLost = await app.inject({
      method: 'PATCH',
      url: `/api/v1/crm/opportunities/${oppId}/stage`,
      headers: { authorization: `Bearer ${token}` },
      payload: { stage: 'LOST' },
    });
    expect(badLost.statusCode).toBe(422);

    // Move stage to NEGOTIATION (75%) and verify weighted forecast = 750,000.00
    const moveRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/crm/opportunities/${oppId}/stage`,
      headers: { authorization: `Bearer ${token}` },
      payload: { stage: 'NEGOTIATION' },
    });
    expect(moveRes.statusCode).toBe(200);
    expect(moveRes.json().data.probability).toBe(75);

    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/crm/pipeline/summary',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(d(summaryRes.json().data.weightedForecast).greaterThanOrEqualTo(750000)).toBe(true);
  });

  it('prevents negative loyalty balance under 5 parallel LOYALTY checkouts & reverses proportionally on return/void', async () => {
    const app = await appPromise;

    const cRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Loyalty Racer', phone: '+998908887766' },
    });
    const custId = cRes.json().data.id;

    // Manual adjust +20,000 bonus points
    const adj = await app.inject({
      method: 'POST',
      url: `/api/v1/crm/customers/${custId}/loyalty/adjust`,
      headers: { authorization: `Bearer ${token}` },
      payload: { pointsDelta: 20000, notes: 'Welcome bonus' },
    });
    expect(adj.statusCode).toBe(201);

    // 5 parallel POS checkouts each attempting to pay 20,000 UZS via LOYALTY
    const race = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/pos/sales',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            registerId,
            shiftId,
            customerId: custId,
            idempotencyKey: crypto.randomUUID(),
            items: [{ productId, quantity: 1 }],
            payments: [{ method: 'LOYALTY', amount: 20000 }],
          },
        })
      )
    );

    const okCount = race.filter((r) => r.statusCode === 201).length;
    const conflictCount = race.filter((r) => r.statusCode === 409).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(4);

    // Verify customer balance is strictly 0 (not negative!) and ledger sum == 0
    const custAfterRace = await prisma.customer.findUniqueOrThrow({ where: { id: custId } });
    expect(Number(custAfterRace.loyaltyPoints)).toBe(0);

    // Test EARN -> partial return clawback: 2 units = 40,000 cash -> earns 4,000 pts -> return 1 unit (20,000) -> claws back 2,000 pts
    const earnSaleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        customerId: custId,
        idempotencyKey: crypto.randomUUID(),
        items: [{ productId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: 40000 }],
      },
    });
    expect(earnSaleRes.statusCode).toBe(201);
    const earnSaleId = earnSaleRes.json().data.id;

    let custMid = await prisma.customer.findUniqueOrThrow({ where: { id: custId } });
    expect(Number(custMid.loyaltyPoints)).toBe(4000);

    const partRet = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/returns',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        saleId: earnSaleId,
        reason: '1 damaged',
        disposition: 'RESTOCK',
        refundMethod: 'CASH',
        items: [{ productId, quantity: 1 }],
      },
    });
    expect(partRet.statusCode).toBe(201);

    custMid = await prisma.customer.findUniqueOrThrow({ where: { id: custId } });
    expect(Number(custMid.loyaltyPoints)).toBe(2000);

    // Ledger sum invariant matches Customer.loyaltyPoints
    const txAgg = await prisma.loyaltyTransaction.aggregate({
      where: { organizationId: orgId, customerId: custId },
      _sum: { points: true },
    });
    expect(d(txAgg._sum.points?.toString() ?? '0').toFixed(4)).toBe(
      d(custMid.loyaltyPoints.toString()).toFixed(4)
    );

    // Recalculate RFM and check snapshot
    const rfmRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers/recalculate-rfm',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(rfmRes.statusCode).toBe(200);
    const custRfm = await prisma.customer.findUniqueOrThrow({ where: { id: custId } });
    expect(custRfm.rfmSegment).toBeTruthy();
  });

  it('enforces cross-tenant isolation (404), RBAC permissions (403), branch scope (403), and mass assignment rejection', async () => {
    const app = await appPromise;

    const cRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Isolated Customer', phone: '+998901010101', branchId },
    });
    const custId = cRes.json().data.id;

    // Cross-tenant IDOR -> 404
    const foreignGet = await app.inject({
      method: 'GET',
      url: `/api/v1/customers/${custId}/360`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(foreignGet.statusCode).toBe(404);

    // RBAC bypass attempts by Cashier -> 403
    const cashierLoyaltySettings = await app.inject({
      method: 'PUT',
      url: '/api/v1/crm/loyalty/settings',
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { isEnabled: false },
    });
    expect(cashierLoyaltySettings.statusCode).toBe(403);

    const cashierAdjust = await app.inject({
      method: 'POST',
      url: `/api/v1/crm/customers/${custId}/loyalty/adjust`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { pointsDelta: 5000, notes: 'Bypass' },
    });
    expect(cashierAdjust.statusCode).toBe(403);

    const cashierExport = await app.inject({
      method: 'GET',
      url: '/api/v1/customers/export',
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(cashierExport.statusCode).toBe(403);

    // Branch isolation: user in secondBranchId cannot open customer in main branchId -> 403
    const crossBranch = await app.inject({
      method: 'GET',
      url: `/api/v1/customers/${custId}/360`,
      headers: { authorization: `Bearer ${branchUserToken}` },
    });
    expect(crossBranch.statusCode).toBe(403);

    // Mass assignment strict rejection (PATCH /customers/:id rejects unknown loyaltyPoints / totalSpent fields)
    const massAssign = await app.inject({
      method: 'PATCH',
      url: `/api/v1/customers/${custId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { loyaltyPoints: 999999 },
    });
    expect(massAssign.statusCode).toBe(400);
  });
});
