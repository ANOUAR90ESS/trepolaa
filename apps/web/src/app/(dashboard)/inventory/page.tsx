"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

interface InventoryRow {
  id: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityDamaged: number;
  product: { sku: string; name: string; minStock: number };
  location: { code: string; barcode: string };
  warehouse: { name: string };
}

export default function InventoryPage() {
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [lowStock, setLowStock] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get<{ data: InventoryRow[] }>("/api/inventory"),
      api.get<{ data: any[] }>("/api/inventory/low-stock"),
    ])
      .then(([inv, low]) => {
        setInventory(inv.data);
        setLowStock(low.data);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <p className="text-sm text-muted-foreground">On-hand stock by product and location.</p>
      </div>

      {lowStock.length > 0 && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
          <p className="text-sm font-medium text-destructive">⚠ {lowStock.length} product(s) at or below minimum stock</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {lowStock.slice(0, 8).map((p) => (
              <Badge key={p.product.id}>{p.product.sku}: {p.totalOnHand}/{p.product.minStock}</Badge>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={inventory}
          columns={[
            { header: "Product", render: (i) => <div><div className="font-medium">{i.product.name}</div><div className="text-xs text-muted-foreground font-mono">{i.product.sku}</div></div> },
            { header: "Location", render: (i) => <span className="font-mono text-xs">{i.location.code}</span> },
            { header: "Warehouse", render: (i) => i.warehouse.name },
            { header: "On Hand", render: (i) => i.quantityOnHand },
            { header: "Reserved", render: (i) => i.quantityReserved },
            { header: "Damaged", render: (i) => i.quantityDamaged },
          ]}
        />
      )}
    </div>
  );
}
