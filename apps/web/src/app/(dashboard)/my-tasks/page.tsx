"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface TaskRow {
  id: string;
  type: string;
  status: string;
  priority: number;
  pickDetail?: { quantityRequested: number; quantityPicked: number } | null;
  packDetail?: { packageType: string | null } | null;
  receivingDetail?: { quantityExpected: number | null; quantityReceived: number } | null;
}

/** Deliberately large touch targets, minimal typing, one primary action per
 * card — the PDA/scanner-first interface required for warehouse operators
 * (Section 1/20). */
export default function MyTasksPage() {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  function load() {
    setLoading(true);
    api.get<{ data: TaskRow[] }>("/api/tasks/my").then((res) => setTasks(res.data)).finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function act(taskId: string, action: "start" | "complete") {
    setBusyId(taskId);
    try {
      await api.post(`/api/tasks/${taskId}/${action}`);
      load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">My Tasks</h1>
        <p className="text-sm text-muted-foreground">Your assigned picking, packing, receiving and inventory work.</p>
      </div>

      {loading ? (
        <p className="text-muted-foreground">Loading...</p>
      ) : tasks.length === 0 ? (
        <p className="text-muted-foreground">No tasks assigned right now.</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tasks.map((t) => (
            <Card key={t.id}>
              <CardContent className="space-y-3 pt-6">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-semibold">{t.type}</span>
                  <StatusBadge status={t.status} />
                </div>
                {t.pickDetail && (
                  <p className="text-sm text-muted-foreground">
                    Pick {t.pickDetail.quantityPicked}/{t.pickDetail.quantityRequested}
                  </p>
                )}
                {t.receivingDetail && (
                  <p className="text-sm text-muted-foreground">
                    Received {t.receivingDetail.quantityReceived}/{t.receivingDetail.quantityExpected ?? "?"}
                  </p>
                )}
                <div className="flex gap-2 pt-2">
                  {t.status === "ASSIGNED" && (
                    <Button className="pda-button flex-1" disabled={busyId === t.id} onClick={() => act(t.id, "start")}>
                      Start Task
                    </Button>
                  )}
                  {t.status === "IN_PROGRESS" && (
                    <Button className="pda-button flex-1" disabled={busyId === t.id} onClick={() => act(t.id, "complete")}>
                      Complete Task
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
