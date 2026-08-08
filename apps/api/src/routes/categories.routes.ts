import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { recordAudit } from "../lib/audit";

const router = Router();
router.use(authenticate);

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_PRODUCTS),
  asyncHandler(async (req, res) => {
    const categories = await prisma.category.findMany({ where: { companyId: req.auth!.companyId }, orderBy: { name: "asc" } });
    res.json({ data: categories });
  })
);

const createSchema = { body: z.object({ name: z.string().min(1), parentId: z.string().uuid().nullable().optional() }) };

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_CATEGORIES),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const category = await prisma.category.create({ data: { companyId: req.auth!.companyId, ...req.body } });
    await recordAudit(req, { action: "CATEGORY_CREATED", entityType: "Category", entityId: category.id, newValue: category });
    res.status(201).json(category);
  })
);

export default router;
