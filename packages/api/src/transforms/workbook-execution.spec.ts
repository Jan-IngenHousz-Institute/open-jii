import { describe, expect, it } from "vitest";

import type {
  BranchCell,
  OutputCell,
  WorkbookCell,
} from "../domains/workbook/workbook-cells.schema.ts";
import {
  findPrecedingOutput,
  insertOutputAfterCell,
  nextRunnableCellIndex,
  toOutputData,
} from "./workbook-execution.ts";

const branch: BranchCell = {
  id: "repeat",
  type: "branch",
  isCollapsed: false,
  evaluatedPathId: "again",
  paths: [{ id: "again", label: "Again", conditions: [], color: "", gotoCellId: "notes" }],
};
const output: OutputCell = { type: "output", id: "result", producedBy: "read", isCollapsed: false };
const cells: WorkbookCell[] = [
  { type: "markdown", id: "notes", content: "", isCollapsed: false },
  {
    type: "command",
    id: "read",
    payload: { format: "string", content: "hello" },
    isCollapsed: false,
  },
  output,
  branch,
];

describe("workbook execution", () => {
  it("skips notes and outputs after jumps and on fallthrough", () => {
    expect(nextRunnableCellIndex(cells, 2)).toBe(3);
    expect(nextRunnableCellIndex(cells, 4, branch.id)).toBe(1);
    expect(nextRunnableCellIndex(cells, 4, "unknown")).toBe(4);
  });

  it("replaces a previous result and ignores outputs without data", () => {
    expect(findPrecedingOutput(cells, 3)).toBeNull();
    const result = { ...output, data: toOutputData("ok") };
    const updated = insertOutputAfterCell(cells, "read", result);
    expect(updated).toHaveLength(cells.length);
    expect(findPrecedingOutput(updated, 3)?.data).toEqual({ response: "ok" });
    expect(findPrecedingOutput(cells, 3)).toBeNull();
  });

  it("keeps structured responses and finds device results without primary data", () => {
    const data = { value: 1 };
    expect(toOutputData(data)).toEqual(data);
    const result = { ...output, deviceResults: [{ deviceId: "one", data }] };
    expect(findPrecedingOutput([result], 1)).toEqual(result);
  });
});
