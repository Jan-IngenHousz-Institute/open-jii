import { describe, it, expect } from "vitest";

import { zErrorResponse } from "../../shared/errors.ts";
import { zExperimentData, zExperimentDataColumn } from "./data/experiment-data.schema.ts";
import {
  // Enums / small schemas
  zExperimentStatus,
  zExperimentVisibility,
  // Experiment core
  zExperiment,
  zExperimentList,
  zExperimentAccess,
  // Data
  // ExperimentFlow
  zExperimentFlowNodeType,
  zExperimentQuestionKind,
  zExperimentQuestionContent,
  zExperimentInstructionContent,
  zExperimentMeasurementContent,
  zExperimentAnalysisContent,
  zExperimentFlowNode,
  zExperimentFlowEdge,
  zExperimentFlowGraph,
  zExperimentFlowGraphInput,
  // Creation / update & filters
  zCreateExperimentBody,
  zUpdateExperimentBody,
  zExperimentFilterQuery,
  // Path params / responses
  zExperimentIdPathParam,
  zCreateExperimentResponse,
} from "./experiment.schema.ts";

const uuidA = "11111111-1111-1111-1111-111111111111";
const uuidB = "22222222-2222-2222-2222-222222222222";
const uuidC = "33333333-3333-3333-3333-333333333333";
const isoTime = "2024-01-15T10:00:00Z";
const isoTime2 = "2024-01-15T11:00:00Z";

describe("Experiment Schema", () => {
  describe("Enums", () => {
    it("zExperimentStatus accepts valid values", () => {
      const all = ["active", "stale", "archived", "published"] as const;
      for (const v of all) expect(zExperimentStatus.parse(v)).toBe(v);
    });

    it("zExperimentVisibility accepts valid values and rejects invalid", () => {
      expect(zExperimentVisibility.parse("private")).toBe("private");
      expect(zExperimentVisibility.parse("public")).toBe("public");
      expect(() => zExperimentVisibility.parse("friends-only")).toThrow();
    });
  });

  describe("Experiment Data", () => {
    it("zExperimentDataColumn valid", () => {
      const col = { name: "x", type_name: "text", type_text: "VARCHAR" };
      expect(zExperimentDataColumn.parse(col)).toEqual(col);
    });

    it("zExperimentData valid with nullable row values", () => {
      const data = {
        columns: [
          { name: "a", type_name: "text", type_text: "VARCHAR" },
          { name: "b", type_name: "text", type_text: "VARCHAR" },
        ],
        rows: [
          { a: "1", b: null },
          { a: "2", b: "ok" },
        ],
        totalRows: 2,
        truncated: false,
      };
      expect(zExperimentData.parse(data)).toEqual(data);
    });
  });

  describe("Experiment core models", () => {
    const baseExperiment = {
      id: uuidA,
      name: "Exp 1",
      organizationId: null,
      description: "desc",
      status: "active",
      visibility: "private",
      embargoUntil: isoTime,
      anonymizeContributors: false,
      workbookId: null,
      workbookVersionId: null,
      createdBy: uuidB,
      createdAt: isoTime,
      updatedAt: isoTime2,
    };

    it("zExperiment valid without data", () => {
      expect(zExperiment.parse(baseExperiment)).toEqual(baseExperiment);
    });

    it("zExperiment valid with data", () => {
      const withData = {
        ...baseExperiment,
        data: {
          columns: [{ name: "x", type_name: "text", type_text: "VARCHAR" }],
          rows: [{ x: "42" }],
          totalRows: 1,
          truncated: false,
        },
      };
      expect(zExperiment.parse(withData)).toEqual(withData);
    });

    it("zExperiment rejects bad datetime", () => {
      const bad = { ...baseExperiment, createdAt: "not-date" };
      expect(() => zExperiment.parse(bad)).toThrow();
    });

    it("zExperimentList valid array", () => {
      const list = [
        { ...baseExperiment, membershipStatus: "none" },
        { ...baseExperiment, id: uuidC, name: "Exp 2", membershipStatus: "member" },
      ];
      expect(zExperimentList.parse(list)).toEqual(list);
    });

    it("zExperimentList rejects a row without membershipStatus", () => {
      // Required, not optional: a row that dropped the field would render as `none`
      // and tell a member they are not one.
      expect(() => zExperimentList.parse([baseExperiment])).toThrow();
    });

    it("zExperimentList rejects an unknown membershipStatus", () => {
      expect(() =>
        zExperimentList.parse([{ ...baseExperiment, membershipStatus: "pending" }]),
      ).toThrow();
    });

    it("zExperiment does not carry membershipStatus", () => {
      // Deliberate: create/update/transfer build this DTO with no caller in hand.
      const withStatus = { ...baseExperiment, membershipStatus: "member" };
      expect(zExperiment.parse(withStatus)).toEqual(baseExperiment);
    });

    it("zErrorResponse valid", () => {
      expect(zErrorResponse.parse({ message: "Nope" })).toEqual({ message: "Nope" });
    });
  });

  describe("Access", () => {
    it("zExperimentAccess valid", () => {
      const exp = {
        id: uuidA,
        name: "E1",
        organizationId: null,
        description: null,
        status: "active",
        visibility: "public",
        embargoUntil: isoTime,
        anonymizeContributors: false,
        workbookId: null,
        workbookVersionId: null,
        createdBy: uuidB,
        createdAt: isoTime,
        updatedAt: isoTime2,
      };
      const access = {
        experiment: exp,
        hasAccess: true,
        isAdmin: false,
        capabilities: {
          canContribute: false,
          canUpdate: false,
          canManage: false,
          canShare: false,
          canLeave: false,
          canTransfer: false,
        },
        membershipStatus: "none",
      };
      expect(zExperimentAccess.parse(access)).toEqual(access);
    });

    it("zExperimentAccess rejects a payload without membershipStatus", () => {
      const { membershipStatus: _dropped, ...withoutStatus } = {
        experiment: {
          id: uuidA,
          name: "E1",
          organizationId: null,
          description: null,
          status: "active",
          visibility: "public",
          embargoUntil: isoTime,
          anonymizeContributors: false,
          workbookId: null,
          workbookVersionId: null,
          createdBy: uuidB,
          createdAt: isoTime,
          updatedAt: isoTime2,
        },
        hasAccess: true,
        isAdmin: false,
        capabilities: {
          canContribute: false,
          canUpdate: false,
          canManage: false,
          canShare: false,
          canLeave: false,
          canTransfer: false,
        },
        membershipStatus: "none",
      };

      expect(() => zExperimentAccess.parse(withoutStatus)).toThrow();
    });
  });

  describe("ExperimentFlow graph & nodes", () => {
    it("zExperimentFlowNodeType and zExperimentQuestionKind enums", () => {
      expect(zExperimentFlowNodeType.parse("question")).toBe("question");
      expect(zExperimentFlowNodeType.parse("analysis")).toBe("analysis");
      expect(zExperimentQuestionKind.parse("open_ended")).toBe("open_ended");
      expect(() => zExperimentFlowNodeType.parse("calc")).toThrow();
    });

    it("Question content (.strict) rejects extra keys", () => {
      const good = { kind: "yes_no", text: "OK?", required: false };
      expect(zExperimentQuestionContent.parse(good)).toEqual(good);

      const bad = { kind: "yes_no", text: "OK?", extra: 1 };
      expect(() => zExperimentQuestionContent.parse(bad)).toThrow();
    });

    it("Multi choice requires options", () => {
      const mc = { kind: "multi_choice", text: "Pick", options: ["a", "b"], required: false };
      expect(zExperimentQuestionContent.parse(mc)).toEqual(mc);

      const bad = { kind: "multi_choice", text: "Pick", options: [] };
      expect(() => zExperimentQuestionContent.parse(bad)).toThrow();
    });

    it("Instruction and Measurement content valid", () => {
      expect(zExperimentInstructionContent.parse({ text: "Do X" })).toEqual({ text: "Do X" });
      const m = { protocolId: uuidA, params: { exposure: 1, comment: "ok" } };
      expect(zExperimentMeasurementContent.parse(m)).toEqual(m);
    });

    it("Analysis content requires valid macroId", () => {
      const valid = { macroId: uuidA, params: { threshold: 10 } };
      expect(zExperimentAnalysisContent.parse(valid)).toEqual(valid);

      const validMinimal = { macroId: uuidB };
      expect(zExperimentAnalysisContent.parse(validMinimal)).toEqual({ macroId: uuidB });

      const invalidMacroId = { macroId: "not-a-uuid", params: {} };
      expect(() => zExperimentAnalysisContent.parse(invalidMacroId)).toThrow();

      const missingMacroId = { params: {} };
      expect(() => zExperimentAnalysisContent.parse(missingMacroId)).toThrow();
    });

    it("zExperimentFlowNode valid (defaults isStart=false)", () => {
      const node = {
        id: "n1",
        type: "question",
        name: "Start Q",
        content: { kind: "open_ended", text: "Hello?", required: false },
      };
      const parsed = zExperimentFlowNode.parse(node);
      expect(parsed).toEqual({ ...node, isStart: false });
    });

    it("zExperimentFlowEdge valid", () => {
      const edge = { id: "e1", source: "n1", target: "n2", label: "Yes" as string | null };
      expect(zExperimentFlowEdge.parse(edge)).toEqual(edge);
    });

    it("zExperimentFlowGraphInput enforces exactly one start node", () => {
      const goodGraph = {
        nodes: [
          {
            id: "n1",
            type: "question",
            name: "Q",
            content: { kind: "yes_no", text: "ok?", required: false },
            isStart: true,
          },
          {
            id: "n2",
            type: "instruction",
            name: "Read",
            content: { text: "Follow" },
            isStart: false,
          },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", label: null }],
      };
      expect(zExperimentFlowGraphInput.parse(goodGraph)).toEqual(goodGraph);

      const zeroStart = {
        ...goodGraph,
        nodes: goodGraph.nodes.map((n) => ({ ...n, isStart: false })),
      };
      expect(() => zExperimentFlowGraphInput.parse(zeroStart)).toThrow();

      const twoStart = {
        ...goodGraph,
        nodes: goodGraph.nodes.map((n) => ({ ...n, isStart: true })),
      };
      expect(() => zExperimentFlowGraphInput.parse(twoStart)).toThrow();
    });

    it("zExperimentFlowGraphInput rejects duplicate question-node labels", () => {
      const graph = {
        nodes: [
          {
            id: "n1",
            type: "question",
            name: "Question Node",
            content: { kind: "yes_no", text: "ok?", required: false },
            isStart: true,
          },
          {
            id: "n2",
            type: "question",
            name: "Question Node",
            content: { kind: "yes_no", text: "again?", required: false },
            isStart: false,
          },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", label: null }],
      };
      const result = zExperimentFlowGraphInput.safeParse(graph);
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.join(".") === "nodes.1.name");
        expect(issue?.message).toContain("Question Node");
        expect(issue?.message).toContain("unique");
      }
    });

    it("zExperimentFlowGraphInput allows duplicate labels across node types", () => {
      // Only question-node labels become column keys downstream — other types
      // can share labels with each other or with a question without conflict.
      const graph = {
        nodes: [
          {
            id: "n1",
            type: "question",
            name: "Plot",
            content: { kind: "open_ended", text: "Which plot?", required: false },
            isStart: true,
          },
          {
            id: "n2",
            type: "instruction",
            name: "Plot",
            content: { text: "Walk to the plot." },
            isStart: false,
          },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", label: null }],
      };
      expect(zExperimentFlowGraphInput.parse(graph)).toEqual(graph);
    });

    it("zExperimentFlowGraphInput rejects question labels that collide after canonicalization", () => {
      // "Question Node" and "QUESTION-node!" both reduce to `question_node`,
      // i.e. the same pipeline column key.
      const graph = {
        nodes: [
          {
            id: "n1",
            type: "question",
            name: "Question Node",
            content: { kind: "yes_no", text: "a?", required: false },
            isStart: true,
          },
          {
            id: "n2",
            type: "question",
            name: "QUESTION-node!",
            content: { kind: "yes_no", text: "b?", required: false },
            isStart: false,
          },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2", label: null }],
      };
      const result = zExperimentFlowGraphInput.safeParse(graph);
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.join(".") === "nodes.1.name");
        expect(issue?.message).toContain("QUESTION-node!");
      }
    });

    it("zExperimentFlowGraphInput accepts a question label that names a system column", () => {
      const graph = {
        nodes: [
          {
            id: "n1",
            type: "question",
            name: "Date",
            content: { kind: "open_ended", text: "?", required: false },
            isStart: true,
          },
        ],
        edges: [],
      };
      expect(zExperimentFlowGraphInput.parse(graph)).toEqual(graph);
    });

    const question = (id: string, name: string, isStart: boolean) => ({
      id,
      type: "question",
      name,
      content: { kind: "open_ended", text: "?", required: false },
      isStart,
    });

    it.each([
      {
        rule: "a label over 64 characters",
        graph: { nodes: [question("n1", "x".repeat(70), true)], edges: [] },
      },
      { rule: "no nodes", graph: { nodes: [], edges: [] } },
      {
        rule: "duplicate question labels",
        graph: { nodes: [question("n1", "Plot", true), question("n2", "plot", false)], edges: [] },
      },
      {
        rule: "an edge label over 64 characters",
        graph: {
          nodes: [question("n1", "A", true), question("n2", "B", false)],
          edges: [{ id: "e1", source: "n1", target: "n2", label: "y".repeat(70) }],
        },
      },
      {
        rule: "an instruction without text",
        graph: {
          nodes: [
            { id: "n1", type: "instruction", name: "Read", content: { text: "" }, isStart: true },
          ],
          edges: [],
        },
      },
      {
        rule: "a source handle over 64 characters",
        graph: {
          nodes: [question("n1", "A", true), question("n2", "B", false)],
          edges: [{ id: "e1", source: "n1", target: "n2", sourceHandle: "p".repeat(70) }],
        },
      },
    ])(
      "zExperimentFlowGraph reads a stored flow with $rule that the input refuses",
      ({ graph }) => {
        expect(zExperimentFlowGraph.parse(graph)).toEqual(graph);
        expect(zExperimentFlowGraphInput.safeParse(graph).success).toBe(false);
      },
    );
  });

  describe("Create/Update bodies & filters", () => {
    it("zCreateExperimentBody valid minimal", () => {
      const body = { name: "My Exp" };
      expect(zCreateExperimentBody.parse(body)).toEqual(body);
    });

    it("zCreateExperimentBody full with a contributor roster", () => {
      const body = {
        name: "Big Exp",
        description: "optional",
        status: "active",
        visibility: "public",
        members: [{ userId: uuidA, firstName: "Ada" }, { userId: uuidB }],
      };
      const parsed = zCreateExperimentBody.parse(body);
      expect(parsed).toEqual(body);
    });

    it("zCreateExperimentBody drops a member role — the roster carries no tier", () => {
      const parsed = zCreateExperimentBody.parse({
        name: "Tiered Exp",
        members: [{ userId: uuidA, role: "admin" }],
      });
      expect(parsed.members?.[0]).not.toHaveProperty("role");
    });

    it("zCreateExperimentBody rejects empty name", () => {
      expect(() => zCreateExperimentBody.parse({ name: " " })).toThrow();
    });

    describe("zCreateExperimentBody embargo is private-only", () => {
      const futureIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      it("accepts embargoUntil on a private experiment", () => {
        expect(() =>
          zCreateExperimentBody.parse({
            name: "Private Embargo",
            visibility: "private",
            embargoUntil: futureIso,
          }),
        ).not.toThrow();
      });

      it("rejects embargoUntil on an explicitly public experiment", () => {
        expect(() =>
          zCreateExperimentBody.parse({
            name: "Public Embargo",
            visibility: "public",
            embargoUntil: futureIso,
          }),
        ).toThrow();
      });

      it("rejects embargoUntil when visibility is omitted (defaults public)", () => {
        expect(() =>
          zCreateExperimentBody.parse({
            name: "Defaulted Public Embargo",
            embargoUntil: futureIso,
          }),
        ).toThrow();
      });
    });

    it("zUpdateExperimentBody valid partials", () => {
      const body = { description: "new" };
      expect(zUpdateExperimentBody.parse(body)).toEqual(body);
    });

    it("rejects location changes on PATCH, including clearing all locations", () => {
      for (const locations of [[], [{ name: "Site", latitude: 10, longitude: 10 }], null]) {
        expect(() => zUpdateExperimentBody.parse({ name: "Changed", locations })).toThrow(
          "PUT /api/v1/experiments/{id}/locations",
        );
      }
    });

    it("zExperimentFilterQuery valid and optional", () => {
      // Test empty object (all fields optional)
      expect(zExperimentFilterQuery.parse({})).toEqual({});

      // Test filter field
      expect(zExperimentFilterQuery.parse({ filter: "member" })).toEqual({ filter: "member" });
      expect(() => zExperimentFilterQuery.parse({ filter: "unknown" })).toThrow();

      // Test status field
      expect(zExperimentFilterQuery.parse({ status: "active" })).toEqual({ status: ["active"] });
      expect(zExperimentFilterQuery.parse({ status: "archived" })).toEqual({
        status: ["archived"],
      });
      expect(zExperimentFilterQuery.parse({ status: ["active", "stale"] })).toEqual({
        status: ["active", "stale"],
      });
      expect(() => zExperimentFilterQuery.parse({ status: "invalid_status" })).toThrow();

      // Test visibility field
      expect(zExperimentFilterQuery.parse({ visibility: "public" })).toEqual({
        visibility: ["public"],
      });
      expect(zExperimentFilterQuery.parse({ visibility: ["private", "public"] })).toEqual({
        visibility: ["private", "public"],
      });
      expect(() => zExperimentFilterQuery.parse({ visibility: "hidden" })).toThrow();

      // Test search field
      expect(zExperimentFilterQuery.parse({ search: "test experiment" })).toEqual({
        search: "test experiment",
      });
      expect(zExperimentFilterQuery.parse({ search: "" })).toEqual({ search: "" });
      expect(zExperimentFilterQuery.parse({ search: "special chars !@#$%" })).toEqual({
        search: "special chars !@#$%",
      });

      const sort = [
        { field: "owner", direction: "asc" },
        { field: "members", direction: "desc" },
      ];
      expect(zExperimentFilterQuery.parse({ sort }).sort).toEqual(sort);
      expect(
        zExperimentFilterQuery.safeParse({ sort: [{ field: "activity", direction: "asc" }] })
          .success,
      ).toBe(true);
      expect(
        zExperimentFilterQuery.safeParse({ sort: [{ field: "invalid", direction: "asc" }] })
          .success,
      ).toBe(false);

      // Test combinations
      expect(
        zExperimentFilterQuery.parse({
          filter: "member",
          status: "active",
          search: "my experiment",
        }),
      ).toEqual({
        filter: "member",
        status: ["active"],
        search: "my experiment",
      });
    });
  });

  describe("Path params / responses", () => {
    it("zExperimentIdPathParam valid and rejects bad uuid", () => {
      const ok = { id: uuidA };
      expect(zExperimentIdPathParam.parse(ok)).toEqual(ok);
      expect(() => zExperimentIdPathParam.parse({ id: "nope" })).toThrow();
    });

    it("zCreateExperimentResponse valid", () => {
      expect(zCreateExperimentResponse.parse({ id: uuidA })).toEqual({ id: uuidA });
    });
  });
});
