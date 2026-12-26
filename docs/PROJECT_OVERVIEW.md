# Project overview

MADIBA SFA is an internal sales-force application for a KSA distribution business. Field users record attendance, visits, orders, collections, and GPS. Office users approve orders, upload Tally/Excel datasets, and read management reports. The live UI is a Next.js app on Vercel. The Android app is a Capacitor shell around that site (`capacitor.config.js` loads `https://madiba-sfa.vercel.app` unless `CAPACITOR_SERVER_URL` is set).

This document was written from the repository (handover branch including docs through 2026-09-21). It does not describe a database that was queried live. Schema details come from `supabase/migrations/` and `sql/`. See `docs/CHANGELOG_AI.md` → “Incomplete repository evidence” for known gaps.

## Users and roles

Roles are stored on `public.profiles.role` and normalized in `app/lib/moduleAccess.js`.

| Role | What they are for |
| --- | --- |
| `admin` | Full setup, imports, BI, all customers. No morning-attendance or background-GPS gate. |
| `manager` | Same management modules as admin for most screens. Not `is_admin()` in SQL. |
| `salesman` | Own book: My Day, customers, orders, collections, performance. |
| `invoice-maker` or `invoice_maker` | Office invoicing. Can manage invoice status and view all management reports. GPS is not required, but morning attendance is. Setup/configuration and report email sending remain separately gated. |
| `product-promoter` or `product_promoter` | Field selling plus GPS map. |
| `collector` | Collections-focused. Also inferred when `user_metadata.collection_only` is set or `salesman_code` matches `CL` plus digits. |

`is_management()` in SQL is `admin`, `report-user`, and `manager` after the report-user migration. Invoice makers are not management in row-level security even though the app gives them several admin screens.

Screen access is `buildModuleAccess`, optionally overridden by the admin **Role Access** matrix (`/management/role-access`, `system_settings.role_module_access_v1`). Pinned home shortcuts are `PINNED_MODULE_KEYS`. Collectors punch morning attendance through a blocking overlay on collection routes instead of being redirected to My Day (`app/lib/morningAttendance.js`, `app/components/MorningAttendanceRedirect.jsx`). On iPhone Safari, that overlay warns that phone GPS can be on while the website Location permission is still blocked.

## Main screens

Routes live under `app/management/`. Labels are in `MODULES` inside `app/lib/moduleAccess.js`.

- **HR Management** (nav group **HR Management**, before Setup & Admin): **HR Employees** (`/management/hr-employees`, all company staff with optional login link), **HR Monthly Feed** (`/management/hr-monthly`, Excel template import or on-screen entry, Prefill attendance from My Day, DRAFT/FINAL, employee names, staff with no present day left out, live **Present days** and **Absent days**, live **Full days** `≥ 4h` / **Half days** `< 4h` split, and a live **Avg hours** column for linked salesmen and collectors), **HR Leave** (`/management/hr-leave`), **Payroll Summary** (`/management/hr-payroll-summary`, monthly totals + department split). Admin/report-user/manager open the first three; only admin and manager can write. Payroll Summary also opens for invoice-maker and other management-report viewers. Needs migration `20261120120000_hr_management.sql`.
- **My Day** (`/management/my-day`): attendance punches, visit list, priorities. Prospect rows can **Send catalogue link** (same 36-hour passwordless catalogue as Customer Audit).
- **Customers Audit** (`/management/customer-audit`): customer history, orders, settlement, visits, and **Export Ledger PDF** (Arabic-then-English Noor Shukran balance-confirmation with full company letterhead — street, Jeddah national address, VAT — matching the Tally statement; year tables with opening BF; month gaps; Machine Open aging under closing that matches the closing balance; leftover non-voiding CNs stay on the ledger; reversed invoices excluded and listed separately). For Asrar / Zia / Malik / admin, **Export Ledger PDF** also downloads an open-invoices-only PDF (count + outstanding bills). **Export Ledger PDF** is blocked for every role when the Tally and SFA receivable balances differ by more than SAR 10; the screen says the balances are in confirmation and to check again tomorrow. **Generate order link** creates a 36-hour passwordless `/order/<token>` catalogue for that customer (positive KSA stock only, no stock-in-hand shown, master-unit qty, submit once). That guest page stays open through a new app deploy, so entered quantities remain on screen.
- **New Customer** prospects: after save, **Yes, Create Order**, **Send catalogue link**, or **No, Schedule Follow-up**. The same send-link action is on the prospect list.
- **New Order** and **Visit Without Order**: field transactions. Outstanding aging on New Order (after settlement history loads) and on the Order PDF matches Balance Confirmation **Machine Open**, not the Tally outstanding upload.
- **Product Catalogue** (`/management/product-catalogue`): ecommerce-style cards with code/name, wholesale/retail city prices, AM-sheet packing, and an auto-rotating photo carousel. Tap a photo for full screen; swipe or use arrows to move through that item’s other photos. **Export** prepares one front photo for every filtered product that has an image, asks whether to include the on-screen ex-VAT price, and sends those photos only through Share on WhatsApp. Export photos draw the name, price, packing, discounts, city, and pricing type. They omit Available stock. **Share on WhatsApp** sends each photo with the name, price, packing, and Available stock (country total + R/D/J) drawn on the image in English and Arabic. Each English word in the name and packing is translated. The share does not add a separate text message. On desktop browsers that cannot hand files to WhatsApp, the prepared photos download for manual attach instead of a false “copy the summary” error. Only positively priced items appear. A daily 08:37 KSA email to Vinit, Swami, and Malik lists catalogue items that have KSA EOD stock but no published price. Search scoped customers or prospects, or select from the nearest three. After a customer or prospect is selected, **Send catalogue link** creates the same 36-hour passwordless catalogue used by Customer Audit. After history loads, New Items, Not Bought Since Long, and Buying Less appear first and stay visible when search or category filters change. Top Cash/Credit controls preview cash and qualifying volume discounts beside struck-through base prices. Field users prepare/save/submit through the same New Order workspace; pricing city defaults to the salesman's linked city and can be changed to any published city; pricing mode stays consistent in drafts/PDFs/WhatsApp. Admin/manager can upload and remove product photos via the same attachment/R2 path as receipt copies; salesmen see the carousel read-only. Stored and downloaded photos are JPEGs with the longest side at most 1080 px. Packing and photos open from the copy saved on the device, including offline. Photo files save and update in the background, and the catalogue does not wait for that download. Opening the catalogue with no sign-in goes to login and returns here afterwards; signed-in field users also have a Home tile.
- **Old Pending Orders**: invoice workflow for submitted orders. The queue loads every in-scope draft and submitted order, not only the latest 500. Field salesmen see only their reporting chain (self + bosses above + subordinates below); admin/manager/invoice-maker see everyone. Unsynced phone orders are saved automatically when the device reports its queue; the office does not need the salesman to resubmit. **Make Quotation** produces a bilingual customer quotation on the Noor Shukran Trading Company letterhead (same official details as Balance Confirmation), not the MADIBA SFA app name.
- **Collector Visit Plan** (`/management/collector-visit-plan`): the collector’s six-day Riyadh list of above-90 customers, the same stops as the 10 PM email (short mornings borrow other above-90 stops of SAR 1,000 or more, then customers whose oldest invoice is more than 60 days from its invoice date if still under 13 visits; a finished morning does not keep a missed customer off that fill). Collector, collector boss (Sohail), and management roles. Opening it does not send the email. The 10 PM plan email also shows the collector’s month-to-date incentive. A second 10 PM email, to the same people, scores that day’s plan against the collector’s visits: planned and visited, missed, and visited without a plan. Far visits are listed in a separate table and are not counted. The same screen has **Plan vs visits**, where a day can be opened to see that comparison. The day table shows visited collection and far collection separately, and Time on field beside Far.
- **Payment Collections** and **Collection Report**: outstanding queues and visit capture. Last 3 Visits marks each Funds Received line **Posted** or **Pending** against the Tally receipt upload. `/management/my-collections` still resolves for users who can open Payment Collections, but `myCollections` is not a separate enabled module.
- **Payment Settlement** and **Outstanding Compare**: FIFO cash application versus the Tally outstanding file.
- **Ledger Invoices** (`/management/ledger-invoices`): sales invoices that stay in the customer ledger (immediate CN reversals excluded), with date-wise or month-wise views. Admin/manager/invoice-maker/report-user.
- **Business Intelligence**: category growth, salesman month-over-month, sales mix, net receivable days (each month’s last imported Tally outstanding ÷ credit sales YTD), items sold at loss (admin-only negative GP lines with positive qty; returns excluded), period filters.
- **Sales Raw** (`/management/sales-raw`): live sales batch with every column from the uploaded sales file, including godown, other reference, output, and margin %. Group any columns and filter each column, then read the matching lines. Admin/manager/invoice-maker/report-user.
- **Promoter Coverage** (`/management/promoter-coverage`): all authenticated roles can select a product promoter and review that promoter's head-team customer book, 12-month visit coverage, repeat visits, and six completed months of customer sales.
- **Salesman Incentive**: monthly incentive from collection speed (35/60-day buckets for office supplies, electronics/local together, and other categories; building material omitted as ineligible; Other rates rise to 2%/1% from 1 Dec 2026; days use each invoice's last payment date; 3-day window for cash deals) plus 0.5% on the sales increase over last month. Zia, Asrar, TRENDYOL, and NOON are excluded. Team heads see only themselves and the salesmen below them; admin/manager/invoice-maker see everyone. The same screen also lists collectors. Their slabs are 0% through 60 days, 0.50% for 61–90, 0.30% for 91–120, and 0.15% after 120, on Tally receipts that match their collection visits. Collectors do not earn the sales-growth incentive.
- **Customer Master**, **Salesman Hierarchy**, **Customer Book Shares**, **KPI Targets**, **Schemes**, **Sales Qty Limits**, **Discontinued Items**, **Role Access**, **Imports**. Imports includes end-of-day stock by city. The report is **End-of-day Stock** (`/management/eod-stock`).
- **Stock Take**: only when `profiles.stock_take_access` is true, or the user is admin.
- **Ordered Not in Sales** (`/management/ordered-not-in-sales`): items on submitted orders in the last 7 KSA days that never appear in uploaded sales for the same window (out-of-stock signal). Admin/manager/invoice-maker/report-user.
- **Repeat Order (Local)** (`/management/local-repeat-order`): local non-A0 items (building material and discontinued master excluded) whose **city** EOD stock (Riyadh / Dammam / Jeddah separately) is below one month of that city's average sales (max of 7d×4, 15d×2, 30d, 12m peak month). **Discontinue** on a row keeps the code in the Discontinued Items master. Daily email when any city-line needs reorder. Admin/manager/invoice-maker/report-user.
- **Discontinued Items** (`/management/discontinued-items`): master of products no longer continued; syncs Discontinue=Yes from the Import Item Master sheet; restore returns them to Repeat Order. Admin/manager/invoice-maker.
- **Invoice Upload Timing** (`/management/invoice-upload-timing`): invoices uploaded on a chosen KSA day, by each user, with upload time and the gap between consecutive uploads (plus time to make). Admin/manager/invoice-maker/report-user. A daily email (08:40 KSA Sat–Thu) sends one separate message per uploader for the previous working day to `malik@pinasz.com` only.
- **Order to Invoice** (`/management/order-invoice-board`): the day’s posted orders and invoices, the open backlog, pricing-city totals, and invoicer speed (Shreyansh and Jenil, plus anyone else who invoiced). Admin/manager/invoice-maker/report-user.
- **Inter-city Stock Transfer** (`/management/inter-city-stock-transfer`): items with end-of-day stock in one of Riyadh, Dammam, or Jeddah but not another (both ways; inbound Jeddah lists still run when Jeddah stock is not uploaded yet, treating Jeddah qty as 0; Riyadh fills Jeddah first and Dammam sends only the remainder), plus one-way Store/Dukan → Riyadh warehouse returns; qty in cartons/master units; suggested transfer for ≥15 days cover from the last 5 weeks’ peak weekly sales (dest + source peak columns), keeping ≥30 days at source; never-sold min 5 cartons after unit conversion; negative dest qty shown but treated as 0; days cover after at source and destination; CBM/Ctn (costing sheet column F) and Total CBM. Daily email of the city, Jeddah, and Store gaps (incl. Total CBM). Building materials excluded. Admin/manager/invoice-maker/report-user.
- **Returns Above Sales** (`/management/returns-above-sales`): customer and item pairs where credit-note value exceeds sales value from the first imported day, with the sales voucher numbers and the return voucher numbers. Admin/manager/invoice-maker/report-user. The same list is emailed at 08:30 KSA, Saturday–Thursday, to Vinit, Badrish, and Malik.
- **Expected Stocked Sales** (`/management/expected-stocked-sales`): expected monthly sales if every qualifying item is in stock — each item’s second-highest completed month after company seasonal peak months are removed. Lifetime GP must be above 10% (second view: all profitable GP > 0%); local items (codes not starting with A0) are excluded. Category summary and item detail. Weekly Sunday email to Malik with up/down vs last send. Daily morning email when the GP > 0% expected sales total changes, naming the items (and reasons) that drove the move. Admin/manager/invoice-maker/report-user.
- **Active Customers** (`/management/active-customers`): customers who bought at least once in the last 120 days ending at each month-end, with matching active counts and net sales by company, salesman, and team. Admin/manager/invoice-maker/report-user.
- **Customer Map** (`/management/customer-map`): area customer counts with a zoomable map of every customer GPS pin. **GPS Map**, **Outstanding Without GPS**, **Stale Overdue Collections** (`/management/collection-stale-overdue`: same credit follow-up list as the daily email — overdue past salesman threshold, no receipt in 8 days, no near collection visit in 3 completed working days, stale visit without order; legal-queue and Zia / Asrar Ahmed / Ahmed Hadia books excluded), **Potential Bad Debts** (`/management/potential-bad-debts`: outstanding older than 120 days and no Funds Received in the last 10 days, with a legal-transfer flag, last Tally payment date and amount, oldest invoice days, and last visit date, person, and remarks), **Customers Transferred to Legal** (`/management/legal-transfers`), **Missing Catalogue Photos** (`/management/missing-catalogue-photos`: priced catalogue products with no photo; unpriced items, non-product codes, and building materials excluded), **Item Master Analysis** (`/management/item-master-analysis`: Power BI Tally + Google Sheet item master mirror, refreshed every 8 hours), **Daily Visit Report**, **User Activity**, **Working Hours**, **Monthly Attendance** (`/management/monthly-attendance`: one salesman or collector, each KSA day through today in the current month, with working hours, customer visits, collection amount, and order amount), **Item Price History**, **Receipts Not in Tally**.
- **Customer GPS History** (`/management/customer-gps-history`, module `customerGpsHistory`): admin/manager only. Date-filtered, paginated history shows old/new coordinates and maps, displacement in meters, save actor/time in KSA, and explicitly recorded approval. Excel export covers the displayed page only. A daily digest of salesman-accepted changes goes to `malik@pinasz.com` by default at 08:30 KSA, Saturday–Thursday, including zero-change days. Saturday also covers Thursday and Friday; each row shows how many times that customer changed today and in total.
- **Potential Sales Targets** (`/management/potential-sales-targets`): independent, exportable report of active customers with qualifying outstanding. Filter by visible salesman; rows show the latest visit by anyone, latest order/invoice, monthly net sales for the three latest completed KSA months and current month-to-date. Browser and daily email lists omit customers visited by anyone within the last eight KSA calendar days.

The home page (`app/page.js`) is email/password login, then a dashboard with nearest customers when GPS is available. Nearest-customer **Visit without order** / **New order** / **Collection** actions use `router.push` (not soft `Link` prefetch). Home Main Menu includes **Visit Without Order** for field sales.

## Languages

UI strings are English and Arabic through `app/lib/appLanguage.js`. `profiles.preferred_language` allows `en` or `ar`. The HTML root sets `translate="no"` so browser translation does not rewrite the app.

## External systems

- **Supabase**: Auth, Postgres, Storage.
- **Tally / Excel**: sales, outstanding, receipts, end-of-day city stock, item units, and customer locations are uploaded or imported. The app does not post back into Tally except by Excel export (`tallyItemUnits.js`, order Excel export).
- **Price catalog**: a scheduled sync writes `price_catalog_cache`. The browser reads `/api/pricing/cache`, not the upstream sheet.
- **Firebase Cloud Messaging**: server push via `FIREBASE_SERVICE_ACCOUNT_JSON` and `app/lib/fcm.js`.
- **Email**: SMTP or Resend (`app/lib/mailer.js`) for visit reports, inactivity, missing invoices, supplier orders, salesman resume, warehouse invoice resume (city digests), outstanding-without-GPS, the visit-plan digest, and invoice-upload notices (order + invoice PDF attachments; warehouse To by pricing city).
- **WhatsApp**: the app builds share text and links (visit/collection/order/day summary). Share text includes visit date/time, avg days to pay, and **Time on field** till that message using the same near-stop total as Daily Visit Report. Payment and receipt copies are included in that share. On iPhone the receipt/payment photo and the visit summary are shared together on WhatsApp. On Android the photo is shared first, then the visit summary opens as its own WhatsApp message so the lines stay readable. Several photos are stacked into one JPEG without printing the summary on the picture. The summary is also copied. If file share is unavailable, WhatsApp still opens with the summary text and the UI prompts to attach photos manually. It does not call the WhatsApp Business API.

## How a field day works

1. User signs in with Supabase Auth.
2. Every non-admin role must record `MORNING_ATTENDANCE` in `daily_activity_logs` for the current KSA date before field use. Password sign-in at the saved home pin is desk mode only (not Login); modules stay open while GPS is at home, and Morning Attendance is required again after leaving home. Other routes otherwise redirect to My Day; collection routes show a blocking Morning Attendance overlay so collectors punch in there (skipped while desk mode is active). If a collector logs in more than 500 m from every customer pin, the app warns that this time will not count as Time on field until they are near a client. Login is still saved.
3. Visits, orders, prospects, and collections write activity rows. Those rows reset the 45-minute inactivity warning.
4. GPS pings during an open work session are stored as `GPS_PING` notes. Customer coordinates are updated through the location API and `customer_gps_history`.
5. Lunch is `LUNCH_BREAK_OUT` / `LUNCH_BREAK_IN`. End of day is `END_OF_DAY`. A cron auto-closes workdays that were left open.
6. Orders are `sales_orders` plus `sales_order_items`. Invoice progress is JSON under `order_invoice_meta:<order id>` in `system_settings`.

## Reporting in one paragraph

Management BI reads the active sales batch (`active_sales`), optionally a monthly cube (`sales_bi_cube_v1` and, if created, `sales_bi_monthly`). When an outstanding workbook has been uploaded, collection queues read that JSON in `system_settings` and do not merge the `invoices` table. Settlement recomputes open balances with FIFO from sales and receipts (`app/lib/paymentBehavior.js`) and shows that next to Tally’s open amount. Do not collapse those two numbers into one.

## Docs in this handover

These files are the shared memory for **Cursor and GitHub Copilot**. Read them at the start of every task. Update them when you change behavior, schema, roles, reporting, or deployment. Do not leave the next agent on either tool with stale rules.

- `docs/ARCHITECTURE.md` — runtime structure
- `docs/DATABASE.md` — tables, views, settings, storage
- `docs/BUSINESS_RULES.md` — rules that change user-visible results
- `docs/DEPLOYMENT.md` — Vercel, GitHub Actions, Android, env names
- `docs/CHANGELOG_AI.md` — decisions, known drift, do-not-touch areas, dated agent notes

Older notes `README.md`, `ANDROID_APK.md`, and `COLLECTOR_SCREEN_SETUP.md` are still in the repo. `COLLECTOR_SCREEN_SETUP.md` is partly stale. See `docs/CHANGELOG_AI.md`.

## Suggested first prompt for a new agent

Read `.github/copilot-instructions.md`, `AGENTS.md`, and all files under `/docs`. Then inspect the repository structure and relevant source code.

Do not make any changes yet.

Tell me your understanding of:

1. application purpose
2. architecture
3. Supabase/database structure
4. main business rules
5. reporting logic
6. deployment setup
7. any inconsistencies between the documentation and actual code.

After that session, keep reading and updating these files as Cursor and Copilot continue development.
