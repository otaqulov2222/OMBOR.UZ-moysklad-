import { ensurePermissionsSeeded, registerOrganizationAndOwner } from '../src/modules/iam/service.js';
import { prisma } from '../src/lib/prisma.js';

async function main() {
  console.log('Seeding Ombor.uz ERP...');
  await ensurePermissionsSeeded();

  const existing = await prisma.user.findUnique({ where: { email: 'owner@ombor.uz' } });
  if (existing) {
    console.log('Seed user owner@ombor.uz already exists, skipping.');
    return;
  }

  const { org, warehouse } = await registerOrganizationAndOwner({
    organizationName: 'Ombor Demo Distribution LLC',
    fullName: 'Azizbek Karimov',
    email: 'owner@ombor.uz',
    password: 'Password123!',
    phone: '+998901234567',
    locale: 'uz',
    defaultCurrency: 'UZS',
  });

  const cat = await prisma.productCategory.create({
    data: { organizationId: org.id, name: 'Electronics', slug: 'electronics' },
  });

  const unit = await prisma.unit.findFirst({ where: { organizationId: org.id, shortName: 'pcs' } });

  await prisma.product.createMany({
    data: [
      {
        organizationId: org.id,
        categoryId: cat.id,
        unitId: unit?.id,
        name: 'Wireless Barcode Scanner 2D',
        sku: 'SCN-2D-001',
        barcode: '4780012340011',
        purchasePrice: '320000',
        salePrice: '480000',
        wholesalePrice: '420000',
        retailPrice: '480000',
        minStock: '5',
      },
      {
        organizationId: org.id,
        categoryId: cat.id,
        unitId: unit?.id,
        name: 'Thermal Receipt Printer 80mm',
        sku: 'PRT-80-002',
        barcode: '4780012340028',
        purchasePrice: '650000',
        salePrice: '920000',
        wholesalePrice: '840000',
        retailPrice: '920000',
        minStock: '3',
      },
    ],
  });

  const branch = await prisma.branch.findFirst({ where: { organizationId: org.id } });
  if (branch) {
    await prisma.posRegister.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        warehouseId: warehouse.id,
        name: 'Main Cashier #1',
      },
    });
  }

  console.log('Seed completed. Login: owner@ombor.uz / Password123!');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
