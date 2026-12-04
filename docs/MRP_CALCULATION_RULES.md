# MRP CALCULATION RULES — OMBOR.UZ

## 1. Net Requirement Formula
Implemented in `computeNetMrpRequirement` (`packages/shared/src/manufacturing.ts`):
$$\text{AVAILABLE} = \max(0, \text{onHand} - \text{reserved})$$
$$\text{NET\_REQUIREMENT} = \max(0, \text{GROSS\_DEMAND} + \text{SAFETY\_STOCK} - \text{AVAILABLE} - \text{INCOMING\_CONFIRMED})$$

Where for each raw/component product across the selected scope:
- `GROSS_DEMAND`: Open planned material demand across `DRAFT`, `PLANNED`, `APPROVED`, `IN_PROGRESS`, `ON_HOLD`, `PARTIALLY_COMPLETED` Production Orders (`max(0, plannedQty - consumedQty)`).
- `AVAILABLE`: `StockBalance.onHand - StockBalance.reserved` (scoped to `warehouseId` if provided, else organization-wide).
- `INCOMING_CONFIRMED`: Confirmed open `PurchaseOrder` quantities (`APPROVED`, `ORDERED`, `PARTIALLY_RECEIVED`: `orderedQty - receivedQty`).
- `SAFETY_STOCK`: `Product.minStock`.

## 2. Shortage Action Suggestion
- If `NET_REQUIREMENT > 0`: `suggestionType = 'PURCHASE'`, `suggestedQty = NET_REQUIREMENT`.
- Otherwise: `suggestionType = 'OK'`, `suggestedQty = 0`.

## 3. Historical MRP Runs & Procurement Handoff
- `POST /api/v1/manufacturing/mrp/run` creates an immutable `MrpRun` (`MRP-000001`, etc.) with `MrpLine` snapshots.
- **Safety boundary:** Running MRP **never** auto-creates or auto-approves Purchase Orders.
- When a user explicitly triggers `POST /api/v1/manufacturing/mrp/runs/:id/create-pr`, unlinked shortage lines (`suggestionType === 'PURCHASE'` and `linkedPurchaseRequestId === null`) are converted into a `DRAFT` `PurchaseRequest` via `nextDocumentNumber(tx, orgId, 'PURCHASE_REQUEST', 'PR')` and linked via `linkedPurchaseRequestId` (`422 NO_MRP_SHORTAGES` if no unlinked shortages remain).
