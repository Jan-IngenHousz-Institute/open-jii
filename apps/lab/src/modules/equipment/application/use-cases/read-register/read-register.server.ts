import { isNull } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { RegisterRow } from "../../../core/models/register-row.ts";
export async function readRegister(db: Database, now = new Date()) {
  const [assets, types, locations, people, projects, allocations, errors, daily] =
    await Promise.all([
      db.select().from(s.assets).orderBy(s.assets.assetTag),
      db.select().from(s.assetTypes),
      db.select().from(s.locations),
      db.select().from(s.people),
      db.select().from(s.projects),
      db.select().from(s.allocations),
      db.select().from(s.errors).where(isNull(s.errors.resolvedAt)),
      db.select().from(s.telemetryDaily),
    ]);
  const units: RegisterRow[] = assets.map((asset) => {
    const type = types.find((type) => type.id === asset.typeId);
    const allocation = allocations.find(
      (allocation) => allocation.assetId === asset.id && allocation.status === "active",
    );
    const holder = people.find((person) => person.id === allocation?.personId);
    const project = projects.find((project) => project.id === allocation?.projectId);
    const location = locations.find(
      (place) => place.id === (allocation?.locationId ?? asset.homeLocationId),
    );
    const parent = assets.find((unit) => unit.id === asset.parentAssetId);
    const activity =
      !type?.activityWindowHours || !asset.lastSeenAt
        ? "unknown"
        : now.getTime() - asset.lastSeenAt.getTime() <= type.activityWindowHours * 3600000
          ? "active"
          : "idle";
    const openErrors = errors.filter((error) => error.assetId === asset.id);
    const attention: string[] = [];
    if (allocation?.expectedEndAt && allocation.expectedEndAt < now) attention.push("Overdue");
    if (openErrors.some((error) => error.severity !== "info")) attention.push("Open error");
    if (asset.status === "deployed" && activity === "idle") attention.push("Deployed and idle");
    if (asset.status === "available" && activity === "active")
      attention.push("Available but reporting");
    if (
      asset.parentObservedAt &&
      (asset.observedParentSerial ?? null) !== (parent?.serialNumber ?? null)
    )
      attention.push("Kit drift");
    if (type?.key === "ambyte" && asset.attachmentsObservedAt) {
      const expected = assets
        .filter(
          (child) =>
            child.parentAssetId === asset.id &&
            types.find((type) => type.id === child.typeId)?.key === "ambit",
        )
        .map((child) => child.serialNumber)
        .sort();
      if (JSON.stringify(expected) !== JSON.stringify(asset.observedAttachedSerials))
        attention.push("Kit drift");
    }
    const upcoming = allocations
      .filter((row) => row.assetId === asset.id && row.status === "planned")
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    if (
      allocation?.expectedEndAt &&
      allocation.expectedEndAt < now &&
      upcoming.some((row) => row.startsAt <= now)
    )
      attention.push("Reservation at risk");
    return {
      ...asset,
      typeKey: type?.key ?? "",
      kitRole: type?.kitRole ?? "none",
      typeName: type?.name ?? "",
      holder: holder?.name ?? "",
      project: project?.name ?? "",
      location: location?.name ?? "",
      currentLocationId: location?.id ?? "",
      parentTag: parent?.assetTag ?? "",
      allocation: allocation ?? null,
      activity,
      attention,
      openErrors,
      upcoming,
    };
  });
  return {
    assets: units,
    types,
    locations,
    people,
    projects,
    allocations,
    daily,
  };
}
