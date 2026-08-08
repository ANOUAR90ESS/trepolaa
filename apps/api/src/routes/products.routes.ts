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

const querySchema = {
  query: z.object({
    search: z.string().optional(),
    categoryId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  }),
};

router.get(
  "/",
  requirePermission(PERMISSIONS.VIEW_PRODUCTS, PERMISSIONS.VIEW_INVENTORY),
  validate(querySchema),
  asyncHandler(async (req, res) => {
    const { search, categoryId, page, pageSize } = req.query as any;
    const where = {
      companyId: req.auth!.companyId,
      ...(categoryId ? { categoryId } : {}),
      ...(search
        ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { sku: { contains: search, mode: "insensitive" as const } }] }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: { category: true, supplier: true },
        orderBy: { name: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.product.count({ where }),
    ]);
    res.json({ data, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
  })
);

router.get(
  "/barcode/:barcode",
  requirePermission(PERMISSIONS.SCAN_PRODUCT, PERMISSIONS.VIEW_PRODUCTS, PERMISSIONS.VIEW_INVENTORY),
  asyncHandler(async (req, res) => {
    const product = await prisma.product.findFirst({
      where: { companyId: req.auth!.companyId, barcode: req.params.barcode },
    });
    if (!product) throw AppError.notFound("products", "No product matches this barcode");
    res.json(product);
  })
);

const createSchema = {
  body: z.object({
    sku: z.string().min(1),
    barcode: z.string().optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    categoryId: z.string().uuid().optional(),
    supplierId: z.string().uuid().optional(),
    unitOfMeasure: z.string().optional(),
    minStock: z.number().int().min(0).optional(),
    maxStock: z.number().int().min(0).optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_PRODUCTS),
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const product = await prisma.product.create({ data: { companyId: req.auth!.companyId, ...req.body } });
    await recordAudit(req, { action: "PRODUCT_CREATED", entityType: "Product", entityId: product.id, newValue: product });
    res.status(201).json(product);
  })
);

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_PRODUCTS),
  validate({ body: createSchema.body.partial() }),
  asyncHandler(async (req, res) => {
    const product = await prisma.product.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!product) throw AppError.notFound("products");
    const updated = await prisma.product.update({ where: { id: product.id }, data: req.body });
    await recordAudit(req, { action: "PRODUCT_UPDATED", entityType: "Product", entityId: product.id, oldValue: product, newValue: updated });
    res.json(updated);
  })
);

export default router;
