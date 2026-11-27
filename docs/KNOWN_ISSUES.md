# Known Issues & Blockers — Ombor.uz ERP

| ID | Severity | Component | Description | Status / Mitigation |
|---|---|---|---|---|
| KI-001 | Resolved | Infrastructure | Host port `5432` was occupied by `HikCentral`. | Resolved: Docker Compose Postgres mapped to `5433`, migrations applied, DB integration tests passing. |
| KI-002 | Medium | IAM | Password reset via email (`POST /auth/forgot-password`) is not yet wired to an SMTP/SMS provider; authenticated `POST /auth/change-password` is implemented and verified. | Wire email/SMS notification channel in Phase 10. |
| KI-003 | Medium | POS Offline | POS terminal displays online/offline status and completes live sales, but full IndexedDB background sync queue worker is pending Phase 5 hardening. | Add IndexedDB queue + service worker in Phase 5. |
| KI-004 | Low | Documents | PDF/Excel/CSV export endpoints and print templates are stubbed in UI (`/documents`). | Implement in Phase 11. |
| KI-005 | Low | Browser E2E | During POS sale submission, Playwright network log captured a pre-response status `0` entry immediately followed by `201 Created` (no functional or UI impact). | Monitor in Phase 5 POS hardening. |
