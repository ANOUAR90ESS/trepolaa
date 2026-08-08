# Architecture

This is Phase 1 (+ the parts of Phase 2/3 needed to make Phase 1 real, not
cosmetic) of an enterprise, multi-tenant Warehouse Management System. See
`docs/DECISIONS.md` for specific judgment calls and `README.md` for how to
run it.

## Monorepo layout

```
apps/
  api/      Node.js + TypeScript REST API (Express), Prisma/PostgreSQL, BullMQ/Redis, Socket.IO
  web/      Next.js + TypeScript + Tailwind + shadcn/ui frontend
packages/
  shared/   Permission catalog, role defaults, order/task state machines,
            nav model, shared DTO types — imported by BOTH api and web so
            authorization logic can never drift between server and client.
```

A single shared package for RBAC constants is deliberate: the spec's core
requirement — "the frontend must never be trusted for authorization" — only
holds if the *set* of permissions a UI checks for is provably the same set
the API checks. Importing one module from two apps guarantees that; hand
copying constants into two codebases does not.

## Identity model (Section: Device + User + Role Based Experience)

```
Company (tenant root)
 └─ User (login identity: email/password, MFA fields, isSuperAdmin)
     ├─ Employee (1:1, optional)  — profile: department, team, warehouse, shift
     ├─ CustomerAccount (1:1, optional) — external portal identity
     ├─ UserRole (M:N → Role)     — a user MAY legitimately hold several roles
     └─ UserWarehouseAccess (M:N → Warehouse) — manager/supervisor multi-warehouse scope

Role (per-company) ──rolePermissions──> Permission (global catalog)
```

A device is never part of this chain. `Device` only carries deviceType,
OS, appVersion, owner and status — nothing about it changes what a user is
authorized to do. Login flow always resolves, in order: **user → company →
employee → warehouse → roles → permissions → shift → tasks**, exactly as
specified; `services/auth.service.ts:loadUserContext` is the one function
that performs this resolution, called by login, refresh, and `/auth/me`,
so there is a single source of truth for "what can this session do."

### Controlled role switching

`UserRole` rows are the *only* source of truth for which roles a user may
activate. `POST /api/auth/switch-role` looks up the caller's own
`UserRole` rows and rejects any `roleId` not present there — the request
body's `roleId` is never trusted on its own. Switching issues a new access
token whose `permissions` claim is recomputed from the newly active role,
so a stale token can't retain the previous role's grants after a switch.

### RBAC enforcement

- `middleware/auth.ts:authenticate` verifies the JWT and attaches the
  server-signed claims (`req.auth`) — user id, company id, active role,
  active warehouse, and the *resolved* permission list.
- `middleware/auth.ts:requirePermission(...perms)` is applied per-route and
  is the only authorization gate that matters. UI hiding of a button
  (`packages/shared/src/navigation.ts:visibleNavItems`) is a convenience for
  a better UX, never a security boundary — every mutating route re-checks
  permissions server-side regardless of what the client sent or omitted.
- Cross-tenant and cross-warehouse access is blocked by scoping every
  Prisma query with `companyId` (and, where relevant, `warehouseId` /
  `UserWarehouseAccess`) taken from `req.auth`, never from a client-supplied
  parameter.

## Critical error isolation (Section 12/29/30)

The rule "failure of one operation must not cascade" is implemented at
three layers:

1. **Process-level**: every async Express handler is wrapped by
   `utils/asyncHandler.ts`, so a rejected promise always reaches the single
   `middleware/errorHandler.ts` instead of becoming an unhandled rejection
   that could crash the process. `index.ts` still installs
   `uncaughtException`/`unhandledRejection` listeners as a last-resort net,
   but the intent is that they never fire in normal operation.
2. **Request-level**: `AppError` (`lib/AppError.ts`) is the only way routes
   signal an intentional failure. It always carries an `errorId`, `module`,
   `severity`, and HTTP status; `errorHandler` turns it into both a client
   response (`ApiErrorBody` shape, shared with the frontend) and a
   best-effort `SystemLog` row — logging failure itself is caught and
   logged, never left to throw and mask the original error.
3. **Domain-level**: a task failing (bad scan, damaged item, blocked
   location) is normal, expected control flow, not an exception —
   `services/task.service.ts:transitionTask` moves *only that task* to
   `FAILED`; `routes/picking.routes.ts`/`packing.routes.ts` additionally
   open an `Incident` so a human is notified. No other order, task, or
   warehouse operation is touched. Queues (`queue/queues.ts`) are split per
   concern (inventory-sync, notifications, dead-letter) so a backlog in one
   can't starve another, and failed jobs land in a dead-letter queue for
   inspection/replay instead of being silently dropped.

## Inventory ledger (Section 4/6/7/8/12 "never duplicate inventory movements")

`Inventory` (denormalized on-hand/reserved/damaged per product+location+batch)
is always written together with an `InventoryMovement` row inside one
Postgres transaction (`services/inventory.service.ts:recordMovement`).
`InventoryMovement.idempotencyKey` is unique — a retried request (a PDA
resyncing a queued offline scan, a client retry after a timeout) with the
same key is detected and returned as a no-op (`deduped: true`) instead of
double-applying the movement. This is the mechanism behind "Offline Queue +
Idempotency + Conflict Resolution."

## Order lifecycle

`packages/shared/src/enums.ts:ORDER_TRANSITIONS` is the single canonical
state graph for the order lifecycle in Section 5. The API
(`services/orderStateMachine.ts`) and, when built out, the frontend both
import it, so "what transitions are legal" can never diverge between the
button the UI shows and what the server accepts. Every transition writes an
`OrderStatusHistory` row and an `AuditLog` row and emits a Socket.IO event
to the order's warehouse room for live dashboards.

## AI layer isolation (Section 13/14/15/23)

The AI layer is a separate module tree (`services/ai/*`) with a hard
boundary:

- `services/ai/context.service.ts:buildWarehouseSnapshot` is the **only**
  place AI code touches Prisma, and it only ever performs read
  aggregations (counts, group-bys, small samples) — never raw table
  access, never a write.
- `services/ai/assistant.service.ts` receives that pre-aggregated snapshot
  as its only input and returns a structured `{summary, rootCause,
  affectedAreas, severity}` answer. It has no Prisma client in scope at
  all, so it is structurally incapable of writing to
  orders/inventory/tasks/employees — even a buggy or malicious prompt
  cannot make it do so.
- The route layer (`routes/ai.routes.ts`) persists results only into
  `AiAnalysis`/`AiRecommendation` — tables with no relation the rest of the
  app treats as authoritative. Turning a recommendation into a real action
  (e.g. reassigning a task) still requires a human with the corresponding
  permission to call the *normal* authorized endpoint
  (`POST /tasks/:id/reassign`, etc.) — see `docs/DECISIONS.md` for why no
  "auto-apply" endpoint exists.

## Realtime

Socket.IO (`sockets/index.ts`) authenticates the handshake with the same
JWT used for REST, and joins each socket to `company:{id}`,
`warehouse:{id}` and `user:{id}` rooms. Order/task status changes emit into
the relevant warehouse room so Supervisor/Manager dashboards update without
polling. REST remains fully functional if a client never opens a socket —
realtime is additive, not load-bearing.

## Health checks & degraded operation

`GET /health` reports process liveness only (no DB/Redis dependency) so an
orchestrator's liveness probe isn't coupled to downstream infra health.
Redis is used for BullMQ and realtime presence, not for authentication or
core CRUD — `index.ts` logs and continues if Redis is unreachable at boot
rather than refusing to start.

## What's deliberately deferred to later phases

Per Section 31's own phasing, this build focuses on Phase 1 (Auth, RBAC,
Dashboard, Employees, Warehouses, Products, Inventory, Orders) plus the
slice of Phase 2 (Tasks, Picking, Packing, Receiving) needed for those
modules to be real rather than decorative, and the isolation/audit/AI
scaffolding from Phases 3-4 needed so later work has a foundation to land
on instead of a rewrite. Not yet built: the dedicated offline-first mobile
scanner client (server-side idempotency it will depend on is in place),
shipment-carrier integrations, CSV/Excel/PDF report export, and a live LLM
provider call in the AI layer. Each is called out with a comment at its
integration seam in code.
