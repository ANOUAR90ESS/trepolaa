import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { Permission } from "@wms/shared";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../lib/AppError";
import type { AccessTokenPayload } from "../middleware/auth";

const BCRYPT_ROUNDS = 12;

export async function hashPassword(password: string) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

/** Loads everything the auth flow diagram in the spec requires:
 * user -> company -> employee -> warehouse -> roles -> permissions.
 * This is the ONLY place permissions are computed; both login and
 * role-switch call it, so a stale/forged claim can never survive a
 * token refresh. */
export async function loadUserContext(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      company: true,
      employee: { include: { department: true, team: true, warehouse: true } },
      customer: true,
      userRoles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
      warehouseAccess: true,
    },
  });

  if (!user || !user.isActive) {
    throw AppError.unauthorized("auth", "User not found or inactive");
  }

  const warehouseIds = new Set<string>();
  if (user.employee?.warehouseId) warehouseIds.add(user.employee.warehouseId);
  user.warehouseAccess.forEach((a) => warehouseIds.add(a.warehouseId));

  return { user, warehouseIds: Array.from(warehouseIds) };
}

export function permissionsForRole(role: { rolePermissions: { permission: { code: string } }[] }): Permission[] {
  return role.rolePermissions.map((rp) => rp.permission.code as Permission);
}

export function signAccessToken(payload: AccessTokenPayload) {
  const options: jwt.SignOptions = { expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions["expiresIn"] };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, options);
}

export function generateRefreshToken() {
  const token = crypto.randomBytes(48).toString("hex");
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  return { token, hash };
}

export function hashRefreshToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
