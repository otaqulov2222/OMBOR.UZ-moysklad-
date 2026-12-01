# GLOBAL UZ/RU LOCALIZATION CONSISTENCY AUDIT REPORT

**Sana:** 2026-12-01  
**Loyiha:** `C:\Users\Firdavs\Desktop\Ombor.uz`  
**Holat:** Barcha 15 ta modul, global qobiq (`AppLayout`), modal/xabarlar (`ReactiveMessage`), backend status/enum/xatolik kodlari, tizim urug‘lari (ombor/filial/kassa/birlik/rol) va avtomatik i18n testlari tekshirildi hamda tuzatildi.

---

## 1. Umumiy ildiz sabablar (Root Causes)

1. **Qattiq kodlangan (hardcoded) matnlar:** `PosSettingsPage` ichida `"Filial"` (o‘zbekcha matn rus rejimida ham chiqqan), `"Chek sarlavhasi / Заголовок чека"` va `"Chek pastki matni / Подвал чека"`, `SuppliersPage` da `"items"` / `"returns"`, `PosPage` da `"Ref #"`, `AppLayout` da `"Menu"`, `LoginPage` da inline `locale === 'ru' ? ... : ...`, hamda `uz.ts`/`ru.ts` da inglizcha qavslar (`(Approve)`, `(Aisle)`, `(Rack)`, `(Shelf)`, `(Bin)`, `(Ledger)`).
2. **Backend enum va statuslarining tarjima qilinmasdan chiqarilishi:**
   - `ProductsPage`, `ProductDetailPage`, `WmsPages` (`WarehouseDetailPage`), `ProcurementPage`, `SalesHubPage`, `SuppliersPage`, `CustomersDetailPage`, `PosPage`, `AppLayout` qidiruv natijalari status, tur (`ProductType`), to‘lov usuli (`CASH`/`BANK`/`CARD`), harakat turi (`StockMovementType`), hujjat turi va import holatlarini (`VALID`/`INVALID`) `localizeStatus` siz xom inglizcha kalitda ko‘rsatar edi.
   - `STATUS_MAP` (`packages/shared/src/i18n/index.ts`) ichida jami 47 ta enum (`SIMPLE`, `VARIANT_PARENT`, `BUNDLE`, `SERVICE`, `MATERIAL`, `FINISHED_GOOD`, `RESERVATION`, `PRODUCTION_IN`, `PRODUCTION_OUT`, `RETURN_OUT`, `RETAIL`, `TRANSIT`, `MANUFACTURING`, `AISLE`, `RACK`, `SHELF`, `BIN`, `RECEIVING`, `STORAGE`, `SHIPPING`, `QUARANTINE`, `PICKING`, `ACCEPTED`, `CONVERTED`, `CONVERTED_TO_PO`, `DISPATCHED`, `FULFILLED`, `IN_STOCK`, `ACTIVE`, `INACTIVE`, `PENDING`, `SUBMITTED`, `RELEASED`, `VALID`, `INVALID`, `FAILED`, `CARD`, `LOYALTY`, `CASH_IN`, `CASH_OUT`, `REVERSAL`, `TRANSFER`, `GOODS_RECEIPT`, `GOODS_ISSUE`, `INTERNAL_TRANSFER`, `INVENTORY_COUNT`, `PRODUCTION_ORDER`, `PURCHASE_ORDER`, `PURCHASE_RETURN`, `CUSTOMER_ORDER`, `CUSTOMER_PAYMENT`, `CUSTOMER_RETURN`, `SUPPLIER_PAYMENT`, `SHIPMENT`, `POS_SALE`, `POS_RETURN`, `POS_VOID`, `POS_CASH_IN`, `POS_CASH_OUT`) yetishmas edi.
3. **Yetishmagan API xatolik kodlari (6 ta):** Backend tashlaydigan `ALREADY_REVERSED`, `CANNOT_REVERSE_REVERSAL`, `INVALID_AMOUNT`, `INVALID_PASSWORD`, `INVALID_WAREHOUSE`, `SAME_ACCOUNT` kodlari `uz.errors` va `ru.errors` lug‘atlarida yo‘q bo‘lgani uchun inglizcha `err.message` ga tushar edi.
4. **O‘lchov birliklari va tizim rollari:**
   - O‘zbekcha (`Dona` / `dona`) yoki ruscha (`Штука` / `шт`) boshlang‘ich birliklari `SYSTEM_NAME_MAP` va yangi `localizeUnitShortName` orqali ikkinchi tilga o‘tmas edi.
   - `EmployeesPage` da `e.position` (`'Owner'`) rus tilida `'Owner'` ko‘rinishida qolib ketar edi (`localizeRoleName` bilan tuzatildi).
5. **Dinamik til almashtirish va `toLocaleString`:**
   - `/stock/movements` (`warehouse/routes.ts`) va `/warehouses/:id` (`org/routes.ts`) API endpointlari `product.nameUz` va `nameRu` maydonlarini qaytarmagani uchun rus rejimida o‘zbekcha `name` chiqar edi.
   - Bir nechta sana ustunlarida (`WmsPages`, `PosPage`, `PosSettingsPage`, `ProductDetailPage`) `toLocaleString(numLocale)` / `toLocaleDateString(numLocale)` berilmagan edi.
   - Ochiq toast/banner va xatolik xabarlari `ReactiveMessage` (`apps/web/src/lib/localizedMessage.ts`) ga o‘tkazildi.

---

## 2. Modullar bo‘yicha topilgan va tuzatilgan kamchiliklar (1–15)

| # | Modul / Sahifa | Topilgan kamchilik | Kiritilgan tuzatish | Holat |
|---|---|---|---|---|
| 1 | **Dashboard** (`DashboardPage.tsx`, `AppLayout.tsx`) | Global qidiruvda `o.status` xom holatda, `Menu` `aria-label` inglizcha, xatolikda xom `error.message`. | `localizeStatus(o.status, locale)`, `t.common.menu`, `resolveMessage(apiErrorMessage(error), t, tError)`. | PASS |
| 2 | **Catalog** (`ProductsPage`, `ProductDetailPage`, `CatalogPages`) | `ProductType` badge va `<option>` lar (`SIMPLE`..`FINISHED_GOOD`) inglizcha; import preview `r.status` xom; `ProductDetailPage` ombor/harakat/sana lokalizatsiyasiz; `/catalog-settings` da birliklar (`Dona (dona)`) ruschaga o‘tmas edi. | `localizeStatus` barcha turlar/harakatlar uchun; `localizeSystemName` + `localizeUnitShortName` (`Dona`/`Штука`, `dona`/`шт`); `toLocaleString(numLocale)`. | PASS |
| 3 | **Warehouses** (`ModulePages`, `WmsPages` -> `WarehouseDetailPage`) | `wh.type`, `z.type`, `l.zone`, `m.movementType`, `c.status`, `wh.name` lokalizatsiyasiz; `/warehouses/:id` API `nameUz`/`nameRu` qaytarmas edi; `RETAIL`/`TRANSIT`/`MANUFACTURING` enumlari yo‘q edi. | `org/routes.ts` da `nameUz`/`nameRu` qo‘shildi; `STATUS_MAP` to‘ldirildi; `WarehouseDetailPage` to‘liq lokalizatsiya qilindi. | PASS |
| 4 | **Inventory** (`InventoryPage`, `WmsPages` -> `BatchesPage`) | `/stock/movements` API `nameUz`/`nameRu` qaytarmagani sabab rus rejimida `nameUz` ko‘rinar edi; `BatchesPage` da ombor va amal qilish sanasi lokalizatsiyasiz edi. | `warehouse/routes.ts` ga `nameUz`/`nameRu` qo‘shildi; `BatchesPage` da `localizeSystemName` va `toLocaleDateString(numLocale)` qo‘llandi. | PASS |
| 5 | **Inventory Count** (`InventoryCountsPage`, `InventoryCountDetailPage`) | CSV sarlavhada ortiqcha `locale === 'ru'` ternariysi, birlik qisqartmasi `localizeUnitShortName` siz, ochiq banner til almashganda eski tilda qolar edi. | Ortiqcha ternariy olindi, `localizeUnitShortName` va `ReactiveMessage` qo‘llandi. | PASS |
| 6 | **Sales** (`SalesHubPage`, `CustomerOrderDetailPage`) | Buyurtma, tijorat taklifi, yuklash, hisob-faktura, to‘lov va qaytarish statuslari hamda `<option>` (`CASH`/`BANK`/`CARD`) inglizcha; modallardagi ombor/hisob/mahsulotlar `locale` ga mos emas edi. | Barcha jadval/sarlavha statuslari `localizeStatus` ga, ombor/hisoblar `localizeSystemName` ga, mahsulotlar `nameUz`/`nameRu` ga o‘tkazildi. | PASS |
| 7 | **Procurement** (`ProcurementPage`) | Buyurtma, so‘rov (`priority`/`status`), hisob-faktura, qaytarish va to‘lov statuslari xom; modallarda yetkazib beruvchi/mahsulot/ombor/hisoblar lokalizatsiyasiz edi. | Barcha status/prioritetlar `localizeStatus` ga, ombor/hisoblar `localizeSystemName` ga, mahsulot va yetkazib beruvchi `nameUz`/`nameRu` ga o‘tkazildi. | PASS |
| 8 | **CRM & Customers / Suppliers** (`CustomersDetailPage`, `SuppliersPage`) | Mijoz turi (`INDIVIDUAL`), buyurtma/faktura/to‘lov/qaytarish statuslari, yetkazib beruvchi shartnomasi/faktura statusi va `"items"` / `"returns"` matnlari inglizcha edi. | `localizeStatus` barcha jadval va tablarda qo‘llandi; `"items"` / `"returns"` lug‘at kalitlariga (`t.procurement.*`) ko‘chirildi. | PASS |
| 9 | **Finance** (`ModulePages` -> `FinancePage`, `ru.ts`) | `ledgerTitle` da inglizcha `(Ledger)` qavsi; xatolik kodlari (`ALREADY_REVERSED`, `CANNOT_REVERSE_REVERSAL`, `INVALID_AMOUNT`, `SAME_ACCOUNT`) lug‘atda yo‘q edi. | `Финансовый журнал` tozalandi; barcha 4 moliyaviy xatolik kodi `uz.errors` va `ru.errors` ga qo‘shildi. | PASS |
| 10 | **POS & POS Settings** (`PosPage`, `PosSettingsPage`) | `PosPage`: birlik `p.unit.shortName` (`dona`/`шт`), `"Ref #"`, X-hisobot kassa nomi, oxirgi sotuvlar statusi/sanasi; `PosSettingsPage`: hardcoded `"Filial"`, ikki tilli `"Chek sarlavhasi / Заголовок чека"` va `"Chek pastki matni / Подвал чека"`, smena kassa/sana lokalizatsiyasiz. | `localizeUnitShortName`, `t.pos.refPlaceholder`, `t.pos.receiptHeader`, `t.pos.receiptFooter`, `t.employees.branch`, `localizeSystemName`, `localizeStatus`, `toLocaleString(numLocale)`. | PASS |
| 11 | **Manufacturing** (`ModulePages` -> `ManufacturingPage`) | `localizeStatus(o.status, locale)` mavjud; `uz.ts`/`ru.ts` kalitlari tekshirildi. | Tekshirildi — to‘liq UZ/RU ishlaydi. | PASS |
| 12 | **Documents** (`ModulePages` -> `DocumentsPage`) | Hujjat turlari (`t.sales.orders`, `t.procurement.orders`, `t.nav.pos`) va `localizeStatus(r.status, locale)` tekshirildi. | Tekshirildi — to‘liq UZ/RU ishlaydi. | PASS |
| 13 | **Employees** (`ModulePages` -> `EmployeesPage`) | Tizim rollari uchun `localizeRoleName` ishlatilgan, biroq boshlang‘ich `position: 'Owner'` inglizcha qolib ketar edi. | `e.position ? localizeRoleName(e.position, locale) : '—'` qo‘llandi (`Владелец организации` / `Tashkilot egasi`). | PASS |
| 14 | **Integrations** (`ModulePages` -> `IntegrationsPage`) | Provider brend kodlari (`PAYME`, `CLICK`, `UZUM`, `TELEGRAM_BOT` va h.k.) hamda holatlar (`t.integrations.active` / `disabled` / `notConfigured`). | Tekshirildi — interfeys matnlari to‘liq UZ/RU ishlaydi. | PASS |
| 15 | **Settings & Auth** (`OrgSettingsPage`, `LoginPage`, `AuthContext`) | `LoginPage`: inline `locale === 'ru' ? ...` parol placeholder; `AuthContext`: kanonik `'Organization Owner'`; `Settings` filial nomlari `localizeSystemName` bilan. | `t.auth.passwordMinLength` va `t.errors.INVALID_PASSWORD` qo‘shildi; barcha interfeys matnlari UZ/RU. | PASS |

---

## 3. Avtomatik lokalizatsiya testlari (`packages/shared/src/i18n/i18n.test.ts`)

`packages/shared/src/i18n/i18n.test.ts` fayliga quyidagi doimiy regressiya tekshiruvlari qo‘shildi (**6/6 PASS**):
1. `uz` va `ru` namespace va kalitlarining 100% mosligi va bo‘sh emasligi.
2. `uz.ts` da kirill harflari yo‘qligi va `ru.ts` da brend/akronimlardan (`Ombor.uz`, `Ombor.uz ERP`, `QR`, `Payme`, `Click`, `Uzum`) tashqari o‘zbekcha matn ko‘chib qolmagani (kirill harflari mavjudligi).
3. `localizeRoleName` barcha 12 `DEFAULT_ROLE_DEFINITIONS` va eski aliaslar uchun `uz`/`ru` qaytarishi.
4. `localizeSystemName` va `localizeUnitShortName` barcha boshlang‘ich ombor/filial/kassa/soliq/o‘lchov birliklari uchun ishlashi.
5. `localizeStatus` barcha asosiy Prisma/API enum va harakat turlarini tarjima qilishi.
6. `apps/api/src` da ishlatilgan barcha 35 ta xatolik kodi `uz.errors` & `ru.errors` da mavjudligi va `apps/web/src/pages` da hardcoded kirill yoki xom `<option value="SIMPLE">SIMPLE</option>` / `CASH` qolmagani.

---

## 4. Build, Unit/Integration va Real Browser Test Natijalari

- **Workspace Build (`npm.cmd run build`):**
  - `@ombor/shared` (`tsc`), `@ombor/api` (`tsc`), `@ombor/web` (`tsc -b && vite build` — `1667 modules transformed`, `built in 7.82s`) — **PASS**.
- **Unit & Integration Testlar (`npm.cmd run test`):**
  - `@ombor/shared`: `2/2` fayl (`decimal.test.ts` — 4, `i18n.test.ts` — 6), **`10/10` PASS**.
  - `@ombor/api`: `8/8` fayl, **`26/26` PASS** (`Duration 10.39s`).
- **Real Chromium Brauzer Auditi (`http://localhost:5173`, `0` console xatosi, `0` HTTP `>= 400` xato):**
  - `O'zb` da ro‘yxatdan o‘tilgan (`Asosiy ombor`, `Asosiy filial`, `Asosiy kassa`, `Kassa #1`, `Dona` urug‘lari bilan) `Locale Audit Org` da `Рус` ga o‘tib barcha 15 modul + `/catalog-settings` (`Штука (шт)` <-> `Dona (dona)`) tekshirildi — **PASS**.
  - Host tasdiqlagan dalillar: `visited_origins: http://localhost:5173`, `blocked_origins: none`, skrinshotlar `final_step_99.png` (`PosSettingsPage` `Рус`), `final_step_107.png` (`EmployeesPage` `Рус`), `final_step_113.png` (`/catalog-settings` `O'zb`).

---

## 5. Eslatmalar

- Foydalanuvchi tomonidan kiritilgan tashkilot, mijoz, yetkazib beruvchi, mahsulot yoki izoh matnlari avtomatik mashina tarjimasi qilinmaydi; faqat foydalanuvchi ikki tilda (`nameUz`/`nameRu`) kiritgan yozuvlar faol tilga qarab tanlanadi va tizim interfeysi to‘liq UZ/RU ko‘rsatiladi.
- DB da foydalanuvchi yaratgan maxsus (custom) rol/ombor nomlari kiritilgan matnicha qoladi.
- `git push` bajarilmagan; lokal dev serverlar (`4000`, `5173`) faol.
