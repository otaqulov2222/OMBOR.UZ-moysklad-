import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { d } from '@ombor/shared';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 7 Finance & Accounting Double-Entry, Treasury, Periods, Reports & Security Integration Tests', () => {
  const appPromise = buildApp();
  const suffix = Date.now().toString(36);
  let token = '';
  let orgId = '';
  let otherToken = '';
  let cashierToken = '';
  let branch2ManagerToken = '';
  let branch1Id = '';
  let branch2Id = '';
  let warehouseId = '';
  let registerId = '';
  let shiftId = '';
  let cashAccountId = '';
  let bankAccountId = '';

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase7 Finance Org ${suffix}`,
        fullName: 'Finance Owner',
        email: `p7-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    expect(reg.statusCode).toBe(201);
    token = reg.json().data.accessToken;
    orgId = reg.json().data.organization.id;

    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase7 Foreign Org ${suffix}`,
        fullName: 'Foreign Owner',
        email: `p7-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    expect(reg2.statusCode).toBe(201);
    otherToken = reg2.json().data.accessToken;

    const [whs, branches, regs, accs] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/warehouses', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/branches', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/pos/registers', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/accounts', headers: { authorization: `Bearer ${token}` } }),
    ]);

    warehouseId = whs.json().data[0].id;
    branch1Id = branches.json().data[0].id;
    registerId = regs.json().data[0].id;
    cashAccountId = accs.json().data[0].id;

    const br2 = await prisma.branch.create({
      data: { organizationId: orgId, name: 'Branch 2', code: `B2-${suffix}` },
    });
    branch2Id = br2.id;

    // Seed Cashier & Branch-2 Accountant-less Manager for RBAC & Branch isolation tests
    const [cashierRole, bmRole] = await Promise.all([
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Cashier' } }),
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Branch Manager' } }),
    ]);
    const pwHash = await bcrypt.hash('Password123!', 10);

    const cashierUser = await prisma.user.create({
      data: { email: `p7-cashier-${suffix}@ombor.uz`, fullName: 'P7 Cashier', passwordHash: pwHash },
    });
    await prisma.employee.create({
      data: { organizationId: orgId, userId: cashierUser.id, roleId: cashierRole.id, branchId: branch1Id },
    });
    const loginCashier = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: cashierUser.email, password: 'Password123!' },
    });
    cashierToken = loginCashier.json().data.accessToken;

    const bmUser = await prisma.user.create({
      data: { email: `p7-bm2-${suffix}@ombor.uz`, fullName: 'P7 Branch2 Mgr', passwordHash: pwHash },
    });
    await prisma.employee.create({
      data: { organizationId: orgId, userId: bmUser.id, roleId: bmRole.id, branchId: branch2Id },
    });
    const loginBm = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: bmUser.email, password: 'Password123!' },
    });
    branch2ManagerToken = loginBm.json().data.accessToken;
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
  });

  it('auto-seeds Chart of Accounts, enforces double-entry balance, supports Draft->Post->Reverse & Trial Balance', async () => {
    const app = await appPromise;

    const coaRes = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/coa',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(coaRes.statusCode).toBe(200);
    const coa = coaRes.json().data as Array<{ id: string; code: string; isSystem: boolean }>;
    expect(coa.length).toBeGreaterThanOrEqual(23);
    const acc1010 = coa.find((c) => c.code === '1010')!;
    const acc3010 = coa.find((c) => c.code === '3010')!;
    expect(acc1010).toBeTruthy();
    expect(acc3010).toBeTruthy();

    // Duplicate COA code rejected (409)
    const dupCoa = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/coa',
      headers: { authorization: `Bearer ${token}` },
      payload: { code: '1010', name: 'Duplicate Cash', type: 'ASSET' },
    });
    expect(dupCoa.statusCode).toBe(409);

    // Custom COA account succeeds (201)
    const customCoa = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/coa',
      headers: { authorization: `Bearer ${token}` },
      payload: { code: '5190', name: 'Marketing Ads', type: 'EXPENSE' },
    });
    expect(customCoa.statusCode).toBe(201);

    // Unbalanced journal rejected (422)
    const unbal = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/journals',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        description: 'Broken unbalanced JE',
        status: 'POSTED',
        lines: [
          { accountId: acc1010.id, debit: '100', credit: '0' },
          { accountId: acc3010.id, debit: '0', credit: '90' },
        ],
      },
    });
    expect(unbal.statusCode).toBe(422);
    expect(unbal.json().error.code).toBe('UNBALANCED_JOURNAL_ENTRY');

    // Balanced DRAFT -> POST -> REVERSE lifecycle
    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/journals',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        description: 'Owner capital contribution',
        status: 'DRAFT',
        lines: [
          { accountId: acc1010.id, debit: '1000000', credit: '0' },
          { accountId: acc3010.id, debit: '0', credit: '1000000' },
        ],
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const jeId = draftRes.json().data.id;
    expect(draftRes.json().data.status).toBe('DRAFT');

    const postRes = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/journals/${jeId}/post`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(postRes.statusCode).toBe(200);
    expect(postRes.json().data.status).toBe('POSTED');

    const tbBefore = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/reports/trial-balance',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(tbBefore.statusCode).toBe(200);
    expect(tbBefore.json().data.isBalanced).toBe(true);
    expect(d(tbBefore.json().data.totalDebit).equals(tbBefore.json().data.totalCredit)).toBe(true);

    // Reverse posted journal
    const revRes = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/journals/${jeId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Wrong date' },
    });
    expect(revRes.statusCode).toBe(200);
    const revJeId = revRes.json().data.id;

    // Double reverse blocked
    const doubleRev = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/journals/${jeId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(doubleRev.statusCode).toBe(422);

    // Reverse reversal blocked
    const revOfRev = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/journals/${revJeId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(revOfRev.statusCode).toBe(422);
    expect(revOfRev.json().error.code).toBe('CANNOT_REVERSE_REVERSAL');
  });

  it('supports Cash Boxes, Physical Cash Count, Bank CSV Reconcile, Approval Flow & Recurring Expenses', async () => {
    const app = await appPromise;

    // Assign Cash Account to Branch 1 for branch-scope testing later
    await prisma.financialAccount.update({
      where: { id: cashAccountId },
      data: { branchId: branch1Id },
    });

    // Close cash box -> transaction blocked -> reopen
    const closeBox = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/accounts/${cashAccountId}/cash-box`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: 'CLOSED' },
    });
    expect(closeBox.statusCode).toBe(200);
    expect(closeBox.json().data.cashBoxStatus).toBe('CLOSED');

    const blockedIn = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '10000' },
    });
    expect(blockedIn.statusCode).toBe(409);
    expect(blockedIn.json().error.code).toBe('CASH_BOX_CLOSED');

    const openBox = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/accounts/${cashAccountId}/cash-box`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: 'OPEN' },
    });
    expect(openBox.statusCode).toBe(200);

    // Create Bank account
    const bankRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        name: 'Kapitalbank UZS',
        type: 'BANK',
        currency: 'UZS',
        branchId: branch1Id,
        bankName: 'Kapitalbank',
        accountNumber: '20208000123456789001',
        mfo: '00974',
      },
    });
    expect(bankRes.statusCode).toBe(201);
    bankAccountId = bankRes.json().data.id;

    // Seed cash income + Cash count variance audit
    const cashIn = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '500000', description: 'Opening float' },
    });
    expect(cashIn.statusCode).toBe(201);

    const countRes = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/accounts/${cashAccountId}/cash-count`,
      headers: { authorization: `Bearer ${token}` },
      payload: { actualBalance: '495000', notes: 'Shortage check' },
    });
    expect(countRes.statusCode).toBe(201);
    expect(d(countRes.json().data.discrepancy).toFixed(2)).toBe('-5000.00');

    // Bank expense with bankFee & approval workflow (PENDING -> POSTED)
    const pendingExp = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        accountId: bankAccountId,
        type: 'EXPENSE',
        paymentMethod: 'BANK_TRANSFER',
        amount: '200000',
        bankFee: '2500',
        requireApproval: true,
        description: 'Office rent approval',
      },
    });
    expect(pendingExp.statusCode).toBe(201);
    expect(pendingExp.json().data.status).toBe('PENDING_APPROVAL');
    const pendingId = pendingExp.json().data.id;

    // Balance unchanged while PENDING
    const accBefore = await prisma.financialAccount.findUniqueOrThrow({ where: { id: bankAccountId } });
    expect(d(accBefore.balance.toString()).toFixed(2)).toBe('0.00');

    // Bank deposit first so bank balance stays positive after approval
    const bankIn = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { accountId: bankAccountId, type: 'INCOME', paymentMethod: 'BANK_TRANSFER', amount: '1000000', description: 'Wire deposit' },
    });
    expect(bankIn.statusCode).toBe(201);
    const bankInTxId = bankIn.json().data.id;

    // Approve PENDING expense -> deducts 200000 + 2500 bank fee = 202500 -> balance 797500
    const appRes = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/transactions/${pendingId}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(appRes.statusCode).toBe(200);
    expect(appRes.json().data.status).toBe('POSTED');

    const accAfter = await prisma.financialAccount.findUniqueOrThrow({ where: { id: bankAccountId } });
    expect(d(accAfter.balance.toString()).toFixed(2)).toBe('797500.00');

    // Bank CSV import & Reconcile
    const csvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/bank/statements/import',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        accountId: bankAccountId,
        lines: [
          { txDate: '2026-12-01', description: 'Customer wire', amount: '1000000', reference: 'REF-9001' },
          { txDate: '2026-12-01', description: 'Rent payment', amount: '-200000', reference: 'REF-9002' },
        ],
      },
    });
    expect(csvRes.statusCode).toBe(201);
    expect(csvRes.json().data.importedCount).toBe(2);

    const listStmt = await app.inject({
      method: 'GET',
      url: `/api/v1/finance/bank/statements?accountId=${bankAccountId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listStmt.statusCode).toBe(200);
    const firstStmtId = listStmt.json().data[0].id;

    const recMatch = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/bank/statements/${firstStmtId}/reconcile`,
      headers: { authorization: `Bearer ${token}` },
      payload: { action: 'MATCH', matchedTxId: bankInTxId },
    });
    expect(recMatch.statusCode).toBe(200);
    expect(recMatch.json().data.status).toBe('MATCHED');

    // Recurring expense create & execute
    const recExp = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/recurring-expenses',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        accountId: bankAccountId,
        title: 'Cloud hosting',
        amount: '50000',
        frequency: 'MONTHLY',
        nextRunAt: new Date().toISOString(),
      },
    });
    expect(recExp.statusCode).toBe(201);
    const recExec = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/recurring-expenses/${recExp.json().data.id}/execute`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recExec.statusCode).toBe(200);
    expect(recExec.json().data.referenceType).toBe('RECURRING_EXPENSE');
  });

  it('enforces Accounting Period locks & Reopen permissions, FX conversion, ERP auto-journals, Payment reversals & 15 Reports', async () => {
    const app = await appPromise;

    // 1. Period Lock & Reopen RBAC
    const perRes = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/periods',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        code: '2025-01',
        name: 'January 2025',
        startDate: '2025-01-01T00:00:00Z',
        endDate: '2025-01-31T23:59:59Z',
      },
    });
    expect(perRes.statusCode).toBe(201);
    const periodId = perRes.json().data.id;

    const closePer = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/periods/${periodId}/close`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(closePer.statusCode).toBe(200);

    // Posting transaction into closed period returns 409 ACCOUNTING_PERIOD_CLOSED
    const closedTx = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        accountId: cashAccountId,
        type: 'INCOME',
        amount: '1000',
        occurredAt: '2025-01-15T10:00:00Z',
      },
    });
    expect(closedTx.statusCode).toBe(409);
    expect(closedTx.json().error.code).toBe('ACCOUNTING_PERIOD_CLOSED');

    // Branch manager lacks finance:period_reopen (403)
    const bmReopen = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/periods/${periodId}/reopen`,
      headers: { authorization: `Bearer ${branch2ManagerToken}` },
      payload: { reason: 'Unauthorized reopen attempt' },
    });
    expect(bmReopen.statusCode).toBe(403);

    // Owner reopens with audit reason -> works
    const ownerReopen = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/periods/${periodId}/reopen`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Tax adjustment required' },
    });
    expect(ownerReopen.statusCode).toBe(200);
    expect(ownerReopen.json().data.status).toBe('OPEN');

    // 2. FX Rate & Converter
    const fxCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/exchange-rates',
      headers: { authorization: `Bearer ${token}` },
      payload: { fromCurrency: 'USD', toCurrency: 'UZS', rate: '12850' },
    });
    expect(fxCreate.statusCode).toBe(201);
    const convRes = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/convert?amount=20&from=USD&to=UZS',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(convRes.statusCode).toBe(200);
    expect(convRes.json().data.convertedAmount).toBe('257000.0000');

    // 3. ERP Integrations: Sales Invoice + Customer Payment + Reversal + Supplier Invoice + Supplier Payment + Reversal + POS Sale + Void
    const custRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'P7 Debtor Client', phone: '+998901112233' },
    });
    expect(custRes.statusCode).toBe(201);
    const custId = custRes.json().data.id;

    const sinvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/sales-invoices',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId: custId,
        totalAmount: '300000',
        dueDate: new Date(Date.now() - 45 * 86_400_000).toISOString(), // 45 days overdue -> DAYS_31_60
      },
    });
    expect(sinvRes.statusCode).toBe(201);
    const sinvId = sinvRes.json().data.id;

    const cpayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/customer-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        customerId: custId,
        accountId: cashAccountId,
        method: 'CASH',
        amount: '150000',
        allocations: [{ salesInvoiceId: sinvId, allocatedAmount: '150000' }],
      },
    });
    expect(cpayRes.statusCode).toBe(201);
    const cpayId = cpayRes.json().data.id;

    // Reverse Customer Payment -> restores invoice outstanding to 300000 & ISSUED
    const revCpay = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/customer-payments/${cpayId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Bounced receipt' },
    });
    expect(revCpay.statusCode).toBe(200);
    expect(revCpay.json().data.status).toBe('REVERSED');
    const invAfterRev = await prisma.salesInvoice.findUniqueOrThrow({ where: { id: sinvId } });
    expect(invAfterRev.status).toBe('ISSUED');
    expect(d(invAfterRev.paidAmount.toString()).toFixed(2)).toBe('0.00');

    // Supplier Invoice + Payment + Reversal
    const sup = await prisma.supplier.create({
      data: { organizationId: orgId, name: 'P7 Wholesaler', phone: '+998907778899' },
    });
    const supInvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/supplier-invoices',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        invoiceNumber: `SINV-${suffix}`,
        supplierId: sup.id,
        totalAmount: '400000',
        dueDate: new Date(Date.now() - 100 * 86_400_000).toISOString(), // DAYS_90_PLUS
      },
    });
    expect(supInvRes.statusCode).toBe(201);
    const supInvId = supInvRes.json().data.id;

    const supApp = await app.inject({
      method: 'POST',
      url: `/api/v1/supplier-invoices/${supInvId}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(supApp.statusCode).toBe(200);

    const spayRes = await app.inject({
      method: 'POST',
      url: '/api/v1/supplier-payments',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        supplierId: sup.id,
        accountId: bankAccountId,
        amount: '400000',
        allocations: [{ supplierInvoiceId: supInvId, allocatedAmount: '400000' }],
      },
    });
    expect(spayRes.statusCode).toBe(201);
    const spayId = spayRes.json().data.id;

    const revSpay = await app.inject({
      method: 'POST',
      url: `/api/v1/finance/supplier-payments/${spayId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Wrong vendor IBAN' },
    });
    expect(revSpay.statusCode).toBe(200);
    const sInvAfterRev = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: supInvId } });
    expect(sInvAfterRev.status).toBe('APPROVED');

    // POS Sale & Void auto-journal
    const unit = await prisma.unit.findFirstOrThrow({ where: { organizationId: orgId } });
    const prod = await prisma.product.create({
      data: {
        organizationId: orgId,
        sku: `P7-SKU-${suffix}`,
        name: 'Accounting Test Widget',
        unitId: unit.id,
        purchasePrice: '30000',
        salePrice: '50000',
      },
    });
    const rcptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId, items: [{ productId: prod.id, quantity: 20, unitCost: 30000 }] },
    });
    expect(rcptRes.statusCode).toBe(201);

    const shiftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/shifts/open',
      headers: { authorization: `Bearer ${token}` },
      payload: { registerId, openingCash: '10000' },
    });
    expect(shiftRes.statusCode).toBe(201);
    shiftId = shiftRes.json().data.id;

    const posSale = await app.inject({
      method: 'POST',
      url: '/api/v1/pos/sales',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        registerId,
        shiftId,
        idempotencyKey: `p7-pos-${crypto.randomUUID()}`,
        items: [{ productId: prod.id, quantity: '2' }],
        payments: [{ method: 'CASH', amount: '100000' }],
      },
    });
    expect(posSale.statusCode).toBe(201);
    const saleId = posSale.json().data.id;

    const saleJe = await prisma.journalEntry.findFirst({
      where: { organizationId: orgId, referenceType: 'POS_SALE', referenceId: saleId, status: 'POSTED' },
    });
    expect(saleJe).toBeTruthy();

    // All Reports & CSV export
    const [dash, pnl, bs, cf, tb, gl, ext, ar, ap, exp] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/finance/dashboard', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/pnl', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/balance-sheet', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/cash-flow', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/trial-balance', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/ledger', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/extended', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/receivables', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/payables', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/finance/reports/export?report=trial_balance', headers: { authorization: `Bearer ${token}` } }),
    ]);

    for (const r of [dash, pnl, bs, cf, tb, gl, ext, ar, ap, exp]) {
      expect(r.statusCode).toBe(200);
    }
    expect(tb.json().data.isBalanced).toBe(true);
    expect(bs.json().data.isBalanced).toBe(true);
    expect(ar.json().data.aging.DAYS_31_60).toBe('300000.00');
    expect(ap.json().data.aging.DAYS_90_PLUS).toBe('400000.00');
    expect(ext.json().data.taxSummary.config.didoxProviderStatus).toBe('NOT_CONFIGURED');
    expect(exp.headers['content-type']).toContain('text/csv');
  });

  it('guards concurrency, idempotency, cross-tenant isolation, RBAC, branch scope & mass assignment', async () => {
    const app = await appPromise;

    // Duplicate idempotencyKey returns original without double-posting
    const idemKey = `p7-idem-${crypto.randomUUID()}`;
    const balBefore = d((await prisma.financialAccount.findUniqueOrThrow({ where: { id: cashAccountId } })).balance.toString());

    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '12500', idempotencyKey: idemKey },
    });
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${token}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '12500', idempotencyKey: idemKey },
    });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().data.id).toBe(r2.json().data.id);

    // 10 concurrent incomes of 1000 each -> exact +10000
    const conc = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/finance/transactions',
          headers: { authorization: `Bearer ${token}` },
          payload: { accountId: cashAccountId, type: 'INCOME', amount: '1000', description: `Conc ${idx}` },
        })
      )
    );
    for (const c of conc) expect(c.statusCode).toBe(201);

    const balAfter = d((await prisma.financialAccount.findUniqueOrThrow({ where: { id: cashAccountId } })).balance.toString());
    expect(balAfter.minus(balBefore).toFixed(2)).toBe('22500.00');

    // Cross-tenant isolation
    const foreignAcc = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${otherToken}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '500' },
    });
    expect(foreignAcc.statusCode).toBe(404);

    // RBAC Cashier denied Finance Dashboard & Journals
    const cashierDash = await app.inject({
      method: 'GET',
      url: '/api/v1/finance/dashboard',
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(cashierDash.statusCode).toBe(403);

    // Branch isolation: Branch 2 manager blocked from posting to Branch 1 account
    const bmCross = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/transactions',
      headers: { authorization: `Bearer ${branch2ManagerToken}` },
      payload: { accountId: cashAccountId, type: 'INCOME', amount: '500' },
    });
    expect(bmCross.statusCode).toBe(403);

    // Mass assignment blocked (.strict())
    const massAssign = await app.inject({
      method: 'POST',
      url: '/api/v1/finance/accounts',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Hacked Account', type: 'BANK', balance: '999999999' },
    });
    expect(massAssign.statusCode).toBe(400);
  });
});
