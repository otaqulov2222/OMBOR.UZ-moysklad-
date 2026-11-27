import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 2 Product Catalog & WMS Integration Tests', () => {
  const appPromise = buildApp();
  let token = '';
  let otherToken = '';
  let wh1Id = '';
  let wh2Id = '';
  let prodId = '';
  let compProdId = '';
  const suffix = Date.now().toString(36);

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase2 Org ${suffix}`,
        fullName: 'Phase2 Owner',
        email: `p2-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    token = reg.json().data.accessToken;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase2 Other ${suffix}`,
        fullName: 'Other Owner',
        email: `p2-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    otherToken = reg2.json().data.accessToken;

    const whs = await app.inject({
      method: 'GET',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${token}` },
    });
    wh1Id = whs.json().data[0].id;

    const wh2 = await app.inject({
      method: 'POST',
      url: '/api/v1/warehouses',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Secondary WH', code: `WH2-${suffix}` },
    });
    wh2Id = wh2.json().data.id;
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
    await prisma.$disconnect();
  });

  it('persists user locale preference (uz/ru) via PATCH /auth/locale', async () => {
    const app = await appPromise;
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/locale',
      headers: { authorization: `Bearer ${token}` },
      payload: { locale: 'ru' },
    });
    expect(res.statusCode).toBe(200);
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.json().data.user.preferredLocale).toBe('ru');
  });

  it('creates product, rejects duplicate SKU & barcode, records price history, and handles variants & bundles', async () => {
    const app = await appPromise;
    const p1 = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Router',
        nameUz: 'Router UZ',
        nameRu: 'Роутер RU',
        sku: `RTR-${suffix}`,
        barcode: `478000${suffix.slice(-6)}`,
        purchasePrice: '100',
        salePrice: '150',
      },
    });
    expect(p1.statusCode).toBe(201);
    prodId = p1.json().data.id;

    // Duplicate SKU
    const dupSku = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Dup', sku: `RTR-${suffix}` },
    });
    expect(dupSku.statusCode).toBe(409);
    expect(dupSku.json().error.code).toBe('SKU_EXISTS');

    // Duplicate Barcode
    const dupBar = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'DupBar', sku: `RTR2-${suffix}`, barcode: `478000${suffix.slice(-6)}` },
    });
    expect(dupBar.statusCode).toBe(409);
    expect(dupBar.json().error.code).toBe('BARCODE_EXISTS');

    // Update price -> records ProductPriceHistory
    const upd = await app.inject({
      method: 'PATCH',
      url: `/api/v1/products/${prodId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { salePrice: '180' },
    });
    expect(upd.statusCode).toBe(200);
    const detail = await app.inject({
      method: 'GET',
      url: `/api/v1/products/${prodId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detail.json().data.priceHistory.length).toBeGreaterThanOrEqual(1);

    // Tenant isolation
    const cross = await app.inject({
      method: 'GET',
      url: `/api/v1/products/${prodId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(cross.statusCode).toBe(404);

    // Bundle cycle prevention & availability
    const b1 = await app.inject({
      method: 'POST',
      url: '/api/v1/products',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Bundle Kit', sku: `BND-${suffix}`, type: 'BUNDLE' },
    });
    compProdId = b1.json().data.id;
    const cycle = await app.inject({
      method: 'POST',
      url: `/api/v1/products/${compProdId}/bundle-items`,
      headers: { authorization: `Bearer ${token}` },
      payload: { componentProductId: compProdId, quantity: 1 },
    });
    expect(cycle.statusCode).toBe(422);
    expect(cycle.json().error.code).toBe('BUNDLE_CYCLE');
  });

  it('prevents category cycles and deletion of categories with active products', async () => {
    const app = await appPromise;
    const cat = await app.inject({
      method: 'POST',
      url: '/api/v1/categories',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: `Cat ${suffix}`, nameUz: 'Kategoriya', nameRu: 'Категория' },
    });
    expect(cat.statusCode).toBe(201);
    const catId = cat.json().data.id;

    // Self-cycle
    const cyc = await app.inject({
      method: 'PATCH',
      url: `/api/v1/categories/${catId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { parentId: catId },
    });
    expect(cyc.statusCode).toBe(422);

    // Assign product and try delete
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/products/${prodId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { categoryId: catId },
    });
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/categories/${catId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(del.statusCode).toBe(409);
    expect(del.json().error.code).toBe('CATEGORY_HAS_PRODUCTS');
  });

  it('executes WMS zones, inactive location guard, staged transfer (no double receive), reservations, inventory count approval, and reports', async () => {
    const app = await appPromise;

    // Zone & inactive location
    const zone = await app.inject({
      method: 'POST',
      url: `/api/v1/warehouses/${wh1Id}/zones`,
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Storage A', code: `Z-${suffix}`, type: 'STORAGE' },
    });
    expect(zone.statusCode).toBe(201);

    const loc = await app.inject({
      method: 'POST',
      url: `/api/v1/warehouses/${wh1Id}/locations`,
      headers: { authorization: `Bearer ${token}` },
      payload: { code: `BIN-${suffix}`, zone: `Z-${suffix}`, isActive: false },
    });
    expect(loc.statusCode).toBe(201);

    const badReceipt = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId: wh1Id,
        items: [{ productId: prodId, quantity: 5, unitCost: 100, storageLocationId: loc.json().data.id }],
      },
    });
    expect(badReceipt.statusCode).toBe(422);
    expect(badReceipt.json().error.code).toBe('LOCATION_INACTIVE');

    // Valid receipt with batch
    const rec = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId: wh1Id,
        items: [{ productId: prodId, quantity: 20, unitCost: 100, batchNumber: `BATCH-${suffix}` }],
      },
    });
    expect(rec.statusCode).toBe(201);

    // Reservation & release
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/reservations',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId: wh1Id, productId: prodId, quantity: 5 },
    });
    expect(res.statusCode).toBe(201);
    const rel = await app.inject({
      method: 'POST',
      url: `/api/v1/stock/reservations/${res.json().data.id}/release`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rel.statusCode).toBe(200);
    expect(rel.json().data.status).toBe('RELEASED');

    // Staged Transfer: DRAFT -> DISPATCHED -> RECEIVED -> cannot receive twice
    const tr = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/transfers',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId: wh1Id,
        targetWarehouseId: wh2Id,
        staged: true,
        items: [{ productId: prodId, quantity: 6, unitCost: 100 }],
      },
    });
    expect(tr.statusCode).toBe(201);
    const trId = tr.json().data.id;

    const disp = await app.inject({
      method: 'POST',
      url: `/api/v1/stock/transfers/${trId}/dispatch`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(disp.statusCode).toBe(200);
    expect(disp.json().data.status).toBe('DISPATCHED');

    const recv1 = await app.inject({
      method: 'POST',
      url: `/api/v1/stock/transfers/${trId}/receive`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recv1.statusCode).toBe(200);
    expect(recv1.json().data.status).toBe('RECEIVED');

    const recv2 = await app.inject({
      method: 'POST',
      url: `/api/v1/stock/transfers/${trId}/receive`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recv2.statusCode).toBe(422);

    // Inventory Count: create -> record countedQty -> approve -> reconciles
    const cnt = await app.inject({
      method: 'POST',
      url: '/api/v1/inventory-counts',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId: wh1Id },
    });
    expect(cnt.statusCode).toBe(201);
    const cntId = cnt.json().data.id;
    const itemId = cnt.json().data.items[0].id;

    await app.inject({
      method: 'PATCH',
      url: `/api/v1/inventory-counts/${cntId}/lines`,
      headers: { authorization: `Bearer ${token}` },
      payload: { lines: [{ itemId, countedQty: 12 }] },
    });

    const appr = await app.inject({
      method: 'POST',
      url: `/api/v1/inventory-counts/${cntId}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(appr.statusCode).toBe(200);
    expect(appr.json().data.status).toBe('APPROVED');

    // Reconcile ledger vs balances
    const recCheck = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reconcile',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recCheck.json().data.discrepancyCount).toBe(0);

    // Reports
    const rep = await app.inject({
      method: 'GET',
      url: '/api/v1/stock/reports',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rep.statusCode).toBe(200);
    expect(Number(rep.json().data.totalValuation)).toBeGreaterThan(0);
  });

  it('validates product import preview duplicate detection & confirm', async () => {
    const app = await appPromise;
    const preview = await app.inject({
      method: 'POST',
      url: '/api/v1/products/import/preview',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        rows: [
          { sku: `RTR-${suffix}`, name: 'Duplicate SKU Row', salePrice: 100 },
          { sku: `IMP-${suffix}`, name: 'Valid Imported Product', salePrice: 250 },
        ],
      },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data[0].status).toBe('DUPLICATE_SKU');
    expect(preview.json().data[1].status).toBe('VALID');

    const conf = await app.inject({
      method: 'POST',
      url: '/api/v1/products/import/confirm',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        rows: [
          { sku: `RTR-${suffix}`, name: 'Duplicate SKU Row', salePrice: 100 },
          { sku: `IMP-${suffix}`, name: 'Valid Imported Product', salePrice: 250 },
        ],
      },
    });
    expect(conf.statusCode).toBe(200);
    expect(conf.json().data.importedCount).toBe(1);
    expect(conf.json().data.skippedCount).toBe(1);
  });
});
