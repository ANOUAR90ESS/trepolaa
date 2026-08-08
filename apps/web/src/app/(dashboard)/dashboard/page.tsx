"use client";

import { useEffect, useState } from "react";
import { PERMISSIONS } from "@wms/shared";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { Card, CardHeader, CardTitle, CardValue } from "@/components/ui/card";

function Kpi({ title, value }: { title: string; value: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardValue>{value}</CardValue>
      </CardHeader>
    </Card>
  );
}

function EmployeeDashboard() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api.get("/api/dashboard/employee").then(setData).catch(() => setData({}));
  }, []);
  if (!data) return <p className="text-muted-foreground">Loading...</p>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <Kpi title="Tasks Pending" value={data.tasksPending ?? 0} />
      <Kpi title="Completed Today" value={data.tasksCompletedToday ?? 0} />
      <Kpi title="My Tasks Queued" value={data.myTasks?.length ?? 0} />
    </div>
  );
}

function SupervisorDashboard() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api.get("/api/dashboard/supervisor").then(setData).catch(() => setData({}));
  }, []);
  if (!data) return <p className="text-muted-foreground">Loading...</p>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi title="Team Tasks In Progress" value={data.teamTasksInProgress ?? 0} />
      <Kpi title="Failed Tasks" value={data.failedTasks?.length ?? 0} />
      <Kpi title="Open Incidents" value={data.openIncidents ?? 0} />
      <Kpi title="Active Employees" value={data.activeEmployees ?? 0} />
    </div>
  );
}

function ManagerDashboard() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api.get("/api/dashboard/manager").then(setData).catch(() => setData({}));
  }, []);
  if (!data) return <p className="text-muted-foreground">Loading...</p>;
  const statuses = data.ordersByStatus ?? {};
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi title="Low Stock Products" value={data.lowStockCount ?? 0} />
        <Kpi title="Active Employees" value={data.activeEmployees ?? 0} />
        <Kpi title="Open Incidents" value={data.openIncidents ?? 0} />
        <Kpi title="Failed Tasks" value={data.failedTasks ?? 0} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Orders by status</CardTitle>
        </CardHeader>
        <div className="flex flex-wrap gap-3 px-5 pb-5">
          {Object.entries(statuses).map(([status, count]) => (
            <div key={status} className="rounded-md border border-border px-3 py-2 text-sm">
              <span className="font-semibold">{count as number}</span> <span className="text-muted-foreground">{status}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function AdminDashboard() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api.get("/api/dashboard/admin").then(setData).catch(() => setData({}));
  }, []);
  if (!data) return <p className="text-muted-foreground">Loading...</p>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi title="Active Users" value={data.userCount ?? 0} />
      <Kpi title="Warehouses" value={data.warehouseCount ?? 0} />
      <Kpi title="Critical Logs (24h)" value={data.criticalLogsLast24h ?? 0} />
      <Kpi title="Open Incidents" value={data.openIncidents ?? 0} />
    </div>
  );
}

function CustomerDashboard() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    api.get("/api/dashboard/customer").then(setData).catch(() => setData({}));
  }, []);
  if (!data) return <p className="text-muted-foreground">Loading...</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle>My recent orders</CardTitle>
      </CardHeader>
      <div className="space-y-2 px-5 pb-5">
        {(data.orders ?? []).map((o: any) => (
          <div key={o.id} className="flex justify-between rounded-md border border-border px-3 py-2 text-sm">
            <span>{o.orderNumber}</span>
            <span className="text-muted-foreground">{o.status}</span>
          </div>
        ))}
        {(!data.orders || data.orders.length === 0) && <p className="text-sm text-muted-foreground">No orders yet.</p>}
      </div>
    </Card>
  );
}

export default function DashboardPage() {
  const { user, hasPermission } = useAuth();

  let title = "Dashboard";
  let body: React.ReactNode;

  if (hasPermission(PERMISSIONS.MANAGE_SYSTEM_CONFIG, PERMISSIONS.MANAGE_USERS)) {
    title = "System Overview";
    body = <AdminDashboard />;
  } else if (hasPermission(PERMISSIONS.VIEW_WAREHOUSE_DASHBOARD)) {
    title = "Warehouse Performance";
    body = <ManagerDashboard />;
  } else if (hasPermission(PERMISSIONS.VIEW_TEAM_TASKS)) {
    title = "My Team";
    body = <SupervisorDashboard />;
  } else if (hasPermission(PERMISSIONS.VIEW_OWN_ORDERS)) {
    title = "My Orders";
    body = <CustomerDashboard />;
  } else {
    title = "My Tasks";
    body = <EmployeeDashboard />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">Welcome back, {user?.fullName}.</p>
      </div>
      {body}
    </div>
  );
}
