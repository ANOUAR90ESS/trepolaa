"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { Input } from "@/components/ui/input";

interface ProductRow {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  category?: { name: string } | null;
  supplier?: { name: string } | null;
  minStock: number;
}

export default function ProductsPage() {
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      api
        .get<{ data: ProductRow[] }>(`/api/products?search=${encodeURIComponent(search)}`)
        .then((res) => setProducts(res.data))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Products</h1>
          <p className="text-sm text-muted-foreground">Catalog of SKUs, barcodes and suppliers.</p>
        </div>
        <Input placeholder="Search by name or SKU..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
      </div>
      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={products}
          columns={[
            { header: "SKU", render: (p) => <span className="font-mono text-xs">{p.sku}</span> },
            { header: "Name", render: (p) => p.name },
            { header: "Barcode", render: (p) => p.barcode ?? "-" },
            { header: "Category", render: (p) => p.category?.name ?? "-" },
            { header: "Supplier", render: (p) => p.supplier?.name ?? "-" },
            { header: "Min Stock", render: (p) => p.minStock },
          ]}
        />
      )}
    </div>
  );
}
