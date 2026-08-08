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

/** Every warehouse the caller may see: all of them for a super admin,
 * otherwise the intersection of their employee.warehouseId and any
 * explicit UserWarehouseAccess grants (managers can be scoped to several). */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const where = req.auth!.isSuperAdmin ? {} : { companyId: req.auth!.companyId };
    const warehouses = await prisma.warehouse.findMany({ where, orderBy: { name: "asc" } });
    res.json({ data: warehouses });
  })
);

const createSchema = {
  body: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    address: z.string().optional(),
    timezone: z.string().optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_WAREHOUSES),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const warehouse = await prisma.warehouse.create({ data: { companyId: req.auth!.companyId, ...req.body } });
    await recordAudit(req, { action: "WAREHOUSE_CREATED", entityType: "Warehouse", entityId: warehouse.id, newValue: warehouse });
    res.status(201).json(warehouse);
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const warehouse = await prisma.warehouse.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
      include: { zones: { include: { locations: true } } },
    });
    if (!warehouse) throw AppError.notFound("warehouses");
    res.json(warehouse);
  })
);

// ---- Zones ---------------------------------------------------------------

const zoneSchema = { body: z.object({ code: z.string().min(1), name: z.string().min(1) }) };

router.post(
  "/:id/zones",
  requirePermission(PERMISSIONS.MANAGE_WAREHOUSES),
  validate(zoneSchema),
  asyncHandler(async (req, res) => {
    const warehouse = await prisma.warehouse.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!warehouse) throw AppError.notFound("warehouses");
    const zone = await prisma.zone.create({ data: { warehouseId: warehouse.id, ...req.body } });
    await recordAudit(req, { action: "ZONE_CREATED", entityType: "Zone", entityId: zone.id, newValue: zone });
    res.status(201).json(zone);
  })
);

// ---- Locations -------------------------------------------------------------

const locationSchema = {
  body: z.object({
    zoneId: z.string().uuid(),
    parentId: z.string().uuid().nullable().optional(),
    type: z.enum(["AISLE", "RACK", "SHELF", "BIN"]),
    code: z.string().min(1),
    barcode: z.string().min(1),
    isPickable: z.boolean().optional(),
  }),
};

router.post(
  "/locations",
  requirePermission(PERMISSIONS.MANAGE_WAREHOUSES),
  validate(locationSchema),
  asyncHandler(async (req, res) => {
    const zone = await prisma.zone.findFirst({
      where: { id: req.body.zoneId },
      include: { warehouse: true },
    });
    if (!zone || zone.warehouse.companyId !== req.auth!.companyId) {
      throw AppError.notFound("warehouses", "Zone not found");
    }
    const location = await prisma.location.create({ data: req.body });
    await recordAudit(req, { action: "LOCATION_CREATED", entityType: "Location", entityId: location.id, newValue: location });
    res.status(201).json(location);
  })
);

router.get(
  "/locations/by-barcode/:barcode",
  requirePermission(PERMISSIONS.SCAN_LOCATION, PERMISSIONS.VIEW_INVENTORY, PERMISSIONS.MANAGE_WAREHOUSES),
  asyncHandler(async (req, res) => {
    const location = await prisma.location.findUnique({
      where: { barcode: req.params.barcode },
      include: { zone: { include: { warehouse: true } }, inventory: { include: { product: true } } },
    });
    if (!location || location.zone.warehouse.companyId !== req.auth!.companyId) {
      throw AppError.notFound("warehouses", "Location not found for this barcode");
    }
    res.json(location);
  })
);

export default router;
