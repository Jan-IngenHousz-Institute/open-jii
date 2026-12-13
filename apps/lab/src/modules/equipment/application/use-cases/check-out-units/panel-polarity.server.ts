import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import { allocations, assetTypes } from "../../../../../db/schema.ts";
import type { Asset } from "../../../core/models/unit.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { writeEvent } from "../../services/register-events.server.ts";
import { setUnitMaintenance } from "../set-unit-maintenance/set-unit-maintenance.server.ts";

export async function checkPanelPolarity(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "allocate" }>,
  run: WorkflowRun,
  selected: Asset[],
) {
  const [panelType] = await tx.select().from(assetTypes).where(eq(assetTypes.key, "solar_panel"));
  const panels = selected.filter((unit) => unit.typeId === panelType?.id);
  const checks = new Map<string, "correct" | "reversed">();
  for (const check of command.panelChecks) {
    if (checks.has(check.tag) || !panels.some((panel) => panel.assetTag === check.tag))
      throw new Error(
        "Panel checks must name each selected solar panel at most once; refresh the checkout",
      );
    checks.set(check.tag, check.polarity);
  }
  const eventIds = new Map<string, string>();
  for (const panel of panels) {
    const polarity = checks.get(panel.assetTag);
    const event = await writeEvent(
      tx,
      actor.id,
      polarity ? "panel_polarity_checked" : "panel_polarity_unchecked",
      panel.id,
      {
        polarity: polarity ?? "unchecked",
        message:
          polarity === "correct"
            ? "Connector polarity measured correct for this checkout"
            : polarity === "reversed"
              ? "Connector polarity measured reversed; left out of checkout"
              : "No connector polarity check recorded for this checkout",
        checkoutStartedAt: run.now.toISOString(),
        checkoutTags: command.tags,
      },
    );
    eventIds.set(panel.id, event.id);
    if (polarity === "reversed") {
      await setUnitMaintenance(
        tx,
        actor,
        {
          action: "maintenance",
          tag: panel.assetTag,
          mode: "in",
          reason: "Solar panel connector polarity is reversed",
        },
        { affected: [], now: run.now },
      );
      run.warnings ??= [];
      run.warnings.push(
        `${panel.assetTag}: reversed connector polarity; moved to maintenance and left out of checkout.`,
      );
      const planned = await tx
        .select({ id: allocations.id })
        .from(allocations)
        .where(and(eq(allocations.assetId, panel.id), eq(allocations.status, "planned")))
        .limit(1);
      if (planned.length)
        run.warnings.push(
          `${panel.assetTag}: its reservation is still planned; cancel or reassign it before another checkout.`,
        );
    } else if (!polarity) {
      run.warnings ??= [];
      run.warnings.push(
        `${panel.assetTag}: no connector polarity check recorded for this checkout.`,
      );
    }
  }
  return {
    units: selected.filter((unit) => checks.get(unit.assetTag) !== "reversed"),
    eventIds,
  };
}
