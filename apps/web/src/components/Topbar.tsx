"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";

export function Topbar() {
  const { user, logout, switchRole } = useAuth();
  const [switching, setSwitching] = useState(false);
  if (!user) return null;

  return (
    <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4">
      <div className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{user.companyName}</span>
        {user.activeWarehouseId && <span> · Warehouse scoped</span>}
      </div>
      <div className="flex items-center gap-3">
        {user.roles.length > 1 && (
          <select
            className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            value={user.activeRoleId}
            disabled={switching}
            onChange={async (e) => {
              setSwitching(true);
              try {
                await switchRole(e.target.value);
              } finally {
                setSwitching(false);
              }
            }}
          >
            {user.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        )}
        <div className="text-right text-sm">
          <div className="font-medium">{user.fullName}</div>
          <div className="text-xs text-muted-foreground">{user.activeRoleName.replace(/_/g, " ")}</div>
        </div>
        <Button variant="outline" size="sm" onClick={() => logout()}>
          Sign out
        </Button>
      </div>
    </header>
  );
}
