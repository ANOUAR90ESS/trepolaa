"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

interface EmployeeRow {
  id: string;
  fullName: string;
  employeeCode: string;
  department?: { name: string } | null;
  team?: { name: string } | null;
  warehouse?: { name: string } | null;
  isActive: boolean;
  user: { email: string; isActive: boolean };
}

export default function EmployeesPage() {
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ data: EmployeeRow[] }>("/api/employees")
      .then((res) => setEmployees(res.data))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Employees</h1>
        <p className="text-sm text-muted-foreground">Warehouse staff across departments and teams.</p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={employees}
          columns={[
            { header: "Employee", render: (e) => <div><div className="font-medium">{e.fullName}</div><div className="text-xs text-muted-foreground">{e.employeeCode}</div></div> },
            { header: "Email", render: (e) => e.user.email },
            { header: "Department", render: (e) => e.department?.name ?? "-" },
            { header: "Team", render: (e) => e.team?.name ?? "-" },
            { header: "Warehouse", render: (e) => e.warehouse?.name ?? "-" },
            { header: "Status", render: (e) => <Badge>{e.isActive ? "Active" : "Inactive"}</Badge> },
          ]}
        />
      )}
    </div>
  );
}
