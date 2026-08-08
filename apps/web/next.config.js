const path = require("path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@wms/shared"],
  // Required for npm-workspaces monorepos on Vercel: when the project's
  // Root Directory (apps/web) isn't the repo root, Next's output file
  // tracer needs to be told to look above it, or it won't bundle the
  // symlinked packages/shared workspace package into the deployed
  // serverless function — causing a "Cannot find module '@wms/shared'"
  // crash on every request even though the build itself succeeds.
  // https://nextjs.org/docs/app/api-reference/config/next-config-js/output#caveats
  // Next 14 still nests this under `experimental` (it moved to top-level
  // in Next 15) — keep it here as long as next.config.js's Next.js
  // version stays on the 14.x line pinned in apps/web/package.json.
  experimental: {
    outputFileTracingRoot: path.join(__dirname, "../../"),
  },
};

module.exports = nextConfig;
