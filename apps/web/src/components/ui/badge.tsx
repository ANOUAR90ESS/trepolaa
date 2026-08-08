import { HTMLAttributes } from "react";
import clsx from "clsx";

const STATUS_COLORS: Record<string, string> = {
  LOW: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  MEDIUM: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  HIGH: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
  CRITICAL: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  PENDING: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300",
  ASSIGNED: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  IN_PROGRESS: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  COMPLETED: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  FAILED: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  CANCELLED: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300",
  BLOCKED: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
  OPEN: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  RESOLVED: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        STATUS_COLORS[status] ?? "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300",
        className
      )}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function Badge({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={clsx("inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium", className)} {...props} />;
}
