import express from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { v4 as uuidv4 } from "uuid";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { apiRateLimiter } from "./middleware/rateLimit";

import authRoutes from "./routes/auth.routes";
import userRoutes from "./routes/users.routes";
import employeeRoutes from "./routes/employees.routes";
import departmentRoutes from "./routes/departments.routes";
import teamRoutes from "./routes/teams.routes";
import warehouseRoutes from "./routes/warehouses.routes";
import productRoutes from "./routes/products.routes";
import categoryRoutes from "./routes/categories.routes";
import supplierRoutes from "./routes/suppliers.routes";
import inventoryRoutes from "./routes/inventory.routes";
import orderRoutes from "./routes/orders.routes";
import taskRoutes from "./routes/tasks.routes";
import pickingRoutes from "./routes/picking.routes";
import packingRoutes from "./routes/packing.routes";
import receivingRoutes from "./routes/receiving.routes";
import incidentRoutes from "./routes/incidents.routes";
import notificationRoutes from "./routes/notifications.routes";
import auditRoutes from "./routes/audit.routes";
import deviceRoutes from "./routes/devices.routes";
import aiRoutes from "./routes/ai.routes";
import dashboardRoutes from "./routes/dashboard.routes";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(","),
      credentials: true,
    })
  );
  app.use(express.json({ limit: "2mb" }));
  app.use((req, _res, next) => {
    req.headers["x-request-id"] = (req.headers["x-request-id"] as string) || uuidv4();
    next();
  });
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.headers["x-request-id"] as string,
    })
  );
  app.use(apiRateLimiter);

  app.get("/health", (_req, res) => {
    // Liveness only — does not touch DB/Redis so it degrades independently
    // of downstream infra (see ARCHITECTURE.md "Health checks").
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Each module is mounted independently. A bug isolated inside one router
  // (e.g. a bad regex, a throwing param handler) cannot prevent the others
  // from being registered or from continuing to serve requests, because
  // every async handler is wrapped (asyncHandler) and funnels into the one
  // shared errorHandler rather than throwing raw.
  app.use("/api/auth", authRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/employees", employeeRoutes);
  app.use("/api/departments", departmentRoutes);
  app.use("/api/teams", teamRoutes);
  app.use("/api/warehouses", warehouseRoutes);
  app.use("/api/products", productRoutes);
  app.use("/api/categories", categoryRoutes);
  app.use("/api/suppliers", supplierRoutes);
  app.use("/api/inventory", inventoryRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/tasks", taskRoutes);
  app.use("/api/picking", pickingRoutes);
  app.use("/api/packing", packingRoutes);
  app.use("/api/receiving", receivingRoutes);
  app.use("/api/incidents", incidentRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/audit", auditRoutes);
  app.use("/api/devices", deviceRoutes);
  app.use("/api/ai", aiRoutes);
  app.use("/api/dashboard", dashboardRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
