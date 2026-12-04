# BOM AND ROUTING SPECIFICATION — OMBOR.UZ

## 1. Bill of Materials (BOM) Versioning
- Model: `BillOfMaterials` linked to target `Product` (optional `ProductVariant`), with monotonic `version` per product, `parentBomId`, `status` (`DRAFT`, `APPROVED`, `ARCHIVED`), `outputQty`, `overheadCost`, `standardLaborCost`, and `standardMachineCost`.
- Only non-archived, active BOMs can be used to create new `ProductionOrder` records (`422 BOM_NOT_ACTIVE`).
- Cloning (`POST /api/v1/manufacturing/boms/:id/clone`) creates `version = max + 1` in `DRAFT` preserving all `BomItem` and `BomRoutingStep` definitions.
- Version comparison (`GET /api/v1/manufacturing/boms/compare?baseId=&targetId=`) computes per-component quantity deltas (`ADDED`, `REMOVED`, `MODIFIED`, `UNCHANGED`), overhead delta, and routing count delta.

## 2. BOM Line Calculation & Substitutes
- Formula in `computeBomRequirements`:
  `totalRequiredQty = (plannedQty / bomOutputQty) * itemQuantity * (1 + scrapPct / 100)`
- Supports `substituteMaterialId` and nested `subBomId` for multi-level subassemblies.

## 3. Circular Dependency Protection
- `hasBomCycle(rootProductId, bomEdges)` traverses directed product->component edges via DFS before committing `createBomVersioned`.
- Self-cycles or transitive cycles throw HTTP `422 BOM_CYCLE_DETECTED`.

## 4. Production Order BOM Snapshot Immutability
- On `createProductionOrder`, the exact BOM header and item quantities are frozen into `ProductionOrder.bomSnapshotJson` along with copied `ProductionMaterialLine` and `ProductionOrderOperation` rows.
- Archiving or cloning a BOM afterward never mutates existing orders.

## 5. Work Centers & Routing Steps
- `WorkCenter` models workshop capacity (`dailyCapacityHours`, `hourlyRate`, `machineHourlyRate`, optional `branchId` and `warehouseId`).
- `BomRoutingStep` defines ordered operations (`sequence`, `name`, `setupTimeMin`, `runTimeMinPerUnit`, `laborHoursPerUnit`, `expectedOutputPct`).
- Each MO tracks real execution via `ProductionOrderOperation` (`PENDING -> IN_PROGRESS -> COMPLETED / ON_HOLD`, `actualDurationMin`, `actualHours`, `completedQty`).
