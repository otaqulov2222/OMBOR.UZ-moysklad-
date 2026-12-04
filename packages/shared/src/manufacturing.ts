import { d, type DecimalInput } from './decimal.js';

export interface BomLineCalcInput {
  materialId: string;
  quantity: DecimalInput;
  scrapPct?: DecimalInput;
}

export interface BomRequirementResult {
  materialId: string;
  baseQty: string;
  wasteQty: string;
  totalRequiredQty: string;
}

/**
 * Computes exact gross material requirements for a planned output batch with waste/scrap allowance.
 */
export function computeBomRequirements(params: {
  bomOutputQty: DecimalInput;
  plannedQty: DecimalInput;
  items: BomLineCalcInput[];
}): BomRequirementResult[] {
  const bomOut = d(params.bomOutputQty);
  const planned = d(params.plannedQty);
  if (bomOut.lessThanOrEqualTo(0)) throw new Error('BOM output quantity must be positive');
  if (planned.lessThanOrEqualTo(0)) throw new Error('Planned quantity must be positive');

  const ratio = planned.div(bomOut);
  return params.items.map((item) => {
    const qty = d(item.quantity);
    if (qty.lessThanOrEqualTo(0)) throw new Error('BOM component quantity must be positive');
    const scrapPct = d(item.scrapPct ?? 0);
    if (scrapPct.isNegative() || scrapPct.greaterThan(100)) {
      throw new Error('Expected waste percentage must be between 0 and 100');
    }
    const base = qty.times(ratio);
    const waste = base.times(scrapPct).div(100);
    const total = base.plus(waste);
    return {
      materialId: item.materialId,
      baseQty: base.toFixed(4),
      wasteQty: waste.toFixed(4),
      totalRequiredQty: total.toFixed(4),
    };
  });
}

/**
 * Guards against circular multi-level BOM dependencies (e.g., Product A -> Product B -> Product A).
 * Returns true if cycle detected.
 */
export function hasBomCycle(params: {
  finishedProductId: string;
  directMaterialIds: string[];
  bomGraph: Map<string, string[]>;
}): boolean {
  const { finishedProductId, directMaterialIds, bomGraph } = params;
  if (directMaterialIds.includes(finishedProductId)) return true;

  const visited = new Set<string>();
  const stack = [...directMaterialIds];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === finishedProductId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const children = bomGraph.get(current) ?? [];
    for (const child of children) {
      if (child === finishedProductId) return true;
      if (!visited.has(child)) stack.push(child);
    }
  }
  return false;
}

export interface MrpCalcInput {
  grossRequirement: DecimalInput;
  onHandStock: DecimalInput;
  reservedStock: DecimalInput;
  confirmedIncoming: DecimalInput;
  otherCommitments?: DecimalInput;
  safetyStock?: DecimalInput;
  minOrderQty?: DecimalInput;
}

export interface MrpCalcResult {
  availableStock: string;
  netRequirement: string;
  suggestedQty: string;
  hasShortage: boolean;
}

/**
 * Single non-double-counted MRP Net Requirement calculation:
 * availableStock = max(0, onHandStock - reservedStock)
 * netRequirement = max(0, grossRequirement - availableStock - confirmedIncoming + otherCommitments + safetyStock)
 */
export function computeNetMrpRequirement(input: MrpCalcInput): MrpCalcResult {
  const gross = d(input.grossRequirement);
  const onHand = d(input.onHandStock);
  const reserved = d(input.reservedStock);
  const incoming = d(input.confirmedIncoming);
  const other = d(input.otherCommitments ?? 0);
  const safety = d(input.safetyStock ?? 0);
  const moq = d(input.minOrderQty ?? 0);

  const rawAvail = onHand.minus(reserved);
  const available = rawAvail.greaterThan(0) ? rawAvail : d(0);

  const rawNet = gross.minus(available).minus(incoming).plus(other).plus(safety);
  const net = rawNet.greaterThan(0) ? rawNet : d(0);
  const hasShortage = net.greaterThan(0);

  let suggested = net;
  if (hasShortage && moq.greaterThan(net)) {
    suggested = moq;
  }

  return {
    availableStock: available.toFixed(4),
    netRequirement: net.toFixed(4),
    suggestedQty: suggested.toFixed(4),
    hasShortage,
  };
}

export interface ProductionCostInput {
  materialCost: DecimalInput;
  laborCost: DecimalInput;
  machineCost: DecimalInput;
  overheadCost: DecimalInput;
  additionalCost?: DecimalInput;
  acceptedQty: DecimalInput;
  standardUnitCost?: DecimalInput;
}

export interface ProductionCostSummary {
  totalCost: string;
  unitCost: string;
  standardTotalCost: string;
  costVariance: string;
}

export function computeProductionCostSummary(input: ProductionCostInput): ProductionCostSummary {
  const mat = d(input.materialCost);
  const lab = d(input.laborCost);
  const mac = d(input.machineCost);
  const ovh = d(input.overheadCost);
  const add = d(input.additionalCost ?? 0);
  const qty = d(input.acceptedQty);

  const totalCost = mat.plus(lab).plus(mac).plus(ovh).plus(add);
  const unitCost = qty.greaterThan(0) ? totalCost.div(qty) : d(0);
  const stdUnit = d(input.standardUnitCost ?? 0);
  const standardTotal = stdUnit.times(qty);
  const variance = totalCost.minus(standardTotal);

  return {
    totalCost: totalCost.toFixed(4),
    unitCost: unitCost.toFixed(4),
    standardTotalCost: standardTotal.toFixed(4),
    costVariance: variance.toFixed(4),
  };
}
