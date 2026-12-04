# PHASE 8 — MANUFACTURING & PRODUCTION MANAGEMENT IMPLEMENTATION PLAN

## 1. Architecture Strategy & Module Decomposition
Phase 8 transforms `manufacturing` into an enterprise ERP manufacturing module integrated natively with **Catalog (Phase 2)**, **Warehouse Stock Ledger & Batches/Serials (Phase 1–2)**, **Procurement Purchase Requests (Phase 3)**, **Employees (Phase 1)**, and **Double-Entry Accounting (Phase 7)**:

- **Shared Domain Engine (`packages/shared/src/manufacturing.ts`):** Pure Decimal calculations (`computeBomRequirements`, `hasBomCycle`, `computeNetMrpRequirement`, `computeProductionCostSummary`) plus 15 granular RBAC permissions (`packages/shared/src/permissions.ts`) and GL WIP/Overhead COA accounts (`1320`, `5120`).
- **Additive Database Schema (`apps/api/prisma/schema.prisma`):** Extends `WorkCenter`, `BillOfMaterials` (versioning, variants, effective dates, cloning, routing steps), `BomItem` (substitutes, subassemblies), and `ProductionOrder` (`DRAFT -> PLANNED -> APPROVED -> IN_PROGRESS -> PARTIALLY_COMPLETED / ON_HOLD -> COMPLETED / CANCELLED`, immutable BOM snapshot), and adds `BomRoutingStep`, `ProductionOrderOperation`, `ProductionMaterialLine`, `ProductionMaterialMovement`, `ProductionOutput`, `QualityInspection`, `ProductionCostAllocation`, `ProductionEmployeeLog`, `MrpRun`, `MrpLine`, `ManufacturingSettings`.
- **Backend Modules (`apps/api/src/modules/manufacturing/`):**
  - `bom.service.ts` — BOM versioning, clone, diff comparison, approval/archival, multi-level cycle guard, Work Center CRUD.
  - `mrp.service.ts` — Deterministic MRP (`GROSS - AVAILABLE - INCOMING + COMMITMENTS + SAFETY`), shortage report, history preservation, explicit user-triggered `DRAFT` Purchase Request handoff (`POST /mrp/runs/:id/create-pr`).
  - `execution.service.ts` — Lifecycle state machine, material reservation/issue/partial issue/return/substitute/scrap via `applyStockMovement` & `reserveStock`, operation tracking, partial & final finished goods receipt with `StockBatch`/`SerialNumber` traceability & QC gate (`PASSED` required for salable receipt), employee time/output logs, and Finance GL postings (`DR 1320 WIP / CR 1310 Raw`, `DR 1320 WIP / CR 5120 Absorbed`, `DR 1310 FG / CR 1320 WIP`, `DR 5410 Scrap / CR 1320 WIP`, and full Reversal).
  - `reports.service.ts` — Dashboard KPIs + all 16 Manufacturing Reports + RFC-4180 CSV export.
  - `routes.ts` — Multi-tenant, branch-scoped, permission-enforced REST endpoints.
- **Frontend Hub (`apps/web/src/pages/ManufacturingHubPage.tsx` & `ManufacturingReportsTab.tsx`):** Clean bilingual (`uz` default + `ru`) interface supporting both quick small-workshop flow and enterprise BOM versioning, routing, Kanban/list, MRP, QC, traceability, costing, and 16 reports.
