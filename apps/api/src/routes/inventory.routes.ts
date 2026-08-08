import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { computeLowStock, recordMovement } from "../services/inventory.service";

const router = Router();
router.use(authenticate);

const listSchema = {
  query: z.object({
    warehouseId: z.string().uuid().optional(),
    productId: z.string().uuid().optional(),
    lowStockOnly: z.coerce.boolean().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
};

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_INVENTORY),
  validate(listSchema),
  asyncHandler(async (req, res) => {
    const { warehouseId, productId, page, pageSize } = req.query as any;
    const where = {
      product: { companyId: req.auth!.companyId },
      ...(warehouseId ? { warehouseId } : {}),
      ...(productId ? { productId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.inventory.findMany({
        where,
        include: { product: true, location: true, warehouse: true },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { updatedAt: "desc" },
      }),
      prisma.inventory.count({ where }),
    ]);
    res.json({ data, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
  })
);

router.get(
  "/low-stock",
  requirePermission(PERMISSIONS.VIEW_INVENTORY),
  asyncHandler(async (req, res) => {
    const lowStock = await computeLowStock(req.auth!.companyId);
    res.json({ data: lowStock });
  })
);

const movementSchema = {
  body: z.object({
    productId: z.string().uuid(),
    warehouseId: z.string().uuid(),
    type: z.enum([
      "RECEIPT", "PUTAWAY", "PICK", "PACK", "ADJUSTMENT", "TRANSFER",
      "RESERVE", "RELEASE_RESERVATION", "RETURN", "DAMAGE", "CYCLE_COUNT",
    ]),
    quantity: z.number().int().positive(),
    fromLocationId: z.string().uuid().optional(),
    toLocationId: z.string().uuid().optional(),
    batchNumber: z.string().optional(),
    reason: z.string().optional(),
    idempotencyKey: z.string().min(1),
  }),
};

const TYPE_PERMISSION: Record<string, string> = {
  ADJUSTMENT: PERMISSIONS.ADJUST_INVENTORY,
  TRANSFER: PERMISSIONS.TRANSFER_STOCK,
  CYCLE_COUNT: PERMISSIONS.COUNT_INVENTORY,
  RECEIPT: PERMISSIONS.RECEIVE_PO,
  PUTAWAY: PERMISSIONS.PUTAWAY_PRODUCT,
  PICK: PERMISSIONS.PICK_ORDER,
  PACK: PERMISSIONS.PACK_ORDER,
  DAMAGE: PERMISSIONS.ADJUST_INVENTORY,
  RETURN: PERMISSIONS.MANAGE_INVENTORY,
  RESERVE: PERMISSIONS.MANAGE_INVENTORY,
  RELEASE_RESERVATION: PERMISSIONS.MANAGE_INVENTORY,
};

/** Generic movement endpoint. Fine-grained permission is enforced per
 * movement `type` rather than one blanket MANAGE_INVENTORY, so a Picker's
 * token (which only has PICK_ORDER) cannot be replayed to perform an
 * ADJUSTMENT even though both hit this same route. */
router.post(
  "/movements",
  validate(movementSchema),
  asyncHandler(async (req, res) => {
    const requiredPermission = TYPE_PERMISSION[req.body.type];
    const hasPermission =
      req.auth!.isSuperAdmin ||
      (requiredPermission && req.auth!.permissions.includes(requiredPermission as any)) ||
      req.auth!.permissions.includes(PERMISSIONS.MANAGE_INVENTORY);
    if (!hasPermission) {
      throw AppError.forbidden("inventory", `Missing permission for movement type ${req.body.type}`);
    }

    if (!req.body.fromLocationId && !req.body.toLocationId) {
      throw AppError.badRequest("inventory", "A movement requires at least one of fromLocationId/toLocationId");
    }

    const { movement, deduped } = await recordMovement({
      ...req.body,
      performedById: req.auth!.userId,
    });

    if (!deduped) {
      await recordAudit(req, {
        action: "INVENTORY_MOVEMENT",
        entityType: "InventoryMovement",
        entityId: movement.id,
        newValue: movement,
      });
    }

    res.status(deduped ? 200 : 201).json({ ...movement, deduped });
  })
);

router.get(
  "/movements",
  requirePermission(PERMISSIONS.VIEW_INVENTORY),
  asyncHandler(async (req, res) => {
    const { productId, warehouseId } = req.query as { productId?: string; warehouseId?: string };
    const movements = await prisma.inventoryMovement.findMany({
      where: {
        ...(productId ? { productId } : {}),
        ...(warehouseId ? { warehouseId } : {}),
        product: { companyId: req.auth!.companyId },
      },
      include: { product: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({ data: movements });
  })
);

export default router;
