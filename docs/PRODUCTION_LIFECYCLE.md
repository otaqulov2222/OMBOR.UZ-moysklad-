# PRODUCTION LIFECYCLE — OMBOR.UZ

## 1. State Machine
`ProductionOrder.status` transitions:
- `DRAFT -> PLANNED` (`POST /manufacturing/orders/:id/plan`)
- `DRAFT | PLANNED -> APPROVED` (`POST /manufacturing/orders/:id/approve`)
- `PLANNED | APPROVED -> IN_PROGRESS` (`POST /manufacturing/orders/:id/start`, or automatically on material issue when `APPROVED`)
- `IN_PROGRESS | PARTIALLY_COMPLETED -> ON_HOLD` (`POST /manufacturing/orders/:id/hold`)
- `ON_HOLD -> IN_PROGRESS | PARTIALLY_COMPLETED` (`POST /manufacturing/orders/:id/resume`)
- `APPROVED | IN_PROGRESS | PARTIALLY_COMPLETED -> PARTIALLY_COMPLETED | COMPLETED` (via `POST /manufacturing/orders/:id/output` or QC inspection release)
- `DRAFT | PLANNED | APPROVED | IN_PROGRESS | ON_HOLD` (without accepted FG output) -> `CANCELLED` (`POST /manufacturing/orders/:id/cancel`, releases active `StockReservation`s)
- Full execution reversal (`POST /manufacturing/orders/:id/reverse`) -> `CANCELLED` (reverses FG stock, restores exact net raw/substitute materials consumed from `StockMovement`, and reverses all `POSTED` GL journals).

## 2. Material Reservation, Issue & Return
- `POST /manufacturing/orders/:id/reserve` calls WMS `reserveStock` with `referenceType = 'PRODUCTION_ORDER'`.
- `POST /manufacturing/orders/:id/issue` accepts `ISSUE`, `ADDITIONAL_ISSUE`, or `SUBSTITUTE` with `idempotencyKey`, decrements active reservation proportionally, posts WMS `PRODUCTION_OUT` (`StockMovement` + `StockBalance` row lock), and debits `1320 WIP` / credits `1310 Inventory`.
- `POST /manufacturing/orders/:id/return` returns unused raw materials via `RETURN_IN` and credits `1320 WIP` / debits `1310 Inventory`.
- `COMPLETED` and `CANCELLED` orders reject state mutations or extra material issues with `422 ORDER_ALREADY_COMPLETED`.

## 3. Output, QC Gate & Lot Traceability
- When `ManufacturingSettings.requireQcBeforeReceipt = true` (default) or `qcDecision = 'PENDING_QC'`, `ProductionOutput` is saved without entering sellable FG inventory until `POST /manufacturing/quality/inspect` approves it with `status = 'PASSED'`.
- `FAILED` or `REWORK` decisions **never** credit sellable warehouse stock (`StockBalance.onHand` remains unchanged).
- Upon `PASSED`, WMS records `PRODUCTION_IN`, upserts `StockBatch`, optionally creates `SerialNumber` (`IN_STOCK`), and transfers WIP to Finished Goods (`DR 1310 / CR 1320`).
- `GET /manufacturing/traceability?batch=` supports both forward lookup (Finished Batch -> Source MO -> Raw Material Batches) and reverse lookup (Raw Batch -> Production Orders -> Finished Batches).
