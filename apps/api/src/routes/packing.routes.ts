import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { transitionTask } from "../services/task.service";

const router = Router();
router.use(authenticate, requirePermission(PERMISSIONS.PACK_ORDER));

async function loadPackTask(req: any) {
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { packDetail: true, order: { include: { items: true } } } });
  if (!task || task.type !== "PACKING" || !task.packDetail) throw AppError.notFound("packing", "Pack task not found");
  return task;
}

const confirmSchema = {
  body: z.object({
    packageType: z.string().min(1),
    weightKg: z.number().positive(),
    verifiedQuantitiesMatch: z.boolean(),
  }),
};

router.post(
  "/:taskId/confirm",
  validate(confirmSchema),
  asyncHandler(async (req, res) => {
    const task = await loadPackTask(req);

    if (!req.body.verifiedQuantitiesMatch) {
      // Quantity mismatch found at packing: isolate it as an incident, do
      // not silently ship a wrong order.
      const incident = await prisma.incident.create({
        data: {
          companyId: req.auth!.companyId,
          warehouseId: task.warehouseId,
          title: `Pack verification mismatch on order ${task.orderId ?? "unknown"}`,
          reportedById: req.auth!.userId,
          severity: "MEDIUM",
          affectedService: "PACKING",
          affectedOrderId: task.orderId,
        },
      });
      await transitionTask(task.id, "FAILED", { errorMessage: "Quantity verification failed at packing" });
      res.status(409).json({ incident, message: "Order held: quantities did not verify" });
      return;
    }

    await prisma.packTask.update({
      where: { taskId: task.id },
      data: { packageType: req.body.packageType, weightKg: req.body.weightKg },
    });
    await transitionTask(task.id, "COMPLETED");

    if (task.orderId) {
      await prisma.order.update({ where: { id: task.orderId }, data: { status: "PACKED" } });
      await prisma.orderStatusHistory.create({
        data: { orderId: task.orderId, fromStatus: "PACKING", toStatus: "PACKED", changedById: req.auth!.userId },
      });
    }

    await recordAudit(req, { action: "PACK_TASK_COMPLETED", entityType: "Task", entityId: task.id, newValue: req.body });
    res.json({ success: true });
  })
);

router.post(
  "/:taskId/print-label",
  requirePermission(PERMISSIONS.PRINT_LABEL),
  asyncHandler(async (req, res) => {
    const task = await loadPackTask(req);
    // Label rendering/shipping-carrier integration is a Phase 2+ concern;
    // this issues a stable stub URL so the packing UI flow is testable
    // end-to-end today. See docs/DECISIONS.md.
    const labelUrl = `/labels/${task.id}.pdf`;
    await prisma.packTask.update({ where: { taskId: task.id }, data: { labelUrl } });
    res.json({ labelUrl });
  })
);

export default router;
