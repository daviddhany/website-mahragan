`# منصة مهرجان الكرازة الإعدادي – الإسكندرية
`**Alexandria Preparatory Mahragan Platform** — v2 (complete redesign)
`
`One platform with three connected systems:
`
`| System | Who | What |
`|---|---|---|
`| **Activity marketplace (e-commerce)** | Servants (خدام) | Browse activities → pick teams → cart → **one order** → **one InstaPay payment** for the whole order |
`| **Child registration** | Servants | After the order's payment is confirmed, register children (مخدومين) into every purchased team, up to the purchased quantity |
`| **Administration** | Super admin · Admin · Secretary · Customer service | Catalog, prices, per-team capacity, payment review desk, registrations, servants, districts/churches, live support inbox, reports/exports, roles, audit log |
`
`The previous generic "student activity" template is preserved untouched under [`legacy/`](legacy/) (and in git history). It is not loaded at runtime.
`
`---
`
`## 1. Non-negotiable business rules — how they are enforced
`
`| Rule | Implementation |
`|---|---|
`| **Variable team capacity** | Every `Team` has its own `capacityMode` (`limited`/`unlimited`) and `capacity`, editable by anyone with `capacity.manage`. Seats are only taken via single conditional `findOneAndUpdate` calls ([src/services/capacity.js](src/services/capacity.js)) so MongoDB checks "is there room?" and "take the seat" atomically. Lowering capacity below current registrations deletes nothing; every seat filter simply fails until occupancy drops below the new capacity. |
`| **Servants are active immediately** | `POST /api/auth/register` validates, creates the account with `status: 'active'`, starts a session and redirects to `/app`. There is no pending state. Admins can later suspend/deactivate (which also kills live sessions via `sessionVersion`). |
`| **One payment per order** | Checkout creates exactly one `Order` (N embedded items with price snapshots) and exactly one `Payment` (`unique` index on `Payment.order`). One proof → one review → confirmation unlocks every item in the order. |
`
`## 2. Features
`
`**Servant app (`/app`)** — personalized overview (orders, payment status, registration progress ring, action-needed list), marketplace with search/category filters/availability, activity details with team picker and live remaining seats, cart (multi-activity, quantity edit, remove, server-priced totals, deadline & availability warnings), checkout review, order page with step tracker, InstaPay instructions (copy buttons, QR, order number as transfer note), proof upload, rejection reason + resubmission, cancellation of unpaid orders, child registration hub (paid slots vs. locked slots), registration form (re-use an existing child, gender-locked teams, sports birth-certificate upload, organizer-defined extra fields, "register & add another"), my registered children (edit / cancel before deadline, view own documents), floating live-support widget + full support page, profile & password. Real-time toast when a payment is confirmed/rejected.
`
`**Public site** — landing page, marketplace, activity details, servant sign-up with dynamic district → church dropdown, login, FAQ/help with support entry point.
`
`**Admin (`/admin`)** — sidebar built from the user's permissions; overview metrics + 14-day registrations chart + top activities + capacity alerts; activities (cover image, attachments, deadlines, birth-certificate rule, custom child fields); categories (sports type ⇒ birth certificate); teams/capacity/pricing board (registered, held, remaining, over-capacity warnings); orders (filters, detail, cancel with reason); payments list; registrations (filter by activity/team/district/church/gender/servant, edit, cancel, gender totals); children; servants (stats, suspend/reactivate); districts & churches; support inbox (queue / mine / active / waiting-for-user / resolved / closed, assign, claim, status, typing indicator, order context); reports + CSV/Excel exports; staff users; roles & permissions editor; system settings (open/close marketplace & registration, seat reservation mode, InstaPay details + QR, gender enforcement, FAQ, global phases); audit log.
`
`**Secretary desk (`/desk`)** — a separate, focused workspace: tabbed queue (pending first, oldest first), large proof preview (zoom; PDFs inline), amount-to-check, servant + order breakdown, full review history with every previously submitted proof, Confirm / Reject-with-mandatory-reason, keyboard shortcuts (`C`, `R`, `J`/`K`, also on Arabic layout), auto-advance, live arrival of new proofs.
`
`## 2b. Servant & activity codes
`
`| Code | Format | Example | Source |
`|---|---|---|---|
`| District code | 1–3 Latin letters/digits | `M` (المنتزه) | Admin → المناطق والكنائس (seed: E, W, M, C, A) |
`| Church code | 1–3 chars, unique within its district | `02` | Admin, or auto 01, 02, … |
`| **Servant code** | district + church + `-` + serial in that church | `M02-007` | Issued automatically at sign-up |
`| Activity code | 2–4 chars, unique | `FB` | Admin → activity form, or auto A01, A02, … |
`| **Servant code in an activity** | servant code + `-` + activity code | `M02-007-FB` | One for each activity the servant bought |
`
`* Servant codes never change once issued, even if the servant moves church or an admin renames a code (they appear on printed lists).
`* On every startup, any missing district, church, activity or servant code is filled in, so existing data gets codes too.
`* Where codes appear: the servant dashboard (with a copy button), profile, order items, registration slots and my children. On the admin side: servants (searchable by code), orders, payments, registrations, the secretary desk, the support inbox, and the servants/orders/payments/registrations exports.
`
`## 2c. Servants per church: one per school year per gender

* At sign-up every servant chooses the school year they serve: **أولى، ثانية or ثالثة إعدادي**.
* By default each church has **one male and one female servant per year**, so 3 male + 3 female = 6 servants per church. If a male servant already serves أولى in a church, no other male servant from that church can register for أولى, but a female servant can.
* Change the number per year in **Admin → إعدادات النظام**, or for a single church in **المناطق والكنائس**. The admin can also move a servant to another year from the servant's details.
* **Enforced on the server, race-safe:** atomic counters per church, gender and year. In a test, 6 simultaneous sign-ups for the same year gave exactly one account.
* **Suspending or deactivating** a servant frees their year's place.
* **On the sign-up page**, a church shows as unavailable when its place for the chosen gender and year is taken, and years already taken in the selected church are crossed out.
* **Existing data:** servants registered before this rule were given the first free year for their gender in their church when the server started.

## 2d. Excel exports
`
`* **Admin → التقارير والتصدير → ملف Excel الشامل** (`/api/admin/export/all`) downloads one workbook with these sheets: ملخص, الكنائس, الخدام, الطلبات, المدفوعات, تسجيلات المخدومين, المخدومين, سعة الفرق. Sheets are right-to-left, with a frozen header row and filters.
`* Each dataset can also be downloaded on its own as Excel (the default) or CSV.
`
`## 2e. Load simulation
`
`npm run simulate` resets a separate database (`alex_mahragan_sim`; it refuses any database name without "sim") and runs a full festival through the real HTTP API. It creates 20 churches and 100 servants (and checks that a 4th male or female servant in a church is rejected), builds the catalog through the admin API, then runs about 115 orders and payments through two secretaries (confirmations, rejections with reasons, resubmissions, pending and unpaid orders, cancellations). It registers more than 5,000 children, with birth certificates for sports, extra fields, and some children in more than one activity. Midway, the admin lowers one team's capacity below its registrations. Then it adds support conversations and runs 15 integrity checks. Finally it writes every Excel export and `simulation-report.md` to `simulation-output/`.
`
`## 3. UI / UX
`
`* New identity "**Pharos**": the Alexandria lighthouse mark, deep Nile teal + saffron light, warm paper background. Fonts: *IBM Plex Sans Arabic* (UI) + *Readex Pro* (display).
`* Arabic-first, full RTL with logical CSS properties; numbers, prices, phones and order numbers isolated as LTR (`.num`) so mixed text never scrambles.
`* Mobile-first: servant app has a bottom tab bar, bottom-sheet dialogs, stacked tables on phones; admin sidebar becomes a drawer.
`* Four deliberately different surfaces: editorial public site, friendly servant app, dense dark-sidebar admin, calm split-pane secretary desk.
`* Skeletons/loaders, empty states, toasts, inline field errors, confirm dialogs, focus-visible rings, reduced-motion support, ARIA labels.
`* Single dependency-free design system: [public/css/app.css](public/css/app.css). Frontend is vanilla ES modules ([public/js](public/js)); all templating goes through an auto-escaping `html```  tag.
`
`## 4. Data model (MongoDB / Mongoose)
`
````
`District 1─* Church 1─* User(servant) ─1 Cart (embedded CartItems)
`                               │
`                               ├─* Order (embedded OrderItems: price snapshot, quantity, remaining, heldSeats)
`                               │     └─1 Payment (unique per order; proof + review history)
`                               ├─* Child ─* ChildRegistration ─→ Activity, Team, Order, OrderItem
`                               └─* SupportConversation ─* SupportMessage
`ActivityCategory 1─* Activity 1─* Team (price, capacityMode, capacity, registeredCount, heldCount, genderRule)
`Role (permission keys from the Permission catalog)   SystemSettings (singleton)   RegistrationPhase   AuditLog   Counter
````
`
`Files: [src/models](src/models). Key indexes: `User.phone` unique, `Payment.order` unique, `Order(servant, checkoutKey)` unique (idempotent checkout), `Child(servant, nameKey)` unique, `ChildRegistration(child, activity)` unique for active registrations (no duplicates), `Church(district, name)` unique, `Team(activity, name)` unique.
`
`**Permission entity:** permissions are a fixed catalog in [src/config/permissions.js](src/config/permissions.js) (they map 1:1 to code checks, so storing them in the DB would add nothing); `Role` documents in MongoDB hold editable lists of those keys.
`
`**Seat reservation mode** (`SystemSettings.reservationMode`, configurable):
`* `hold_on_checkout` (default) — checkout atomically holds the seats on each team (`heldCount`); a registration converts a held seat into a registered one; cancelling the order releases the holds. Prevents selling more seats than exist.
`* `none` — capacity is only enforced at child-registration time.
`
`## 5. API routes
`
`| Prefix | Purpose |
`|---|---|
`| `POST /api/auth/register · login · logout`, `GET/PATCH /api/auth/me`, `POST /api/auth/me/password` | Accounts |
`| `GET /api/public/settings · districts · districts/:id/churches · categories · activities · activities/:id` | Public catalog |
`| `/api/me/cart[/items[/:id]]`, `POST /api/me/checkout` | Cart & checkout (servant only) |
`| `GET /api/me/orders[/:id]`, `POST /api/me/orders/:id/cancel · /payment-proof` | Orders & payment |
`| `GET /api/me/registration/eligible`, `/api/me/registrations[/:id]`, `GET /api/me/children · overview` | Child registration |
`| `/api/support/conversations[/:id[/messages · /read]]`, `GET /api/support/agents` | Support chat (+ Socket.IO) |
`| `GET /api/files/payment/:id[?h=n]`, `GET /api/files/birth-certificate/:id` | Private documents (ownership / permission checked) |
`| `/api/admin/{categories, activities, teams, orders, payments, registrations, children, servants, lookups, districts, churches, phases, settings, users, roles, audit, overview, reports, export/:dataset}` | Admin (each route checks a specific permission) |
`
`Socket.IO rooms: `user:<id>`, `staff:support`, `staff:payments`, `conv:<id>` (join is authorized against the conversation owner / `support.handle`).
`
`## 6. Environment variables
`
`See [.env.example](.env.example).
`
`| Variable | Required | Notes |
`|---|---|---|
`| `MONGODB_URI` | yes | Atlas or local |
`| `SESSION_SECRET` | **yes in production** (≥ 32 chars) | Server refuses to start in production without it |
`| `NODE_ENV` | | `production` enables secure cookies, HTTPS upgrade |
`| `PORT` | | default 3000 |
`| `SESSION_MAX_AGE_HOURS` | | default 12 |
`| `SUPER_ADMIN_NAME/PHONE/EMAIL/PASSWORD` | for `npm run seed` | creates the first super admin |
`| `STORAGE_DRIVER` | | `local` (default) or `cloudinary` |
`| `STORAGE_DIR` | | local storage root (default `./storage`) — must be a persistent disk in production |
`| `MAX_UPLOAD_MB` | | default 5 |
`| `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | if `cloudinary` | private docs uploaded as `authenticated` and served only via 5-minute signed URLs after an authorization check |
`
`## 7. Setup & run
`
````bash
`npm install
`cp .env.example .env          # set MONGODB_URI, SESSION_SECRET, SUPER_ADMIN_*
`npm run seed                  # roles, settings, 5 Alexandria districts, first super admin
`npm run seed:demo             # optional: demo churches, categories, activities, teams, demo staff (password Demo12345)
`npm start                     # http://localhost:3000
````
`
`* Servants: `/register` → `/app` · Staff: `/login` → `/admin` (secretaries land on `/desk`).
`* `npm run dev` restarts on file changes. Node ≥ 20 (tested on Node 24).
`* Then in `/admin#/settings`: fill InstaPay details (and QR), then add churches, activities and teams.
`
`## 8. Migration from the old version
`
`The old app's domain (students/teachers/supervisor codes) does not map onto servants, orders and children, so **no automatic data migration is performed**. The new app uses new collections (`users`, `orders`, `payments`, `children`, …). Old collections (`students`, `teachers`, the old `activities`/`teams`/`categories`) are ignored. **Use a new database** (or drop the old `activities`, `teams`, `categories` collections first, because the names overlap and the schemas differ). After changing data by hand, `npm run reconcile` reports (and `npm run reconcile -- --fix` repairs) the seat counters.
`
`## 9. Tests
`
`npm test` boots the real app (HTTP + Socket.IO) against an isolated database (`TEST_MONGODB_URI`, default `mongodb://127.0.0.1:27019/alex_mahragan_test`) and runs the mandatory acceptance scenarios: **19 tests, all passing**.
`
`Covered: immediate servant activation & role isolation · validation errors · multi-activity cart, quantity change, removal, server-side totals, client price tampering ignored · idempotent checkout and parallel double-submit creates exactly one order + one payment · price snapshots · blocked before payment · forged image rejected by magic-byte check · proof → pending → confirm, double-confirm 409 · reject needs reason → resubmit, history kept · IDOR on orders/proofs · purchased-quantity limit · birth certificate required for sports only · duplicate child · gender-restricted teams · deadline · private document access matrix · per-team capacities, unlimited mode, held/remaining · **6 concurrent registrations for 3 seats → exactly 3** · capacity reduced below registrations keeps them and blocks new ones until raised · concurrent checkouts can't over-sell held seats; cancel releases holds · support chat real-time delivery over Socket.IO, persistence, isolation, unauthenticated socket refused · 401/403, CSRF, NoSQL-injection, mass-assignment of `role` · suspension kills sessions · exports & permission checks · servant/activity code generation, uniqueness, search and stability · per-church male/female servant limits (editable, suspension frees a place, per-church override, 6 parallel sign-ups for 1 place → 1) · full Excel workbook · audit entries.
`
`A manual browser walkthrough was also done: sign-up with the district→church cascade, purchase, InstaPay proof upload, secretary confirmation on the desk, child registration with certificate, the admin pages, the mobile layout and the support widget.
`
`## 10. Security
`
`bcrypt (12 rounds) · MongoDB-backed sessions, `httpOnly`, `SameSite=Lax`, `secure` in production, session regeneration on login, server-side invalidation on suspend/role/password change · CSRF: HMAC-signed double-submit token + Origin check on every mutating API call · Helmet with a strict CSP (no inline scripts) · rate limits (login, sign-up, uploads, chat, global) · `mongo-sanitize` plus typed validators (objects are never accepted where strings are expected) · RBAC checked on **every** protected route (hidden buttons are UX only) · IDOR protection by scoping every servant query to the session user · uploads: memory buffering, size limits, MIME **and** magic-byte verification, random file names, private documents never in a public path · no prices, totals, statuses, roles, quantities or eligibility are ever read from the client · CSV/formula-injection guard in exports · generic error responses (no stack traces) · env validation at boot · the old "self-healing" admin login backdoor was removed · audit log for payment reviews, price/capacity changes, registration edits, suspensions, role/user changes, settings and exports.
`
`## 11. Known limitations
`
`* **No multi-document transactions.** Multi-step writes (e.g. order item → team seat → registration) use atomic conditional updates with compensating rollbacks, which works on a standalone MongoDB. A process crash in the middle of a step could leave a counter off by one; `npm run reconcile -- --fix` repairs it.
`* **Cloudinary driver is implemented but untested** (no credentials were available). Local storage is tested; on hosts with ephemeral disks (e.g. free Render) use a persistent disk or Cloudinary.
`* Rate limiting uses the in-memory store, so counts are per instance. Use a shared store if you scale horizontally (Socket.IO would also need the Redis adapter then).
`* There are no email/SMS notifications. Servants are notified in the app, in real time.
`* There are no automated browser (E2E UI) tests. UI behaviour was verified manually.
`* The admin can't merge duplicate children or move a registration to another team. Instead they cancel it, and the servant re-registers into the freed slot.
