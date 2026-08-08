import { Queue, QueueEvents } from "bullmq";
import { createQueueConnection } from "../lib/redis";
import { logger } from "../lib/logger";

/**
 * Named queues per concern. Keeping them separate (rather than one generic
 * "jobs" queue) means a backlog or repeated failure in, say, notification
 * delivery cannot starve or block inventory-sync processing — each queue
 * has its own worker concurrency and retry policy (see queue/workers.ts).
 */
const defaultJobOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: 1000,
  removeOnFail: false, // failed jobs are inspected via the dead-letter queue
};

export const inventorySyncQueue = new Queue("inventory-sync", {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const notificationQueue = new Queue("notifications", {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const deadLetterQueue = new Queue("dead-letter", {
  connection: createQueueConnection(),
});

export function attachQueueEventLogging(queue: Queue) {
  const events = new QueueEvents(queue.name, { connection: createQueueConnection() });
  events.on("failed", ({ jobId, failedReason }) => {
    logger.error({ queue: queue.name, jobId, failedReason }, "Job failed");
  });
  return events;
}

/** Moves a permanently-failed job's data into the dead-letter queue instead
 * of losing it, so an operator/AI monitor can inspect and replay it later
 * without that failure blocking the rest of the originating queue. */
export async function sendToDeadLetter(sourceQueue: string, jobData: unknown, reason: string) {
  await deadLetterQueue.add("failed-job", { sourceQueue, jobData, reason, failedAt: new Date().toISOString() });
}
