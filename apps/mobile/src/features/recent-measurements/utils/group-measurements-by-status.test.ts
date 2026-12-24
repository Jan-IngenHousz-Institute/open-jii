import { describe, expect, it } from "vitest";
import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";
import { groupMeasurementsByStatus } from "~/features/recent-measurements/utils/group-measurements-by-status";

function item(
  id: string,
  status: MeasurementItem["status"],
  timestamp = "2026-01-01T10:00:00Z",
): MeasurementItem {
  return {
    id,
    key: id,
    status,
    experimentName: "E",
    protocolName: "P",
    timestamp,
    questions: [],
    hasComment: false,
    dayKey: "2026-01-01",
    workbookRunId: "",
    failureReason: null,
  };
}

describe("groupMeasurementsByStatus", () => {
  it("puts failed first, then waiting, then uploaded", () => {
    const groups = groupMeasurementsByStatus([
      item("s", "successful"),
      item("p", "pending"),
      item("f", "failed"),
    ]);

    expect(groups.map((g) => g.status)).toEqual(["failed", "pending", "successful"]);
  });

  it("has no failed group when nothing failed", () => {
    const groups = groupMeasurementsByStatus([item("p", "pending")]);

    expect(groups.map((g) => g.status)).toEqual(["pending"]);
  });

  it("sorts a reading that was just uploaded in among the uploaded ones", () => {
    const groups = groupMeasurementsByStatus([
      item("just-uploaded", "successful", "2026-01-02T10:00:00Z"),
      item("newest", "successful", "2026-01-03T10:00:00Z"),
      item("oldest", "successful", "2026-01-01T10:00:00Z"),
    ]);

    expect(groups[0].items.map((i) => i.id)).toEqual(["newest", "just-uploaded", "oldest"]);
  });
});
