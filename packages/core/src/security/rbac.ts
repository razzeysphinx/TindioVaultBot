import type { AdminRole } from "@tindiovault/db";

export type AdminPermission =
  | "dashboard:read"
  | "analytics:read"
  | "reports:read"
  | "catalog:read"
  | "catalog:write"
  | "resale_auth:toggle"
  | "pricing:write"
  | "inventory:write"
  | "customers:read"
  | "customers:moderate"
  | "orders:read"
  | "orders:reconcile"
  | "delivery:inspect"
  | "transactions:read"
  | "supplier:read"
  | "supplier:sync"
  | "refunds:read"
  | "refunds:process"
  | "support:read"
  | "support:write"
  | "audit:read"
  | "settings:write"
  | "admin_users:manage";

const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<AdminPermission>> = {
  SUPER_ADMIN: new Set<AdminPermission>([
    "dashboard:read",
    "analytics:read",
    "reports:read",
    "catalog:read",
    "catalog:write",
    "resale_auth:toggle",
    "pricing:write",
    "inventory:write",
    "customers:read",
    "customers:moderate",
    "orders:read",
    "orders:reconcile",
    "delivery:inspect",
    "transactions:read",
    "supplier:read",
    "supplier:sync",
    "refunds:read",
    "refunds:process",
    "support:read",
    "support:write",
    "audit:read",
    "settings:write",
    "admin_users:manage"
  ]),
  OPS_MANAGER: new Set<AdminPermission>([
    "dashboard:read",
    "analytics:read",
    "reports:read",
    "catalog:read",
    "catalog:write",
    "resale_auth:toggle",
    "pricing:write",
    "inventory:write",
    "customers:read",
    "orders:read",
    "orders:reconcile",
    "transactions:read",
    "supplier:read",
    "supplier:sync",
    "refunds:read",
    "refunds:process",
    "support:read",
    "support:write",
    "audit:read"
  ]),
  SUPPORT_AGENT: new Set<AdminPermission>([
    "dashboard:read",
    "catalog:read",
    "customers:read",
    "orders:read",
    "transactions:read",
    "refunds:read",
    "support:read",
    "support:write"
  ]),
  ANALYST: new Set<AdminPermission>([
    "dashboard:read",
    "analytics:read",
    "reports:read",
    "catalog:read",
    "customers:read",
    "orders:read",
    "transactions:read",
    "supplier:read",
    "refunds:read",
    "audit:read"
  ])
};

export function hasPermission(role: AdminRole, permission: AdminPermission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function getRolePermissions(role: AdminRole): AdminPermission[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(permission: AdminPermission, role: AdminRole) {
    super(`Role ${role} lacks required permission: ${permission}`);
  }
}

export function assertPermission(role: AdminRole, permission: AdminPermission): void {
  if (!hasPermission(role, permission)) {
    throw new ForbiddenError(permission, role);
  }
}
