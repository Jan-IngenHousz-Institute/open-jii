import { orpc } from "@/lib/orpc";
import { createExperimentTable } from "@/test/factories";
import { createTestQueryClient, renderHook } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { ExperimentDataSource } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useHeldTableVersions } from "./useHeldTableVersions";

const RAW = createExperimentTable({
  identifier: "raw_data",
  displayName: "Measurements",
  totalRows: 10,
  latestRowAt: "2026-09-22T10:05:00.000Z",
  schemaRevision: "schema-1",
  contentRevision: "arrived-1",
  defaultSortColumn: "timestamp",
});
const MACRO = createExperimentTable({ identifier: "macro-1", tableType: "macro", totalRows: 4 });

function heldBy(source: ExperimentDataSource | undefined) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryDefaults(orpc.experiments.getExperimentTables.key(), { gcTime: Infinity });
  if (source !== undefined) {
    queryClient.setQueryData(
      orpc.experiments.getExperimentTables.queryKey({ input: { id: "exp-1" } }),
      { headers: { "x-data-source": source }, body: [RAW, MACRO] },
    );
  }
  const { result } = renderHook(() => useHeldTableVersions("exp-1"), { queryClient });
  return { versionsOf: result.current, queryClient };
}

describe("useHeldTableVersions", () => {
  it("gives the versions a store listing holds for the tables a read names", () => {
    const { versionsOf } = heldBy("store");

    expect(JSON.parse(versionsOf(["raw_data", undefined]) ?? "null")).toEqual([
      {
        identifier: "raw_data",
        totalRows: 10,
        latestRowAt: "2026-09-22T10:05:00.000Z",
        schemaRevision: "schema-1",
        contentRevision: "arrived-1",
      },
    ]);
  });

  it("reads the listing as it is asked, so a change written into it after the render goes out", () => {
    const { versionsOf, queryClient } = heldBy("store");

    queryClient.setQueryData(
      orpc.experiments.getExperimentTables.queryKey({ input: { id: "exp-1" } }),
      (listing) => listing && { ...listing, body: [{ ...RAW, totalRows: 11 }, MACRO] },
    );

    expect(JSON.parse(versionsOf(["raw_data"]) ?? "null")).toMatchObject([{ totalRows: 11 }]);
  });

  it("gives none from a listing the warehouse answered, or before any listing", () => {
    expect(heldBy("warehouse").versionsOf(["raw_data"])).toBeUndefined();
    expect(heldBy(undefined).versionsOf(["raw_data"])).toBeUndefined();
  });

  it("gives none for a table the listing does not hold", () => {
    expect(heldBy("store").versionsOf(["upload-1"])).toBeUndefined();
  });
});
