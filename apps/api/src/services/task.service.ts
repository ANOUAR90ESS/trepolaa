import { Task, TaskStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { emitToWarehouse, emitToUser } from "../sockets/index";

const LEGAL_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  PENDING: ["ASSIGNED", "CANCELLED", "BLOCKED"],
  ASSIGNED: ["IN_PROGRESS", "PENDING", "CANCELLED", "BLOCKED"],
  IN_PROGRESS: ["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"],
  BLOCKED: ["ASSIGNED", "IN_PROGRESS", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["ASSIGNED", "CANCELLED"], // supervisor can requeue
  CANCELLED: [],
};

/** A task failing (bad scan, damaged item, blocked aisle, ...) is a normal,
 * expected outcome — not an exception. It transitions this ONE task to
 * FAILED and stops there; it must never throw in a way that would abort
 * other in-flight tasks, orders, or the request that reported it. This is
 * the concrete implementation of Section 12 "Critical Error Isolation". */
export async function transitionTask(
  taskId: string,
  toStatus: TaskStatus,
  opts: { errorMessage?: string; actorEmployeeId?: string } = {}
): Promise<Task> {
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) throw AppError.notFound("tasks");

  const allowed = LEGAL_TRANSITIONS[task.status];
  if (!allowed.includes(toStatus)) {
    throw AppError.conflict("tasks", `Cannot transition task from ${task.status} to ${toStatus}`);
  }

  const timestampField =
    toStatus === "IN_PROGRESS" ? "startedAt" : toStatus === "COMPLETED" || toStatus === "FAILED" ? "completedAt" : undefined;

  const updated = await prisma.task.update({
    where: { id: taskId },
    data: {
      status: toStatus,
      ...(timestampField ? { [timestampField]: new Date() } : {}),
      ...(toStatus === "ASSIGNED" ? { assignedAt: new Date() } : {}),
      ...(opts.errorMessage ? { errorMessage: opts.errorMessage } : {}),
    },
  });

  emitToWarehouse(task.warehouseId, "task:status_changed", {
    taskId: task.id,
    status: toStatus,
    type: task.type,
  });
  if (task.assigneeId) {
    const assignee = await prisma.employee.findUnique({ where: { id: task.assigneeId } });
    if (assignee) emitToUser(assignee.userId, "task:status_changed", { taskId: task.id, status: toStatus });
  }

  return updated;
}

export async function assignTask(taskId: string, employeeId: string) {
  const task = await prisma.task.update({
    where: { id: taskId },
    data: { assigneeId: employeeId, status: "ASSIGNED", assignedAt: new Date() },
  });
  emitToWarehouse(task.warehouseId, "task:assigned", { taskId: task.id, employeeId });
  const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (employee) emitToUser(employee.userId, "task:assigned", { taskId: task.id });
  return task;
}
