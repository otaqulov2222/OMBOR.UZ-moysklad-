# PRODUCTION COSTING RULES — OMBOR.UZ

## 1. Cost Components
Every `ProductionOrder` tracks five `Decimal(19,4)` accumulators via `computeProductionCostSummary` (`packages/shared/src/manufacturing.ts`):
$$\text{totalCost} = \text{materialCost} + \text{laborCost} + \text{machineCost} + \text{overheadCost} + \text{additionalCost}$$
$$\text{unitCost} = \begin{cases} \dfrac{\text{totalCost}}{\text{acceptedQty}} & \text{if } \text{acceptedQty} > 0 \\ 0 & \text{otherwise} \end{cases}$$

## 2. Accumulation Sources
- **Material Cost (`materialCost`)**: Sum of `(issuedQty - returnedQty) * unitCost` at each raw/substitute `PRODUCTION_OUT` movement (`Product.purchasePrice` fallback `0`). Auto-proportional issue runs if output is recorded without manual issues.
- **Direct Labor (`laborCost`)**: `ProductionEmployeeLog` (`workedHours * hourlyRate`) or direct `laborCost` entered on `ProductionOutput`.
- **Machine Cost (`machineCost`)**: Direct machine allocation or `WorkCenter` rates passed on output.
- **Overhead & Additional (`overheadCost`, `additionalCost`)**: Allocated on output or single-step `complete` (`bom.overheadCost`).

## 3. WIP Absorption & Exact Completion Clearing (`1320`)
- Implemented via `computeFgWipRelease(tx, ...)` in [execution.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/execution.service.ts):
  - Queries actual net `1320 (WIP)` posted balance (`SUM(baseDebit - baseCredit)`) inside the SQL transaction for `referenceId = order.id`.
  - Scrap write-offs (`DR 5410 / CR 1320`) are posted before FG receipt.
  - On partial accepted output (`accepted < plannedQty`), transfers proportional delta capped by remaining `1320` balance.
  - When cumulative accepted quantity reaches `plannedQty` (`COMPLETED`), transfers the exact remaining positive `1320` balance so account `1320` clears to **`0.0000`** with zero rounding drift or negative WIP over-absorption.
