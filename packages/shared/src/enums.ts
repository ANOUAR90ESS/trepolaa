/** Shared enum-like string unions kept in sync with prisma/schema.prisma. */

export const ORDER_STATUS = {
  NEW: "NEW",
  CONFIRMED: "CONFIRMED",
  ALLOCATED: "ALLOCATED",
  PICKING: "PICKING",
  PICKED: "PICKED",
  PACKING: "PACKING",
  PACKED: "PACKED",
  SHIPPING: "SHIPPING",
  SHIPPED: "SHIPPED",
  DELIVERED: "DELIVERED",
  CANCELLED: "CANCELLED",
  FAILED: "FAILED",
  ON_HOLD: "ON_HOLD",
  RETURNED: "RETURNED",
} as const;
export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];

/** Legal forward transitions. Anything not listed here is rejected by the
 * API's order state machine (apps/api/src/services/orderStateMachine.ts).
 * ON_HOLD / CANCELLED / FAILED / RETURNED are reachable from most active
 * states via explicit actions, not "next()". */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ["CONFIRMED", "CANCELLED", "ON_HOLD"],
  CONFIRMED: ["ALLOCATED", "CANCELLED", "ON_HOLD"],
  ALLOCATED: ["PICKING", "CANCELLED", "ON_HOLD"],
  PICKING: ["PICKED", "FAILED", "ON_HOLD"],
  PICKED: ["PACKING", "ON_HOLD"],
  PACKING: ["PACKED", "FAILED", "ON_HOLD"],
  PACKED: ["SHIPPING", "ON_HOLD"],
  SHIPPING: ["SHIPPED", "FAILED"],
  SHIPPED: ["DELIVERED", "RETURNED"],
  DELIVERED: ["RETURNED"],
  ON_HOLD: ["NEW", "CONFIRMED", "ALLOCATED", "PICKING", "PACKING", "CANCELLED"],
  CANCELLED: [],
  FAILED: ["ON_HOLD", "CANCELLED"],
  RETURNED: [],
};

export const TASK_TYPE = {
  PICKING: "PICKING",
  PACKING: "PACKING",
  RECEIVING: "RECEIVING",
  PUTAWAY: "PUTAWAY",
  COUNTING: "COUNTING",
  TRANSFER: "TRANSFER",
  QUALITY_CHECK: "QUALITY_CHECK",
} as const;
export type TaskType = (typeof TASK_TYPE)[keyof typeof TASK_TYPE];

export const TASK_STATUS = {
  PENDING: "PENDING",
  ASSIGNED: "ASSIGNED",
  IN_PROGRESS: "IN_PROGRESS",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
  BLOCKED: "BLOCKED",
} as const;
export type TaskStatus = (typeof TASK_STATUS)[keyof typeof TASK_STATUS];

export const INCIDENT_STATUS = {
  OPEN: "OPEN",
  INVESTIGATING: "INVESTIGATING",
  MITIGATED: "MITIGATED",
  RESOLVED: "RESOLVED",
  CLOSED: "CLOSED",
} as const;
export type IncidentStatus = (typeof INCIDENT_STATUS)[keyof typeof INCIDENT_STATUS];

export const SEVERITY = {
  LOW: "LOW",
  MEDIUM: "MEDIUM",
  HIGH: "HIGH",
  CRITICAL: "CRITICAL",
} as const;
export type Severity = (typeof SEVERITY)[keyof typeof SEVERITY];

export const INVENTORY_MOVEMENT_TYPE = {
  RECEIPT: "RECEIPT",
  PUTAWAY: "PUTAWAY",
  PICK: "PICK",
  PACK: "PACK",
  ADJUSTMENT: "ADJUSTMENT",
  TRANSFER: "TRANSFER",
  RESERVE: "RESERVE",
  RELEASE_RESERVATION: "RELEASE_RESERVATION",
  RETURN: "RETURN",
  DAMAGE: "DAMAGE",
  CYCLE_COUNT: "CYCLE_COUNT",
} as const;
export type InventoryMovementType =
  (typeof INVENTORY_MOVEMENT_TYPE)[keyof typeof INVENTORY_MOVEMENT_TYPE];

export const DEVICE_STATUS = {
  ONLINE: "ONLINE",
  OFFLINE: "OFFLINE",
  DISABLED: "DISABLED",
} as const;
export type DeviceStatus = (typeof DEVICE_STATUS)[keyof typeof DEVICE_STATUS];

export const NOTIFICATION_SEVERITY = SEVERITY;

export const AI_RECOMMENDATION_STATUS = {
  PENDING: "PENDING",
  ACCEPTED: "ACCEPTED",
  DISMISSED: "DISMISSED",
} as const;
export type AiRecommendationStatus =
  (typeof AI_RECOMMENDATION_STATUS)[keyof typeof AI_RECOMMENDATION_STATUS];
