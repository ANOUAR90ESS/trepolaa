import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { assignTask, transitionTask } from "../services/task.service";

const router = Router();
router.use(authenticate);

router.get(
  "/my",
  requirePermission(PERMISSIONS.VIEW_OWN_TASKS),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUnique({ where: { userId: req.auth!.userId } });
    if (!employee) return res.json({ data: [] });

    const status = req.query.status as string | undefined;
    const tasks = await prisma.task.findMany({
      where: { assigneeId: employee.id, ...(status ? { status: status as any } : {}) },
      include: { pickDetail: true, packDetail: true, receivingDetail: true, order: true },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    });
    res.json({ data: tasks });
  })
);

const listSchema = {
  query: z.object({
    warehouseId: z.string().uuid().optional(),
    status: z.string().optional(),
    type: z.string().optional(),
    assigneeId: z.string().uuid().optional(),
  }),
};

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_TEAM_TASKS, PERMISSIONS.ASSIGN_TASK, PERMISSIONS.VIEW_WAREHOUSE_DASHBOARD),
  validate(listSchema),
  asyncHandler(async (req, res) => {
    const { warehouseId, status, type, assigneeId } = req.query as any;
    const tasks = await prisma.task.findMany({
      where: {
        ...(warehouseId ? { warehouseId } : {}),
        ...(status ? { status } : {}),
        ...(type ? { type } : {}),
        ...(assigneeId ? { assigneeId } : {}),
      },
      include: { assignee: true, order: true },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      take: 200,
    });
    res.json({ data: tasks });
  })
);

const createSchema = {
  body: z.object({
    warehouseId: z.string().uuid(),
    orderId: z.string().uuid().optional(),
    type: z.enum(["PICKING", "PACKING", "RECEIVING", "PUTAWAY", "COUNTING", "TRANSFER", "QUALITY_CHECK"]),
    priority: z.number().int().optional(),
    assigneeId: z.string().uuid().optional(),
    pickDetail: z
      .object({ orderItemId: z.string().uuid().optional(), productId: z.string().uuid().optional(), locationId: z.string().uuid().optional(), quantityRequested: z.number().int().positive() })
      .optional(),
    packDetail: z.object({ packageType: z.string().optional() }).optional(),
    receivingDetail: z
      .object({ purchaseOrderRef: z.string().optional(), supplierId: z.string().uuid().optional(), productId: z.string().uuid().optional(), quantityExpected: z.number().int().optional() })
      .optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.ASSIGN_TASK, PERMISSIONS.MANAGE_ORDERS),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const { pickDetail, packDetail, receivingDetail, ...taskData } = req.body;

    const task = await prisma.task.create({
      data: {
        ...taskData,
        createdById: req.auth!.userId,
        status: taskData.assigneeId ? "ASSIGNED" : "PENDING",
        assignedAt: taskData.assigneeId ? new Date() : undefined,
        pickDetail: pickDetail ? { create: pickDetail } : undefined,
        packDetail: packDetail ? { create: packDetail } : undefined,
        receivingDetail: receivingDetail ? { create: receivingDetail } : undefined,
      },
      include: { pickDetail: true, packDetail: true, receivingDetail: true },
    });

    await recordAudit(req, { action: "TASK_CREATED", entityType: "Task", entityId: task.id, newValue: task });
    res.status(201).json(task);
  })
);

const assignSchema = { body: z.object({ employeeId: z.string().uuid() }) };

router.post(
  "/:id/assign",
  requirePermission(PERMISSIONS.ASSIGN_TASK),
  validate(assignSchema),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    const employee = await prisma.employee.findFirst({ where: { id: req.body.employeeId, companyId: req.auth!.companyId } });
    if (!employee) throw AppError.badRequest("tasks", "Invalid employeeId");

    const updated = await assignTask(task.id, employee.id);
    await recordAudit(req, { action: "TASK_ASSIGNED", entityType: "Task", entityId: task.id, newValue: { employeeId: employee.id } });
    res.json(updated);
  })
);

router.post(
  "/:id/reassign",
  requirePermission(PERMISSIONS.REASSIGN_TASK),
  validate(assignSchema),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    const employee = await prisma.employee.findFirst({ where: { id: req.body.employeeId, companyId: req.auth!.companyId } });
    if (!employee) throw AppError.badRequest("tasks", "Invalid employeeId");

    const oldAssignee = task.assigneeId;
    const updated = await assignTask(task.id, employee.id);
    await recordAudit(req, {
      action: "TASK_REASSIGNED",
      entityType: "Task",
      entityId: task.id,
      oldValue: { assigneeId: oldAssignee },
      newValue: { assigneeId: employee.id },
    });
    res.json(updated);
  })
);

async function ensureOwnTaskOrPrivileged(req: any, task: { assigneeId: string | null }) {
  if (req.auth!.isSuperAdmin) return;
  if (req.auth!.permissions.includes(PERMISSIONS.ASSIGN_TASK) || req.auth!.permissions.includes(PERMISSIONS.REASSIGN_TASK)) return;
  const employee = await prisma.employee.findUnique({ where: { userId: req.auth!.userId } });
  if (!employee || task.assigneeId !== employee.id) {
    throw AppError.forbidden("tasks", "You are not assigned to this task");
  }
}

router.post(
  "/:id/start",
  requirePermission(PERMISSIONS.VIEW_OWN_TASKS),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    await ensureOwnTaskOrPrivileged(req, task);
    const updated = await transitionTask(task.id, "IN_PROGRESS");
    res.json(updated);
  })
);

router.post(
  "/:id/complete",
  requirePermission(PERMISSIONS.VIEW_OWN_TASKS),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    await ensureOwnTaskOrPrivileged(req, task);
    const updated = await transitionTask(task.id, "COMPLETED");
    await recordAudit(req, { action: "TASK_COMPLETED", entityType: "Task", entityId: task.id });
    res.json(updated);
  })
);

const failSchema = { body: z.object({ errorMessage: z.string().min(1) }) };

/** A failed task is isolated: it moves ONLY this task to FAILED and does
 * not throw, cascade, or otherwise affect sibling tasks/orders. Callers
 * (picking/packing/receiving routes) additionally open an Incident so a
 * human is notified without blocking the rest of the warehouse. */
router.post(
  "/:id/fail",
  requirePermission(PERMISSIONS.VIEW_OWN_TASKS),
  validate(failSchema),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    await ensureOwnTaskOrPrivileged(req, task);
    const updated = await transitionTask(task.id, "FAILED", { errorMessage: req.body.errorMessage });
    await recordAudit(req, { action: "TASK_FAILED", entityType: "Task", entityId: task.id, newValue: { errorMessage: req.body.errorMessage } });
    res.json(updated);
  })
);

router.post(
  "/:id/cancel",
  requirePermission(PERMISSIONS.ASSIGN_TASK, PERMISSIONS.REASSIGN_TASK),
  asyncHandler(async (req, res) => {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });
    if (!task) throw AppError.notFound("tasks");
    const updated = await transitionTask(task.id, "CANCELLED");
    await recordAudit(req, { action: "TASK_CANCELLED", entityType: "Task", entityId: task.id });
    res.json(updated);
  })
);

export default router;
