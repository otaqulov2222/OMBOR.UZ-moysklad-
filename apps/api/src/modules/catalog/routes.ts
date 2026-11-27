import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  PERMISSIONS,
  d,
  generateInternalEan13,
  isValidBarcode,
  type BarcodeFormat,
} from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { NotFoundError, ConflictError, UnprocessableError, ValidationError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import {
  buildExportBuffer,
  confirmProductImport,
  parseImportBase64,
  previewProductImport,
} from './importExport.js';

const productCreateSchema = z.object({
  name: z.string().min(1).max(200),
  nameUz: z.string().max(200).optional(),
  nameRu: z.string().max(200).optional(),
  sku: z.string().min(1).max(80),
  article: z.string().optional(),
  barcode: z.string().optional().nullable(),
  description: z.string().optional(),
  descriptionUz: z.string().optional(),
  descriptionRu: z.string().optional(),
  imageUrl: z.string().optional().nullable(),
  type: z
    .enum(['SIMPLE', 'VARIANT_PARENT', 'BUNDLE', 'SERVICE', 'MATERIAL', 'FINISHED_GOOD'])
    .default('SIMPLE'),
  categoryId: z.string().uuid().optional().nullable(),
  brandId: z.string().uuid().optional().nullable(),
  unitId: z.string().uuid().optional().nullable(),
  taxRateId: z.string().uuid().optional().nullable(),
  purchasePrice: z.union([z.number().min(0), z.string()]).default(0),
  salePrice: z.union([z.number().min(0), z.string()]).default(0),
  wholesalePrice: z.union([z.number().min(0), z.string()]).default(0),
  retailPrice: z.union([z.number().min(0), z.string()]).default(0),
  minSalePrice: z.union([z.number().min(0), z.string()]).default(0),
  currency: z.string().default('UZS'),
  trackInventory: z.boolean().default(true),
  minStock: z.union([z.number().min(0), z.string()]).default(0),
  maxStock: z.union([z.number().min(0), z.string()]).optional().nullable(),
  reorderPoint: z.union([z.number().min(0), z.string()]).optional().nullable(),
  defaultWarehouseId: z.string().uuid().optional().nullable(),
  allowNegativeStock: z.boolean().optional().nullable(),
  trackSerial: z.boolean().default(false),
  trackBatch: z.boolean().default(false),
  trackExpiry: z.boolean().default(false),
  ikpuCode: z.string().optional(),
});

async function assertNoCategoryCycle(organizationId: string, categoryId: string, parentId: string | null | undefined) {
  if (!parentId) return;
  if (parentId === categoryId) {
    throw new UnprocessableError('CATEGORY_CYCLE', 'Category cannot be its own parent');
  }
  let curr: string | null = parentId;
  const visited = new Set<string>([categoryId]);
  while (curr) {
    if (visited.has(curr)) {
      throw new UnprocessableError('CATEGORY_CYCLE', 'Cyclic category hierarchy detected');
    }
    visited.add(curr);
    const parent: { parentId: string | null } | null = await prisma.productCategory.findFirst({
      where: { id: curr, organizationId },
      select: { parentId: true },
    });
    curr = parent?.parentId ?? null;
  }
}

export async function catalogRoutes(app: FastifyInstance) {
  // ============================================================================
  // CATEGORIES
  // ============================================================================
  app.get('/categories', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const query = z.object({ search: z.string().optional(), archived: z.enum(['true', 'false']).optional() }).parse(request.query);
    const categories = await prisma.productCategory.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.archived ? { isArchived: query.archived === 'true' } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' } },
                { nameUz: { contains: query.search, mode: 'insensitive' } },
                { nameRu: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { _count: { select: { products: true } }, parent: { select: { id: true, name: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return { success: true, data: categories };
  });

  app.post('/categories', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_CATEGORIES_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        nameUz: z.string().max(100).optional(),
        nameRu: z.string().max(100).optional(),
        descriptionUz: z.string().optional(),
        descriptionRu: z.string().optional(),
        imageUrl: z.string().optional(),
        sortOrder: z.number().int().default(0),
        parentId: z.string().uuid().optional().nullable(),
      })
      .parse(request.body);

    const slug = `${body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const category = await prisma.productCategory.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        nameUz: body.nameUz ?? body.name,
        nameRu: body.nameRu ?? body.name,
        slug,
        parentId: body.parentId ?? null,
      },
    });
    return reply.status(201).send({ success: true, data: category });
  });

  app.patch('/categories/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_CATEGORIES_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).max(100).optional(),
        nameUz: z.string().max(100).optional(),
        nameRu: z.string().max(100).optional(),
        descriptionUz: z.string().optional(),
        descriptionRu: z.string().optional(),
        sortOrder: z.number().int().optional(),
        isArchived: z.boolean().optional(),
        parentId: z.string().uuid().optional().nullable(),
      })
      .parse(request.body);

    const existing = await prisma.productCategory.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Category');

    if (body.parentId !== undefined) {
      await assertNoCategoryCycle(request.auth.organizationId, id, body.parentId);
    }

    const updated = await prisma.productCategory.update({ where: { id }, data: body });
    return { success: true, data: updated };
  });

  app.delete('/categories/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_CATEGORIES_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { reassignTo } = z.object({ reassignTo: z.string().uuid().optional() }).parse(request.query);

    const existing = await prisma.productCategory.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: { _count: { select: { products: true } } },
    });
    if (!existing) throw new NotFoundError('Category');

    if (existing._count.products > 0) {
      if (!reassignTo) {
        throw new ConflictError('CATEGORY_HAS_PRODUCTS', 'Category has active products; reassign or archive instead');
      }
      await prisma.product.updateMany({
        where: { organizationId: request.auth.organizationId, categoryId: id },
        data: { categoryId: reassignTo },
      });
    }

    await prisma.productCategory.delete({ where: { id } });
    return { success: true, data: { deleted: true } };
  });

  // ============================================================================
  // BRANDS & UNITS
  // ============================================================================
  app.get('/brands', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const data = await prisma.brand.findMany({
      where: { organizationId: request.auth.organizationId },
      include: { _count: { select: { products: true } } },
      orderBy: { name: 'asc' },
    });
    return { success: true, data };
  });

  app.post('/brands', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_BRANDS_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        nameUz: z.string().max(100).optional(),
        nameRu: z.string().max(100).optional(),
        description: z.string().optional(),
        logoUrl: z.string().optional(),
      })
      .parse(request.body);
    const data = await prisma.brand.create({
      data: { organizationId: request.auth.organizationId, ...body, nameUz: body.nameUz ?? body.name, nameRu: body.nameRu ?? body.name },
    });
    return reply.status(201).send({ success: true, data });
  });

  app.patch('/brands/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_BRANDS_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1).optional(),
        nameUz: z.string().optional(),
        nameRu: z.string().optional(),
        description: z.string().optional(),
        isArchived: z.boolean().optional(),
      })
      .parse(request.body);
    const existing = await prisma.brand.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!existing) throw new NotFoundError('Brand');
    const updated = await prisma.brand.update({ where: { id }, data: body });
    return { success: true, data: updated };
  });

  app.get('/units', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const data = await prisma.unit.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { name: 'asc' },
    });
    return { success: true, data };
  });

  app.post('/units', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_UNITS_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(60),
        nameUz: z.string().max(60).optional(),
        nameRu: z.string().max(60).optional(),
        shortName: z.string().min(1).max(16),
        isFractional: z.boolean().default(false),
        baseUnitId: z.string().uuid().optional().nullable(),
        conversionFactor: z.union([z.number().positive(), z.string()]).default(1),
      })
      .parse(request.body);
    const unit = await prisma.unit.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        conversionFactor: String(body.conversionFactor),
      },
    });
    return reply.status(201).send({ success: true, data: unit });
  });

  app.get('/tax-rates', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const data = await prisma.taxRate.findMany({
      where: { organizationId: request.auth.organizationId },
      orderBy: { name: 'asc' },
    });
    return { success: true, data };
  });

  // ============================================================================
  // PRODUCTS LIST, IMPORT/EXPORT, BULK, CRUD
  // ============================================================================
  app.get('/products/export', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_IMPORT_EXPORT)] }, async (request, reply) => {
    const { format, locale } = z
      .object({ format: z.enum(['csv', 'xlsx']).default('csv'), locale: z.enum(['uz', 'ru']).default('uz') })
      .parse(request.query);

    const products = await prisma.product.findMany({
      where: { organizationId: request.auth.organizationId, isArchived: false },
      orderBy: { name: 'asc' },
    });
    const buffer = buildExportBuffer(products, format, locale);
    const mime =
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return reply
      .header('Content-Type', mime)
      .header('Content-Disposition', `attachment; filename="products.${format}"`)
      .send(buffer);
  });

  app.get('/products/import/template', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_IMPORT_EXPORT)] }, async (request, reply) => {
    const { format, locale } = z
      .object({ format: z.enum(['csv', 'xlsx']).default('xlsx'), locale: z.enum(['uz', 'ru']).default('uz') })
      .parse(request.query);
    const buffer = buildExportBuffer(
      [{ sku: 'SKU-SAMPLE-001', name: 'Sample Product', nameUz: 'Namuna mahsulot', nameRu: 'Пример товара', barcode: '4780012340999', purchasePrice: '10000', salePrice: '15000', minStock: '5' }],
      format,
      locale
    );
    const mime =
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return reply
      .header('Content-Type', mime)
      .header('Content-Disposition', `attachment; filename="import-template.${format}"`)
      .send(buffer);
  });

  app.post('/products/import/preview', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_IMPORT_EXPORT)] }, async (request) => {
    const body = z
      .object({
        fileBase64: z.string().optional(),
        rows: z.array(z.any()).optional(),
      })
      .parse(request.body);
    const rows = body.fileBase64 ? parseImportBase64(body.fileBase64) : (body.rows ?? []);
    const preview = await previewProductImport(request.auth.organizationId, rows);
    return { success: true, data: preview };
  });

  app.post('/products/import/confirm', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_IMPORT_EXPORT)] }, async (request) => {
    const body = z
      .object({
        fileBase64: z.string().optional(),
        rows: z.array(z.any()).optional(),
      })
      .parse(request.body);
    const rows = body.fileBase64 ? parseImportBase64(body.fileBase64) : (body.rows ?? []);
    const result = await confirmProductImport(request.auth.organizationId, request.auth.userId, rows);
    return { success: true, data: result };
  });

  app.get('/products', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const query = z
      .object({
        search: z.string().optional(),
        categoryId: z.string().uuid().optional(),
        brandId: z.string().uuid().optional(),
        type: z.string().optional(),
        archived: z.enum(['true', 'false']).default('false'),
        sortBy: z.enum(['createdAt', 'name', 'sku', 'salePrice']).default('createdAt'),
        sortOrder: z.enum(['asc', 'desc']).default('desc'),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(25),
      })
      .parse(request.query);

    const where = {
      organizationId: request.auth.organizationId,
      isArchived: query.archived === 'true',
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.type ? { type: query.type as never } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { nameUz: { contains: query.search, mode: 'insensitive' as const } },
              { nameRu: { contains: query.search, mode: 'insensitive' as const } },
              { sku: { contains: query.search, mode: 'insensitive' as const } },
              { barcode: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const canViewPurchase = request.auth.permissions.includes(PERMISSIONS.CATALOG_VIEW_PURCHASE_PRICE);

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, nameUz: true, nameRu: true } },
          brand: { select: { id: true, name: true } },
          unit: { select: { id: true, name: true, shortName: true } },
          stockBalances: { select: { warehouseId: true, onHand: true, reserved: true } },
          _count: { select: { variants: true } },
        },
        orderBy: { [query.sortBy]: query.sortOrder },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.product.count({ where }),
    ]);

    const sanitized = items.map((p) => ({
      ...p,
      purchasePrice: canViewPurchase ? p.purchasePrice : undefined,
    }));

    return {
      success: true,
      data: sanitized,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  });

  app.post('/products/bulk', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_EDIT)] }, async (request) => {
    const body = z
      .object({
        ids: z.array(z.string().uuid()).min(1),
        action: z.enum(['ARCHIVE', 'RESTORE', 'ASSIGN_CATEGORY']),
        categoryId: z.string().uuid().optional().nullable(),
      })
      .parse(request.body);

    const where = { organizationId: request.auth.organizationId, id: { in: body.ids } };
    if (body.action === 'ARCHIVE') {
      await prisma.product.updateMany({ where, data: { isArchived: true } });
    } else if (body.action === 'RESTORE') {
      await prisma.product.updateMany({ where, data: { isArchived: false } });
    } else if (body.action === 'ASSIGN_CATEGORY') {
      await prisma.product.updateMany({ where, data: { categoryId: body.categoryId ?? null } });
    }
    return { success: true, data: { updated: body.ids.length } };
  });

  app.get('/products/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const product = await prisma.product.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        category: true,
        brand: true,
        unit: true,
        taxRate: true,
        variants: { orderBy: { createdAt: 'asc' } },
        barcodes: { orderBy: { isPrimary: 'desc' } },
        priceHistory: { orderBy: { createdAt: 'desc' }, take: 30 },
        bundleItems: { include: { componentProduct: { include: { stockBalances: true } } } },
        stockBalances: { include: { warehouse: { select: { id: true, name: true, code: true } } } },
        stockMovements: { include: { warehouse: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!product) throw new NotFoundError('Product');
    return { success: true, data: product };
  });

  app.get('/products/barcode/:code', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const { code } = z.object({ code: z.string().min(1) }).parse(request.params);
    const product = await prisma.product.findFirst({
      where: {
        organizationId: request.auth.organizationId,
        isArchived: false,
        OR: [{ barcode: code }, { sku: code }, { barcodes: { some: { barcode: code } } }],
      },
      include: { unit: true, taxRate: true, stockBalances: true, variants: true },
    });
    if (!product) throw new NotFoundError('Product by barcode');
    return { success: true, data: product };
  });

  app.post('/products', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_CREATE)] }, async (request, reply) => {
    const body = productCreateSchema.parse(request.body);
    const existingSku = await prisma.product.findUnique({
      where: { organizationId_sku: { organizationId: request.auth.organizationId, sku: body.sku } },
    });
    if (existingSku) {
      throw new ConflictError('SKU_EXISTS', `Product with SKU "${body.sku}" already exists`);
    }

    if (body.barcode) {
      const dupBarcode = await prisma.product.findFirst({
        where: { organizationId: request.auth.organizationId, barcode: body.barcode },
      });
      if (dupBarcode) {
        throw new ConflictError('BARCODE_EXISTS', `Barcode "${body.barcode}" is already assigned`);
      }
    }

    const product = await prisma.product.create({
      data: {
        organizationId: request.auth.organizationId,
        ...body,
        nameUz: body.nameUz ?? body.name,
        nameRu: body.nameRu ?? body.name,
        purchasePrice: String(body.purchasePrice),
        salePrice: String(body.salePrice),
        wholesalePrice: String(body.wholesalePrice),
        retailPrice: String(body.retailPrice),
        minSalePrice: String(body.minSalePrice),
        minStock: String(body.minStock),
        maxStock: body.maxStock !== undefined && body.maxStock !== null ? String(body.maxStock) : null,
        reorderPoint: body.reorderPoint !== undefined && body.reorderPoint !== null ? String(body.reorderPoint) : null,
      },
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Product',
      entityId: product.id,
      action: 'CREATE',
      afterJson: { sku: product.sku, name: product.name },
    });

    return reply.status(201).send({ success: true, data: product });
  });

  app.patch('/products/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_EDIT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = productCreateSchema.partial().parse(request.body);

    const existing = await prisma.product.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('Product');

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.product.update({
        where: { id },
        data: {
          ...body,
          ...(body.purchasePrice !== undefined ? { purchasePrice: String(body.purchasePrice) } : {}),
          ...(body.salePrice !== undefined ? { salePrice: String(body.salePrice) } : {}),
          ...(body.wholesalePrice !== undefined ? { wholesalePrice: String(body.wholesalePrice) } : {}),
          ...(body.retailPrice !== undefined ? { retailPrice: String(body.retailPrice) } : {}),
          ...(body.minSalePrice !== undefined ? { minSalePrice: String(body.minSalePrice) } : {}),
          ...(body.minStock !== undefined ? { minStock: String(body.minStock) } : {}),
          ...(body.maxStock !== undefined ? { maxStock: body.maxStock !== null ? String(body.maxStock) : null } : {}),
          ...(body.reorderPoint !== undefined ? { reorderPoint: body.reorderPoint !== null ? String(body.reorderPoint) : null } : {}),
        },
      });

      const priceFields = ['purchasePrice', 'salePrice', 'wholesalePrice', 'retailPrice'] as const;
      for (const field of priceFields) {
        if (body[field] !== undefined && !d(existing[field].toString()).equals(d(String(body[field])))) {
          await tx.productPriceHistory.create({
            data: {
              organizationId: request.auth.organizationId,
              productId: id,
              field,
              oldPrice: existing[field],
              newPrice: String(body[field]),
              changedById: request.auth.userId,
            },
          });
        }
      }
      return u;
    });

    await recordAudit({
      organizationId: request.auth.organizationId,
      userId: request.auth.userId,
      entityType: 'Product',
      entityId: id,
      action: 'UPDATE',
      beforeJson: { name: existing.name, salePrice: existing.salePrice.toString() },
      afterJson: { name: updated.name, salePrice: updated.salePrice.toString() },
    });

    return { success: true, data: updated };
  });

  app.post('/products/:id/archive', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_ARCHIVE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const existing = await prisma.product.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('Product');

    const updated = await prisma.product.update({
      where: { id },
      data: { isArchived: !existing.isArchived },
    });
    return { success: true, data: updated };
  });

  // ============================================================================
  // VARIANTS
  // ============================================================================
  app.post('/products/:id/variants', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_VARIANTS_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(1),
        sku: z.string().min(1),
        barcode: z.string().optional(),
        attributesJson: z.record(z.string()).default({}),
        purchasePrice: z.union([z.number().min(0), z.string()]).default(0),
        salePrice: z.union([z.number().min(0), z.string()]).default(0),
      })
      .parse(request.body);

    const product = await prisma.product.findFirst({ where: { id, organizationId: request.auth.organizationId } });
    if (!product) throw new NotFoundError('Product');

    const dup = await prisma.productVariant.findUnique({
      where: { organizationId_sku: { organizationId: request.auth.organizationId, sku: body.sku } },
    });
    if (dup) throw new ConflictError('SKU_EXISTS', `Variant SKU "${body.sku}" already exists`);

    const variant = await prisma.productVariant.create({
      data: {
        organizationId: request.auth.organizationId,
        productId: id,
        name: body.name,
        sku: body.sku,
        barcode: body.barcode,
        attributesJson: body.attributesJson as never,
        purchasePrice: String(body.purchasePrice),
        salePrice: String(body.salePrice),
      },
    });
    return reply.status(201).send({ success: true, data: variant });
  });

  // ============================================================================
  // BUNDLES / KITS
  // ============================================================================
  app.post('/products/:id/bundle-items', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_EDIT)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        componentProductId: z.string().uuid(),
        quantity: z.union([z.number().positive(), z.string()]),
      })
      .parse(request.body);

    if (body.componentProductId === id) {
      throw new UnprocessableError('BUNDLE_CYCLE', 'A bundle cannot contain itself');
    }

    const item = await prisma.bundleItem.upsert({
      where: { bundleProductId_componentProductId: { bundleProductId: id, componentProductId: body.componentProductId } },
      create: { bundleProductId: id, componentProductId: body.componentProductId, quantity: String(body.quantity) },
      update: { quantity: String(body.quantity) },
    });
    return reply.status(201).send({ success: true, data: item });
  });

  app.get('/products/:id/bundle-availability', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const items = await prisma.bundleItem.findMany({
      where: { bundleProductId: id },
      include: { componentProduct: { include: { stockBalances: true } } },
    });
    if (items.length === 0) return { success: true, data: { availableBundles: 0, components: [] } };

    let minBundles = Infinity;
    const components = items.map((i) => {
      const available = i.componentProduct.stockBalances.reduce(
        (acc, b) => acc.plus(d(b.onHand.toString()).minus(d(b.reserved.toString()))),
        d(0)
      );
      const possible = Math.floor(available.div(d(i.quantity.toString())).toNumber());
      if (possible < minBundles) minBundles = possible;
      return {
        componentProductId: i.componentProductId,
        name: i.componentProduct.name,
        requiredPerBundle: i.quantity.toString(),
        availableStock: available.toFixed(4),
        possibleBundles: Math.max(0, possible),
      };
    });

    return {
      success: true,
      data: {
        availableBundles: Number.isFinite(minBundles) ? Math.max(0, minBundles) : 0,
        components,
      },
    };
  });

  // ============================================================================
  // BARCODES
  // ============================================================================
  app.post('/barcodes/generate', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_BARCODES_MANAGE)] }, async () => {
    return { success: true, data: { barcode: generateInternalEan13(), format: 'EAN13' } };
  });

  app.post('/products/:id/barcodes', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_BARCODES_MANAGE)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        barcode: z.string().min(3),
        format: z.enum(['EAN13', 'EAN8', 'UPCA', 'CODE128', 'INTERNAL']).default('EAN13'),
        variantId: z.string().uuid().optional(),
        isPrimary: z.boolean().default(false),
      })
      .parse(request.body);

    if (!isValidBarcode(body.barcode, body.format as BarcodeFormat)) {
      throw new ValidationError(`Invalid ${body.format} barcode format or check digit`);
    }

    const dup = await prisma.productBarcode.findUnique({
      where: { organizationId_barcode: { organizationId: request.auth.organizationId, barcode: body.barcode } },
    });
    if (dup) throw new ConflictError('BARCODE_EXISTS', 'Barcode already exists in organization');

    const created = await prisma.productBarcode.create({
      data: {
        organizationId: request.auth.organizationId,
        productId: id,
        variantId: body.variantId,
        barcode: body.barcode,
        format: body.format,
        isPrimary: body.isPrimary,
      },
    });
    return reply.status(201).send({ success: true, data: created });
  });

  // ============================================================================
  // PRICE LISTS
  // ============================================================================
  app.get('/price-lists', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_READ)] }, async (request) => {
    const lists = await prisma.priceList.findMany({
      where: { organizationId: request.auth.organizationId, isArchived: false },
      include: { _count: { select: { prices: true } } },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: lists };
  });

  app.post('/price-lists', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_PRICELISTS_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(100),
        currency: z.string().default('UZS'),
        customerGroup: z.string().optional(),
        validFrom: z.string().datetime().optional(),
        validTo: z.string().datetime().optional(),
      })
      .parse(request.body);
    const list = await prisma.priceList.create({
      data: {
        organizationId: request.auth.organizationId,
        name: body.name,
        currency: body.currency,
        customerGroup: body.customerGroup,
        validFrom: body.validFrom ? new Date(body.validFrom) : null,
        validTo: body.validTo ? new Date(body.validTo) : null,
      },
    });
    return reply.status(201).send({ success: true, data: list });
  });

  app.post('/price-lists/:id/prices', { preHandler: [authenticate, requirePermission(PERMISSIONS.CATALOG_PRICELISTS_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        productId: z.string().uuid(),
        price: z.union([z.number().min(0), z.string()]),
      })
      .parse(request.body);

    const existing = await prisma.productPrice.findUnique({
      where: { priceListId_productId: { priceListId: id, productId: body.productId } },
    });

    const updated = await prisma.productPrice.upsert({
      where: { priceListId_productId: { priceListId: id, productId: body.productId } },
      create: { priceListId: id, productId: body.productId, price: String(body.price) },
      update: { price: String(body.price) },
    });

    await prisma.productPriceHistory.create({
      data: {
        organizationId: request.auth.organizationId,
        productId: body.productId,
        priceListId: id,
        field: 'priceList',
        oldPrice: existing?.price ?? '0',
        newPrice: String(body.price),
        changedById: request.auth.userId,
      },
    });

    return { success: true, data: updated };
  });
}
