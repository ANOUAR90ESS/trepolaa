import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { buildWarehouseSnapshot } from "../services/ai/context.service";
import { analyzeWarehouseState } from "../services/ai/assistant.service";

const router = Router();
router.use(authenticate);

const askSchema = { body: z.object({ question: z.string().min(1).optional(), warehouseId: z.string().uuid().optional() }) };

router.post(
  "/assistant/ask",
  requirePermission(PERMISSIONS.USE_AI_ASSISTANT),
  validate(askSchema),
  asyncHandler(async (req, res) => {
    const warehouseId = req.body.warehouseId ?? req.auth!.activeWarehouseId ?? undefined;
    const snapshot = await buildWarehouseSnapshot(req.auth!.companyId, warehouseId);
    const answer = await analyzeWarehouseState(req.body.question ?? null, snapshot);

    const analysis = await prisma.aiAnalysis.create({
      data: {
        companyId: req.auth!.companyId,
        warehouseId,
        question: req.body.question ?? null,
        summary: answer.summary,
        rootCause: answer.rootCause,
        affectedAreas: answer.affectedAreas,
        severity: answer.severity,
        createdById: req.auth!.userId,
      },
    });

    res.json({ analysis, snapshot });
  })
);

router.get(
  "/analysis",
  requirePermission(PERMISSIONS.VIEW_AI_ANALYTICS),
  asyncHandler(async (req, res) => {
    const history = await prisma.aiAnalysis.findMany({
      where: { companyId: req.auth!.companyId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({ data: history });
  })
);

router.get(
  "/recommendations",
  requirePermission(PERMISSIONS.VIEW_AI_ANALYTICS),
  asyncHandler(async (req, res) => {
    const { status } = req.query as { status?: string };
    const recommendations = await prisma.aiRecommendation.findMany({
      where: { companyId: req.auth!.companyId, ...(status ? { status: status as any } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json({ data: recommendations });
  })
);

const reviewSchema = { body: z.object({ status: z.enum(["ACCEPTED", "DISMISSED"]) }) };

/**
 * Human-in-the-loop by construction: this endpoint only ever flips a status
 * flag on a recommendation row. It never itself calls the orders/inventory/
 * tasks services — acting on a recommendation still requires the reviewer
 * to hold the underlying permission and go through the normal authorized
 * API for whatever action they decide to take. See Section 10/13 "AI
 * provides analysis only, final decisions rest with management."
 */
router.post(
  "/recommendations/:id/review",
  requirePermission(PERMISSIONS.VIEW_AI_ANALYTICS),
  validate(reviewSchema),
  asyncHandler(async (req, res) => {
    const rec = await prisma.aiRecommendation.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!rec) throw AppError.notFound("ai");

    const updated = await prisma.aiRecommendation.update({
      where: { id: rec.id },
      data: { status: req.body.status, reviewedById: req.auth!.userId, reviewedAt: new Date() },
    });

    await recordAudit(req, {
      action: "AI_RECOMMENDATION_REVIEWED",
      entityType: "AiRecommendation",
      entityId: rec.id,
      newValue: { status: req.body.status },
    });
    res.json(updated);
  })
);

export default router;
