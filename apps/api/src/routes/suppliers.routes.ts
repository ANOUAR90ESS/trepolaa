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
  requirePermission(PERMISSIONS.VIEW_PRODUCTS, PERMISSIONS.MANAGE_SUPPLIERS),
  asyncHandler(async (req, res) => {
    const suppliers = await prisma.supplier.findMany({ where: { companyId: req.auth!.companyId }, orderBy: { name: "asc" } });
    res.json({ data: suppliers });
  })
);

const createSchema = {
  body: z.object({ name: z.string().min(1), email: z.string().email().optional(), phone: z.string().optional() }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_SUPPLIERS),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const supplier = await prisma.supplier.create({ data: { companyId: req.auth!.companyId, ...req.body } });
    await recordAudit(req, { action: "SUPPLIER_CREATED", entityType: "Supplier", entityId: supplier.id, newValue: supplier });
    res.status(201).json(supplier);
  })
);

export default router;
