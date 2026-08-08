import { Server as HttpServer } from "http";
import { Server as SocketServer } from "socket.io";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import type { AccessTokenPayload } from "../middleware/auth";

let io: SocketServer | undefined;

/** Realtime layer: task/order status changes are pushed to every socket in
 * the relevant company/warehouse room so Supervisor/Manager dashboards
 * update live (Section 21). Falls back gracefully — REST + polling keeps
 * working even if a socket never connects. */
export function initSockets(server: HttpServer) {
  io = new SocketServer(server, {
    cors: { origin: env.CORS_ORIGIN.split(","), credentials: true },
  });

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error("Missing auth token"));
      const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
      (socket.data as any).auth = payload;
      next();
    } catch {
      next(new Error("Invalid auth token"));
    }
  });

  io.on("connection", (socket) => {
    const auth = (socket.data as any).auth as AccessTokenPayload;
    socket.join(`company:${auth.companyId}`);
    if (auth.activeWarehouseId) socket.join(`warehouse:${auth.activeWarehouseId}`);
    socket.join(`user:${auth.userId}`);

    socket.on("disconnect", () => {
      logger.debug({ userId: auth.userId }, "socket disconnected");
    });
  });

  return io;
}

export function emitToWarehouse(warehouseId: string, event: string, payload: unknown) {
  io?.to(`warehouse:${warehouseId}`).emit(event, payload);
}

export function emitToCompany(companyId: string, event: string, payload: unknown) {
  io?.to(`company:${companyId}`).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  io?.to(`user:${userId}`).emit(event, payload);
}
