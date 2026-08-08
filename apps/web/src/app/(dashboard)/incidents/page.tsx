"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { DataTable } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/badge";

interface IncidentRow {
  id: string;
  title: string;
  severity: string;
  status: string;
  affectedService: string | null;
  createdAt: string;
}

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<{ data: IncidentRow[] }>("/api/incidents").then((res) => setIncidents(res.data)).catch(() => setIncidents([])).finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Incidents</h1>
        <p className="text-sm text-muted-foreground">Operational issues reported across the warehouse.</p>
      </div>
      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : (
        <DataTable
          rows={incidents}
          columns={[
            { header: "Title", render: (i) => i.title },
            { header: "Service", render: (i) => i.affectedService ?? "-" },
            { header: "Severity", render: (i) => <StatusBadge status={i.severity} /> },
            { header: "Status", render: (i) => <StatusBadge status={i.status} /> },
            { header: "Reported", render: (i) => new Date(i.createdAt).toLocaleString() },
          ]}
        />
      )}
    </div>
  );
}
