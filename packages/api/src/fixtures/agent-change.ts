import type { Macro } from "../domains/macro/macro.schema.ts";
import type { Protocol } from "../domains/protocol/protocol.schema.ts";
import type { WorkbookCell } from "../domains/workbook/workbook-cells.schema.ts";

export function agentChangeFixture(createdBy: string) {
  const createdAt = "2026-01-01T10:00:00.000Z";
  const common = {
    createdBy,
    createdAt,
    updatedAt: createdAt,
    organizationId: "11111111-1111-4111-8111-111111111111",
    description: null,
    visibility: "private" as const,
  };
  const protocol: Protocol = {
    ...common,
    id: "22222222-2222-4222-8222-222222222222",
    name: "Recorded light",
    family: "multispeq",
    sortOrder: null,
    code: [{ environmental: [["light_intensity"]] }],
  };
  const macro: Macro = {
    ...common,
    id: "33333333-3333-4333-8333-333333333333",
    name: "Double light",
    filename: "double-light.py",
    language: "python",
    code: Buffer.from('output["doubled"] = 2 * json["light_value"]').toString("base64"),
  };
  const cells: WorkbookCell[] = [
    {
      id: "replicate",
      type: "question",
      name: "Replicate",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "number", text: "Which replicate?", required: true },
    },
    {
      id: "reading",
      type: "protocol",
      isCollapsed: false,
      payload: { protocolId: protocol.id, version: 1, name: "Reading" },
    },
    {
      id: "double",
      type: "macro",
      isCollapsed: false,
      payload: { macroId: macro.id, language: macro.language, name: macro.name },
    },
    {
      id: "route",
      type: "branch",
      isCollapsed: false,
      paths: [
        {
          id: "bright",
          label: "Bright",
          color: "#ffc000",
          gotoCellId: "finish",
          conditions: [
            {
              id: "above-threshold",
              sourceCellId: "double",
              field: "doubled",
              operator: "gt",
              value: "20",
            },
          ],
        },
      ],
    },
    {
      id: "dim",
      type: "question",
      name: "Shade",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "open_ended", text: "What shaded the sample?", required: true },
    },
    {
      id: "finish",
      type: "question",
      name: "Notes",
      isCollapsed: false,
      isAnswered: false,
      question: { kind: "open_ended", text: "Any notes?", required: false },
    },
  ];

  return { protocol, macro, draft: { cells }, workbookId: "44444444-4444-4444-8444-444444444444" };
}
