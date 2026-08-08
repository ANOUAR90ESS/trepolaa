import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { recordMovement } from "../services/inventory.service";
import { transitionTask } from "../services/task.service";

const router = Router();
router.use(authenticate);

async function loadReceivingTask(req: any) {
  const task = await prisma.task.findUnique({ where: { id: req.params.taskId }, include: { receivingDetail: true } });
  if (!task || task.type !== "RECEIVING" || !task.receivingDetail) throw AppError.notFound("receiving", "Receiving task not found");
  return task;
}

const confirmSchema = {
  body: z.object({
    quantityReceived: z.number().int().min(0),
    quantityDamaged: z.number().int().min(0).default(0),
    locationId: z.string().uuid(),
    idempotencyKey: z.string().min(1),
  }),
};

/** Receiving -> Quality Check -> Put Away -> Available Stock (Section 8).
 * This endpoint handles receipt + putaway into the given location in one
 * step for the MVP; damaged units are still received into the ledger
 * (as DAMAGE, not into sellable stock) rather than silently discarded. */
router.post(
  "/:taskId/confirm",
  requirePermission(PERMISSIONS.RECEIVE_PO),
  validate(confirmSchema),
  asyncHandler(async (req, res) => {
    const task = await loadReceivingTask(req);
    const detail = task.receivingDetail!;
    if (!detail.productId) throw AppError.badRequest("receiving", "Task has no product assigned");

    const { quantityReceived, quantityDamaged, locationId, idempotencyKey } = req.body;
    const goodQuantity = quantityReceived - quantityDamaged;

    if (goodQuantity > 0) {
      await recordMovement({
        productId: detail.productId,
        warehouseId: task.warehouseId,
        type: "RECEIPT",
        quantity: goodQuantity,
        toLocationId: locationId,
        referenceType: "TASK",
        referenceId: task.id,
        performedById: req.auth!.userId,
        idempotencyKey: `${idempotencyKey}:receipt`,
      });
    }
    if (quantityDamaged > 0) {
      await recordMovement({
        productId: detail.productId,
        warehouseId: task.warehouseId,
        type: "DAMAGE",
        quantity: quantityDamaged,
        toLocationId: locationId,
        referenceType: "TASK",
        referenceId: task.id,
        performedById: req.auth!.userId,
        idempotencyKey: `${idempotencyKey}:damage`,
      });
      const damagedRow = await prisma.inventory.findFirst({ where: { productId: detail.productId, locationId } });
      if (damagedRow) {
        await prisma.inventory.update({
          where: { id: damagedRow.id },
          data: { quantityOnHand: { decrement: quantityDamaged }, quantityDamaged: { increment: quantityDamaged } },
        });
      }
    }

    await prisma.receivingTask.update({
      where: { taskId: task.id },
      data: { quantityReceived: { increment: quantityReceived }, quantityDamaged: { increment: quantityDamaged } },
    });

    const updatedDetail = await prisma.receivingTask.findUnique({ where: { taskId: task.id } });
    const isComplete = detail.quantityExpected != null && (updatedDetail?.quantityReceived ?? 0) >= detail.quantityExpected;
    if (isComplete) {
      await transitionTask(task.id, "COMPLETED");
    }

    await recordAudit(req, {
      action: "RECEIVING_CONFIRMED",
      entityType: "Task",
      entityId: task.id,
      newValue: { quantityReceived, quantityDamaged, locationId },
    });

    res.json({ success: true, isComplete, quantityReceived: updatedDetail?.quantityReceived });
  })
);

export default router;
