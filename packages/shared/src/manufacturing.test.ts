import { describe, it, expect } from 'vitest';
import {
  computeBomRequirements,
  hasBomCycle,
  computeNetMrpRequirement,
  computeProductionCostSummary,
} from './manufacturing.js';

describe('Phase 8 Manufacturing Domain Engine (BOM, Cycle, MRP, Costing)', () => {
  it('calculates BOM requirements with exact Decimal waste percentages', () => {
    const reqs = computeBomRequirements({
      bomOutputQty: '2',
      plannedQty: '10',
      items: [
        { materialId: 'mat-a', quantity: '1.5', scrapPct: '10' },
        { materialId: 'mat-b', quantity: '0.25', scrapPct: '0' },
      ],
    });
    expect(reqs[0].baseQty).toBe('7.5000');
    expect(reqs[0].wasteQty).toBe('0.7500');
    expect(reqs[0].totalRequiredQty).toBe('8.2500');
    expect(reqs[1].totalRequiredQty).toBe('1.2500');
  });

  it('detects direct and transitive multi-level BOM circular dependencies', () => {
    const graph = new Map<string, string[]>([
      ['sub-b', ['raw-c']],
      ['sub-a', ['sub-b']],
    ]);
    // Self-reference
    expect(hasBomCycle({ finishedProductId: 'prod-1', directMaterialIds: ['prod-1'], bomGraph: graph })).toBe(true);
    // Transitive cycle: sub-b -> prod-1 -> sub-b
    graph.set('raw-c', ['prod-x']);
    expect(hasBomCycle({ finishedProductId: 'prod-x', directMaterialIds: ['sub-a'], bomGraph: graph })).toBe(true);
    // Clean acyclic DAG
    expect(hasBomCycle({ finishedProductId: 'final-fg', directMaterialIds: ['sub-a'], bomGraph: graph })).toBe(false);
  });

  it('computes net MRP requirements without double-counting reservations or incoming stock', () => {
    const res1 = computeNetMrpRequirement({
      grossRequirement: '100',
      onHandStock: '60',
      reservedStock: '20', // available = 40
      confirmedIncoming: '30',
      safetyStock: '10',
      minOrderQty: '50',
    });
    // 100 - 40 - 30 + 10 = 40; minOrderQty = 50 -> suggested = 50
    expect(res1.availableStock).toBe('40.0000');
    expect(res1.netRequirement).toBe('40.0000');
    expect(res1.suggestedQty).toBe('50.0000');
    expect(res1.hasShortage).toBe(true);

    const resOk = computeNetMrpRequirement({
      grossRequirement: '20',
      onHandStock: '50',
      reservedStock: '10', // available = 40 >= 20
      confirmedIncoming: '0',
    });
    expect(resOk.netRequirement).toBe('0.0000');
    expect(resOk.hasShortage).toBe(false);
  });

  it('computes total production cost, unit cost, and standard vs actual variance cleanly', () => {
    const summary = computeProductionCostSummary({
      materialCost: '500000',
      laborCost: '150000',
      machineCost: '50000',
      overheadCost: '50000',
      additionalCost: '0',
      acceptedQty: '25',
      standardUnitCost: '28000',
    });
    expect(summary.totalCost).toBe('750000.0000');
    expect(summary.unitCost).toBe('30000.0000');
    expect(summary.standardTotalCost).toBe('700000.0000');
    expect(summary.costVariance).toBe('50000.0000');
  });
});
