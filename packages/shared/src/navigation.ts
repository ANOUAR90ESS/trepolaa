import { Permission, PERMISSIONS } from "./permissions";

/** Declarative sidebar model: the web app renders exactly the entries whose
 * `permission` the logged-in user holds. Adding a module = adding a row
 * here, never an `if (role === ...)` branch. */
export interface NavItem {
  key: string;
  label: string;
  href: string;
  /** User needs at least one of these permissions to see the item. */
  anyOf: Permission[];
  /** False = the API for this module exists but the web app doesn't yet
   * have a page for it (tracked in docs/DECISIONS.md). Kept in the catalog
   * so the intended full nav is documented in one place, but filtered out
   * of the rendered sidebar so no role is ever shown a dead link. */
  implemented?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", href: "/dashboard", anyOf: [] }, // always visible once authenticated
  { key: "my-tasks", label: "My Tasks", href: "/my-tasks", anyOf: [PERMISSIONS.VIEW_OWN_TASKS] },
  { key: "orders", label: "Orders", href: "/orders", anyOf: [PERMISSIONS.VIEW_ORDERS] },
  { key: "my-orders", label: "My Orders", href: "/my-orders", anyOf: [PERMISSIONS.VIEW_OWN_ORDERS], implemented: false },
  { key: "inventory", label: "Inventory", href: "/inventory", anyOf: [PERMISSIONS.VIEW_INVENTORY] },
  { key: "products", label: "Products", href: "/products", anyOf: [PERMISSIONS.VIEW_PRODUCTS] },
  { key: "picking", label: "Picking", href: "/picking", anyOf: [PERMISSIONS.PICK_ORDER], implemented: false },
  { key: "packing", label: "Packing", href: "/packing", anyOf: [PERMISSIONS.PACK_ORDER], implemented: false },
  { key: "receiving", label: "Receiving", href: "/receiving", anyOf: [PERMISSIONS.RECEIVE_PO], implemented: false },
  { key: "employees", label: "Employees", href: "/employees", anyOf: [PERMISSIONS.VIEW_EMPLOYEES] },
  { key: "team", label: "My Team", href: "/team", anyOf: [PERMISSIONS.VIEW_TEAM_TASKS], implemented: false },
  { key: "warehouses", label: "Warehouses", href: "/warehouses", anyOf: [PERMISSIONS.MANAGE_WAREHOUSES] },
  // REPORT_INCIDENT alone (e.g. a Picker) does not grant access to this
  // list view — reporting happens inline from the picking/packing/receiving
  // workflow ("Report Problem"), not from a standalone incidents list, so
  // the nav item itself requires VIEW_INCIDENTS/MANAGE_INCIDENTS to avoid
  // showing a link that would just 403.
  { key: "incidents", label: "Incidents", href: "/incidents", anyOf: [PERMISSIONS.VIEW_INCIDENTS, PERMISSIONS.MANAGE_INCIDENTS] },
  { key: "ai-assistant", label: "AI Assistant", href: "/ai-assistant", anyOf: [PERMISSIONS.USE_AI_ASSISTANT], implemented: false },
  { key: "reports", label: "Reports", href: "/reports", anyOf: [PERMISSIONS.VIEW_REPORTS], implemented: false },
  { key: "audit-logs", label: "Audit Logs", href: "/audit-logs", anyOf: [PERMISSIONS.VIEW_AUDIT_LOGS], implemented: false },
  { key: "monitoring", label: "System Monitoring", href: "/monitoring", anyOf: [PERMISSIONS.VIEW_SYSTEM_MONITORING], implemented: false },
  { key: "users", label: "Users & Roles", href: "/users", anyOf: [PERMISSIONS.MANAGE_USERS, PERMISSIONS.MANAGE_ROLES], implemented: false },
  { key: "companies", label: "Companies", href: "/companies", anyOf: [PERMISSIONS.MANAGE_COMPANIES], implemented: false },
  { key: "settings", label: "Settings", href: "/settings", anyOf: [PERMISSIONS.MANAGE_SYSTEM_CONFIG], implemented: false },
];

export function visibleNavItems(userPermissions: Permission[]): NavItem[] {
  const set = new Set(userPermissions);
  return NAV_ITEMS.filter(
    (item) =>
      item.implemented !== false &&
      (item.anyOf.length === 0 || item.anyOf.some((p) => set.has(p)))
  );
}
