import { prisma } from "../../lib/prisma";
import { computeLowStock } from "../inventory.service";

/**
 * The ONLY way the AI layer touches the database: a bounded, read-only
 * aggregate snapshot. The AI service (assistant.service.ts) never receives
 * a live Prisma client or raw table access, so it structurally cannot
 * write to orders/inventory/tasks — see docs/ARCHITECTURE.md "AI layer
 * isolation" and Section 13/23 of the spec ("AI must not modify sensitive
 * data without verification").
 */
export async function buildWarehouseSnapshot(companyId: string, warehouseId?: string) {
  const warehouseFilter = warehouseId ? { warehouseId } : {};

  const [ordersByStatus, failedTasks, openIncidents, lowStock, activeEmployees] = await Promise.all([
    prisma.order.groupBy({
      by: ["status"],
      where: { companyId, ...warehouseFilter },
      _count: true,
    }),
    prisma.task.count({ where: { status: "FAILED", ...warehouseFilter } }),
    prisma.incident.findMany({
      where: { companyId, status: { in: ["OPEN", "INVESTIGATING"] }, ...warehouseFilter },
      select: { id: true, title: true, severity: true, affectedService: true },
      take: 20,
    }),
    computeLowStock(companyId, warehouseId),
    prisma.employee.count({ where: { companyId, isActive: true, ...warehouseFilter } }),
  ]);

  return {
    ordersByStatus: Object.fromEntries(ordersByStatus.map((o) => [o.status, o._count])),
    failedTaskCount: failedTasks,
    openIncidents,
    lowStockCount: lowStock.length,
    lowStockSample: lowStock.slice(0, 10).map((p) => ({ sku: p.product.sku, name: p.product.name, onHand: p.totalOnHand, minStock: p.product.minStock })),
    activeEmployees,
    generatedAt: new Date().toISOString(),
  };
}

export type WarehouseSnapshot = Awaited<ReturnType<typeof buildWarehouseSnapshot>>;
