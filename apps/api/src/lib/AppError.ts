import { v4 as uuidv4 } from "uuid";

export type ErrorSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

/**
 * Every intentional failure in the API is thrown as an AppError so the
 * global error handler (middleware/errorHandler.ts) can turn it into a
 * structured response + SystemLog row without ever leaking a raw stack
 * trace to the client or crashing the process.
 */
export class AppError extends Error {
  readonly errorId: string;
  readonly statusCode: number;
  readonly severity: ErrorSeverity;
  readonly module: string;
  readonly details?: unknown;
  readonly isOperational = true;

  constructor(opts: {
    message: string;
    statusCode: number;
    module: string;
    severity?: ErrorSeverity;
    details?: unknown;
  }) {
    super(opts.message);
    this.name = "AppError";
    this.errorId = uuidv4();
    this.statusCode = opts.statusCode;
    this.module = opts.module;
    this.severity = opts.severity ?? "MEDIUM";
    this.details = opts.details;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(module: string, message: string, details?: unknown) {
    return new AppError({ message, statusCode: 400, module, severity: "LOW", details });
  }
  static unauthorized(module: string, message = "Authentication required") {
    return new AppError({ message, statusCode: 401, module, severity: "MEDIUM" });
  }
  static forbidden(module: string, message = "Permission denied") {
    return new AppError({ message, statusCode: 403, module, severity: "MEDIUM" });
  }
  static notFound(module: string, message = "Resource not found") {
    return new AppError({ message, statusCode: 404, module, severity: "LOW" });
  }
  static conflict(module: string, message: string, details?: unknown) {
    return new AppError({ message, statusCode: 409, module, severity: "LOW", details });
  }
  static internal(module: string, message = "Internal server error", details?: unknown) {
    return new AppError({ message, statusCode: 500, module, severity: "HIGH", details });
  }
}
