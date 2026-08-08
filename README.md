# Trepolaa WMS — Enterprise AI-Powered Warehouse Management System

A modular, multi-tenant Warehouse Management System: device/user/role-based
experiences on top of one shared platform, real RBAC enforced server-side,
an inventory ledger with idempotent movements, an order/task lifecycle with
isolated error handling, and an isolated AI assistant/analytics layer.

See `docs/ARCHITECTURE.md` for how it's put together, `docs/DECISIONS.md`
for judgment calls made where the requirements left something open, and
`docs/DEPLOYMENT.md` for deploying the API to Railway and the web app to
Vercel.

## Stack

- **API**: Node.js + TypeScript, Express, Prisma/PostgreSQL, Redis + BullMQ,
  Socket.IO
- **Web**: Next.js (App Router) + TypeScript, Tailwind CSS, shadcn/ui
- **Shared**: `packages/shared` — permission catalog, role defaults, order/
  task state machines, shared DTOs, imported by both apps

## Getting started

### 1. Infrastructure

```bash
docker compose up -d          # Postgres + Redis for local dev
```

### 2. Install

```bash
npm install
```

### 3. Configure

```bash
cp apps/api/.env.example apps/api/.env
# generate real secrets:
#   openssl rand -hex 32
cp apps/web/.env.example apps/web/.env.local
```

### 4. Database

```bash
npm run prisma:generate
npm run prisma:migrate         # creates the schema
npm run prisma:seed            # demo company, roles, warehouse, users, sample order
```

### 5. Run

```bash
npm run dev:api   # http://localhost:4000
npm run dev:web   # http://localhost:3000
```

### Demo logins

All seeded users share the password `Passw0rd!` (see `docs/DECISIONS.md`
#14 — dev-only, never use in production):

| Email | Role |
|---|---|
| superadmin@acme.test | Super Admin |
| admin@acme.test | Company Admin |
| manager@acme.test | Warehouse Manager |
| supervisor@acme.test | Supervisor |
| picker@acme.test | Picker |
| packer@acme.test | Packer |
| receiver@acme.test | Receiver |
| multirole@acme.test | Picker + Inventory Worker (demonstrates role switching) |
| customer@acme.test | Customer portal |

## Repository layout

```
apps/api       Express REST API, Prisma schema, seed script
apps/web       Next.js frontend
packages/shared  RBAC + shared types/enums used by both apps
docs/          Architecture and decisions documentation
```

## Scripts

| Command | Description |
|---|---|
| `npm run dev:api` | Run the API in watch mode |
| `npm run dev:web` | Run the web app in dev mode |
| `npm run build` | Build shared package, API, and web app |
| `npm run prisma:migrate` | Apply Prisma migrations (dev) |
| `npm run prisma:seed` | Seed demo data |
| `npm run test` | Run API tests |

## Roadmap

Phase 1 (this build): Auth, RBAC, Dashboards, Employees, Warehouses,
Products, Inventory, Orders — plus enough of Tasks/Picking/Packing/
Receiving, Incidents, Audit Logs, and the AI layer to make those modules
real rather than cosmetic. See `docs/ARCHITECTURE.md` "What's deliberately
deferred to later phases" for exactly what's next.
