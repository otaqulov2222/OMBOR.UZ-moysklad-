import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@ombor/shared';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Inventory Count Complete UX, Security & Concurrency Integration Tests', () => {
  const appPromise = buildApp();
  const sfx = Date.now().toString(36);

  let ownerToken = '';
  let orgId = '';
  let wh1Id = '';
  let wh2Id = '';
  let prodStockedId = '';
  let prodZeroId = '';
  let prodExtraId = '';

  let counterToken = '';
  let branch1CounterToken = '';
  let tenantBToken = '';

  beforeAll(async () => {
    const app = await appPromise;

    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `IC Org ${sfx}`,
        fullName: 'IC Owner',
        email: `ic-owner-${sfx}@ombor.uz`,
        password: 'Password123!',
        locale: 'uz',
      },
    });
    expect(reg.statusCode).toBe(201);
    ownerToken = reg.json().data.accessToken;
    orgId = reg.json().data.organization.id;

    // Tenant B for cross-tenant isolation
    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `IC Other ${sfx}`,
        fullName: 'Other Owner',
        email: `ic-other-${sfx}@ombor.uz`,
        password: 'Password123!',
      },
    });
    expect(regB.statusCode).toBe(201);
    tenantBToken = regB.json().data.accessToken;

    const whs = await app.inject({
      method: 'GET',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    wh1Id = whs.json().data[0].id;

    // Create Branch 1 and Branch 2 + Warehouse 2 in Branch 2
    const brs = await app.inject({
      method: 'GET',
      url: '/api/v1/branches',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const br1Id = brs.json().data[0].id;

    const br2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/branches',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Ikkinchi filial', code: `BR2-${sfx}` },
    });
    const br2Id = br2Res.json().data.id;

    const wh2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Filial 2 Ombori', code: `WH2-${sfx}`, branchId: br2Id },
    });
    expect(wh2Res.statusCode).toBe(201);
    wh2Id = wh2Res.json().data.id;

    // Create Products: Stocked (10), Zero-stock, and Extra unlisted
    const p1 = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Kola IC',
        nameUz: 'Kola IC',
        nameRu: 'Кола IC',
        sku: `IC-P1-${sfx}`,
        barcode: `4780001${sfx.slice(-4)}`,
        purchasePrice: '5000',
        salePrice: '8000',
      },
    });
    prodStockedId = p1.json().data.id;

    const p2 = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Fanta Zero', sku: `IC-P2-${sfx}`, purchasePrice: '5000', salePrice: '8000' },
    });
    prodZeroId = p2.json().data.id;

    const p3 = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Extra Sprite', sku: `IC-P3-${sfx}`, purchasePrice: '5000', salePrice: '8000' },
    });
    prodExtraId = p3.json().data.id;

    // Receive 10 units of prodStockedId in WH1
    const rec = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        warehouseId: wh1Id,
        items: [{ productId: prodStockedId, quantity: 10, unitCost: 5000 }],
      },
    });
    expect(rec.statusCode).toBe(201);

    // Create Role with WAREHOUSE_READ + WAREHOUSE_COUNT (no WAREHOUSE_COUNT_APPROVE)
    const counterRoleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/roles',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: `CounterRole-${sfx}`,
        permissionCodes: [PERMISSIONS.WAREHOUSE_READ, PERMISSIONS.WAREHOUSE_COUNT],
      },
    });
    expect(counterRoleRes.statusCode).toBe(201);
    const counterRoleId = counterRoleRes.json().data.id;

    // Org-wide Counter employee
    const emp1 = await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        email: `counter-${sfx}@ombor.uz`,
        fullName: 'Org Counter',
        password: 'Password123!',
        roleId: counterRoleId,
      },
    });
    expect(emp1.statusCode).toBe(201);

    const log1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: `counter-${sfx}@ombor.uz`, password: 'Password123!' },
    });
    counterToken = log1.json().data.accessToken;

    // Branch-1 restricted Counter employee
    const emp2 = await app.inject({
      method: 'POST',
      url: '/api/v1/employees',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        email: `br1-counter-${sfx}@ombor.uz`,
        fullName: 'Branch 1 Counter',
        password: 'Password123!',
        roleId: counterRoleId,
        branchId: br1Id,
      },
    });
    expect(emp2.statusCode).toBe(201);

    const log2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: `br1-counter-${sfx}@ombor.uz`, password: 'Password123!' },
    });
    branch1CounterToken = log2.json().data.accessToken;
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('supports create, detail enrichment, partial draft save/continue, unlisted item add, blind masking, and decimal variance approval', async () => {
    const app = await appPromise;

    // 1. Create blind count with only WH1 balances initially (1 item: prodStockedId)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/inventory-counts',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { warehouseId: wh1Id, isBlind: true, notes: 'Morning blind audit' },
    });
    expect(createRes.statusCode).toBe(201);
    const countId = createRes.json().data.id;
    expect(createRes.json().data.status).toBe('IN_PROGRESS');
    expect(createRes.json().data.items.length).toBe(1);
    expect(createRes.json().data.items[0].product.sku).toBe(`IC-P1-${sfx}`);

    // 2. Blind mode masks systemQty & varianceQty for counter without WAREHOUSE_COUNT_APPROVE
    const counterDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/inventory-counts/${countId}`,
      headers: { authorization: `Bearer ${counterToken}` },
    });
    expect(counterDetail.statusCode).toBe(200);
    expect(counterDetail.json().data.isBlindMasked).toBe(true);
    expect(counterDetail.json().data.items[0].systemQty).toBeNull();

    // 3. Approver (owner) sees systemQty even during blind count
    const ownerDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/inventory-counts/${countId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerDetail.statusCode).toBe(200);
    expect(ownerDetail.json().data.isBlindMasked).toBe(false);
    expect(Number(ownerDetail.json().data.items[0].systemQty)).toBe(10);

    // 4. Add unlisted product (prodExtraId) dynamically
    const addRes = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${countId}/items`,
      headers: { authorization: `Bearer ${counterToken}` },
      payload: { productId: prodExtraId },
    });
    expect(addRes.statusCode).toBe(201);
    expect(addRes.json().data.items.length).toBe(2);

    const stockedItem = addRes.json().data.items.find((i: { productId: string }) => i.productId === prodStockedId);
    const extraItem = addRes.json().data.items.find((i: { productId: string }) => i.productId === prodExtraId);

    // 5. Reject negative or non-numeric countedQty
    const badNeg = await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${countId}/lines`,
      headers: { authorization: `Bearer ${counterToken}` },
      payload: { lines: [{ itemId: stockedItem.id, countedQty: '-2' }] },
    });
    expect(badNeg.statusCode).toBe(400);

    const badStr = await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${countId}/lines`,
      headers: { authorization: `Bearer ${counterToken}` },
      payload: { lines: [{ itemId: stockedItem.id, countedQty: 'abc' }] },
    });
    expect(badStr.statusCode).toBe(400);

    // 6. Save draft (submitForApproval: false) -> status stays IN_PROGRESS and stock untouched!
    const draftSave = await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${countId}/lines`,
      headers: { authorization: `Bearer ${counterToken}` },
      payload: {
        lines: [{ itemId: stockedItem.id, countedQty: '8.5', notes: '1.5 damaged' }],
        submitForApproval: false,
      },
    });
    expect(draftSave.statusCode).toBe(200);
    expect(draftSave.json().data.status).toBe('IN_PROGRESS');

    const balMid = await prisma.stockBalance.findFirstOrThrow({
      where: { organizationId: orgId, warehouseId: wh1Id, productId: prodStockedId },
    });
    expect(Number(balMid.onHand)).toBe(10);

    // 7. Continue counting & submit for approval (counter cannot approve -> 403)
    const submitSave = await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${countId}/lines`,
      headers: { authorization: `Bearer ${counterToken}` },
      payload: {
        lines: [{ itemId: extraItem.id, countedQty: '3', notes: 'Found on top shelf' }],
        submitForApproval: true,
      },
    });
    expect(submitSave.statusCode).toBe(200);
    expect(submitSave.json().data.status).toBe('PENDING_APPROVAL');

    const unauthAppr = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${countId}/approve`,
      headers: { authorization: `Bearer ${counterToken}` },
    });
    expect(unauthAppr.statusCode).toBe(403);

    // 8. Concurrent double-approve race -> strictly [200, 409] and exact stock adjustments (10 -> 8.5, 0 -> 3)
    const [a1, a2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/inventory-counts/${countId}/approve`,
        headers: { authorization: `Bearer ${ownerToken}` },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/inventory-counts/${countId}/approve`,
        headers: { authorization: `Bearer ${ownerToken}` },
      }),
    ]);
    expect([a1.statusCode, a2.statusCode].sort()).toEqual([200, 409]);

    const bal1After = await prisma.stockBalance.findFirstOrThrow({
      where: { organizationId: orgId, warehouseId: wh1Id, productId: prodStockedId },
    });
    const balExtraAfter = await prisma.stockBalance.findFirstOrThrow({
      where: { organizationId: orgId, warehouseId: wh1Id, productId: prodExtraId },
    });
    expect(Number(bal1After.onHand)).toBe(8.5);
    expect(Number(balExtraAfter.onHand)).toBe(3);

    // Editing approved count is blocked
    const editAfter = await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${countId}/lines`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { lines: [{ itemId: stockedItem.id, countedQty: '99' }] },
    });
    expect(editAfter.statusCode).toBe(422);

    // Stock ledger reconciles cleanly
    const recCheck = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reconcile',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(recCheck.json().data.discrepancyCount).toBe(0);
  });

  it('enforces empty-count guard, cancel safety, branch isolation, and cross-tenant isolation', async () => {
    const app = await appPromise;

    // 1. Create count on WH1 with includeAllProducts: true -> includes zero-stock prodZeroId
    const cRes = await app.inject({
      method: 'POST',
      url: '/api/v1/inventory-counts',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { warehouseId: wh1Id, includeAllProducts: true },
    });
    expect(cRes.statusCode).toBe(201);
    const countId = cRes.json().data.id;
    expect(cRes.json().data.items.some((i: { productId: string }) => i.productId === prodZeroId)).toBe(true);

    // 2. Empty approval (no lines counted) -> 422 NOTHING_COUNTED
    const emptyAppr = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${countId}/approve`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(emptyAppr.statusCode).toBe(422);
    expect(emptyAppr.json().error.code).toBe('NOTHING_COUNTED');

    // 3. Cancel count -> cannot be approved afterward (422 COUNT_CANCELLED)
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${countId}/cancel`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().data.status).toBe('CANCELLED');

    const apprCancelled = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${countId}/approve`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(apprCancelled.statusCode).toBe(422);
    expect(apprCancelled.json().error.code).toBe('COUNT_CANCELLED');

    // 4. Cross-tenant isolation (Tenant B -> 404)
    const crossGet = await app.inject({
      method: 'GET',
      url: `/api/v1/inventory-counts/${countId}`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    expect(crossGet.statusCode).toBe(404);

    // 5. Branch isolation: Branch 1 counter cannot create/access counts for Branch 2 warehouse (403)
    const br2CountAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/inventory-counts',
      headers: { authorization: `Bearer ${branch1CounterToken}` },
      payload: { warehouseId: wh2Id },
    });
    expect(br2CountAttempt.statusCode).toBe(403);

    const ownerWh2Count = await app.inject({
      method: 'POST',
      url: '/api/v1/inventory-counts',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { warehouseId: wh2Id, includeAllProducts: true },
    });
    expect(ownerWh2Count.statusCode).toBe(201);
    const wh2CountId = ownerWh2Count.json().data.id;

    const br1ReadWh2 = await app.inject({
      method: 'GET',
      url: `/api/v1/inventory-counts/${wh2CountId}`,
      headers: { authorization: `Bearer ${branch1CounterToken}` },
    });
    expect(br1ReadWh2.statusCode).toBe(403);
  });
});
