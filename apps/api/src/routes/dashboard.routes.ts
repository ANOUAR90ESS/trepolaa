import { Router } from "express";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { prisma } from "../lib/prisma";
import { computeLowStock } from "../services/inventory.service";

const router = Router();
router.use(authenticate);

// Each dashboard is its own route + permission gate so "different Dashboard
// per user" (Section 26) is enforced server-side, not just a frontend
// switch: an Employee's token cannot pull Warehouse-Manager-shaped data
// even by calling this route directly.

router.get(
  "/employee",
  requirePermission(PERMISSIONS.VIEW_OWN_TASKS),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUnique({ where: { userId: req.auth!.userId } });
    if (!employee) return res.json({ tasksPending: 0, tasksCompletedToday: 0, myTasks: [] });

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [tasksPending, tasksCompletedToday, myTasks] = await Promise.all([
      prisma.task.count({ where: { assigneeId: employee.id, status: { in: ["ASSIGNED", "IN_PROGRESS"] } } }),
      prisma.task.count({ where: { assigneeId: employee.id, status: "COMPLETED", completedAt: { gte: startOfDay } } }),
      prisma.task.findMany({
        where: { assigneeId: employee.id, status: { in: ["PENDING", "ASSIGNED", "IN_PROGRESS"] } },
        orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
        take: 10,
      }),
    ]);

    res.json({ tasksPending, tasksCompletedToday, myTasks });
  })
);

router.get(
  "/supervisor",
  requirePermission(PERMISSIONS.VIEW_TEAM_TASKS),
  asyncHandler(async (req, res) => {
    const warehouseId = req.auth!.activeWarehouseId ?? undefined;
    const [teamTasksInProgress, failedTasks, openIncidents, employees] = await Promise.all([
      prisma.task.count({ where: { warehouseId, status: "IN_PROGRESS" } }),
      prisma.task.findMany({ where: { warehouseId, status: "FAILED" }, include: { assignee: true }, take: 20 }),
      prisma.incident.count({ where: { companyId: req.auth!.companyId, warehouseId, status: { in: ["OPEN", "INVESTIGATING"] } } }),
      prisma.employee.count({ where: { companyId: req.auth!.companyId, warehouseId, isActive: true } }),
    ]);
    res.json({ teamTasksInProgress, failedTasks, openIncidents, activeEmployees: employees });
  })
);

router.get(
  "/manager",
  requirePermission(PERMISSIONS.VIEW_WAREHOUSE_DASHBOARD),
  asyncHandler(async (req, res) => {
    const warehouseId = req.auth!.activeWarehouseId ?? undefined;
    const where = warehouseId ? { companyId: req.auth!.companyId, warehouseId } : { companyId: req.auth!.companyId };

    const [ordersByStatus, lowStock, activeEmployees, openIncidents, failedTasks] = await Promise.all([
      prisma.order.groupBy({ by: ["status"], where, _count: true }),
      computeLowStock(req.auth!.companyId, warehouseId),
      prisma.employee.count({ where: { companyId: req.auth!.companyId, ...(warehouseId ? { warehouseId } : {}), isActive: true } }),
      prisma.incident.count({ where: { companyId: req.auth!.companyId, ...(warehouseId ? { warehouseId } : {}), status: { in: ["OPEN", "INVESTIGATING"] } } }),
      prisma.task.count({ where: { ...(warehouseId ? { warehouseId } : {}), status: "FAILED" } }),
    ]);

    res.json({
      ordersByStatus: Object.fromEntries(ordersByStatus.map((o) => [o.status, o._count])),
      lowStockCount: lowStock.length,
      activeEmployees,
      openIncidents,
      failedTasks,
    });
  })
);

router.get(
  "/admin",
  requirePermission(PERMISSIONS.MANAGE_SYSTEM_CONFIG, PERMISSIONS.MANAGE_USERS),
  asyncHandler(async (req, res) => {
    const [userCount, warehouseCount, criticalLogs, openIncidents] = await Promise.all([
      prisma.user.count({ where: { companyId: req.auth!.companyId, isActive: true } }),
      prisma.warehouse.count({ where: { companyId: req.auth!.companyId, isActive: true } }),
      prisma.systemLog.count({ where: { companyId: req.auth!.companyId, severity: "CRITICAL", createdAt: { gte: new Date(Date.now() - 24 * 3600 * 1000) } } }),
      prisma.incident.count({ where: { companyId: req.auth!.companyId, status: { in: ["OPEN", "INVESTIGATING"] } } }),
    ]);
    res.json({ userCount, warehouseCount, criticalLogsLast24h: criticalLogs, openIncidents });
  })
);

router.get(
  "/customer",
  requirePermission(PERMISSIONS.VIEW_OWN_ORDERS),
  asyncHandler(async (req, res) => {
    const customer = await prisma.customerAccount.findUnique({ where: { userId: req.auth!.userId } });
    if (!customer) return res.json({ orders: [] });
    const orders = await prisma.order.findMany({
      where: { customerId: customer.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    res.json({ orders });
  })
);

export default router;
