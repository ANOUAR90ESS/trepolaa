import { OrderStatus } from "@prisma/client";
import { ORDER_TRANSITIONS } from "@wms/shared";
import { AppError } from "../lib/AppError";

/** Validates a requested order status transition against the canonical
 * transition table shared with the frontend (packages/shared/src/enums.ts),
 * so the UI's optimistic state and the backend's enforcement can never
 * silently diverge. */
export function assertValidTransition(from: OrderStatus, to: OrderStatus) {
  const allowed = ORDER_TRANSITIONS[from as keyof typeof ORDER_TRANSITIONS] ?? [];
  if (!allowed.includes(to)) {
    throw AppError.conflict(
      "orders",
      `Cannot transition order from ${from} to ${to}`,
      { from, to, allowed }
    );
  }
}
