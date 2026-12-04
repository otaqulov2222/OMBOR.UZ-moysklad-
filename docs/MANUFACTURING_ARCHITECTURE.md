# MANUFACTURING ARCHITECTURE — OMBOR.UZ (PHASE 8)

## 1. Domain Overview
The Manufacturing & Production Management module (`apps/api/src/modules/manufacturing/*`) integrates Engineering (BOM & Routing), MRP Planning, Shop-Floor Execution (Material Issue/Return, Operations, Output), Quality Control, Cost Accounting (`1320 WIP`, `5120 Absorbed`, `1310 FG`, `5410 Scrap`), Lot Traceability, and 16 Manufacturing Reports into a unified multi-tenant ERP module.

## 2. Backend Module Layout
- [bom.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/bom.service.ts) — Multi-level BOM CRUD, circular dependency guard (`hasBomCycle`), BOM version cloning (`cloneBomNewVersion`), version comparison (`compareBomVersions`), and branch/org scope guards (`isOrgWideMfgAdmin`, `assertMfgBranchScope`, `buildMfgBranchWhere`).
- [mrp.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/mrp.service.ts) — Demand aggregation across planned/approved/in-progress orders, net requirement computation via `computeNetMrpRequirement`, `MrpRun` persistence, and explicit user handoff to `DRAFT` `PurchaseRequest` (`createPurchaseRequestFromMrp`).
- [execution.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/execution.service.ts) — Row-locked (`FOR UPDATE`) production order lifecycle (`createProductionOrder`, `transitionProductionOrder`, `reserveProductionMaterials`, `issueProductionMaterial`, `returnProductionMaterial`, `recordOutputWithQualityAndReceipt`, `inspectQualityAndReleaseOutput`, `reverseProductionOrderExecution`) plus atomic GL WIP/FG/Scrap posting (`computeFgWipRelease`).
- [reports.service.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/reports.service.ts) — Real-time KPI dashboard (`getManufacturingDashboard`), 16 analytics tables (`getAllManufacturingReports`), and forward/reverse lot traceability (`traceManufacturingBatch`).
- [routes.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/src/modules/manufacturing/routes.ts) — Strict Zod-validated Fastify routes enforcing granular RBAC (`PERMISSIONS.MANUFACTURING_*`) and CSV export.

## 3. Shared Pure Domain Logic & Localization
- [manufacturing.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/packages/shared/src/manufacturing.ts) — Pure `Decimal`-backed helpers (`computeBomRequirements`, `hasBomCycle`, `computeNetMrpRequirement`, `computeProductionCostSummary`).
- [permissions.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/packages/shared/src/permissions.ts) — 13 granular `manufacturing:*` permissions + `MANUFACTURING_READ` / `MANUFACTURING_WRITE`.
- [uz.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/packages/shared/src/i18n/uz.ts), [ru.ts](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/packages/shared/src/i18n/ru.ts) — Full Uzbek and Russian translations + error codes (`BOM_CYCLE_DETECTED`, `NO_MRP_SHORTAGES`, `BOM_NOT_ACTIVE`, `ORDER_ALREADY_COMPLETED`, `INSUFFICIENT_WIP_ISSUED`).

## 4. Database Schema Additions
Migration: `20261202095200_phase8_manufacturing` ([migration.sql](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/api/prisma/migrations/20261202095200_phase8_manufacturing/migration.sql)).
- Extended: `WorkCenter`, `BillOfMaterials`, `BomItem`, `ProductionOrder`.
- Added: `BomRoutingStep`, `ProductionOrderOperation`, `ProductionMaterialLine`, `ProductionMaterialMovement`, `ProductionOutput`, `QualityInspection`, `ProductionCostAllocation`, `ProductionEmployeeLog`, `MrpRun`, `MrpLine`, `ManufacturingSettings`.

## 5. Frontend Hub
Routes under `/manufacturing/*` ([App.tsx](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/web/src/App.tsx)):
- [ManufacturingHubPage.tsx](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/web/src/pages/ManufacturingHubPage.tsx)
- [ManufacturingNavBar.tsx](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/web/src/components/ManufacturingNavBar.tsx)
- [ManufacturingReportsTab.tsx](file:///C:/Users/Firdavs/Desktop/OMBOR.UZ/apps/web/src/pages/ManufacturingReportsTab.tsx)
