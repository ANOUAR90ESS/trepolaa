import { Prisma, InventoryMovementType } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";

/** Shared by /api/inventory/low-stock and the manager dashboard so "how
 * many products are low on stock" is computed identically everywhere
 * instead of two different definitions drifting apart. A product is low
 * stock when its total on-hand across all locations (optionally scoped to
 * one warehouse) is at or below its configured minStock. */
export async function computeLowStock(companyId: string, warehouseId?: string) {
  const products = await prisma.product.findMany({
    where: { companyId, isActive: true },
    include: { inventory: warehouseId ? { where: { warehouseId } } : true },
  });
  return products
    .map((p) => ({ product: p, totalOnHand: p.inventory.reduce((s, i) => s + i.quantityOnHand, 0) }))
    .filter((p) => p.totalOnHand <= p.product.minStock);
}

interface MovementInput {
  productId: string;
  warehouseId: string;
  type: InventoryMovementType;
  quantity: number; // always positive; direction is implied by `type`
  fromLocationId?: string | null;
  toLocationId?: string | null;
  batchNumber?: string | null;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  performedById?: string | null;
  idempotencyKey: string;
}

async function getOrCreateInventoryRow(
  tx: Prisma.TransactionClient,
  productId: string,
  locationId: string,
  warehouseId: string,
  batchNumber: string | null
) {
  const existing = await tx.inventory.findFirst({
    where: { productId, locationId, batchNumber: batchNumber ?? null, serialNumber: null },
  });
  if (existing) return existing;
  return tx.inventory.create({
    data: { productId, locationId, warehouseId, batchNumber: batchNumber ?? null },
  });
}

/**
 * The single write path for every stock-affecting operation in the system.
 * Wraps the Inventory balance update and the InventoryMovement ledger entry
 * in one DB transaction, and is idempotent on `idempotencyKey` so a retried
 * request (e.g. a PDA resyncing a queued offline scan) can never double
 * apply — see Section "Offline PDA mode" / "Never create duplicate
 * inventory movements".
 */
export async function recordMovement(input: MovementInput) {
  return prisma.$transaction(async (tx) => {
    const existingMovement = await tx.inventoryMovement.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existingMovement) {
      return { movement: existingMovement, deduped: true };
    }

    if (input.fromLocationId) {
      const fromRow = await getOrCreateInventoryRow(
        tx,
        input.productId,
        input.fromLocationId,
        input.warehouseId,
        input.batchNumber ?? null
      );
      if (fromRow.quantityOnHand < input.quantity && input.type !== "ADJUSTMENT") {
        throw AppError.conflict("inventory", "Insufficient quantity on hand at source location", {
          available: fromRow.quantityOnHand,
          requested: input.quantity,
        });
      }
      await tx.inventory.update({
        where: { id: fromRow.id },
        data: { quantityOnHand: { decrement: input.quantity } },
      });
    }

    if (input.toLocationId) {
      const toRow = await getOrCreateInventoryRow(
        tx,
        input.productId,
        input.toLocationId,
        input.warehouseId,
        input.batchNumber ?? null
      );
      await tx.inventory.update({
        where: { id: toRow.id },
        data: { quantityOnHand: { increment: input.quantity } },
      });
    }

    const movement = await tx.inventoryMovement.create({
      data: {
        productId: input.productId,
        warehouseId: input.warehouseId,
        type: input.type,
        quantity: input.quantity,
        fromLocationId: input.fromLocationId ?? null,
        toLocationId: input.toLocationId ?? null,
        batchNumber: input.batchNumber ?? null,
        reason: input.reason ?? null,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        performedById: input.performedById ?? null,
        idempotencyKey: input.idempotencyKey,
      },
    });

    return { movement, deduped: false };
  });
}

export async function reserveStock(
  productId: string,
  locationId: string,
  quantity: number,
  idempotencyKey: string
) {
  return prisma.$transaction(async (tx) => {
    const dup = await tx.inventoryMovement.findUnique({ where: { idempotencyKey } });
    if (dup) return { deduped: true };

    const inv = await tx.inventory.findFirst({ where: { productId, locationId } });
    if (!inv || inv.quantityOnHand - inv.quantityReserved < quantity) {
      throw AppError.conflict("inventory", "Insufficient available quantity to reserve");
    }
    await tx.inventory.update({ where: { id: inv.id }, data: { quantityReserved: { increment: quantity } } });
    await tx.inventoryMovement.create({
      data: {
        productId,
        warehouseId: inv.warehouseId,
        toLocationId: locationId,
        type: "RESERVE",
        quantity,
        idempotencyKey,
      },
    });
    return { deduped: false };
  });
}
