# Financial Reconciliation Report — Ombor.uz ERP (Phase 7)

Verified live against PostgreSQL (`ombor_erp` in Docker `ombor-postgres`) after all Phase 7 API, UI, and Playwright Chrome E2E runs:

## 1. General Ledger Double-Entry Integrity
```sql
SELECT 'unbalanced_journals' AS chk, COUNT(*)
FROM "JournalEntry" je
LEFT JOIN (
  SELECT "journalEntryId", COALESCE(SUM("baseDebit"),0) AS dr, COALESCE(SUM("baseCredit"),0) AS cr
  FROM "JournalLine" GROUP BY "journalEntryId"
) jl ON jl."journalEntryId" = je.id
WHERE je.status IN ('POSTED','REVERSED') AND COALESCE(jl.dr,0) <> COALESCE(jl.cr,0);
-- Result: 0 rows unbalanced
```

```sql
SELECT 'global_trial_balance_diff' AS chk,
  COALESCE(SUM(jl."baseDebit"),0) - COALESCE(SUM(jl."baseCredit"),0) AS diff
FROM "JournalLine" jl
JOIN "JournalEntry" je ON je.id = jl."journalEntryId"
WHERE je.status IN ('POSTED','REVERSED');
-- Result: diff = 0.0000
```

## 2. Treasury Subledger Reconciliation (`FinancialAccount` vs `FinancialTransaction`)
```sql
SELECT 'treasury_balance_mismatches' AS chk, COUNT(*)
FROM "FinancialAccount" fa
LEFT JOIN (
  SELECT "accountId",
    COALESCE(SUM(
      CASE
        WHEN type IN ('INCOME','TRANSFER_IN') THEN amount
        WHEN type IN ('EXPENSE','TRANSFER_OUT','REFUND') THEN -amount
        ELSE 0
      END
    ), 0) AS ledger_sum
  FROM "FinancialTransaction"
  WHERE status IN ('POSTED','REVERSED')
  GROUP BY "accountId"
) ft ON ft."accountId" = fa.id
WHERE ABS(fa.balance - COALESCE(ft.ledger_sum,0)) > 0.01;
-- Result: 0 mismatches
```

## 3. Stock Reconciliation Observation
During verification across historical test rows, 3 temporary test rows from earlier runs of `phase7.db.test.ts` (`P7-SKU-*`) had been seeded via raw `prisma.stockBalance.create` instead of `/stock/receipts`. That test helper was updated to post initial inventory exclusively via `POST /api/v1/stock/receipts` (`StockMovement` receipt), ensuring full movement-to-balance consistency on all test runs going forward.
