import { Permission } from "./permissions";

/** Shape of the identity payload the API returns after login and on /auth/me.
 * This is exactly what "Load user -> company -> warehouse -> role ->
 * permissions -> shift -> tasks -> device" resolves to for the frontend. */
export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string;
  companyId: string;
  companyName: string;
  employeeId: string | null;
  departmentId: string | null;
  departmentName: string | null;
  teamId: string | null;
  teamName: string | null;
  warehouseIds: string[];
  activeWarehouseId: string | null;
  roles: { id: string; name: string }[];
  activeRoleId: string;
  activeRoleName: string;
  permissions: Permission[];
  shiftId: string | null;
}

export interface ApiErrorBody {
  error: {
    errorId: string;
    message: string;
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    module: string;
    requestId: string;
    timestamp: string;
    details?: unknown;
  };
}

export interface Paginated<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
