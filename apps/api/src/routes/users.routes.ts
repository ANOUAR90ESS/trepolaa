import { Router } from "express";
import { z } from "zod";
import { PERMISSIONS } from "@wms/shared";
import { authenticate, requirePermission } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/AppError";
import { recordAudit } from "../lib/audit";
import { hashPassword } from "../services/auth.service";

const router = Router();
router.use(authenticate);

router.get(
  "/",
  requirePermission(PERMISSIONS.MANAGE_USERS),
  asyncHandler(async (req, res) => {
    const users = await prisma.user.findMany({
      where: { companyId: req.auth!.companyId },
      select: {
        id: true,
        email: true,
        isActive: true,
        isSuperAdmin: true,
        lastLoginAt: true,
        createdAt: true,
        employee: { select: { fullName: true, warehouseId: true } },
        userRoles: { include: { role: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json({ data: users });
  })
);

const createUserSchema = {
  body: z.object({
    email: z.string().email(),
    password: z.string().min(8, "Password must be at least 8 characters"),
    fullName: z.string().min(1),
    roleIds: z.array(z.string().uuid()).min(1, "At least one role is required"),
    departmentId: z.string().uuid().optional(),
    teamId: z.string().uuid().optional(),
    warehouseId: z.string().uuid().optional(),
    employeeCode: z.string().min(1),
  }),
};

router.post(
  "/",
  requirePermission(PERMISSIONS.MANAGE_USERS),
  validate(createUserSchema),
  asyncHandler(async (req, res) => {
    const { email, password, fullName, roleIds, departmentId, teamId, warehouseId, employeeCode } = req.body;

    const roles = await prisma.role.findMany({
      where: { id: { in: roleIds }, companyId: req.auth!.companyId },
    });
    if (roles.length !== roleIds.length) {
      throw AppError.badRequest("users", "One or more roles are invalid for this company");
    }

    const passwordHash = await hashPassword(password);

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          companyId: req.auth!.companyId,
          email,
          passwordHash,
          userRoles: { create: roleIds.map((roleId: string) => ({ roleId })) },
        },
      });
      const employee = await tx.employee.create({
        data: {
          companyId: req.auth!.companyId,
          userId: user.id,
          employeeCode,
          fullName,
          departmentId,
          teamId,
          warehouseId,
        },
      });
      return { user, employee };
    });

    await recordAudit(req, {
      action: "USER_CREATED",
      entityType: "User",
      entityId: created.user.id,
      newValue: { email, fullName, roleIds },
    });

    res.status(201).json({ id: created.user.id, employeeId: created.employee.id });
  })
);

const updateRolesSchema = { body: z.object({ roleIds: z.array(z.string().uuid()) }) };

router.put(
  "/:id/roles",
  requirePermission(PERMISSIONS.MANAGE_ROLES),
  validate(updateRolesSchema),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, companyId: req.auth!.companyId },
      include: { userRoles: true },
    });
    if (!user) throw AppError.notFound("users");

    const roles = await prisma.role.findMany({
      where: { id: { in: req.body.roleIds }, companyId: req.auth!.companyId },
    });
    if (roles.length !== req.body.roleIds.length) {
      throw AppError.badRequest("users", "One or more roles are invalid for this company");
    }

    const oldRoleIds = user.userRoles.map((r) => r.roleId);
    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId: user.id } }),
      prisma.userRole.createMany({ data: req.body.roleIds.map((roleId: string) => ({ userId: user.id, roleId })) }),
    ]);

    await recordAudit(req, {
      action: "USER_ROLES_UPDATED",
      entityType: "User",
      entityId: user.id,
      oldValue: oldRoleIds,
      newValue: req.body.roleIds,
    });

    res.json({ success: true });
  })
);

const toggleActiveSchema = { body: z.object({ isActive: z.boolean() }) };

router.patch(
  "/:id/status",
  requirePermission(PERMISSIONS.MANAGE_USERS),
  validate(toggleActiveSchema),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findFirst({ where: { id: req.params.id, companyId: req.auth!.companyId } });
    if (!user) throw AppError.notFound("users");

    const updated = await prisma.user.update({ where: { id: user.id }, data: { isActive: req.body.isActive } });
    if (!req.body.isActive) {
      await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordAudit(req, {
      action: "USER_STATUS_CHANGED",
      entityType: "User",
      entityId: user.id,
      oldValue: { isActive: user.isActive },
      newValue: { isActive: updated.isActive },
    });
    res.json(updated);
  })
);

// ---- Roles & permissions administration --------------------------------

router.get(
  "/roles/all",
  requirePermission(PERMISSIONS.MANAGE_ROLES, PERMISSIONS.MANAGE_USERS),
  asyncHandler(async (req, res) => {
    const roles = await prisma.role.findMany({
      where: { companyId: req.auth!.companyId },
      include: { rolePermissions: { include: { permission: true } } },
      orderBy: { name: "asc" },
    });
    res.json({ data: roles });
  })
);

const updateRolePermissionsSchema = { body: z.object({ permissionIds: z.array(z.string().uuid()) }) };

router.put(
  "/roles/:roleId/permissions",
  requirePermission(PERMISSIONS.MANAGE_PERMISSIONS),
  validate(updateRolePermissionsSchema),
  asyncHandler(async (req, res) => {
    const role = await prisma.role.findFirst({ where: { id: req.params.roleId, companyId: req.auth!.companyId } });
    if (!role) throw AppError.notFound("users");

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({
        data: req.body.permissionIds.map((permissionId: string) => ({ roleId: role.id, permissionId })),
      }),
    ]);

    await recordAudit(req, {
      action: "ROLE_PERMISSIONS_UPDATED",
      entityType: "Role",
      entityId: role.id,
      newValue: req.body.permissionIds,
    });
    res.json({ success: true });
  })
);

export default router;
