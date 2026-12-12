import { eq } from "drizzle-orm";

import { zWorkbookCellArrayInput } from "@repo/api/domains/workbook/workbook-cells.schema";

import { db } from "../../src/postgres/database.ts";
import { experiments, workbooks, workbookVersions } from "../../src/postgres/schema.ts";
import type { SeedExperiment, SeedMacro, SeedProtocol, SeedUser, SeedWorkbook } from "./types.ts";

/** Two pinned procedures and a private draft with repeated linked sources. */
export async function seedWorkbooks(
  user: SeedUser,
  personalOrganizationId: string,
  createdExperiments: SeedExperiment[],
  createdProtocols: SeedProtocol[],
  createdMacros: SeedMacro[],
) {
  const ex = createdExperiments;
  const p = createdProtocols;
  // 7. Workbooks with a published version, pinned to two active experiments so
  // device onboarding configs carry a real procedure. Soil Health stays
  // unpinned to exercise the workbook-less config path. Like the real publish
  // flow, each version snapshots its referenced protocol's code so the config
  // is executable without a lookup. Corn pairs with an ambyte protocol (its
  // bound device is the Ambyte gateway); wheat with a multispeq one.
  const cornQuestion = {
    id: crypto.randomUUID(),
    type: "question",
    name: "plot",
    question: {
      kind: "multi_choice",
      text: "Which plot is this device stationed at?",
      options: ["A1", "A2", "B1", "B2"],
      required: true,
    },
    isCollapsed: false,
    isAnswered: false,
  };

  const workbookSeeds = [
    {
      name: "[Seed] Corn Measurement Workbook",
      description: "Measurement procedure for the corn photosynthesis field trial.",
      experimentId: ex[0].id,
      intro: "## Corn field procedure\nLog soil moisture at each plot marker.",
      protocol: p[6],
      question: cornQuestion,
    },
    {
      name: "[Seed] Wheat Phenotyping Workbook",
      description: "Flag leaf measurement procedure for the winter wheat phenotyping study.",
      experimentId: ex[3].id,
      intro: "## Wheat procedure\nMeasure the flag leaf at mid-blade, avoiding the midrib.",
      protocol: p[2],
      question: null,
    },
  ];

  const createdWorkbooks: SeedWorkbook[] = [];
  for (const wb of workbookSeeds) {
    const cells = [
      {
        id: crypto.randomUUID(),
        type: "markdown",
        content: wb.intro,
        isCollapsed: false,
      },
      ...(wb.question ? [wb.question] : []),
      {
        id: crypto.randomUUID(),
        type: "protocol",
        payload: { protocolId: wb.protocol.id, version: 1, name: wb.protocol.name },
        isCollapsed: false,
      },
    ];

    const [workbook] = await db
      .insert(workbooks)
      .values({
        name: wb.name,
        description: wb.description,
        cells,
        createdBy: user.id,
        organizationId: personalOrganizationId,
      })
      .returning();
    createdWorkbooks.push(workbook);

    const [version] = await db
      .insert(workbookVersions)
      .values({
        workbookId: workbook.id,
        version: 1,
        cells,
        metadata: {},
        entitySnapshots: {
          protocols: {
            [wb.protocol.id]: { code: wb.protocol.code, family: wb.protocol.family },
          },
          macros: {},
        },
        createdBy: user.id,
      })
      .returning();

    await db
      .update(experiments)
      .set({ workbookId: workbook.id, workbookVersionId: version.id })
      .where(eq(experiments.id, wb.experimentId));
  }

  // Search for "fluorescence" or "Phi2" to find this draft through its sources.
  // Both observations use the same pair, so each kind should count only once.
  const protocol = p[0];
  const macro = createdMacros[0];
  const cells = ["Morning", "Afternoon"].flatMap((period) => [
    {
      id: crypto.randomUUID(),
      type: "markdown",
      content: `## ${period} reading\nRecord ambient light at the canopy before measuring the marked leaf.`,
    },
    {
      id: crypto.randomUUID(),
      type: "protocol",
      payload: { protocolId: protocol.id, version: 1, name: `${period} reading` },
    },
    {
      id: crypto.randomUUID(),
      type: "macro",
      payload: { macroId: macro.id, language: macro.language, name: `${period} analysis` },
    },
  ]);
  const [draft] = await db
    .insert(workbooks)
    .values({
      name: "[Seed] Diurnal Leaf Response",
      description: "Compare the same leaf at two points in the day.",
      visibility: "private",
      createdBy: user.id,
      organizationId: personalOrganizationId,
      cells: zWorkbookCellArrayInput.parse(cells),
    })
    .returning();
  createdWorkbooks.push(draft);
  console.log(`  Created ${createdWorkbooks.length} workbooks (two pinned, one draft)`);
  return createdWorkbooks;
}
