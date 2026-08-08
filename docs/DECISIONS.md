# Decisions

Judgment calls made where the request left something unspecified, per its
own instruction: "choose the most professional, scalable solution and
document the decision rather than stopping the build."

1. **Backend framework: Express, not a REST framework wrapped around
   Next.js API routes.** The spec asks for "REST API" as its own layer and
   for a queue/worker system (BullMQ) and a realtime server (Socket.IO)
   that are cleanest to run as a standalone Node process. A separate
   `apps/api` also means the API can be scaled, deployed, and rate-limited
   independently from the web frontend — required once PDAs, tablets, and
   the customer portal are all hitting it concurrently.

2. **ORM: Prisma over a raw query builder.** Gives migrations, a typed
   client (so a typo in a column name is a compile error, not a production
   incident), and transaction support used throughout the inventory ledger
   and order state machine. The schema is still plain, portable SQL under
   the hood — no vendor lock-in beyond PostgreSQL itself.

3. **RolePermission model is per-company, not global roles shared across
   tenants.** The spec explicitly requires "the architecture must allow the
   company to add new roles in the future without rewriting the
   application" — a global `Role` table would mean one company customizing
   a role definition changes it for every other company. System roles are
   seeded per company (`isSystem: true`) as a starting point; a company
   admin holding `MANAGE_ROLES`/`MANAGE_PERMISSIONS` can create new roles or
   edit an existing company's role's permission set at runtime, with zero
   code changes.

4. **Employee "shift" is a free-text field, not a Shift entity/table.** The
   spec mentions shift as an attribute to load at login but never defines
   shift scheduling, rotation, or overlap rules. Modeling a full shift
   scheduling subsystem would be speculative; a string field keeps the data
   flowing through login/task-assignment today and is a non-breaking
   migration to a full `Shift` model later if/when scheduling rules are
   defined.

5. **Tasks: one generic `Task` table + narrow 1:1 detail tables
   (`PickTask`/`PackTask`/`ReceivingTask`)**, matching the `pick_tasks` /
   `pack_tasks` / `receiving_tasks` naming the spec's DB section asks for,
   rather than one wide sparse table with a column per workflow's fields
   (most of which would be null for any given row) or fully separate task
   hierarchies per type (which would break the shared assignment/
   transition/audit logic every task needs regardless of type).

6. **Putaway/receiving are combined into one `/receiving/:taskId/confirm`
   endpoint for the MVP** rather than three separate
   Receiving→QualityCheck→PutAway task handoffs. The spec's three-stage
   flow is the target shape; splitting it into three separate task records
   with automatic handoff is Phase 2 scope once real putaway-location
   suggestion logic (Section 9) exists to act on. Receiving already writes
   into the ledger with the target location and distinguishes damaged vs.
   good stock, so the data model doesn't need to change when the handoff is
   split out — only new routes/tasks are added.

7. **AI layer: rule-based analysis by default, with a clearly marked seam
   for a real LLM call.** No LLM provider key is available in this build
   environment, and fabricating a call to an unverified endpoint would
   violate "never guess a URL / never fabricate integration behavior." The
   rule-based analyzer (`services/ai/assistant.service.ts`) is not a stub —
   it produces genuine, explainable answers derived from real aggregated
   data — but the docstring on `analyzeWarehouseState` marks exactly where
   a provider call replaces it once a key is issued, without touching
   anything else in the isolation boundary.

8. **AI never has direct database write access, and no endpoint lets an AI
   recommendation auto-execute an action.** Sections 10 and 13 are explicit
   that AI must not make punitive/personnel decisions and must only
   recommend, with management holding the final call. Enforced structurally
   (`services/ai/*` has no Prisma import outside `context.service.ts`,
   which is read-only), not just by convention.

9. **Multi-warehouse access for managers/supervisors: an explicit
   `UserWarehouseAccess` join table**, separate from an employee's single
   "home" `warehouseId`. This lets a Warehouse Manager who oversees two
   sites see both without conflating "the warehouse I physically work at"
   (used for staff assignment, PDA scans) with "the warehouses I have
   read/manage authority over" (used for dashboard scoping).

10. **Password/session security**: bcrypt (cost 12) for password hashing;
    short-lived (15 min) JWT access tokens plus a DB-backed, hashed,
    revocable refresh-token `Session` row — chosen specifically so "force
    logout" / "disable device" (Section: Device Registration, Session
    Security) can take effect immediately rather than waiting for a JWT to
    expire. Five failed logins locks the account for 15 minutes
    (`User.lockedUntil`) as a baseline brute-force defense; a full
    MFA/biometric flow is left as a Phase 2 extension of the same `User`
    fields already present (`mfaEnabled`, `mfaSecret`).

11. **Idle-session auto-lock (Section: Session Security "PDA left idle
    locks the app")** is implemented as a frontend-enforced timer
    (`SESSION_IDLE_LOCK_MINUTES`) that clears in-memory/local sensitive
    state and forces re-authentication, rather than a backend session
    timeout — because "lock the app" is a device-UX concern (the API
    session/JWT should legitimately keep working for e.g. a background
    sync), while "wipe what's on screen for the next person" is a client
    responsibility no backend timer can fulfill.

12. **Offline PDA mode**: not yet a separate offline-capable client build
    (that's Phase 5 in the spec's own roadmap). What *is* built now is the
    server-side contract offline sync depends on — idempotent movement
    writes (`InventoryMovement.idempotencyKey`), task state transitions
    that tolerate arbitrary retry, and a device/session model that already
    supports "disable this device" for a lost PDA — so the offline client
    can be built against a stable API rather than guessing at one.

13. **Reports export (CSV/Excel/PDF) is not implemented in this pass.** It
    is explicitly Phase 3+ in the spec's own roadmap and depends on Phase 1
    data volume existing first. The reporting *queries* it would need
    (productivity, order throughput, inventory value) are already exposed
    through the dashboard endpoints and can be reused directly.

14. **Frontend page coverage vs. API coverage.** Every route in
    `docs/ARCHITECTURE.md`'s API surface is implemented and enforced
    server-side, but the Next.js app only ships pages for the Phase 1 set
    explicitly named in the brief (Dashboard — per role, Employees,
    Warehouses, Products, Inventory, Orders) plus My Tasks and Incidents,
    which the operator/PDA and error-isolation requirements make load
    bearing enough to demo end-to-end. `packages/shared/src/navigation.ts`
    keeps the *full* intended nav (Picking, Packing, Receiving, AI
    Assistant, Reports, Audit Logs, Users & Roles, System Monitoring,
    Companies, My Orders, My Team) as documented entries marked
    `implemented: false`, filtered out of the rendered sidebar so no role
    is ever shown a dead link. Building their UI is pure frontend work
    against APIs that already exist (`/api/picking`, `/api/ai`,
    `/api/audit`, `/api/users`, ...) — no backend redesign required to add
    them.

15. **Token storage: `localStorage`, not an httpOnly cookie.** Chosen so
    the SPA-style client can run against the API from a different origin
    in local dev without standing up a Next.js API-route proxy. This is a
    known XSS-exposure tradeoff or a production deployment: the
    recommended hardening is to move refresh-token storage behind an
    httpOnly, `SameSite=Strict` cookie set by a thin Next.js route handler
    that proxies `/api/auth/*`, keeping only the short-lived access token
    in memory on the client. Noted here rather than silently shipped as
    the permanent design.

16. **Demo credentials.** The seed script creates one user per role at
    `<role>@acme.test` with password `Passw0rd!`, clearly marked
    "demo-only" in the seed source. This is a local/dev convenience, not a
    production default — production deployments must not run the seed
    script against a real company's database.
