import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { assertValidTransition } from "../services/orderStateMachine";
import { emitToWarehouse } from "../sockets/index";

const router = Router();
router.use(authenticate);

const listSchema = {
  query: z.object({
    status: z.string().optional(),
    warehouseId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
};

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_ORDERS),
  validate(listSchema),
  asyncHandler(async (req, res) => {
    const { status, warehouseId, page, pageSize } = req.query as any;
    const where = {
      companyId: req.auth!.companyId,
      ...(status ? { status } : {}),
      ...(warehouseId ? { warehouseId } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: { items: { include: { product: true } }, warehouse: true, customer: true },
        orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.order.count({ where }),
    ]);
    res.json({ data, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
  })
);

router.get(
  "/:id",
  requirePermission(PERMISSIONS.VIEW_ORDERS, PERMISSIONS.VIEW_OWN_ORDERS),
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
      include: {
        items: { include: { product: true } },
        warehouse: true,
        customer: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        tasks: true,
        shipments: true,
      },
    });
    if (!order) throw AppError.notFound("orders");

    // A customer (VIEW_OWN_ORDERS only, no VIEW_ORDERS) may only see their
    // own order regardless of what ID they guess.
    if (!req.auth!.permissions.includes(PERMISSIONS.VIEW_ORDERS) && !req.auth!.isSuperAdmin) {
      const customer = await prisma.customerAccount.findUnique({ where: { userId: req.auth!.userId } });
      if (!customer || order.customerId !== customer.id) {
        throw AppError.forbidden("orders");
      }
    }

    res.json(order);
  })
);

const createSchema = {
  body: z.object({
    warehouseId: z.string().uuid(),
    orderNumber: z.string().min(1),
    customerId: z.string().uuid().optional(),
    priority: z.number().int().optional(),
    shippingAddress: z.string().optional(),
    notes: z.string().optional(),
    items: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().positive() })).min(1),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_ORDERS, PERMISSIONS.CREATE_OWN_ORDER),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const { items, ...orderData } = req.body;

    let customerId = orderData.customerId ?? null;
    // A customer creating their own order can never set an arbitrary
    // customerId — it's forced to their own account server-side.
    if (!req.auth!.permissions.includes(PERMISSIONS.MANAGE_ORDERS) && !req.auth!.isSuperAdmin) {
      const customer = await prisma.customerAccount.findUnique({ where: { userId: req.auth!.userId } });
      if (!customer) throw AppError.forbidden("orders", "No customer account linked to this user");
      customerId = customer.id;
    }

    const order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          companyId: req.auth!.companyId,
          warehouseId: orderData.warehouseId,
          orderNumber: orderData.orderNumber,
          customerId,
          priority: orderData.priority ?? 0,
          shippingAddress: orderData.shippingAddress,
          notes: orderData.notes,
          items: { create: items.map((i: any) => ({ productId: i.productId, quantity: i.quantity })) },
        },
        include: { items: true },
      });
      await tx.orderStatusHistory.create({
        data: { orderId: created.id, toStatus: "NEW", changedById: req.auth!.userId },
      });
      return created;
    });

    await recordAudit(req, { action: "ORDER_CREATED", entityType: "Order", entityId: order.id, newValue: order });
    emitToWarehouse(order.warehouseId, "order:created", { orderId: order.id, status: order.status });
    res.status(201).json(order);
  })
);

const statusSchema = { body: z.object({ status: z.string() }) };

router.post(
  "/:id/status",
  requirePermission(PERMISSIONS.MANAGE_ORDERS),
  validate(statusSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!order) throw AppError.notFound("orders");

    const toStatus = req.body.status as any;
    assertValidTransition(order.status, toStatus);

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.order.update({ where: { id: order.id }, data: { status: toStatus } });
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, fromStatus: order.status, toStatus, changedById: req.auth!.userId },
      });
      return u;
    });

    await recordAudit(req, {
      action: "ORDER_STATUS_CHANGE",
      entityType: "Order",
      entityId: order.id,
      oldValue: { status: order.status },
      newValue: { status: updated.status },
    });
    emitToWarehouse(order.warehouseId, "order:status_changed", { orderId: order.id, status: updated.status });

    res.json(updated);
  })
);

router.post(
  "/:id/cancel",
  requirePermission(PERMISSIONS.CANCEL_ORDER),
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!order) throw AppError.notFound("orders");
    assertValidTransition(order.status, "CANCELLED" as any);

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, fromStatus: order.status, toStatus: "CANCELLED", changedById: req.auth!.userId },
      });
      return u;
    });

    await recordAudit(req, {
      action: "ORDER_CANCELLED",
      entityType: "Order",
      entityId: order.id,
      oldValue: { status: order.status },
      newValue: { status: "CANCELLED" },
    });
    emitToWarehouse(order.warehouseId, "order:status_changed", { orderId: order.id, status: "CANCELLED" });
    res.json(updated);
  })
);

export default router;
