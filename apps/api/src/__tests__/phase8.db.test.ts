import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import bcrypt from 'bcryptjs';
import { d } from '@ombor/shared';
import { buildApp } from '../app.js';
import { prisma } from '../lib/prisma.js';

describe('Phase 8 Manufacturing, BOM, MRP, Execution, QC, Costing, Reports & Security Integration Tests', () => {
  const appPromise = buildApp();
  const suffix = Date.now().toString(36);
  let token = '';
  let orgId = '';
  let ownerEmpId = '';
  let otherToken = '';
  let cashierToken = '';
  let branch2ManagerToken = '';
  let branch1Id = '';
  let branch2Id = '';
  let warehouseId = '';
  let rawMaterialId = '';
  let subMaterialId = '';
  let packingMaterialId = '';
  let finishedProductId = '';
  let subAssemblyProductId = '';
  let workCenterId = '';

  beforeAll(async () => {
    const app = await appPromise;
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        organizationName: `Phase8 Mfg Org ${suffix}`,
        fullName: 'Mfg Owner',
        email: `p8-${suffix}@ombor.uz`,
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
        organizationName: `Phase8 Foreign Org ${suffix}`,
        fullName: 'Foreign Owner',
        email: `p8-other-${suffix}@ombor.uz`,
        password: 'Password123!',
      },
    });
    expect(reg2.statusCode).toBe(201);
    otherToken = reg2.json().data.accessToken;

    const [whs, branches, emps] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/warehouses', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/branches', headers: { authorization: `Bearer ${token}` } }),
      prisma.employee.findMany({ where: { organizationId: orgId } }),
    ]);

    warehouseId = whs.json().data[0].id;
    branch1Id = branches.json().data[0].id;
    ownerEmpId = emps[0].id;

    const br2 = await prisma.branch.create({
      data: { organizationId: orgId, name: 'Mfg Branch 2', code: `MB2-${suffix}` },
    });
    branch2Id = br2.id;

    const [cashierRole, bmRole] = await Promise.all([
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Cashier' } }),
      prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: 'Branch Manager' } }),
    ]);
    const pwHash = await bcrypt.hash('Password123!', 10);

    const cashierUser = await prisma.user.create({
      data: { email: `p8-cashier-${suffix}@ombor.uz`, fullName: 'P8 Cashier', passwordHash: pwHash },
    });
    await prisma.employee.create({
      data: { organizationId: orgId, userId: cashierUser.id, roleId: cashierRole.id, branchId: branch1Id },
    });
    cashierToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: cashierUser.email, password: 'Password123!' },
      })
    ).json().data.accessToken;

    const bmUser = await prisma.user.create({
      data: { email: `p8-bm2-${suffix}@ombor.uz`, fullName: 'P8 Branch2 Mgr', passwordHash: pwHash },
    });
    await prisma.employee.create({
      data: { organizationId: orgId, userId: bmUser.id, roleId: bmRole.id, branchId: branch2Id },
    });
    branch2ManagerToken = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: bmUser.email, password: 'Password123!' },
      })
    ).json().data.accessToken;

    // Seed Unit + Categories + Products + Stock for Raw Materials & Finished Goods
    const unit = await prisma.unit.findFirstOrThrow({ where: { organizationId: orgId } });
    const [raw1, subMat, packMat, subAsm, fg] = await Promise.all([
      prisma.product.create({
        data: {
          organizationId: orgId,
          sku: `RAW-STEEL-${suffix}`,
          name: 'Steel Sheet 2mm',
          unitId: unit.id,
          purchasePrice: '10000.0000',
          salePrice: '15000.0000',
          minStock: '50.0000',
        },
      }),
      prisma.product.create({
        data: {
          organizationId: orgId,
          sku: `RAW-ALT-${suffix}`,
          name: 'Alloy Sheet 2mm',
          unitId: unit.id,
          purchasePrice: '12000.0000',
          salePrice: '16000.0000',
          minStock: '10.0000',
        },
      }),
      prisma.product.create({
        data: {
          organizationId: orgId,
          sku: `RAW-PACK-${suffix}`,
          name: 'Carton Box',
          unitId: unit.id,
          purchasePrice: '2000.0000',
          salePrice: '3000.0000',
          minStock: '20.0000',
        },
      }),
      prisma.product.create({
        data: {
          organizationId: orgId,
          sku: `SUB-FRAME-${suffix}`,
          name: 'Welded Frame Subassembly',
          unitId: unit.id,
          purchasePrice: '25000.0000',
          salePrice: '35000.0000',
          minStock: '5.0000',
        },
      }),
      prisma.product.create({
        data: {
          organizationId: orgId,
          sku: `FG-CABINET-${suffix}`,
          name: 'Industrial Cabinet PRO',
          unitId: unit.id,
          purchasePrice: '40000.0000',
          salePrice: '90000.0000',
          minStock: '5.0000',
        },
      }),
    ]);

    rawMaterialId = raw1.id;
    subMaterialId = subMat.id;
    packingMaterialId = packMat.id;
    subAssemblyProductId = subAsm.id;
    finishedProductId = fg.id;

    // Seed positive stock balances & movements for raw materials via goods receipt
    const adjRes = await app.inject({
      method: 'POST',
      url: '/api/v1/stock/receipts',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        warehouseId,
        notes: 'Phase 8 Initial Raw Stock',
        status: 'POSTED',
        items: [
          { productId: rawMaterialId, quantity: '250', unitCost: '10000' },
          { productId: subMaterialId, quantity: '40', unitCost: '12000' },
          { productId: packingMaterialId, quantity: '120', unitCost: '2000' },
        ],
      },
    });
    expect(adjRes.statusCode).toBe(201);
  });

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
  });

  it('manages Work Centers, multi-version BOMs, clone, diff compare, and blocks circular BOM dependencies', async () => {
    const app = await appPromise;

    const wcRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/work-centers',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        branchId: branch1Id,
        warehouseId,
        code: `WC-ASM-${suffix}`,
        name: 'Assembly Line 1',
        hourlyRate: '50000',
        machineHourlyRate: '30000',
        dailyCapacityHours: '16',
      },
    });
    expect(wcRes.statusCode).toBe(201);
    workCenterId = wcRes.json().data.id;

    // Subassembly BOM
    const subBomRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productId: subAssemblyProductId,
        name: 'Frame Subassembly v1',
        outputQty: '1',
        items: [{ materialId: rawMaterialId, quantity: '1', scrapPct: '0' }],
      },
    });
    expect(subBomRes.statusCode).toBe(201);
    const subBomId = subBomRes.json().data.id;

    // Circular BOM attempt: finishedProduct references itself as material (422 BOM_CYCLE_DETECTED)
    const selfCycleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productId: finishedProductId,
        name: 'Cyclic BOM',
        outputQty: '1',
        items: [{ materialId: finishedProductId, quantity: '1', scrapPct: '0' }],
      },
    });
    expect(selfCycleRes.statusCode).toBe(422);
    expect(selfCycleRes.json().error.code).toBe('BOM_CYCLE_DETECTED');

    // Valid Finished Goods BOM with scrap %, substitute, subBomId, and routing steps
    const fgBomRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productId: finishedProductId,
        name: 'Industrial Cabinet BOM',
        outputQty: '1',
        overheadCost: '5000',
        standardLaborCost: '4000',
        standardMachineCost: '2000',
        items: [
          {
            materialId: rawMaterialId,
            substituteMaterialId: subMaterialId,
            quantity: '2',
            scrapPct: '10',
          },
          {
            materialId: packingMaterialId,
            quantity: '1',
            scrapPct: '0',
            subBomId,
          },
        ],
        routingSteps: [
          {
            sequence: 1,
            name: 'Cut & Bend',
            workCenterId,
            setupTimeMin: '15',
            runTimeMinPerUnit: '5',
            laborHoursPerUnit: '0.2',
          },
          {
            sequence: 2,
            name: 'Final Pack',
            workCenterId,
            setupTimeMin: '5',
            runTimeMinPerUnit: '3',
            laborHoursPerUnit: '0.1',
          },
        ],
      },
    });
    expect(fgBomRes.statusCode).toBe(201);
    const bom1 = fgBomRes.json().data;
    expect(bom1.version).toBe(1);
    expect(bom1.items).toHaveLength(2);
    expect(bom1.routingSteps).toHaveLength(2);

    // Clone BOM -> version 2 (DRAFT), approve v2, compare v1 vs v2
    const cloneRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/boms/${bom1.id}/clone`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(cloneRes.statusCode).toBe(201);
    const bom2 = cloneRes.json().data;
    expect(bom2.version).toBe(2);
    expect(bom2.status).toBe('DRAFT');

    const appBom2 = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/boms/${bom2.id}/approve`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(appBom2.statusCode).toBe(200);
    expect(appBom2.json().data.status).toBe('APPROVED');

    const cmpRes = await app.inject({
      method: 'GET',
      url: `/api/v1/manufacturing/boms/compare?baseId=${bom1.id}&targetId=${bom2.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(cmpRes.statusCode).toBe(200);
    expect(cmpRes.json().data.baseBom.version).toBe(1);
    expect(cmpRes.json().data.targetBom.version).toBe(2);

    // Indirect cycle check: make subAssembly BOM point to finishedProduct via material -> rejected 422
    const deepCycle = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productId: rawMaterialId,
        name: 'Indirect Cycle',
        outputQty: '1',
        items: [{ materialId: finishedProductId, quantity: '1', subBomId: bom1.id }],
      },
    });
    expect(deepCycle.statusCode).toBe(422);
    expect(deepCycle.json().error.code).toBe('BOM_CYCLE_DETECTED');
  });

  it('executes full Production Order lifecycle: reserve, issue, substitute, return, labor log, partial output + QC gating + FG receipt + costing', async () => {
    const app = await appPromise;

    const bomsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
    });
    const bom = bomsRes.json().data.find(
      (b: { productId: string; version: number }) => b.productId === finishedProductId && b.version === 1
    );
    expect(bom).toBeTruthy();

    // Create MO for 10 units -> requires raw: 2 * 1.1 * 10 = 22, pack: 10
    const moRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        bomId: bom.id,
        warehouseId,
        workCenterId,
        branchId: branch1Id,
        plannedQty: '10',
        priority: 'HIGH',
        status: 'PLANNED',
        notes: 'Batch run 10 cabinets',
      },
    });
    expect(moRes.statusCode).toBe(201);
    const mo = moRes.json().data;
    expect(mo.status).toBe('PLANNED');
    expect(mo.bomSnapshotJson).toBeTruthy();
    expect(mo.operations).toHaveLength(2);
    const rawLine = mo.materialLines.find((l: { materialId: string }) => l.materialId === rawMaterialId);
    expect(Number(rawLine.plannedQty)).toBeCloseTo(22, 4);

    // Archive v1 BOM afterwards -> MO keeps its immutable bomSnapshotJson!
    const archRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/boms/${bom.id}/archive`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(archRes.statusCode).toBe(200);

    // Cannot create new MO from archived BOM
    const blockedMo = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: { bomId: bom.id, warehouseId, plannedQty: '2' },
    });
    expect(blockedMo.statusCode).toBe(422);
    expect(blockedMo.json().error.code).toBe('BOM_NOT_ACTIVE');

    // Approve -> Start -> Reserve -> Issue -> Return -> Hold -> Resume
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${mo.id}/approve`, headers: { authorization: `Bearer ${token}` } })).statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${mo.id}/start`, headers: { authorization: `Bearer ${token}` } })).statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${mo.id}/reserve`, headers: { authorization: `Bearer ${token}` } })).statusCode
    ).toBe(200);

    // Duplicate idempotent material issue -> returns same record & does NOT double-issue stock!
    const idemIssueKey = `iss-${suffix}-1`;
    const iss1 = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/issue`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        materialId: rawMaterialId,
        quantity: '25',
        movementKind: 'ISSUE',
        batchNumber: 'RM-LOT-01',
        idempotencyKey: idemIssueKey,
      },
    });
    expect(iss1.statusCode).toBe(201);
    const issDup = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/issue`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        materialId: rawMaterialId,
        quantity: '25',
        movementKind: 'ISSUE',
        batchNumber: 'RM-LOT-01',
        idempotencyKey: idemIssueKey,
      },
    });
    expect(issDup.statusCode).toBe(201);
    expect(issDup.json().data.id).toBe(iss1.json().data.id);

    // Issue Carton Box
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/manufacturing/orders/${mo.id}/issue`,
          headers: { authorization: `Bearer ${token}` },
          payload: { materialId: packingMaterialId, quantity: '10', movementKind: 'ISSUE' },
        })
      ).statusCode
    ).toBe(201);

    // Return 3 unused raw sheets (net raw issued = 22)
    const retRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/return`,
      headers: { authorization: `Bearer ${token}` },
      payload: { materialId: rawMaterialId, quantity: '3', reason: 'Unused sheet returned' },
    });
    expect(retRes.statusCode).toBe(201);

    // Hold and Resume
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${mo.id}/hold`, headers: { authorization: `Bearer ${token}` } })).json().data.status
    ).toBe('ON_HOLD');
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${mo.id}/resume`, headers: { authorization: `Bearer ${token}` } })).json().data.status
    ).toBe('IN_PROGRESS');

    // Update Routing Operation & Log Employee Labor
    const opId = mo.operations[0].id;
    const opUp = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manufacturing/operations/${opId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: 'COMPLETED', actualDurationMin: '62', actualHours: '1.03', completedQty: '10' },
    });
    expect(opUp.statusCode).toBe(200);
    expect(opUp.json().data.status).toBe('COMPLETED');

    const laborRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/employee-logs`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        employeeId: ownerEmpId,
        operationId: opId,
        shiftName: 'Day Shift A',
        workedHours: '2',
        hourlyRate: '25000',
        outputQty: '4',
      },
    });
    expect(laborRes.statusCode).toBe(201);
    expect(Number(laborRes.json().data.laborCost)).toBe(50000);

    // Partial output #1: 4 units, PENDING_QC -> Finished Goods stock MUST still be 0!
    const out1 = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/output`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        outputQty: '4',
        scrapQty: '1',
        batchNumber: `FG-BATCH-1-${suffix}`,
        qcDecision: 'PENDING_QC',
        defectCategory: 'Paint scratch',
        machineCost: '20000',
        overheadCost: '30000',
      },
    });
    expect(out1.statusCode).toBe(201);
    const output1Id = out1.json().data.id;
    expect(out1.json().data.qualityStatus).toBe('PENDING_QC');

    const fgBalBeforeQc = await prisma.stockBalance.findFirst({
      where: { organizationId: orgId, warehouseId, productId: finishedProductId },
    });
    expect(Number(fgBalBeforeQc?.onHand ?? 0)).toBe(0);

    // Inspect output1 FAILED first? No, keep it real: pass output1 -> releases 4 FG into stock & creates StockBatch!
    const qcPass = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/quality/inspect',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        productionOrderId: mo.id,
        productionOutputId: output1Id,
        productId: finishedProductId,
        batchNumber: `FG-BATCH-1-${suffix}`,
        inspectionType: 'FINISHED_GOODS',
        status: 'PASSED',
        inspectedQty: '4',
        passedQty: '4',
        failedQty: '0',
        checklist: [{ item: 'Dimensions OK', passed: true }],
      },
    });
    expect(qcPass.statusCode).toBe(201);

    const fgBalAfterQc1 = await prisma.stockBalance.findFirstOrThrow({
      where: { organizationId: orgId, warehouseId, productId: finishedProductId },
    });
    expect(Number(fgBalAfterQc1.onHand)).toBe(4);

    // Partial output #2: remaining 6 units with QC PASSED immediately + serial number -> completes MO!
    const out2 = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/output`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        outputQty: '6',
        batchNumber: `FG-BATCH-2-${suffix}`,
        serialNumber: `SN-CAB-${suffix}`,
        qcDecision: 'PASSED',
      },
    });
    expect(out2.statusCode).toBe(201);

    const moFinal = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/manufacturing/orders/${mo.id}`,
        headers: { authorization: `Bearer ${token}` },
      })
    ).json().data;
    expect(moFinal.status).toBe('COMPLETED');
    expect(Number(moFinal.completedQty)).toBe(10);
    expect(Number(moFinal.scrapQty)).toBe(1);
    // materialCost = 22*10000 + 10*2000 = 240,000; labor=50,000; machine=20,000; overhead=30,000 => total=340,000; unit=34,000
    expect(Number(moFinal.materialCost)).toBe(240000);
    expect(Number(moFinal.laborCost)).toBe(50000);
    expect(Number(moFinal.machineCost)).toBe(20000);
    expect(Number(moFinal.overheadCost)).toBe(30000);
    expect(Number(moFinal.totalCost)).toBe(340000);
    expect(Number(moFinal.unitCost)).toBe(34000);

    // Completed order edit lock: cannot issue or complete again (422)
    const lockedIssue = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${mo.id}/issue`,
      headers: { authorization: `Bearer ${token}` },
      payload: { materialId: rawMaterialId, quantity: '1' },
    });
    expect(lockedIssue.statusCode).toBe(422);

    // GL WIP clearing invariant: 1320 WIP clears to EXACT ZERO on completed order even with partial output + scrap!
    const wipBalanceRows = await prisma.$queryRaw<Array<{ net_wip: string }>>`
      SELECT COALESCE(SUM(jl."baseDebit" - jl."baseCredit"), 0)::numeric(18,4)::text AS net_wip
      FROM "JournalLine" jl
      JOIN "JournalEntry" je ON je.id = jl."journalEntryId"
      JOIN "AccountingAccount" ca ON ca.id = jl."accountId"
      WHERE je."organizationId" = ${orgId}::uuid
        AND je."referenceId" = ${mo.id}
        AND je.status = 'POSTED'
        AND ca.code = '1320'
    `;
    expect(Number(wipBalanceRows[0].net_wip)).toBe(0);

    // Traceability lookup by FG batch shows FG output + consumed RM-LOT-01 batch!
    const traceRes = await app.inject({
      method: 'GET',
      url: `/api/v1/manufacturing/traceability?batch=FG-BATCH-1-${suffix}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(traceRes.statusCode).toBe(200);
    expect(traceRes.json().data.forwardTrace.length).toBeGreaterThanOrEqual(1);
    expect(traceRes.json().data.forwardTrace[0].productionOrder.materialMovements.length).toBeGreaterThanOrEqual(1);
  });

  it('prevents concurrent raw-material negative stock oversell & supports full MO cancellation + execution reversal', async () => {
    const app = await appPromise;

    const bomsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
    });
    const bom2 = bomsRes.json().data.find(
      (b: { productId: string; version: number }) => b.productId === finishedProductId && b.version === 2
    );
    expect(bom2).toBeTruthy();

    // Order A: Cancel after reservation -> verifies reservation released!
    const cancelMoRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: { bomId: bom2.id, warehouseId, branchId: branch1Id, plannedQty: '5', status: 'PLANNED' },
    });
    expect(cancelMoRes.statusCode).toBe(201);
    const cancelMoId = cancelMoRes.json().data.id;
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${cancelMoId}/reserve`, headers: { authorization: `Bearer ${token}` } })).statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${cancelMoId}/cancel`, headers: { authorization: `Bearer ${token}` } })).json().data.status
    ).toBe('CANCELLED');
    const activeAfterCancel = await prisma.stockReservation.count({
      where: { organizationId: orgId, referenceId: cancelMoId, status: 'ACTIVE' },
    });
    expect(activeAfterCancel).toBe(0);

    // Order B: Concurrent over-issue test on subMaterialId (40 units in stock) -> two parallel 25-unit issues
    const concMoRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: { bomId: bom2.id, warehouseId, branchId: branch1Id, plannedQty: '2', status: 'PLANNED' },
    });
    const concMoId = concMoRes.json().data.id;
    await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${concMoId}/approve`, headers: { authorization: `Bearer ${token}` } });
    await app.inject({ method: 'POST', url: `/api/v1/manufacturing/orders/${concMoId}/start`, headers: { authorization: `Bearer ${token}` } });

    const [c1, c2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/manufacturing/orders/${concMoId}/issue`,
        headers: { authorization: `Bearer ${token}` },
        payload: { materialId: subMaterialId, quantity: '25', movementKind: 'SUBSTITUTE' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/manufacturing/orders/${concMoId}/issue`,
        headers: { authorization: `Bearer ${token}` },
        payload: { materialId: subMaterialId, quantity: '25', movementKind: 'SUBSTITUTE' },
      }),
    ]);
    const codes = [c1.statusCode, c2.statusCode].sort();
    expect(codes).toEqual([201, 409]);

    const subBal = await prisma.stockBalance.findFirstOrThrow({
      where: { organizationId: orgId, warehouseId, productId: subMaterialId },
    });
    expect(Number(subBal.onHand)).toBe(15); // 40 - 25 = 15, NEVER negative!

    // Produce 2 units & then execute FULL REVERSAL -> FG returned out & raw material restored!
    const fgBefore = Number(
      (await prisma.stockBalance.findFirstOrThrow({ where: { organizationId: orgId, warehouseId, productId: finishedProductId } })).onHand
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/manufacturing/orders/${concMoId}/output`,
          headers: { authorization: `Bearer ${token}` },
          payload: { outputQty: '2', qcDecision: 'PASSED', batchNumber: `FG-REV-${suffix}` },
        })
      ).statusCode
    ).toBe(201);

    const revRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${concMoId}/reverse`,
      headers: { authorization: `Bearer ${token}` },
      payload: { reason: 'Customer cancelled batch order' },
    });
    expect(revRes.statusCode).toBe(200);
    expect(revRes.json().data.status).toBe('CANCELLED');

    const fgAfterRev = Number(
      (await prisma.stockBalance.findFirstOrThrow({ where: { organizationId: orgId, warehouseId, productId: finishedProductId } })).onHand
    );
    const subAfterRev = Number(
      (await prisma.stockBalance.findFirstOrThrow({ where: { organizationId: orgId, warehouseId, productId: subMaterialId } })).onHand
    );
    expect(fgAfterRev).toBe(fgBefore);
    expect(subAfterRev).toBe(40);
  });

  it('computes MRP net requirements, detects shortages, preserves runs, creates Draft PR, and serves all 16 reports + CSV', async () => {
    const app = await appPromise;

    const bomsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/manufacturing/boms',
      headers: { authorization: `Bearer ${token}` },
    });
    const bom2 = bomsRes.json().data.find(
      (b: { productId: string; version: number }) => b.productId === finishedProductId && b.version === 2
    );

    // Plan large MO (200 units => needs 440 steel sheets, stock is 228 + safety minStock 50 => shortage!)
    const bigMo = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/orders',
      headers: { authorization: `Bearer ${token}` },
      payload: { bomId: bom2.id, warehouseId, branchId: branch1Id, plannedQty: '200', status: 'PLANNED' },
    });
    expect(bigMo.statusCode).toBe(201);

    const mrpRes = await app.inject({
      method: 'POST',
      url: '/api/v1/manufacturing/mrp/run',
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId, branchId: branch1Id, notes: 'Weekly shortage check' },
    });
    expect(mrpRes.statusCode).toBe(201);
    const mrpRun = mrpRes.json().data;
    expect(mrpRun.lines.length).toBeGreaterThanOrEqual(2);
    const steelLine = mrpRun.lines.find((l: { materialId: string }) => l.materialId === rawMaterialId);
    expect(Number(steelLine.netRequirement)).toBeGreaterThan(0);
    expect(steelLine.suggestionType).toBe('PURCHASE');

    // Handoff shortage explicitly to DRAFT PurchaseRequest
    const prRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/mrp/runs/${mrpRun.id}/create-pr`,
      headers: { authorization: `Bearer ${token}` },
      payload: { warehouseId },
    });
    expect(prRes.statusCode).toBe(201);
    expect(prRes.json().data.status).toBe('DRAFT');

    // All 16 Reports + Dashboard + CSV export
    const [dashRes, repRes, csvRes] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/manufacturing/dashboard', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/manufacturing/reports', headers: { authorization: `Bearer ${token}` } }),
      app.inject({ method: 'GET', url: '/api/v1/manufacturing/reports/export?report=costing', headers: { authorization: `Bearer ${token}` } }),
    ]);
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.json().data.totalOrders).toBeGreaterThanOrEqual(1);

    expect(repRes.statusCode).toBe(200);
    const rep = repRes.json().data;
    expect(rep.productionSummary).toBeTruthy();
    for (const key of [
      'orderReports',
      'planVsActual',
      'materialConsumption',
      'materialShortages',
      'bomCostAnalysis',
      'productionCostReport',
      'unitCostAnalysis',
      'workCenterUtilization',
      'employeeProductivity',
      'scrapAndWaste',
      'qualityControl',
      'wipValuation',
      'finishedGoods',
      'productionVariance',
      'batchTraceability',
    ]) {
      expect(Array.isArray(rep[key])).toBe(true);
    }

    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('OrderNumber,Product,MaterialCost');
  });

  it('enforces tenant isolation, RBAC (Cashier 403), branch scope (403), strict Zod validation & DB financial/stock invariants', async () => {
    const app = await appPromise;

    const myOrder = (
      await app.inject({ method: 'GET', url: '/api/v1/manufacturing/orders', headers: { authorization: `Bearer ${token}` } })
    ).json().data[0];

    // Cross-tenant isolation -> 404
    const foreignOrder = await app.inject({
      method: 'GET',
      url: `/api/v1/manufacturing/orders/${myOrder.id}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(foreignOrder.statusCode).toBe(404);

    // Cashier RBAC -> 403 on write/reports
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/manufacturing/mrp/run', headers: { authorization: `Bearer ${cashierToken}` }, payload: {} })).statusCode
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/manufacturing/reports', headers: { authorization: `Bearer ${cashierToken}` } })).statusCode
    ).toBe(403);

    // Branch-2 manager accessing Branch-1 MO -> 403
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/manufacturing/orders/${myOrder.id}`,
          headers: { authorization: `Bearer ${branch2ManagerToken}` },
        })
      ).statusCode
    ).toBe(403);

    // Mass-assignment / negative quantity validation -> 400
    const negRes = await app.inject({
      method: 'POST',
      url: `/api/v1/manufacturing/orders/${myOrder.id}/issue`,
      headers: { authorization: `Bearer ${token}` },
      payload: { materialId: rawMaterialId, quantity: '-5', organizationId: 'fake' },
    });
    expect(negRes.statusCode).toBe(400);

    // Financial invariant: every JournalEntry generated for this org has exact SUM(baseDebit) === SUM(baseCredit)
    const unbalanced = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT je.id
      FROM "JournalEntry" je
      JOIN "JournalLine" jl ON jl."journalEntryId" = je.id
      WHERE je."organizationId" = ${orgId}::uuid
      GROUP BY je.id
      HAVING ABS(SUM(jl."baseDebit") - SUM(jl."baseCredit")) > 0.0001
    `;
    expect(unbalanced).toHaveLength(0);

    // Stock invariant: SUM(StockMovement.quantityDelta) === StockBalance.onHand
    const stockDiffs = await prisma.$queryRaw<Array<{ productId: string }>>`
      SELECT sb."productId"
      FROM "StockBalance" sb
      JOIN (
        SELECT "warehouseId", "productId", SUM("quantityDelta") AS net_qty
        FROM "StockMovement"
        WHERE "organizationId" = ${orgId}::uuid
        GROUP BY "warehouseId", "productId"
      ) sm ON sm."warehouseId" = sb."warehouseId" AND sm."productId" = sb."productId"
      WHERE sb."organizationId" = ${orgId}::uuid
        AND ABS(sb."onHand" - sm.net_qty) > 0.0001
    `;
    expect(stockDiffs).toHaveLength(0);
  });
});
