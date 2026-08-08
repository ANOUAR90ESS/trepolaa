import { Router } from "express";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { prisma } from "../lib/prisma";

const router = Router();
router.use(authenticate);

// Read-only by design: no PUT/PATCH/DELETE route exists for audit logs
// anywhere in this API, and none should ever be added — see
// docs/ARCHITECTURE.md "Audit log immutability".
router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_AUDIT_LOGS),
  asyncHandler(async (req, res) => {
    const { entityType, entityId, userId } = req.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Number(req.query.pageSize) || 50);

    const where = {
      companyId: req.auth!.companyId,
      ...(entityType ? { entityType } : {}),
      ...(entityId ? { entityId } : {}),
      ...(userId ? { userId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        include: { user: { select: { email: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    res.json({ data, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
  })
);

router.get(
  "/system-logs",
  requirePermission(PERMISSIONS.VIEW_SECURITY_LOGS, PERMISSIONS.VIEW_SYSTEM_MONITORING),
  asyncHandler(async (req, res) => {
    const { severity } = req.query as Record<string, string | undefined>;
    const logs = await prisma.systemLog.findMany({
      where: { companyId: req.auth!.companyId, ...(severity ? { severity: severity as any } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({ data: logs });
  })
);

export default router;
