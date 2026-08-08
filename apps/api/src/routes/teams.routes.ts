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
  requirePermission(PERMISSIONS.VIEW_EMPLOYEES, PERMISSIONS.MANAGE_TEAMS, PERMISSIONS.VIEW_TEAM_TASKS),
  asyncHandler(async (req, res) => {
    const teams = await prisma.team.findMany({
      where: { companyId: req.auth!.companyId },
      include: { department: true, supervisor: true, members: { select: { id: true, fullName: true } } },
      orderBy: { name: "asc" },
    });
    res.json({ data: teams });
  })
);

const createTeamSchema = {
  body: z.object({
    name: z.string().min(1),
    departmentId: z.string().uuid().nullable().optional(),
    supervisorId: z.string().uuid().nullable().optional(),
  }),
};

const updateTeamSchema = {
  body: z.object({
    name: z.string().min(1).optional(),
    departmentId: z.string().uuid().nullable().optional(),
    supervisorId: z.string().uuid().nullable().optional(),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_TEAMS),
  validate(createTeamSchema),
  asyncHandler(async (req, res) => {
    const team = await prisma.team.create({ data: { companyId: req.auth!.companyId, ...req.body } });
    await recordAudit(req, { action: "TEAM_CREATED", entityType: "Team", entityId: team.id, newValue: team });
    res.status(201).json(team);
  })
);

router.patch(
  "/:id",
  requirePermission(PERMISSIONS.MANAGE_TEAMS),
  validate(updateTeamSchema),
  asyncHandler(async (req, res) => {
    const team = await prisma.team.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!team) throw AppError.notFound("teams");
    const updated = await prisma.team.update({ where: { id: team.id }, data: req.body });
    await recordAudit(req, { action: "TEAM_UPDATED", entityType: "Team", entityId: team.id, oldValue: team, newValue: updated });
    res.json(updated);
  })
);

export default router;
