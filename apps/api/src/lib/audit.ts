import { Request } from "express";
import { prisma } from "./prisma";
import { logger } from "./logger";

interface AuditParams {
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: unknown;
  newValue?: unknown;
}

/** Writes one immutable audit row. Called explicitly by mutation routes
 * (not implicit middleware) so `action`/`entityType` are always meaningful,
 * not a generic "PUT /orders/:id". Failure to audit-log must not fail the
 * business operation that triggered it — logged and swallowed here. */
export async function recordAudit(req: Request, params: AuditParams) {
  try {
    await prisma.auditLog.create({
      data: {
        companyId: req.auth!.companyId,
        userId: req.auth?.userId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        oldValue: params.oldValue as any,
        newValue: params.newValue as any,
        ipAddress: req.ip,
        device: req.headers["x-device-id"] as string | undefined,
      },
    });
  } catch (err) {
    logger.error({ err, params }, "Failed to write audit log");
  }
}
