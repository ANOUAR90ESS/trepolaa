import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { v4 as uuidv4 } from "uuid";
import { AppError } from "../lib/AppError";
import { prisma } from "../lib/prisma";
import { logger } from "../lib/logger";

/**
 * Single choke point for every error in the API. Nothing downstream should
 * ever do `try { ... } catch { /* swallow *\/ }`; routes call next(err) and
 * this handler decides what the client sees and what gets persisted.
 *
 * Guarantees:
 *  - The client never receives a raw stack trace or internal message.
 *  - Every error gets a stable errorId, is written to `system_logs`
 *    (best-effort — a logging failure must not itself throw), and is logged
 *    structurally so it's queryable/alertable.
 *  - A failure in ONE request handler can never bring down the process:
 *    Express catches synchronous throws automatically, and every async
 *    route in this codebase is wrapped by asyncHandler (utils/asyncHandler.ts)
 *    so rejected promises always reach this middleware instead of becoming
 *    an unhandledRejection.
 */
export async function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  const requestId = (req.headers["x-request-id"] as string) || uuidv4();

  let appError: AppError;
  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof ZodError) {
    appError = AppError.badRequest("validation", "Request validation failed", err.flatten());
  } else {
    const message = err instanceof Error ? err.message : "Unknown error";
    appError = AppError.internal(req.baseUrl || "unknown", message);
  }

  logger.error(
    {
      errorId: appError.errorId,
      requestId,
      module: appError.module,
      severity: appError.severity,
      statusCode: appError.statusCode,
      userId: (req as any).auth?.userId,
      path: req.path,
      method: req.method,
      stack: err instanceof Error ? err.stack : undefined,
    },
    appError.message
  );

  // Best-effort persistence: never let logging itself take the process down
  // or block the response.
  try {
    await prisma.systemLog.create({
      data: {
        companyId: (req as any).auth?.companyId ?? null,
        errorId: appError.errorId,
        service: "api",
        module: appError.module,
        userId: (req as any).auth?.userId ?? null,
        requestId,
        severity: appError.severity,
        message: appError.message,
        stackTrace: err instanceof Error ? err.stack ?? null : null,
        statusCode: appError.statusCode,
      },
    });
  } catch (logErr) {
    logger.error({ logErr }, "Failed to persist system log (degraded, continuing)");
  }

  res.status(appError.statusCode).json({
    error: {
      errorId: appError.errorId,
      message: appError.statusCode >= 500 ? "An unexpected error occurred" : appError.message,
      severity: appError.severity,
      module: appError.module,
      requestId,
      timestamp: new Date().toISOString(),
      details: appError.statusCode < 500 ? appError.details : undefined,
    },
  });
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    error: {
      errorId: uuidv4(),
      message: `Route not found: ${req.method} ${req.path}`,
      severity: "LOW",
      module: "router",
      requestId: (req.headers["x-request-id"] as string) || uuidv4(),
      timestamp: new Date().toISOString(),
    },
  });
}
