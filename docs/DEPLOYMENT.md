# Deploying to Railway (API + PostgreSQL + Redis) + Vercel (web)

This deploys the API on Railway (with managed Postgres and Redis) and the
Next.js frontend on Vercel. Both are click-through free-tier-friendly and
neither requires me to hold your credentials — you run every step below in
your own accounts.

## 1. Push this repo to GitHub (if not already)

Both platforms deploy by connecting to a GitHub repo. This repo is already
on `anouar90ess/trepolaa`, branch `claude/warehouse-management-system-emk9kv`
— merge it to your default branch first, or point both platforms at this
branch directly (both support choosing a non-default branch).

## 2. Railway — API + Postgres + Redis

1. [railway.app](https://railway.app) → **New Project** → **Deploy from
   GitHub repo** → select `anouar90ess/trepolaa`.
2. Railway detects `railway.toml` at the repo root automatically and builds
   `apps/api/Dockerfile` using the repo root as build context (needed
   because the API depends on the `packages/shared` workspace package).
3. In the same project, click **+ New** → **Database** → **Add PostgreSQL**.
   Repeat for **Add Redis**.
4. Open the API service → **Variables** tab → add:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference the Postgres plugin) |
   | `REDIS_URL` | `${{Redis.REDIS_URL}}` (reference the Redis plugin) |
   | `JWT_ACCESS_SECRET` | generate: `openssl rand -hex 32` |
   | `JWT_REFRESH_SECRET` | generate a *different* one the same way |
   | `JWT_ACCESS_TTL` | `15m` |
   | `JWT_REFRESH_TTL_DAYS` | `30` |
   | `CORS_ORIGIN` | your Vercel URL, e.g. `https://your-app.vercel.app` (set this *after* step 3 below, then redeploy) |
   | `SESSION_IDLE_LOCK_MINUTES` | `10` |
   | `NODE_ENV` | `production` |
   | `PORT` | Railway sets this automatically — don't override it |

   Railway's variable reference syntax (`${{Postgres.DATABASE_URL}}`) is
   filled in via the "+" picker next to the value field, not typed by hand.
5. Deploy. On first boot the container runs `prisma migrate deploy`
   automatically (see `apps/api/Dockerfile`'s `CMD`), so the schema is
   created without a manual step.
6. Once healthy (Railway checks `GET /health`), copy the service's public
   URL (Settings → Networking → **Generate Domain**) — you'll need it as
   `NEXT_PUBLIC_API_URL` for Vercel.
7. **Seed demo data (optional, one-time)**: Railway's dashboard → your API
   service → **Settings** → run a one-off command, or from your machine:
   ```bash
   railway run --service <api-service-name> npx tsx apps/api/prisma/seed.ts
   ```
   (requires the [Railway CLI](https://docs.railway.app/guides/cli),
   `railway login` + `railway link` first). Skip this for a real
   deployment with real data — see `docs/DECISIONS.md` #16, the seed
   creates demo accounts with a shared known password.

## 3. Vercel — web frontend

1. [vercel.com](https://vercel.com) → **Add New** → **Project** → import
   `anouar90ess/trepolaa`.
2. **Root Directory**: set to `apps/web` (Configure Project → Root
   Directory → Edit). Vercel still runs `npm install` from the repo root
   because it detects the npm workspaces setup, which also builds
   `packages/shared` via its `postinstall` script — no extra config needed.
3. Framework preset: Next.js (auto-detected).
4. **Environment Variables**:

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_API_URL` | the Railway API URL from step 2.6 above |

5. Deploy. Copy the resulting `https://your-app.vercel.app` URL.
6. Go back to Railway → API service → Variables → set `CORS_ORIGIN` to
   that exact URL → redeploy the API service (Railway redeploys
   automatically on variable changes).

## 4. Verify

Open the Vercel URL → `/login` → sign in with a seeded demo account (see
`README.md` for the list, e.g. `manager@acme.test` / `Passw0rd!`) → you
should land on the role-specific dashboard with live data from the
Railway API.

## Notes

- **Redis is optional at boot** (`apps/api/src/index.ts` logs a warning and
  continues if it can't connect) but required for BullMQ queues and
  realtime presence to function — don't skip adding it.
- **Token storage**: the frontend currently stores tokens in
  `localStorage` (see `docs/DECISIONS.md` #15). Fine for a demo/internal
  deployment; harden before exposing this to real users.
- **Scaling**: Railway's Dockerfile build is a normal container image —
  it can be pushed to any container platform (Fly.io, Render, ECS, Cloud
  Run) with the same `railway.toml` build steps translated to that
  platform's config, if you outgrow Railway later.
