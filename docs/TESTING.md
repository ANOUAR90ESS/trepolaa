# Test Coverage Analysis & Improvement Plan

_Analysis of the codebase as of commit `b26a574` (Phase 1 WMS)._

## 1. Current state: there is no test coverage

| Metric | Value |
| --- | --- |
| Test files in the repo | **0** |
| Statement/branch coverage | **0%** |
| TypeScript LOC (`apps/`, `packages/`) | ~5,470 |
| HTTP endpoints exposed by the API | 82 across 21 routers |
| CI pipeline | none (no `.github/workflows`) |

Supporting details:

- `apps/api` declares `vitest ^2.0.5` as a devDependency and `"test": "vitest run"`,
  but there is no `vitest.config.ts` and no `*.test.ts` file. `vitest run` exits
  non-zero when it finds no test files (`--passWithNoTests` is not set), so the
  `npm run test` command advertised in `README.md` is currently a failing command.
- `apps/web` has no test tooling at all — no Vitest/Jest, no Testing Library, no
  Playwright.
- `packages/shared` has no `test` script, even though it holds the permission
  catalog and the order state-transition table that both other workspaces depend on.
- The only automated quality gates today are `tsc --noEmit` (api) and
  `next lint` (web), and neither runs automatically on push.

Everything below is therefore a greenfield proposal, ordered by
**(risk if wrong) x (cost to test)** rather than by module.

---

## 2. Priority 0 — pure logic, no database, highest value per hour

These need no infrastructure beyond a `vitest.config.ts`. They cover the rules
that the rest of the system trusts blindly.

### 2.1 Order state machine — `packages/shared/src/enums.ts`, `services/orderStateMachine.ts`

`ORDER_TRANSITIONS` is a 14-state table that is the sole authority on order
lifecycle, shared verbatim between UI and API. It has never been executed by a test.

Write a table-driven test over all 14 x 14 status pairs plus these invariants:

- Exactly `CANCELLED` and `RETURNED` are terminal (empty transition lists).
- Every status is reachable from `NEW`.
- No status transitions to itself.
- `assertValidTransition` throws `AppError` with `statusCode: 409` and includes
  `{ from, to, allowed }` in `details`.
- An unknown/garbage `from` status hits the `?? []` fallback and rejects rather
  than throwing a `TypeError`.

This immediately surfaces a design question that is currently undocumented: an
order that goes `PACKED -> ON_HOLD` cannot return to `PACKED`; `ON_HOLD` only
leads back to `NEW | CONFIRMED | ALLOCATED | PICKING | PACKING | CANCELLED`, so
a held-at-packed order must be re-packed to ship. Similarly `SHIPPING` has no
`ON_HOLD` path and `RETURNED` is terminal (no restock path). Whichever behaviour
is intended, a test should pin it.

### 2.2 Task state machine — `services/task.service.ts`

`LEGAL_TRANSITIONS` deserves the same table-driven treatment, plus the
timestamp-field logic in `transitionTask`, which is currently a nested ternary:

- `IN_PROGRESS` sets `startedAt`; `COMPLETED`/`FAILED` set `completedAt`;
  `ASSIGNED` sets `assignedAt`; other targets set none.
- `COMPLETED` and `CANCELLED` are terminal; `FAILED -> ASSIGNED` (supervisor
  requeue) is legal.
- Illegal transitions throw 409 **before** any write or socket emit happens.

Note that `assignTask` bypasses `transitionTask` entirely and force-writes
`status: "ASSIGNED"` from any prior state — including `COMPLETED` and
`CANCELLED`. A test should either confirm that as intended or fail.

### 2.3 Permission catalog — `packages/shared/src/permissions.ts`

188 lines of hand-maintained role -> permission grants, consumed by the seed
script and enforced everywhere. Cheap, high-signal invariants:

- Every permission listed in `DEFAULT_ROLE_PERMISSIONS` exists in `PERMISSIONS`
  (a typo'd string currently fails silently and just grants nothing).
- Platform permissions (`MANAGE_COMPANIES`, `MANAGE_BILLING`,
  `MANAGE_GLOBAL_SETTINGS`) are held **only** by `SUPER_ADMIN`.
- `CUSTOMER` holds no warehouse-floor or inventory permission.
- Floor roles (`PICKER`, `PACKER`, `RECEIVER`, `INVENTORY_WORKER`) hold no
  `MANAGE_*` permission.
- A snapshot test of each role's sorted grant list, so any change to who can do
  what shows up as an explicit, reviewable diff rather than an invisible one.

### 2.4 RBAC middleware — `middleware/auth.ts`

`requirePermission` is *the* authorization boundary (its own comment says so) and
is pure enough to unit test with a stub `req`:

- `isSuperAdmin` bypasses all checks.
- Any-of semantics: holding one of several listed permissions passes.
- Missing `req.auth` yields 401, not a 500 from dereferencing `undefined`.
- Holding a permission not in the list yields 403 with the expected message.

**Gap this exposes:** `assertWarehouseAccess` is exported, documented as the
warehouse-scoping guard — and **never called anywhere in the codebase**
(`grep -r assertWarehouseAccess apps/` returns only its own definition).
Warehouse-level isolation is effectively unenforced today. Tests should be
written for the behaviour we want, and will fail until it is wired in.

### 2.5 Error handling — `lib/AppError.ts`, `middleware/errorHandler.ts`

The error handler's docblock makes four explicit promises. None are verified:

- 5xx responses must not leak the internal message, `details`, or a stack trace
  (the code returns `"An unexpected error occurred"` for `>= 500` — assert it).
- 4xx responses **do** include `message` and `details`.
- A `ZodError` becomes a 400 with `err.flatten()` in `details`.
- A failing `prisma.systemLog.create` is swallowed and the client still gets its
  response (inject a rejecting prisma mock).
- `x-request-id` from the request is echoed back; a generated UUID is used when absent.

### 2.6 Environment validation — `config/env.ts`

Currently untestable: it validates at import time and calls `process.exit(1)`.
Refactor to an exported `parseEnv(source: NodeJS.ProcessEnv)` with the
exit-on-failure kept in `index.ts`, then test: short `JWT_ACCESS_SECRET`
rejected, `PORT`/`JWT_REFRESH_TTL_DAYS` coercion, defaults applied,
`CORS_ORIGIN` comma-splitting as consumed by `app.ts` and `sockets/index.ts`.

---

## 3. Priority 1 — inventory service against a real database

`services/inventory.service.ts` is the single write path for all stock and the
place where a bug means physical inventory no longer matches the system. It
needs a real Postgres (Testcontainers or the existing `docker-compose.yml`),
not mocks, because its guarantees are transactional.

### 3.1 `recordMovement` idempotency — the marquee invariant

The docblock promises a retried PDA scan "can never double apply". Tests:

- Same `idempotencyKey` twice -> exactly one `InventoryMovement` row, balance
  applied exactly once, second call returns `deduped: true`.
- Two concurrent calls with the same key -> the unique constraint is hit, and
  the loser does not partially apply a balance change.
- Insufficient quantity at the source location -> 409 **and** the whole
  transaction rolls back (no orphan `Inventory` row from
  `getOrCreateInventoryRow`, which runs before the balance check).
- `ADJUSTMENT` deliberately skips the insufficient-stock check and can drive
  `quantityOnHand` negative — pin that as intended or fix it.
- Transfer with both `fromLocationId` and `toLocationId` conserves total quantity.
- `getOrCreateInventoryRow` matching on `batchNumber: null` / `serialNumber: null`
  does not collide with batch-tracked rows for the same product/location.

### 3.2 Receiving double-counts on retry — a live bug

`routes/receiving.routes.ts` calls `recordMovement` (idempotent) but then
unconditionally runs:

```ts
await prisma.receivingTask.update({ data: { quantityReceived: { increment: ... } } })
// and, for damaged units:
await prisma.inventory.update({ data: { quantityOnHand: { decrement: ... }, quantityDamaged: { increment: ... } } })
```

Neither is guarded by the `deduped` flag. `routes/picking.routes.ts` does guard
its equivalent updates with `if (!deduped)`. So replaying a receiving confirm
with the same `idempotencyKey` — exactly the offline-PDA resync case the
idempotency key exists for — dedupes the ledger but inflates
`quantityReceived`/`quantityDamaged` and double-decrements on-hand stock.

A regression test for "confirm receiving twice with the same key" is the single
highest-value test in this plan.

### 3.3 `reserveStock` and `computeLowStock`

- Reservation respects `quantityOnHand - quantityReserved`, not just on-hand.
- Reservation is idempotent on `idempotencyKey`.
- Nothing implements `RELEASE_RESERVATION` even though the movement type and its
  permission mapping exist — reservations can currently only be created, never
  released. That is a feature gap a test suite would make obvious.
- `computeLowStock`: boundary at exactly `minStock` (`<=`, so equal counts as
  low), inactive products excluded, a product with no inventory rows counts as 0
  on hand, and the `warehouseId` scoping actually filters. Note that
  `/api/inventory/low-stock` never passes `warehouseId` through, so the query
  parameter is silently ignored today.

---

## 4. Priority 2 — HTTP integration tests via `supertest` + `createApp()`

`app.ts` already exports a factory, so the API is structured for this. These
tests exercise middleware, validation, RBAC, and persistence together.

### 4.1 Multi-tenant isolation — the largest untested risk

Several handlers look tasks up by ID with no company filter:

- `picking.routes.ts` `loadPickTask`, `packing.routes.ts` `loadPackTask`,
  `receiving.routes.ts` `loadReceivingTask` — all
  `prisma.task.findUnique({ where: { id } })`.
- `tasks.routes.ts` `/:id/assign`, `/reassign`, `/start`, `/complete`, `/fail`,
  `/cancel` — same pattern.
- `GET /api/tasks` filters by optional query params only, never by company.
- `POST /api/inventory/movements` never verifies that `productId`,
  `warehouseId`, `fromLocationId`, or `toLocationId` belong to the caller's company.
- `POST /api/orders` never verifies `warehouseId` belongs to the caller's company.

A holder of a valid token from company A can therefore act on company B's data
by guessing or leaking a UUID. Rather than one test per endpoint, write a
**cross-tenant matrix suite**: seed two companies, then drive every mutating
endpoint with the other company's token and assert 403/404. One fixture, broad
coverage, and it keeps working as endpoints are added.

### 4.2 Authentication and session lifecycle — `routes/auth.routes.ts`

- Lockout: 5 failed logins sets `lockedUntil` 15 minutes out; a locked account is
  rejected **even with the correct password**; a successful login resets
  `failedLoginCount` and `lastLoginAt`.
- Invalid email and invalid password return the identical 401 body (no user
  enumeration).
- **Disabled-device check is unreachable.** The handler upserts the device with
  `update: { status: "ONLINE" }` and *then* checks
  `if (device.status === "DISABLED")` on the returned row — which the upsert just
  overwrote. A disabled PDA is silently re-enabled and allowed to log in. A test
  named "login is refused from a disabled device" fails today.
- **Logout does not invalidate the access token.** `/logout` sets
  `session.revokedAt`, but `authenticate` only verifies the JWT signature and
  never consults the session row, so a logged-out token keeps working for up to
  `JWT_ACCESS_TTL` (15 min). Same for a revoked/deleted user, and for a role
  whose permissions were just changed — the JWT's `permissions` array is stale
  until refresh. Decide the intended semantics and encode them in tests.
- **Refresh tokens are not rotated.** `/refresh` accepts the same refresh token
  repeatedly for 30 days with no reuse detection. At minimum, test that expired
  and revoked sessions are rejected.
- `/switch-role` rejects a `roleId` the user does not hold, and the returned
  access token's `permissions` actually change to the new role's.
- `issueSession` rejects a user with zero roles who is not a super admin, and the
  super-admin path grants `ALL_PERMISSIONS` with the synthetic `"super-admin"` role id.

### 4.3 Customer-facing authorization — `routes/orders.routes.ts`

Two security rules are enforced in-line with explanatory comments and no tests:

- `GET /api/orders/:id` — a `VIEW_OWN_ORDERS`-only caller receives 403 for an
  order belonging to a different customer, whatever ID they guess.
- `POST /api/orders` — a caller without `MANAGE_ORDERS` has `customerId` forced
  to their own account, ignoring any `customerId` in the body.

### 4.4 Request validation and error contract

- `validate()` replaces `req.body`/`query`/`params` with the coerced result, and
  a malformed body produces a 400 with Zod's flattened field errors.
- `pageSize=101` -> 400; `page=0` -> 400; defaults of 1/25 applied; `totalPages`
  math is correct at exact multiples and for an empty result set.
- `POST /api/orders/:id/status` takes `z.string()` with no enum constraint, so an
  unrecognized status reaches the state machine and the ORM. Assert it returns
  4xx, never a 500 from a Prisma enum violation.
- `notFoundHandler` returns the documented error envelope for an unmatched route.
- `GET /health` never touches the DB or Redis (it should still return 200 with
  Postgres down — worth an explicit test, since it is what the platform's health
  probe depends on).
- `authRateLimiter` returns 429 after 20 attempts in the window. Also worth
  documenting in a test that `express-rate-limit`'s default store is per-process
  memory, so the limit is per-replica rather than global.

### 4.5 Workflow endpoints — picking / packing / receiving

- Picking: scanning a wrong location or wrong product returns **200 with
  `matched: false`** (deliberate — the workflow must not crash), while
  over-picking beyond `quantityRequested` returns 400; reaching the requested
  quantity auto-completes the task exactly once.
- `report-problem` opens an incident **and** fails only that one task, leaving
  sibling tasks and the parent order untouched — the "error isolation" guarantee
  in `docs/DECISIONS.md`, currently asserted only in prose.
- Packing: `verifiedQuantitiesMatch: false` returns 409, opens an incident, and
  fails the task. On success the handler writes `order.status = "PACKED"`
  **directly, bypassing `assertValidTransition`**, and hardcodes
  `fromStatus: "PACKING"` in the history row even when the order was in another
  state. That inconsistency between the two order-mutation paths deserves a test.

---

## 5. Priority 3 — frontend

`apps/web` has no test infrastructure. Add Vitest + Testing Library + `jsdom`,
and later a Playwright smoke suite (Chromium is already available in CI images).

### 5.1 `lib/api.ts` — the 401 -> refresh -> retry-once flow

Mockable with a stubbed `fetch`; this is where session bugs bite users:

- A 401 triggers exactly one refresh and one retry; the retried request carries
  the new token.
- A failed refresh clears tokens, calls `onUnauthorized`, and throws `ApiError(401)`.
- `_retried` prevents infinite recursion when the retry also 401s.
- 204 responses resolve to `undefined` rather than throwing on `res.json()`.
- A non-JSON error body falls back to `res.statusText`.
- **Known weakness:** N concurrent requests receiving 401 fire N parallel
  refreshes, and each `setTokens` overwrites the last. A test should drive the
  concurrent case and pin whichever behaviour is decided (ideally a shared
  in-flight refresh promise).

### 5.2 `lib/auth-context.tsx`

- Idle lock fires after `IDLE_LOCK_MINUTES` of no input and clears on activity
  (use fake timers).
- `clearSensitiveState` wipes both in-memory user state and the `wms.*`
  localStorage keys — this is the shared-PDA requirement and the highest-value
  frontend test in the app.
- `logout` clears state even when `POST /api/auth/logout` rejects (the `finally`).
- `hasPermission` implements any-of and returns `false` when `user` is null.
- `useAuth` outside a provider throws.

### 5.3 Permission-gated UI

`packages/shared/src/navigation.ts` plus `Sidebar` — assert that a picker's
permission set renders only the floor-worker nav items and that an admin sees the
management items. Cheap, and it protects the "UI matches RBAC" property.

### 5.4 End-to-end smoke (Playwright)

One happy path per persona, run against `docker-compose` + the seeded database:
manager sees the dashboard; picker logs in, opens a task, scans, confirms, sees
the task complete; customer sees only their own orders.

---

## 6. Infrastructure this plan needs

1. **`apps/api/vitest.config.ts`** with `@vitest/coverage-v8`, and split scripts:
   `test:unit` (no DB, fast, runs on every commit) and `test:integration`
   (Postgres required).
2. **A test database strategy.** Testcontainers is cleanest; otherwise reuse
   `docker-compose.yml`, point `DATABASE_URL` at a `wms_test` database, run
   `prisma migrate deploy`, and truncate all tables between tests.
3. **Test data builders** (`makeCompany`, `makeUserWithRole`, `makeTask`) rather
   than depending on `prisma/seed.ts`, so tests stay independent of demo data.
4. **A `test` script in `packages/shared`**, and wire the root `npm test` to run
   all three workspaces.
5. **CI** (`.github/workflows/ci.yml`): typecheck + lint + unit tests on every
   push; integration tests with a `postgres` service container. Nothing above
   holds without this.
6. **Coverage thresholds**, set at whatever the first real run reports and
   ratcheted upward — a threshold that starts at 80% just gets disabled.

## 7. Suggested sequencing

| Phase | Scope | Rough effort |
| --- | --- | --- |
| 1 | Vitest config, CI workflow, fix `npm test` exiting 1 | 0.5 day |
| 2 | P0 pure-logic suites (§2) — state machines, permissions, RBAC, errors, env | 1–2 days |
| 3 | DB harness + inventory service (§3), including the receiving-retry regression | 2 days |
| 4 | Supertest suites: cross-tenant matrix + auth lifecycle (§4.1, §4.2) | 2–3 days |
| 5 | Remaining HTTP suites (§4.3–4.5) | 2 days |
| 6 | Frontend unit tests (§5.1–5.3) | 1–2 days |
| 7 | Playwright smoke (§5.4) | 1 day |

Phases 1–2 alone take the repo from zero to covering every business rule that
does not require a database, and phases 3–4 cover the two areas where a defect
is most expensive: stock ledger correctness and tenant isolation.

## 8. Defects found while writing this plan

Listed separately because they are actionable now, independent of any test work:

1. `receiving.routes.ts` — retried confirm double-counts `quantityReceived`,
   `quantityDamaged`, and the damaged-stock adjustment; only the movement ledger
   is idempotent. (§3.2)
2. `auth.routes.ts` — the disabled-device check is unreachable; the upsert sets
   `status: "ONLINE"` before the check reads it. (§4.2)
3. `middleware/auth.ts` — `assertWarehouseAccess` is dead code; warehouse-level
   access is never enforced. (§2.4)
4. Task lookups in `picking`/`packing`/`receiving`/`tasks` routes are not scoped
   by `companyId`, allowing cross-tenant access by ID. (§4.1)
5. `POST /api/inventory/movements` and `POST /api/orders` accept product,
   warehouse, and location IDs without verifying company ownership. (§4.1)
6. `/api/inventory/low-stock` ignores warehouse scoping; `computeLowStock`
   accepts a `warehouseId` the route never passes. (§3.3)
7. `RELEASE_RESERVATION` has a movement type and a permission mapping but no
   implementation — reservations cannot be released. (§3.3)
8. `packing.routes.ts` sets `order.status = "PACKED"` without going through
   `assertValidTransition`, and records a hardcoded `fromStatus: "PACKING"`. (§4.5)
9. `assignTask` force-sets `status: "ASSIGNED"` from any state, bypassing
   `LEGAL_TRANSITIONS` — including from `COMPLETED`/`CANCELLED`. (§2.2)
10. Access tokens survive logout and role changes for up to 15 minutes;
    refresh tokens are never rotated. (§4.2)
