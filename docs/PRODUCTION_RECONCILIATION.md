# PRODUCTION RECONCILIATION — OMBOR.UZ

Verified PostgreSQL SQL invariants across Phase 8 runs (`ombor-postgres`):

## 1. Stock Balance vs. Stock Movement Ledger
```sql
SELECT COUNT(*) AS phase8_stock_balance_mismatches
FROM "StockBalance" sb
JOIN "Organization" o ON o.id = sb."organizationId"
JOIN (
  SELECT "warehouseId", "productId", SUM("quantityDelta") AS net_qty
  FROM "StockMovement"
  GROUP BY "warehouseId", "productId"
) sm ON sm."warehouseId" = sb."warehouseId" AND sm."productId" = sb."productId"
WHERE (o.name LIKE 'Phase8%' OR o.name LIKE 'Playwright Mfg%')
  AND ABS(sb."onHand" - sm.net_qty) > 0.0001;
```
Observed output: `0`.

## 2. Double-Entry Journal Balance & Global Trial Balance
```sql
SELECT COUNT(*) AS unbalanced_journals ... -- Observed output: 0
SELECT COALESCE(SUM(jl."baseDebit" - jl."baseCredit"), 0)::numeric(18,4) AS global_trial_balance_diff ... -- Observed output: 0.0000
```

## 3. WIP (`1320`) Clearing on Completed Production Orders
```sql
SELECT po."orderNumber", o.name AS org_name, po."totalCost",
       COALESCE(SUM(CASE WHEN ca.code = '1320' THEN jl."baseDebit" - jl."baseCredit" ELSE 0 END), 0)::numeric(18,4) AS net_wip_1320,
       COALESCE(SUM(CASE WHEN ca.code = '1310' AND je."referenceType" = 'PRODUCTION_FG_RECEIPT' THEN jl."baseDebit" - jl."baseCredit" ELSE 0 END), 0)::numeric(18,4) AS fg_received_1310,
       COALESCE(SUM(CASE WHEN ca.code = '5410' AND je."referenceType" = 'PRODUCTION_SCRAP' THEN jl."baseDebit" - jl."baseCredit" ELSE 0 END), 0)::numeric(18,4) AS scrap_5410
FROM "ProductionOrder" po ...
```
Observed output for latest verified runs after `computeFgWipRelease` update:
- `Playwright Mfg Org mx5profc` (`MO-000001`): `totalCost = 75000.0000`, `net_wip_1320 = 0.0000`, `fg_received_1310 = 75000.0000`, `scrap_5410 = 0.0000`
- `Phase8 Mfg Org mx5pqfwf` (`MO-000001`): `totalCost = 340000.0000`, `net_wip_1320 = 0.0000`, `fg_received_1310 = 306000.0000`, `scrap_5410 = 34000.0000`

## 4. Treasury Ledger Parity
`phase8_treasury_mismatches = 0`.
