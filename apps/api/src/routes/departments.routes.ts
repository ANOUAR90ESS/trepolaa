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
  requirePermission(PERMISSIONS.VIEW_EMPLOYEES, PERMISSIONS.MANAGE_DEPARTMENTS),
  asyncHandler(async (req, res) => {
    const departments = await prisma.department.findMany({
      where: { companyId: req.auth!.companyId },
      orderBy: { name: "asc" },
    });
    res.json({ data: departments });
  })
);

const upsertSchema = { body: z.object({ name: z.string().min(1) }) };

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_DEPARTMENTS),
  validate(upsertSchema),
  asyncHandler(async (req, res) => {
    const department = await prisma.department.create({
      data: { companyId: req.auth!.companyId, name: req.body.name },
    });
    await recordAudit(req, { action: "DEPARTMENT_CREATED", entityType: "Department", entityId: department.id, newValue: department });
    res.status(201).json(department);
  })
);

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_DEPARTMENTS),
  validate(upsertSchema),
  asyncHandler(async (req, res) => {
    const department = await prisma.department.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!department) throw AppError.notFound("departments");
    const updated = await prisma.department.update({ where: { id: department.id }, data: { name: req.body.name } });
    await recordAudit(req, { action: "DEPARTMENT_UPDATED", entityType: "Department", entityId: department.id, oldValue: department, newValue: updated });
    res.json(updated);
  })
);

export default router;
