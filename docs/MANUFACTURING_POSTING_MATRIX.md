# MANUFACTURING ACCOUNTING POSTING MATRIX — OMBOR.UZ

All manufacturing GL entries post atomically via `postJournalByCodes` inside the same `prisma.$transaction` as stock and production state mutations, enforcing `SUM(baseDebit) === SUM(baseCredit)` and idempotency keys (`je:*`).

| Event | Reference Type | Debit Account | Credit Account | Amount Formula | Idempotency Key |
|---|---|---|---|---|---|
| Raw / Substitute Material Issue | `PRODUCTION_MATERIAL_ISSUE` | `1320` Work in Progress (WIP) | `1310` Merchandise Inventory | `issuedQty * unitCost` | `je:<idemKey>` / `je:auto-iss:<idemKey>` |
| Unused Material Return | `PRODUCTION_MATERIAL_RETURN` | `1310` Merchandise Inventory | `1320` Work in Progress (WIP) | `returnedQty * unitCost` | `je:<idemKey>` |
| Direct Labor Logged (`employee-logs`) | `PRODUCTION_COST_ALLOCATION` | `1320` Work in Progress (WIP) | `5120` Direct Labor & Mfg Overhead | `workedHours * hourlyRate` | `je:labor:<log.id>` |
| Conversion / Machine / Overhead on Output | `PRODUCTION_COST_ALLOCATION` | `1320` Work in Progress (WIP) | `5120` Direct Labor & Mfg Overhead | `labor + machine + overhead + additional` | `je:conv:<idemKey>` |
| Scrap Write-Off | `PRODUCTION_SCRAP` | `5410` Write-Off & Loss Expense | `1320` Work in Progress (WIP) | `scrapQty * unitCost` | `je:scrap:<idemKey>` |
| Finished Goods Receipt (Output or QC Pass) | `PRODUCTION_FG_RECEIPT` | `1310` Merchandise Inventory | `1320` Work in Progress (WIP) | `computeFgWipRelease(1320 remaining)` | `je:fg:<idemKey>` / `je:qc-pass:<out.id>` |
| Full Production Order Reversal | Reversal Journal (`REVERSED` original + offset JE) | Contra of each linked JE | Contra of each linked JE | Exact mirror via `reversePostedJournalEntry` | Reverse sequence in tx |

> Missing system COA codes (`1320`, `5120`) on pre-existing Phase 1–7 organizations are automatically backfilled by `ensureDefaultChartOfAccounts` in [accounting.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/finance/accounting.service.ts).
