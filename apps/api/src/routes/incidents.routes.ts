import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";

const router = Router();
router.use(authenticate);

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_INCIDENTS),
  asyncHandler(async (req, res) => {
    const { status, severity, warehouseId } = req.query as Record<string, string | undefined>;
    const incidents = await prisma.incident.findMany({
      where: {
        companyId: req.auth!.companyId,
        ...(status ? { status: status as any } : {}),
        ...(severity ? { severity: severity as any } : {}),
        ...(warehouseId ? { warehouseId } : {}),
      },
      include: { reportedBy: { select: { id: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({ data: incidents });
  })
);

const createSchema = {
  body: z.object({
    title: z.string().min(1),
    description: z.string().optional(),
    warehouseId: z.string().uuid().optional(),
    severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    affectedService: z.string().optional(),
    affectedOrderId: z.string().uuid().optional(),
    photoUrl: z.string().optional(),
    department: z.string().optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.REPORT_INCIDENT, PERMISSIONS.MANAGE_INCIDENTS),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const incident = await prisma.incident.create({
      data: { companyId: req.auth!.companyId, reportedById: req.auth!.userId, ...req.body },
    });
    await recordAudit(req, { action: "INCIDENT_REPORTED", entityType: "Incident", entityId: incident.id, newValue: incident });
    res.status(201).json(incident);
  })
);

const updateSchema = {
  body: z.object({
    status: z.enum(["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED", "CLOSED"]).optional(),
    rootCause: z.string().optional(),
    resolution: z.string().optional(),
    severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  }),
};

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_INCIDENTS),
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const incident = await prisma.incident.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!incident) throw AppError.notFound("incidents");

    const isResolving = req.body.status === "RESOLVED" || req.body.status === "CLOSED";
    const updated = await prisma.incident.update({
      where: { id: incident.id },
      data: { ...req.body, ...(isResolving && !incident.resolvedAt ? { resolvedAt: new Date() } : {}) },
    });

    await recordAudit(req, {
      action: "INCIDENT_UPDATED",
      entityType: "Incident",
      entityId: incident.id,
      oldValue: incident,
      newValue: updated,
    });
    res.json(updated);
  })
);

export default router;
