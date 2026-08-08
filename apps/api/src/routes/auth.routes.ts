import { Router } from "express";
import { z } from "zod";
import { AppError } from "../lib/AppError";
import { asyncHandler } from "../utils/asyncHandler";
import { validate } from "../middleware/validate";
import { authenticate } from "../middleware/auth";
import { authRateLimiter } from "../middleware/rateLimit";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import {
  generateRefreshToken,
  hashRefreshToken,
  loadUserContext,
  permissionsForRole,
  signAccessToken,
  verifyPassword,
} from "../services/auth.service";
import { ALL_PERMISSIONS, type AuthenticatedUser } from "@wms/shared";

const router = Router();

const loginSchema = {
  body: z.object({
    email: z.string().email(),
    password: z.string().min(1),
    deviceCode: z.string().optional(),
    deviceType: z.string().optional(),
  }),
};

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

function buildAuthenticatedUser(
  user: Awaited<ReturnType<typeof loadUserContext>>["user"],
  warehouseIds: string[],
  activeRole: { id: string; name: string; rolePermissions: any[] }
): AuthenticatedUser {
  return {
    userId: user.id,
    email: user.email,
    fullName: user.employee?.fullName ?? user.customer?.displayName ?? user.email,
    companyId: user.companyId,
    companyName: user.company.name,
    employeeId: user.employee?.id ?? null,
    departmentId: user.employee?.departmentId ?? null,
    departmentName: user.employee?.department?.name ?? null,
    teamId: user.employee?.teamId ?? null,
    teamName: user.employee?.team?.name ?? null,
    warehouseIds,
    activeWarehouseId: user.employee?.warehouseId ?? warehouseIds[0] ?? null,
    roles: user.userRoles.map((ur) => ({ id: ur.role.id, name: ur.role.name })),
    activeRoleId: activeRole.id,
    activeRoleName: activeRole.name,
    permissions: user.isSuperAdmin ? ALL_PERMISSIONS : permissionsForRole(activeRole as any),
    shiftId: user.employee?.shift ?? null,
  };
}

async function issueSession(
  user: Awaited<ReturnType<typeof loadUserContext>>["user"],
  warehouseIds: string[],
  deviceId: string | null,
  req: any
) {
  if (user.userRoles.length === 0 && !user.isSuperAdmin) {
    throw AppError.forbidden("auth", "User has no roles assigned. Contact your administrator.");
  }
  const activeRole = user.isSuperAdmin
    ? { id: "super-admin", name: "SUPER_ADMIN", rolePermissions: [] }
    : user.userRoles[0].role;

  const { token: refreshToken, hash } = generateRefreshToken();
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      deviceId,
      refreshTokenHash: hash,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
      activeRoleId: activeRole.id,
      activeWarehouseId: user.employee?.warehouseId ?? warehouseIds[0] ?? null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    userId: user.id,
    companyId: user.companyId,
    isSuperAdmin: user.isSuperAdmin,
    activeRoleId: activeRole.id,
    activeRoleName: activeRole.name,
    activeWarehouseId: session.activeWarehouseId,
    permissions: user.isSuperAdmin ? ALL_PERMISSIONS : permissionsForRole(activeRole as any),
    sessionId: session.id,
  });

  return {
    accessToken,
    refreshToken,
    user: buildAuthenticatedUser(user, warehouseIds, activeRole as any),
  };
}

router.post(
  "/login",
  authRateLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password, deviceCode, deviceType } = req.body;

    const userRow = await prisma.user.findFirst({ where: { email } });
    if (!userRow) throw AppError.unauthorized("auth", "Invalid credentials");

    if (userRow.lockedUntil && userRow.lockedUntil > new Date()) {
      throw AppError.forbidden("auth", "Account temporarily locked due to failed login attempts");
    }

    const valid = await verifyPassword(password, userRow.passwordHash);
    if (!valid) {
      const failedCount = userRow.failedLoginCount + 1;
      await prisma.user.update({
        where: { id: userRow.id },
        data: {
          failedLoginCount: failedCount,
          lockedUntil:
            failedCount >= MAX_FAILED_LOGINS
              ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000)
              : null,
        },
      });
      throw AppError.unauthorized("auth", "Invalid credentials");
    }

    await prisma.user.update({
      where: { id: userRow.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    let deviceId: string | null = null;
    if (deviceCode) {
      const device = await prisma.device.upsert({
        where: { companyId_deviceCode: { companyId: userRow.companyId, deviceCode } },
        update: { status: "ONLINE", lastSeenAt: new Date(), ownerUserId: userRow.id },
        create: {
          companyId: userRow.companyId,
          deviceCode,
          deviceType: deviceType ?? "UNKNOWN",
          status: "ONLINE",
          lastSeenAt: new Date(),
          ownerUserId: userRow.id,
        },
      });
      if (device.status === "DISABLED") {
        throw AppError.forbidden("auth", "This device has been disabled by an administrator");
      }
      deviceId = device.id;
    }

    const { user, warehouseIds } = await loadUserContext(userRow.id);
    const result = await issueSession(user, warehouseIds, deviceId, req);
    res.json(result);
  })
);

const refreshSchema = { body: z.object({ refreshToken: z.string().min(1) }) };

router.post(
  "/refresh",
  validate(refreshSchema),
  asyncHandler(async (req, res) => {
    const hash = hashRefreshToken(req.body.refreshToken);
    const session = await prisma.session.findFirst({ where: { refreshTokenHash: hash } });

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw AppError.unauthorized("auth", "Invalid or expired refresh token");
    }

    const { user, warehouseIds } = await loadUserContext(session.userId);
    const activeRole = user.isSuperAdmin
      ? { id: "super-admin", name: "SUPER_ADMIN", rolePermissions: [] }
      : user.userRoles.find((ur) => ur.role.id === session.activeRoleId)?.role ??
        user.userRoles[0]?.role;

    if (!activeRole) throw AppError.unauthorized("auth", "No valid role for session");

    const accessToken = signAccessToken({
      userId: user.id,
      companyId: user.companyId,
      isSuperAdmin: user.isSuperAdmin,
      activeRoleId: activeRole.id,
      activeRoleName: activeRole.name,
      activeWarehouseId: session.activeWarehouseId,
      permissions: user.isSuperAdmin ? ALL_PERMISSIONS : permissionsForRole(activeRole as any),
      sessionId: session.id,
    });

    await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });

    res.json({ accessToken, user: buildAuthenticatedUser(user, warehouseIds, activeRole as any) });
  })
);

router.post(
  "/logout",
  authenticate,
  asyncHandler(async (req, res) => {
    await prisma.session.update({
      where: { id: req.auth!.sessionId },
      data: { revokedAt: new Date() },
    });
    res.json({ success: true });
  })
);

router.get(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const { user, warehouseIds } = await loadUserContext(req.auth!.userId);
    const activeRole = user.isSuperAdmin
      ? { id: "super-admin", name: "SUPER_ADMIN", rolePermissions: [] }
      : user.userRoles.find((ur) => ur.role.id === req.auth!.activeRoleId)?.role ??
        user.userRoles[0]?.role;
    if (!activeRole) throw AppError.unauthorized("auth", "No valid role for session");
    res.json(buildAuthenticatedUser(user, warehouseIds, activeRole as any));
  })
);

const switchRoleSchema = { body: z.object({ roleId: z.string().uuid() }) };

/** Controlled workspace switching. The requested roleId is validated
 * against the user's ACTUAL user_roles rows in the DB — a user can never
 * switch into a role they were not explicitly granted, regardless of what
 * the client sends. */
router.post(
  "/switch-role",
  authenticate,
  validate(switchRoleSchema),
  asyncHandler(async (req, res) => {
    const { user, warehouseIds } = await loadUserContext(req.auth!.userId);
    const grant = user.userRoles.find((ur) => ur.role.id === req.body.roleId);
    if (!grant && !user.isSuperAdmin) {
      throw AppError.forbidden("auth", "You do not hold this role");
    }
    const activeRole = user.isSuperAdmin
      ? { id: "super-admin", name: "SUPER_ADMIN", rolePermissions: [] }
      : grant!.role;

    await prisma.session.update({
      where: { id: req.auth!.sessionId },
      data: { activeRoleId: activeRole.id },
    });

    const accessToken = signAccessToken({
      userId: user.id,
      companyId: user.companyId,
      isSuperAdmin: user.isSuperAdmin,
      activeRoleId: activeRole.id,
      activeRoleName: activeRole.name,
      activeWarehouseId: req.auth!.activeWarehouseId,
      permissions: user.isSuperAdmin ? ALL_PERMISSIONS : permissionsForRole(activeRole as any),
      sessionId: req.auth!.sessionId,
    });

    res.json({ accessToken, user: buildAuthenticatedUser(user, warehouseIds, activeRole as any) });
  })
);

export default router;
