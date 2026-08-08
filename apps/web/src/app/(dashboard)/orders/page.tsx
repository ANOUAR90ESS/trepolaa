"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/badge";

interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  priority: number;
  createdAt: string;
  warehouse: { name: string };
  items: { id: string; quantity: number }[];
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<{ data: OrderRow[] }>("/api/orders").then((res) => setOrders(res.data)).finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Orders</h1>
        <p className="text-sm text-muted-foreground">Order lifecycle from creation to delivery.</p>
      </div>
      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={orders}
          columns={[
            { header: "Order #", render: (o) => <span className="font-mono text-xs">{o.orderNumber}</span> },
            { header: "Warehouse", render: (o) => o.warehouse?.name ?? "-" },
            { header: "Items", render: (o) => o.items?.length ?? 0 },
            { header: "Priority", render: (o) => o.priority },
            { header: "Status", render: (o) => <StatusBadge status={o.status} /> },
            { header: "Created", render: (o) => new Date(o.createdAt).toLocaleString() },
          ]}
        />
      )}
    </div>
  );
}
