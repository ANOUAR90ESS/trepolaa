import Redis from "ioredis";
import { env } from "../config/env";
import { logger } from "./logger";

// A dedicated connection per BullMQ queue/worker is recommended by the docs;
// this shared client is for simple caching/locking use only.
export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  lazyConnect: true,
});

redis.on("error", (err) => {
  // Redis being down must degrade features (queues, realtime presence),
  // not crash the API process — see ARCHITECTURE.md "Error isolation".
  logger.error({ err }, "Redis connection error");
});

export function createQueueConnection() {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
}
