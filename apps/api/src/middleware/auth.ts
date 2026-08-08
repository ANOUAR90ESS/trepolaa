import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { Permission } from "@wms/shared";
import { AppError } from "../lib/AppError";
import { env } from "../config/env";
import { asyncHandler } from "../utils/asyncHandler";

export interface AccessTokenPayload {
  userId: string;
  companyId: string;
  isSuperAdmin: boolean;
  activeRoleId: string;
  activeRoleName: string;
  activeWarehouseId: string | null;
  permissions: Permission[];
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessTokenPayload;
    }
  }
}

/**
 * Verifies the access-token JWT and attaches the decoded, server-issued
 * claims to req.auth. Every claim used for authorization downstream
 * (permissions, company, warehouse) originates here — from a token the
 * server itself signed at login/refresh time — never from a client-supplied
 * header or body field.
 */
export const authenticate = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw AppError.unauthorized("auth", "Missing bearer token");
  }
  const token = header.slice("Bearer ".length);

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    req.auth = payload;
    next();
  } catch {
    throw AppError.unauthorized("auth", "Invalid or expired token");
  }
});

/**
 * Requires the authenticated user's ACTIVE role to hold at least one of the
 * given permissions. This is the only gate that matters for authorization —
 * UI hiding a button is a convenience, this is the actual boundary.
 */
export function requirePermission(...anyOf: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      throw AppError.unauthorized("rbac");
    }
    if (req.auth.isSuperAdmin) {
      return next();
    }
    const has = anyOf.some((p) => req.auth!.permissions.includes(p));
    if (!has) {
      throw AppError.forbidden(
        "rbac",
        `Missing required permission: ${anyOf.join(" or ")}`
      );
    }
    next();
  };
}

/** Ensures the resource's warehouseId is one the caller is scoped to.
 * Super admins bypass; everyone else must have it in their JWT-derived
 * warehouse access list, checked against a value re-fetched from the DB by
 * the caller (never trust a warehouseId passed in the request body alone). */
export function assertWarehouseAccess(
  req: Request,
  warehouseId: string,
  accessibleWarehouseIds: string[]
) {
  if (req.auth?.isSuperAdmin) return;
  if (!accessibleWarehouseIds.includes(warehouseId)) {
    throw AppError.forbidden("rbac", "No access to this warehouse");
  }
}
