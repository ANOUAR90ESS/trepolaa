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
  requirePermission(PERMISSIONS.VIEW_EMPLOYEES),
  asyncHandler(async (req, res) => {
    const employees = await prisma.employee.findMany({
      where: { companyId: req.auth!.companyId },
      include: { department: true, team: true, warehouse: true, user: { select: { email: true, isActive: true } } },
      orderBy: { fullName: "asc" },
    });
    res.json({ data: employees });
  })
);

router.get(
  "/:id",
  requirePermission(PERMISSIONS.VIEW_EMPLOYEES),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
      include: { department: true, team: true, warehouse: true, user: { select: { email: true, isActive: true } } },
    });
    if (!employee) throw AppError.notFound("employees");
    res.json(employee);
  })
);

/** Own or team productivity summary, derived from completed tasks — no
 * separate "productivity" table; it's computed on read so it never drifts
 * from the task ledger. */
router.get(
  "/:id/productivity",
  requirePermission(PERMISSIONS.VIEW_OWN_PRODUCTIVITY, PERMISSIONS.VIEW_TEAM_PRODUCTIVITY, PERMISSIONS.VIEW_EMPLOYEES),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!employee) throw AppError.notFound("employees");

    const isSelf = employee.userId === req.auth!.userId;
    const canViewOthers =
      req.auth!.permissions.includes(PERMISSIONS.VIEW_TEAM_PRODUCTIVITY) ||
      req.auth!.permissions.includes(PERMISSIONS.VIEW_EMPLOYEES) ||
      req.auth!.isSuperAdmin;
    if (!isSelf && !canViewOthers) throw AppError.forbidden("employees");

    const [completed, failed, pending] = await Promise.all([
      prisma.task.count({ where: { assigneeId: employee.id, status: "COMPLETED" } }),
      prisma.task.count({ where: { assigneeId: employee.id, status: "FAILED" } }),
      prisma.task.count({ where: { assigneeId: employee.id, status: { in: ["PENDING", "ASSIGNED", "IN_PROGRESS"] } } }),
    ]);

    const completedTasks = await prisma.task.findMany({
      where: { assigneeId: employee.id, status: "COMPLETED", startedAt: { not: null }, completedAt: { not: null } },
      select: { startedAt: true, completedAt: true },
      take: 500,
      orderBy: { completedAt: "desc" },
    });
    const avgSeconds =
      completedTasks.length > 0
        ? completedTasks.reduce(
            (sum, t) => sum + (t.completedAt!.getTime() - t.startedAt!.getTime()) / 1000,
            0
          ) / completedTasks.length
        : null;

    res.json({
      employeeId: employee.id,
      tasksCompleted: completed,
      tasksFailed: failed,
      tasksPending: pending,
      errorRate: completed + failed > 0 ? failed / (completed + failed) : 0,
      averageTaskSeconds: avgSeconds,
    });
  })
);

const updateEmployeeSchema = {
  body: z.object({
    fullName: z.string().min(1).optional(),
    departmentId: z.string().uuid().nullable().optional(),
    teamId: z.string().uuid().nullable().optional(),
    warehouseId: z.string().uuid().nullable().optional(),
    shift: z.string().nullable().optional(),
    isActive: z.boolean().optional(),
  }),
};

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_EMPLOYEES),
  validate(updateEmployeeSchema),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!employee) throw AppError.notFound("employees");

    const updated = await prisma.employee.update({ where: { id: employee.id }, data: req.body });
    await recordAudit(req, {
      action: "EMPLOYEE_UPDATED",
      entityType: "Employee",
      entityId: employee.id,
      oldValue: employee,
      newValue: updated,
    });
    res.json(updated);
  })
);

export default router;
