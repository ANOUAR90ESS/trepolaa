"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  address: string | null;
  timezone: string;
  isActive: boolean;
}

export default function WarehousesPage() {
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<{ data: WarehouseRow[] }>("/api/warehouses").then((res) => setWarehouses(res.data)).finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Warehouses</h1>
        <p className="text-sm text-muted-foreground">Facilities you have access to.</p>
      </div>
      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={warehouses}
          columns={[
            { header: "Code", render: (w) => <span className="font-mono text-xs">{w.code}</span> },
            { header: "Name", render: (w) => w.name },
            { header: "Address", render: (w) => w.address ?? "-" },
            { header: "Timezone", render: (w) => w.timezone },
            { header: "Status", render: (w) => <Badge>{w.isActive ? "Active" : "Inactive"}</Badge> },
          ]}
        />
      )}
    </div>
  );
}
