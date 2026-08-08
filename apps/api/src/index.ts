import http from "http";
import { createApp } from "./app";
import { initSockets } from "./sockets/index";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { prisma } from "./lib/prisma";
import { redis } from "./lib/redis";

async function main() {
  const app = createApp();
  const server = http.createServer(app);
  initSockets(server);

  try {
    await redis.connect();
  } catch (err) {
    // Redis is used for queues/caching/presence, not for core request
    // auth/CRUD — the API must still boot and serve traffic without it.
    logger.warn({ err }, "Redis unavailable at boot; continuing in degraded mode");
  }

  server.listen(env.PORT, () => {
    logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down gracefully`);
    server.close(async () => {
      await prisma.$disconnect();
      redis.disconnect();
      process.exit(0);
    });
    // Force-exit if graceful shutdown hangs.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  // Last-resort safety nets. Any error reaching here means a bug slipped
  // past asyncHandler/errorHandler (e.g. a bug in a raw event listener,
  // a queue worker, or a timer). We log it loudly instead of letting the
  // process die silently, but per Node's guidance we still exit after an
  // uncaughtException — the process may be in an inconsistent state.
  process.on("unhandledRejection", (reason) => {
    logger.error({ reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception - exiting for restart by process manager");
    process.exit(1);
  });
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("Fatal error during startup:", err);
  process.exit(1);
});
