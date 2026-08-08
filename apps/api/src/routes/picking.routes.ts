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
router.use(authenticate, requirePermission(PERMISSIONS.PICK_ORDER));

async function loadPickTask(req: any) {
  const task = await prisma.task.findUnique({
    where: { id: req.params.taskId },
    include: { pickDetail: true },
  });
  if (!task || task.type !== "PICKING" || !task.pickDetail) throw AppError.notFound("picking", "Pick task not found");
  return task;
}

const scanLocationSchema = { body: z.object({ barcode: z.string().min(1) }) };

router.post(
  "/:taskId/scan-location",
  validate(scanLocationSchema),
  asyncHandler(async (req, res) => {
    const task = await loadPickTask(req);
    const location = await prisma.location.findUnique({ where: { barcode: req.body.barcode } });

    if (!location || location.id !== task.pickDetail!.locationId) {
      // Wrong location scanned: report, don't crash the workflow or the task.
      res.status(200).json({ matched: false, message: "Scanned location does not match the task's target location" });
      return;
    }
    res.json({ matched: true, location });
  })
);

const scanProductSchema = { body: z.object({ barcode: z.string().min(1) }) };

router.post(
  "/:taskId/scan-product",
  validate(scanProductSchema),
  asyncHandler(async (req, res) => {
    const task = await loadPickTask(req);
    const product = await prisma.product.findFirst({ where: { companyId: req.auth!.companyId, barcode: req.body.barcode } });

    if (!product || product.id !== task.pickDetail!.productId) {
      // "Incorrect Product" (Section 6): surface it, log an incident, but
      // do not fail the whole task automatically — the picker decides
      // whether to retry the scan or report the problem via /report-problem.
      res.status(200).json({ matched: false, message: "Incorrect Product" });
      return;
    }
    res.json({ matched: true, product });
  })
);

const confirmSchema = {
  body: z.object({
    quantity: z.number().int().positive(),
    idempotencyKey: z.string().min(1),
  }),
};

router.post(
  "/:taskId/confirm",
  validate(confirmSchema),
  asyncHandler(async (req, res) => {
    const task = await loadPickTask(req);
    const detail = task.pickDetail!;

    if (!detail.locationId || !detail.productId) {
      throw AppError.badRequest("picking", "Task is missing product/location details");
    }
    const remaining = detail.quantityRequested - detail.quantityPicked;
    if (req.body.quantity > remaining) {
      throw AppError.badRequest("picking", `Cannot pick ${req.body.quantity}; only ${remaining} remaining on this task`);
    }

    const { movement, deduped } = await recordMovement({
      productId: detail.productId,
      warehouseId: task.warehouseId,
      type: "PICK",
      quantity: req.body.quantity,
      fromLocationId: detail.locationId,
      referenceType: "TASK",
      referenceId: task.id,
      performedById: req.auth!.userId,
      idempotencyKey: req.body.idempotencyKey,
    });

    let updatedDetail = detail;
    if (!deduped) {
      updatedDetail = await prisma.pickTask.update({
        where: { taskId: task.id },
        data: { quantityPicked: { increment: req.body.quantity } },
      });
      if (detail.orderItemId) {
        await prisma.orderItem.update({
          where: { id: detail.orderItemId },
          data: { quantityPicked: { increment: req.body.quantity } },
        });
      }
    }

    const isComplete = updatedDetail.quantityPicked >= updatedDetail.quantityRequested;
    if (isComplete && task.status !== "COMPLETED") {
      await transitionTask(task.id, "COMPLETED");
      await recordAudit(req, { action: "PICK_TASK_COMPLETED", entityType: "Task", entityId: task.id });
    }

    res.json({ movement, deduped, quantityPicked: updatedDetail.quantityPicked, isComplete });
  })
);

const reportProblemSchema = { body: z.object({ description: z.string().min(1), severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional() }) };

/** Reporting a problem never stops the rest of the warehouse: it opens an
 * isolated Incident and fails only this one task, per Section 12. */
router.post(
  "/:taskId/report-problem",
  requirePermission(PERMISSIONS.REPORT_INCIDENT),
  validate(reportProblemSchema),
  asyncHandler(async (req, res) => {
    const task = await loadPickTask(req);

    const incident = await prisma.incident.create({
      data: {
        companyId: req.auth!.companyId,
        warehouseId: task.warehouseId,
        title: `Picking issue on task ${task.id}`,
        description: req.body.description,
        reportedById: req.auth!.userId,
        severity: req.body.severity ?? "LOW",
        affectedService: "PICKING",
        affectedOrderId: task.orderId,
      },
    });

    await transitionTask(task.id, "FAILED", { errorMessage: req.body.description });
    await recordAudit(req, { action: "TASK_PROBLEM_REPORTED", entityType: "Task", entityId: task.id, newValue: { incidentId: incident.id } });

    res.status(201).json({ incident, taskId: task.id });
  })
);

export default router;
