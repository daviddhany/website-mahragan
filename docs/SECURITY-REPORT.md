# Security Assessment Report — Mahragan Platform v2

**Scope:** the whole repository (`server.js`, `src/`, `public/`, `scripts/`, `tests/`; `legacy/` reviewed as dead code). The tests ran against local instances only (an isolated test database plus a local dev server). No external systems were tested.
**Date:** 2026-12-03 **Result:** 0 known Critical/High issues remain. All 36 automated tests pass (19 functional + 17 security regression), and `npm audit` reports 0 vulnerabilities across the full dependency tree.

## 1. Overall assessment

The v2 codebase already had a solid baseline: server-side RBAC on every admin route, servant queries scoped to the logged-in user, CSRF tokens, a script CSP, typed validation, uploads checked by file signature, and private document storage. The assessment found **two High-severity issues**, both confirmed by actually exploiting them before the fix:
- the login rate limit could be bypassed by spoofing the client IP;
- a delegated "user manager" or "role manager" could escalate to super admin.

It also found several Medium/Low gaps: no per-account lockout, no MFA, no account-recovery path, live connections surviving suspension, cross-site WebSocket access, and missing security logging. All are fixed, re-tested and covered by regression tests.

## 2. Technology discovered

| Layer | Technology |
|---|---|
| Runtime | Node.js ≥ 20 (tested on 24), Express 4.22 |
| Data | MongoDB via Mongoose 8; sessions in MongoDB (connect-mongo) |
| Realtime | Socket.IO 4.8 (shares the Express session) |
| Auth | Phone/email + bcrypt (cost 12), server sessions, RBAC (roles → permission keys), **new:** TOTP 2FA |
| Files | Multer (memory) → local private storage or Cloudinary (authenticated delivery) |
| Frontend | Vanilla ES modules; auto-escaping `html` template tag; no third-party scripts (Google Fonts CSS only) |
| Exports | ExcelJS, CSV |
| Integrations | None outbound. No webhooks, no SSRF surface, no JWTs. |

**Entry points:**
- **Public:** `/`, `/login`, `/register`, `/market`, `/activity/:id`, `/help`, and `/api/public/*`
- **Authenticated:** `/api/auth/*`, `/api/me/*` (servant), `/api/support/*`, `/api/files/*`, `/api/admin/*` (staff, checked per permission), and Socket.IO
- **Uploads:** payment proof, birth certificate, activity cover/attachments, InstaPay QR

## 3. Findings and fixes

| # | Finding | Severity | Where | Status |
|---|---|---|---|---|
| 1 | **The IP used for rate limiting could be spoofed.** `trust proxy` was hard-coded to 1, so when Node is reachable directly, any client can set `X-Forwarded-For` and get a fresh rate-limit bucket on every request. Confirmed live: 14/14 wrong-password attempts with spoofed IPs, never rate-limited. | **High** | `src/app.js` | ✅ Fixed. New `TRUST_PROXY` setting, default `false`, which **must be set explicitly in production** (the server refuses to start otherwise). Re-tested live: blocked at attempt 11, and the real IP is logged. |
| 2 | **Privilege escalation through delegated staff management.** Anyone holding `users.manage` could create a `super_admin` or reset a super admin's password (account takeover). Anyone holding `roles.manage` could add any permission to their own role. Both confirmed (HTTP 201/200). | **High** | `src/routes/admin/system.js` | ✅ Fixed. An actor can only create, assign, edit or manage roles and accounts whose permissions are a subset of their own; only super admins are exempt. Nobody can edit their own role. Blocked attempts are written to the audit log as `security.privilege_escalation_blocked`. |
| 3 | No per-account brute-force protection: the only protection was per IP, so distributed guessing worked. | Medium | `src/routes/auth.js` | ✅ The account locks for 15 minutes after 8 failed password or 2FA attempts from any IP, then resets on success. The lock is audited. |
| 4 | No multi-factor authentication for staff who can confirm payments and export personal data. | Medium | — | ✅ TOTP 2FA (RFC 6238, verified against the official test vectors) works with any authenticator app. Replayed codes are refused. Seeds are encrypted with AES-256-GCM. An optional setting, **"التحقق بخطوتين إلزامي"**, forces every staff account to enrol, enforced on the server. An admin can reset 2FA for a staff member who lost their phone. |
| 5 | No account-recovery path, and admin-set passwords stayed valid indefinitely. | Medium | — | ✅ An admin can issue a one-time temporary password for a servant, shown once. This logs the servant out everywhere and unlocks the account. Temporary passwords, including those set for new staff, **must be changed before any other API works**; this is enforced by the server's account gate, not the UI. The new password must differ from the old one. |
| 6 | Insufficient security logging (A09): failed logins, authorization failures, CSRF rejections and rate-limit hits were not recorded. | Medium | — | ✅ `services/securityLog.js` writes structured JSON security events to stderr. Phone numbers and emails are masked; passwords, codes, tokens and cookies are never logged. Lockouts, failed logins on real accounts, failed 2FA codes and escalation attempts also go to the audit log, with a new "أحداث الأمان" filter. |
| 7 | Cross-Site WebSocket Hijacking: Socket.IO accepted handshakes from any Origin. Confirmed by connecting with `Origin: https://evil.example`. | Medium | `src/socket.js` | ✅ The browser Origin must match the host. Handshake messages are capped at 16 KB, and the session's absolute lifetime and forced-password state are checked on connect. |
| 8 | Suspended or demoted users kept their open live connection and kept receiving real-time events. Confirmed. | Medium | `src/socket.js`, admin routes | ✅ `realtime.kickUser()` disconnects a user's sockets on suspension, role or permission change, password change or reset, and 2FA reset. |
| 9 | Seeding could create production accounts with the **published example password** (`.env.example`) or the demo password `Demo12345`. | Medium | `scripts/seed.js` | ✅ In production the seed refuses the known example passwords and anything under 12 characters, and the `--demo` flag (and the simulation) are disabled. |
| 10 | Admin order detail returned internal storage keys for payment proofs and birth certificates. They weren't usable directly, but this was more data than needed. | Low | `src/routes/admin/operations.js` | ✅ Only file type and size are returned now; files are still served through the authorized `/api/files/*`. |
| 11 | CSP `connect-src` allowed `ws:`/`wss:` to **any** host, so an injected script could have sent data out over a WebSocket. | Low | `src/app.js` | ✅ `connect-src 'self'` (live WebSocket confirmed still working). Added `form-action`, `base-uri` and `frame-ancestors` set to `'self'`, a `strict-origin-when-cross-origin` Referrer-Policy, HSTS with `includeSubDomains`, and a stricter Permissions-Policy. |
| 12 | No absolute session lifetime: rolling cookies could keep a session alive forever. | Low | `src/middleware/auth.js` | ✅ `SESSION_ABSOLUTE_HOURS` (default 72) applies to both HTTP and sockets. |
| 13 | Error handler turned client errors from the static file server into 500s. For example, `/media/../.env` was correctly refused with 403 but reported as an internal error. Not exploitable, but it produced noisy logs and misleading monitoring. | Low | `src/middleware/security.js` | ✅ 4xx statuses are preserved; refused paths are logged as security events. |
| 14 | Upload parsing allowed 1 MB per text field. | Low | `src/middleware/security.js` | ✅ Fields are capped at 64 KB, with limits on parts and headers. |
| 15 | Uploaded public images could be opened directly as documents. | Low | `src/app.js` | ✅ `/media` images are served with a sandboxing CSP, `nosniff`, and no directory index or dotfiles. |
| 16 | Changing the password had no rate limit, so the current password could be brute-forced from a stolen session. | Low | `src/routes/auth.js` | ✅ It is now rate-limited, and failures count toward the account lockout. |
| 17 | `ws` 8.21.3 (GHSA-37g9-w4hg-h9qr, memory-exhaustion DoS) in the test-only `socket.io-client`. | Low (dev only) | `package.json` | ✅ Overridden to 8.23.1; `npm audit` → 0. |
| 18 | The login page and footer advertised a separate "admin login". | Info | `public/` | ✅ Removed. There is one login, and staff are routed by role. |

**Checked and found secure (verified by tests or code review):**
- **Injection:** NoSQL injection in body and query is neutralised (operator keys stripped, typed validators reject objects, regex input escaped). There is no SQL, OS command, LDAP, template engine or SSRF surface.
- **Browser attacks:**
  - **XSS:** all rendering goes through an escaping template; names must be Arabic text; there is no `eval`.
  - **CSRF:** an HMAC-signed double-submit token plus an Origin check.
  - **Open redirect:** the login `?next=` value is validated and restricted to the user's own area.
  - **Clickjacking:** `frame-ancestors` and `X-Frame-Options` are set.
- **Access control:** users can't read or change other users' orders, proofs, certificates or conversations; mass assignment is blocked by explicit field allow-lists.
- **Data handling:** prototype pollution has no effect; path traversal on uploads and `/media` is blocked; uploads are checked by file signature, so SVG/HTML/EXE files disguised as images or PDFs are rejected; files get random names and are never overwritten.
- **Business logic:** price and total tampering, quantity overflow, capacity races, duplicate checkout and double payment confirmation are all handled.
- **Sessions:** passwords use bcrypt cost 12, logins take the same time whether or not the account exists, the session is regenerated on login (no fixation), and a server-side session version invalidates other sessions.

## 4. Secrets and configuration

- **Secret scan:** the full tree and git history were scanned for API keys, private keys, cloud and database credentials. The only matches are **placeholder** MongoDB URIs in the inert `legacy/` files. No real credentials are committed, and `.env`, `storage/`, test databases and simulation output are git-ignored.
- **Startup checks:** the server refuses to start in production without a strong `SESSION_SECRET` and an explicit `TRUST_PROXY`.
- **Encryption key:** `DATA_ENCRYPTION_KEY` can separate the 2FA encryption key from the session secret.

## 5. Dependencies and supply chain

- `npm audit`: **0 vulnerabilities** (production and dev).
- `npm audit signatures`: 23 packages have verified attestations; no install-time lifecycle scripts in the tree.
- **Major versions available:** Express 5, Mongoose 9, connect-mongo 6, express-rate-limit 8 and bcryptjs 3. They were **deliberately not upgraded** (breaking changes, no known CVEs in the current versions); schedule a tested upgrade.
- **Recommendation:** enable GitHub Dependabot alerts and security updates, and run `npm audit --omit=dev` in CI.

## 6. Testing performed

| Test | Result |
|---|---|
| `npm test`: 19 functional acceptance tests | ✅ 19/19 |
| `npm test`: 17 security regression tests (`tests/security.test.js`) — lockout, IP spoofing, TOTP incl. replay, temporary password gate, mandatory staff 2FA, user/role escalation, mass assignment, data exposure, cross-site WebSocket hijacking, socket kick on suspension, NoSQL injection, ReDoS input, prototype pollution, XSS input, oversized bodies, disguised uploads (SVG/HTML/EXE), path traversal, security headers, open redirect, CSRF | ✅ 17/17 |
| Live re-test of the High findings on a running server | ✅ blocked |
| Browser check after hardening (login, admin, live WebSocket under the new CSP, account security dialog) | ✅ |
| `npm audit` / signatures / secret scan | ✅ clean |

OWASP ZAP, Burp Suite and Semgrep weren't available in this environment. The automated tests above reproduce the corresponding attack classes; running ZAP baseline and Semgrep (`p/javascript`, `p/owasp-top-ten`) in CI is recommended.

## 7. Remaining risks and recommendations

| Risk | Severity | Recommendation |
|---|---|---|
| No email or SMS channel, so there is no self-service password reset or phone verification. Recovery is admin-assisted with a temporary password. | Low | If an SMS gateway is added, send one-time codes for reset and phone verification. |
| 2FA is optional unless the admin enables **"التحقق بخطوتين إلزامي"**. | Medium until enabled | Turn it on in **إعدادات النظام** after the staff have enrolled. |
| Rate-limit counters are kept in memory per instance. | Low | With more than one instance, use a shared store (Redis) for express-rate-limit and the Socket.IO adapter. |
| No malware scanning of uploads (they are type-checked by file signature only and never executed). | Low | Add ClamAV scanning if staff will open PDFs on unmanaged machines. |
| Database privileges depend on how it's hosted. | Info | Use a dedicated MongoDB user with `readWrite` on this database only, TLS (Atlas `+srv` default), IP allow-listing, and encrypted backups. |
| TLS and HSTS depend on the proxy. | Info | Terminate TLS at the proxy (TLS 1.2+), redirect HTTP→HTTPS, and keep `NODE_ENV=production` so cookies are `Secure`. |
| Google Fonts are loaded from a third party. | Info | Self-host the two fonts to remove the external dependency. |
| The `legacy/` folder still contains the old app (including its insecure login code); it is never loaded or served. | Info | Delete `legacy/` once it is no longer needed for reference. |
| Alerting | Info | Forward stderr lines with `"type":"security"` to your log platform and alert on `account_locked`, `privilege_escalation_blocked`, `csrf_origin_rejected` and `socket_origin_rejected` bursts, and on `rate_limited` above a baseline. |

## 8. Final security checklist

- [x] Passwords hashed with bcrypt (cost 12); timing-equalised login
- [x] Per-IP rate limits **with a non-spoofable client IP**
- [x] Per-account lockout (8 failures → 15 min)
- [x] TOTP 2FA for staff; optional mandatory enrolment; replay protection; encrypted seeds
- [x] Session: httpOnly, SameSite=Lax, Secure in production, regenerated on login, server-side revocation, absolute lifetime
- [x] Secure logout (session destroyed, cookie cleared); sockets disconnected on revocation
- [x] Admin-assisted account recovery with forced password change
- [x] RBAC checked on every protected route; privilege-escalation guard on users and roles
- [x] IDOR protection (servant queries scoped to the logged-in user, conversation ownership, file authorization)
- [x] Mass-assignment protection (explicit allow-lists)
- [x] NoSQL injection, ReDoS and prototype-pollution defences
- [x] XSS: escaping templates and a strict script CSP; HTML rejected in names
- [x] CSRF: signed token + Origin; WebSocket Origin check
- [x] Uploads: file-signature checks, allow-list, size and field limits, random names, private storage, authorized access, sandboxed public images
- [x] Security headers: CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, no X-Powered-By
- [x] Errors never leak stack traces or internals
- [x] Security event logging with masked personal data; audit log for admin actions and security events
- [x] No secrets in the repo; environment validated at startup
- [x] Dependencies: 0 known vulnerabilities
- [ ] Turn on mandatory staff 2FA after the staff have enrolled (admin action)
- [ ] Set `TRUST_PROXY` correctly on the hosting platform (deployment action)
- [ ] Enable Dependabot and CI security scans (repository action)
