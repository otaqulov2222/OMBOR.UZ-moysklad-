import * as XLSX from 'xlsx';
import { prisma } from '../../lib/prisma.js';
import { recordAudit } from '../../lib/audit.js';

export interface ImportRowInput {
  sku: string;
  name: string;
  nameUz?: string;
  nameRu?: string;
  barcode?: string;
  purchasePrice?: string | number;
  salePrice?: string | number;
  minStock?: string | number;
}

export interface ImportPreviewRow {
  rowNumber: number;
  sku: string;
  name: string;
  barcode?: string;
  purchasePrice: string;
  salePrice: string;
  minStock: string;
  status: 'VALID' | 'DUPLICATE_SKU' | 'DUPLICATE_BARCODE' | 'INVALID';
  errors: string[];
}

export function buildExportBuffer(
  products: Array<{
    sku: string;
    name: string;
    nameUz: string | null;
    nameRu: string | null;
    barcode: string | null;
    purchasePrice: { toString(): string };
    salePrice: { toString(): string };
    minStock: { toString(): string };
  }>,
  format: 'csv' | 'xlsx',
  locale: 'uz' | 'ru' = 'uz'
): Buffer {
  const headers =
    locale === 'ru'
      ? ['SKU', 'Название', 'Название (UZ)', 'Название (RU)', 'Штрих-код', 'Закупочная цена', 'Цена продажи', 'Мин. остаток']
      : ['SKU', 'Nomi', "Nomi (O'zb)", 'Nomi (Rus)', 'Shtrix-kod', 'Xarid narxi', 'Sotuv narxi', 'Min qoldiq'];

  const rows = products.map((p) => [
    p.sku,
    p.name,
    p.nameUz ?? p.name,
    p.nameRu ?? p.name,
    p.barcode ?? '',
    p.purchasePrice.toString(),
    p.salePrice.toString(),
    p.minStock.toString(),
  ]);

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    return Buffer.from('\uFEFF' + csv, 'utf8');
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, locale === 'ru' ? 'Товары' : 'Mahsulotlar');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function parseImportBase64(fileBase64: string): ImportRowInput[] {
  const buf = Buffer.from(fileBase64, 'base64');
  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName]);
  return raw.map((r) => ({
    sku: String(r['SKU'] ?? r['sku'] ?? '').trim(),
    name: String(r['Nomi'] ?? r['Название'] ?? r['name'] ?? '').trim(),
    nameUz: r["Nomi (O'zb)"] ? String(r["Nomi (O'zb)"]).trim() : undefined,
    nameRu: r['Название (RU)'] ?? r['Nomi (Rus)'] ? String(r['Название (RU)'] ?? r['Nomi (Rus)']).trim() : undefined,
    barcode: r['Shtrix-kod'] ?? r['Штрих-код'] ?? r['barcode'] ? String(r['Shtrix-kod'] ?? r['Штрих-код'] ?? r['barcode']).trim() : undefined,
    purchasePrice: Number(r['Xarid narxi'] ?? r['Закупочная цена'] ?? r['purchasePrice'] ?? 0),
    salePrice: Number(r['Sotuv narxi'] ?? r['Цена продажи'] ?? r['salePrice'] ?? 0),
    minStock: Number(r['Min qoldiq'] ?? r['Мин. остаток'] ?? r['minStock'] ?? 0),
  }));
}

export async function previewProductImport(organizationId: string, rows: ImportRowInput[]): Promise<ImportPreviewRow[]> {
  const existingProducts = await prisma.product.findMany({
    where: { organizationId },
    select: { sku: true, barcode: true },
  });
  const existingSkus = new Set(existingProducts.map((p) => p.sku.toLowerCase()));
  const existingBarcodes = new Set(existingProducts.map((p) => p.barcode).filter(Boolean) as string[]);
  const seenSkus = new Set<string>();

  return rows.map((row, idx) => {
    const errors: string[] = [];
    let status: ImportPreviewRow['status'] = 'VALID';

    if (!row.sku) errors.push('SKU_REQUIRED');
    if (!row.name) errors.push('NAME_REQUIRED');

    const purchase = Number(row.purchasePrice ?? 0);
    const sale = Number(row.salePrice ?? 0);
    const minStock = Number(row.minStock ?? 0);
    if (Number.isNaN(purchase) || purchase < 0) errors.push('INVALID_PURCHASE_PRICE');
    if (Number.isNaN(sale) || sale < 0) errors.push('INVALID_SALE_PRICE');

    const skuLower = row.sku.toLowerCase();
    if (existingSkus.has(skuLower) || seenSkus.has(skuLower)) {
      status = 'DUPLICATE_SKU';
      errors.push('DUPLICATE_SKU');
    } else if (row.barcode && existingBarcodes.has(row.barcode)) {
      status = 'DUPLICATE_BARCODE';
      errors.push('DUPLICATE_BARCODE');
    } else if (errors.length > 0) {
      status = 'INVALID';
    }

    if (row.sku) seenSkus.add(skuLower);

    return {
      rowNumber: idx + 1,
      sku: row.sku,
      name: row.name,
      barcode: row.barcode,
      purchasePrice: String(Number.isNaN(purchase) ? 0 : purchase),
      salePrice: String(Number.isNaN(sale) ? 0 : sale),
      minStock: String(Number.isNaN(minStock) ? 0 : minStock),
      status,
      errors,
    };
  });
}

export async function confirmProductImport(
  organizationId: string,
  userId: string,
  rows: ImportRowInput[]
) {
  const preview = await previewProductImport(organizationId, rows);
  const validRows = preview.filter((r) => r.status === 'VALID');

  const created = await prisma.$transaction(async (tx) => {
    const inserted = [];
    for (const r of validRows) {
      const p = await tx.product.create({
        data: {
          organizationId,
          sku: r.sku,
          name: r.name,
          nameUz: r.name,
          nameRu: r.name,
          barcode: r.barcode || null,
          purchasePrice: r.purchasePrice,
          salePrice: r.salePrice,
          retailPrice: r.salePrice,
          minStock: r.minStock,
        },
      });
      inserted.push(p);
    }
    await recordAudit(
      {
        organizationId,
        userId,
        entityType: 'ProductImport',
        entityId: organizationId,
        action: 'IMPORT',
        afterJson: { totalRows: preview.length, imported: inserted.length, skipped: preview.length - inserted.length },
      },
      tx
    );
    return inserted;
  });

  return {
    totalRows: preview.length,
    importedCount: created.length,
    skippedCount: preview.length - created.length,
    preview,
  };
}
