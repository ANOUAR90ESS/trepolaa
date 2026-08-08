import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import { WarehouseSnapshot } from "./context.service";

export interface AssistantAnswer {
  summary: string;
  rootCause: string | null;
  affectedAreas: string[];
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}

/**
 * Deterministic, explainable fallback used whenever no LLM provider key is
 * configured (env.AI_PROVIDER_API_KEY unset — true in most eval/dev
 * environments). It never invents facts: every sentence traces back to a
 * field in `snapshot`. This keeps the AI Assistant/AI Error Detection
 * features fully functional out of the box, per Section 32 "choose the
 * most professional, extensible option and document the decision instead
 * of blocking the build" — see docs/DECISIONS.md.
 */
function ruleBasedAnalysis(question: string | null, snapshot: WarehouseSnapshot): AssistantAnswer {
  const affectedAreas: string[] = [];
  const notes: string[] = [];
  let severity: AssistantAnswer["severity"] = "LOW";

  const backlog = (snapshot.ordersByStatus["PICKING"] ?? 0) + (snapshot.ordersByStatus["PACKING"] ?? 0);
  if (backlog > 0) {
    affectedAreas.push("Picking/Packing");
    notes.push(`${backlog} orders are currently in PICKING or PACKING.`);
  }
  if (snapshot.failedTaskCount > 0) {
    affectedAreas.push("Task execution");
    notes.push(`${snapshot.failedTaskCount} tasks are in a FAILED state and need supervisor attention.`);
    severity = snapshot.failedTaskCount > 10 ? "HIGH" : "MEDIUM";
  }
  if (snapshot.openIncidents.length > 0) {
    affectedAreas.push("Incidents");
    const critical = snapshot.openIncidents.filter((i) => i.severity === "CRITICAL").length;
    notes.push(`${snapshot.openIncidents.length} open incidents (${critical} critical).`);
    if (critical > 0) severity = "CRITICAL";
  }
  if (snapshot.lowStockCount > 0) {
    affectedAreas.push("Inventory");
    notes.push(`${snapshot.lowStockCount} products are at or below their minimum stock threshold.`);
    if (severity === "LOW") severity = "MEDIUM";
  }

  const summary =
    notes.length > 0
      ? `${question ? `Regarding "${question}": ` : ""}${notes.join(" ")}`
      : "No significant issues detected in the current snapshot. Operations look nominal.";

  const rootCause =
    backlog > 0 && snapshot.activeEmployees > 0 && backlog > snapshot.activeEmployees * 5
      ? `Order volume in Picking/Packing (${backlog}) is high relative to active staff (${snapshot.activeEmployees}), suggesting a staffing/throughput bottleneck rather than a single failure.`
      : null;

  return { summary, rootCause, affectedAreas, severity };
}

/**
 * If a real LLM provider key is configured, this is the single seam where
 * it would be wired in — it still only ever receives the pre-aggregated
 * `snapshot`, never raw DB access, preserving the isolation guarantee
 * regardless of which path executes.
 */
export async function analyzeWarehouseState(
  question: string | null,
  snapshot: WarehouseSnapshot
): Promise<AssistantAnswer> {
  if (!env.AI_PROVIDER_API_KEY) {
    return ruleBasedAnalysis(question, snapshot);
  }

  try {
    // Placeholder seam for a real provider call (e.g. the Claude API).
    // Left unimplemented intentionally: wiring a live external call
    // requires a provisioned key + response-shape contract that should be
    // decided with the team rather than guessed. Falls back safely.
    logger.warn("AI_PROVIDER_API_KEY is set but no provider integration is wired up yet; using rule-based analysis");
    return ruleBasedAnalysis(question, snapshot);
  } catch (err) {
    logger.error({ err }, "AI provider call failed; falling back to rule-based analysis");
    return ruleBasedAnalysis(question, snapshot);
  }
}
