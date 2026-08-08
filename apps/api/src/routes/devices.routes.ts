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
  requirePermission(PERMISSIONS.MANAGE_DEVICES),
  asyncHandler(async (req, res) => {
    const devices = await prisma.device.findMany({
      where: { companyId: req.auth!.companyId },
      include: { warehouse: true, owner: { select: { id: true, email: true } } },
      orderBy: { lastSeenAt: "desc" },
    });
    res.json({ data: devices });
  })
);

const registerSchema = {
  body: z.object({
    deviceCode: z.string().min(1),
    deviceType: z.string().min(1),
    os: z.string().optional(),
    warehouseId: z.string().uuid().optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_DEVICES),
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const device = await prisma.device.create({
      data: { companyId: req.auth!.companyId, ...req.body, status: "OFFLINE" },
    });
    await recordAudit(req, { action: "DEVICE_REGISTERED", entityType: "Device", entityId: device.id, newValue: device });
    res.status(201).json(device);
  })
);

/** Immediately disable a device/session — the "lost PDA" flow. Disabling
 * also revokes every active session bound to the device so the next API
 * call from that device is rejected regardless of a still-valid JWT
 * (JWTs are short-lived; refresh is blocked because the session is revoked). */
router.post(
  "/:id/disable",
  requirePermission(PERMISSIONS.MANAGE_DEVICES),
  asyncHandler(async (req, res) => {
    const device = await prisma.device.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
    });
    if (!device) throw AppError.notFound("devices");

    await prisma.$transaction([
      prisma.device.update({ where: { id: device.id }, data: { status: "DISABLED" } }),
      prisma.session.updateMany({
        where: { deviceId: device.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await recordAudit(req, { action: "DEVICE_DISABLED", entityType: "Device", entityId: device.id });
    res.json({ success: true });
  })
);

router.post(
  "/:id/force-logout",
  requirePermission(PERMISSIONS.MANAGE_DEVICES),
  asyncHandler(async (req, res) => {
    const device = await prisma.device.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
    });
    if (!device) throw AppError.notFound("devices");

    await prisma.session.updateMany({
      where: { deviceId: device.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAudit(req, { action: "DEVICE_FORCE_LOGOUT", entityType: "Device", entityId: device.id });
    res.json({ success: true });
  })
);

const reassignSchema = {
  body: z.object({ warehouseId: z.string().uuid().nullable().optional(), ownerUserId: z.string().uuid().nullable().optional() }),
};

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_DEVICES),
  validate(reassignSchema),
  asyncHandler(async (req, res) => {
    const device = await prisma.device.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
    });
    if (!device) throw AppError.notFound("devices");

    const updated = await prisma.device.update({ where: { id: device.id }, data: req.body });
    await recordAudit(req, {
      action: "DEVICE_REASSIGNED",
      entityType: "Device",
      entityId: device.id,
      oldValue: device,
      newValue: updated,
    });
    res.json(updated);
  })
);

export default router;
