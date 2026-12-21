import { connectMcpClient } from "@nestjs/mcp/testing";
import { z } from "zod";

import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";
import { experimentDashboards, experimentVisualizations } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { assertSuccess } from "../../common/utils/fp-utils";
import { useMcpHarness, protocolEras, expectToolRefusal } from "../../test/mcp/mcp-harness";
import { GlobalSearchUseCase } from "../application/use-cases/global-search/global-search";

const suite = useMcpHarness();
const { app, tokenFor, calibrationEnabledEmail } = suite;

describe.each(protocolEras)("search and experiment tools over %s", (era) => {
  async function connect(userId: string) {
    return connectMcpClient(app.application, { token: await tokenFor(userId), era });
  }

  it.each([true, false])(
    "returns the caller's ranked search results with links when calibration access is %s",
    async (includeCalibrations) => {
      const userId = await app.createTestUser({
        email: includeCalibrations ? calibrationEnabledEmail : "calibrations-disabled@example.com",
      });
      const otherId = await app.createTestUser();
      const query = "photosynthesis";
      const { experiment } = await app.createExperiment({
        name: "Photosynthesis trial",
        userId,
        visibility: "public",
      });
      const { experiment: privateExperiment } = await app.createExperiment({
        name: "Photosynthesis private trial",
        userId: otherId,
      });
      const protocol = await app.createProtocol({
        name: "Photosynthesis protocol",
        createdBy: userId,
      });
      const macro = await app.createMacro({ name: "Photosynthesis macro", createdBy: userId });
      const workbook = await app.createWorkbook({
        name: "Photosynthesis workbook",
        createdBy: userId,
      });
      const calibration = await app.createCalibrationDefinition({
        name: "Photosynthesis bench calibration",
        createdBy: userId,
      });
      const organizationId = await app.createOrganization("Photosynthesis Lab", {
        visibility: "public",
      });
      const device = await app.createIotDevice({
        name: "Photosynthesis sensor",
        certificateId: "hidden-certificate-id",
        certificateArn: "hidden-certificate-arn",
        createdBy: userId,
      });
      const [dashboard] = await app.database
        .insert(experimentDashboards)
        .values({
          experimentId: experiment.id,
          name: "Photosynthesis dashboard",
          createdBy: userId,
        })
        .returning();
      const [visualization] = await app.database
        .insert(experimentVisualizations)
        .values({
          experimentId: experiment.id,
          name: "Photosynthesis chart",
          createdBy: userId,
          chartFamily: "basic",
          chartType: "bar",
          config: {},
          dataConfig: {},
        })
        .returning();
      const experimentPath = `/platform/experiments/${experiment.id}`;
      const paths = {
        experiment: experimentPath,
        protocol: `/platform/protocols/${protocol.id}`,
        macro: `/platform/macros/${macro.id}`,
        workbook: `/platform/workbooks/${workbook.id}`,
        calibration_definition: `/platform/calibrations/${calibration.id}`,
        organization: `/platform/organizations/${organizationId}`,
        device: `/platform/devices/${device.id}`,
        dashboard: `${experimentPath}/dashboards/${dashboard.id}`,
        visualization: `${experimentPath}/analysis/visualizations/${visualization.id}`,
      } satisfies Record<SearchResultType, string>;
      const client = await connect(userId);
      try {
        const useCase = app.module.get(GlobalSearchUseCase);
        const expected = await useCase.execute(userId, query, 20, includeCalibrations);
        assertSuccess(expected);
        // The native read returns the ranked rows, without the search tool's extra links.
        const native = await client.callTool({
          name: TOOL_REGISTRY.call_operation.name,
          arguments: { name: "search.globalSearch", input: { query } },
        });
        expect(native.structuredContent).toEqual({ result: expected.value });
        const deviceSummary = {
          type: "device",
          id: device.id,
          title: device.name,
          subtitle: device.serialNumber,
          meta: device.deviceType,
          parent: null,
        };
        expect(expected.value.results.find((row) => row.type === "device")).toStrictEqual(
          deviceSummary,
        );
        const result = await client.callTool({
          name: TOOL_REGISTRY.search.name,
          arguments: { query },
        });
        const types = Object.keys(paths).filter(
          (type) => includeCalibrations || type !== "calibration_definition",
        );
        expect(expected.value.results.map(({ type }) => type).sort()).toEqual(types.sort());
        expect(expected.value.results.map(({ id }) => id)).not.toContain(privateExperiment.id);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          results: expected.value.results.map(({ type, id, title, subtitle, meta, parent }) => ({
            type,
            id,
            title,
            subtitle,
            meta,
            parent: parent ? { type: parent.type, id: parent.id, title: parent.title } : null,
            url: new URL(paths[type], suite.webBaseUrl).href,
          })),
        });

        expect(
          z.object({ results: z.array(z.unknown()) }).parse(result.structuredContent).results,
        ).toContainEqual({
          ...deviceSummary,
          url: new URL(paths.device, suite.webBaseUrl).href,
        });

        const scoped = await client.callTool({
          name: TOOL_REGISTRY.search.name,
          arguments: {
            query,
            types: ["experiment", "protocol", "macro"],
            excludeTypes: ["macro"],
            sort: [{ field: "name", direction: "desc" }],
          },
        });
        expect(scoped.structuredContent).toEqual({
          results: [
            expect.objectContaining({ id: experiment.id }),
            expect.objectContaining({ id: protocol.id }),
          ],
        });
      } finally {
        await client.close();
      }
    },
  );

  // Search runs its own form of the access predicate, so it has to refuse a private
  // calibration exactly as opening one does.
  it("keeps another user's private calibration out of search and finds it for its author", async () => {
    const authorId = await app.createTestUser({
      email: `calibrations-enabled-${crypto.randomUUID()}@example.com`,
    });
    const otherId = await app.createTestUser({
      email: `calibrations-enabled-${crypto.randomUUID()}@example.com`,
    });
    const privateCalibration = await app.createCalibrationDefinition({
      name: "Chlorophyll bench calibration",
      createdBy: authorId,
      visibility: "private",
    });
    const publicCalibration = await app.createCalibrationDefinition({
      name: "Chlorophyll field calibration",
      createdBy: authorId,
      visibility: "public",
    });
    const authorClient = await connect(authorId);
    const otherClient = await connect(otherId);
    const name = TOOL_REGISTRY.search.name;
    const resultIds = (structuredContent: unknown) =>
      z
        .object({ results: z.array(z.object({ id: z.string() })) })
        .parse(structuredContent)
        .results.map(({ id }) => id);

    try {
      const forAuthor = await authorClient.callTool({ name, arguments: { query: "chlorophyll" } });
      const forOther = await otherClient.callTool({ name, arguments: { query: "chlorophyll" } });

      expect(resultIds(forAuthor.structuredContent)).toEqual(
        expect.arrayContaining([privateCalibration.id, publicCalibration.id]),
      );
      // The public one shows calibrations are searched for this user at all.
      expect(resultIds(forOther.structuredContent)).toContain(publicCalibration.id);
      expect(resultIds(forOther.structuredContent)).not.toContain(privateCalibration.id);
    } finally {
      await authorClient.close();
      await otherClient.close();
    }
  });

  it("pages only the experiments each researcher can open", async () => {
    const userId = await app.createTestUser();
    const otherId = await app.createTestUser();
    const { experiment: firstPrivate } = await app.createExperiment({
      name: "Private trial one",
      userId,
    });
    const { experiment: secondPrivate } = await app.createExperiment({
      name: "Quinoa trial",
      userId,
    });
    const { experiment: publicExperiment } = await app.createExperiment({
      name: "Public trial",
      userId: otherId,
      visibility: "public",
    });
    const client = await connect(userId);
    const otherClient = await connect(otherId);
    const name = TOOL_REGISTRY.list_experiments.name;
    const items = [firstPrivate, secondPrivate, publicExperiment].map(
      ({ id, name, status, visibility }) => ({
        id,
        name,
        status,
        visibility,
        url: new URL(`/platform/experiments/${id}`, suite.webBaseUrl).href,
      }),
    );

    try {
      const first = await client.callTool({ name, arguments: { page: 1, pageSize: 2 } });
      const later = await client.callTool({ name, arguments: { page: 2, pageSize: 2 } });
      const pastEnd = await client.callTool({ name, arguments: { page: 3, pageSize: 2 } });
      const forOther = await otherClient.callTool({ name, arguments: {} });
      const totals = { pageSize: 2, totalCount: 3, totalPages: 2 };
      for (const result of [first, later, pastEnd, forOther]) expect(result.isError).not.toBe(true);
      expect([
        { ...totals, page: 1, items: [items[0], items[1]] },
        { ...totals, page: 1, items: [items[1], items[0]] },
      ]).toContainEqual(first.structuredContent);
      expect(later.structuredContent).toEqual({ ...totals, page: 2, items: items.slice(2) });
      expect(pastEnd.structuredContent).toEqual({ ...totals, page: 3, items: [] });
      expect(forOther.structuredContent).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 1,
        totalPages: 1,
        items: items.slice(2),
      });

      const related = await client.callTool({ name, arguments: { scope: "related" } });
      expect(related.isError).not.toBe(true);
      expect([
        { page: 1, pageSize: 20, totalCount: 2, totalPages: 1, items: [items[0], items[1]] },
        { page: 1, pageSize: 20, totalCount: 2, totalPages: 1, items: [items[1], items[0]] },
      ]).toContainEqual(related.structuredContent);

      const matching = await client.callTool({ name, arguments: { search: "Quinoa" } });
      expect(matching.isError).not.toBe(true);
      expect(matching.structuredContent).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 1,
        totalPages: 1,
        items: [items[1]],
      });

      for (const pageSize of [51, "2"]) {
        const refused = await client.callTool({ name, arguments: { pageSize } });
        expect(refused.isError).toBe(true);
      }
    } finally {
      await client.close();
      await otherClient.close();
    }
  });

  it("excludes archived experiments from both list scopes and reads them by ID", async () => {
    const userId = await app.createTestUser();
    const { experiment: active } = await app.createExperiment({
      name: "Current trial",
      status: "active",
      userId,
    });
    const { experiment: archived } = await app.createExperiment({
      name: "Archived trial",
      status: "archived",
      userId,
    });
    const client = await connect(userId);

    try {
      for (const scope of ["all", "related"]) {
        const listed = await client.callTool({
          name: TOOL_REGISTRY.list_experiments.name,
          arguments: { scope },
        });
        expect(listed.isError).not.toBe(true);
        expect(listed.structuredContent).toEqual({
          page: 1,
          pageSize: 20,
          totalCount: 1,
          totalPages: 1,
          items: [
            {
              id: active.id,
              name: active.name,
              status: active.status,
              visibility: active.visibility,
              url: new URL(`/platform/experiments/${active.id}`, suite.webBaseUrl).href,
            },
          ],
        });
      }

      const result = await client.callTool({
        name: TOOL_REGISTRY.fetch.name,
        arguments: { id: archived.id },
      });
      expect(result.isError).not.toBe(true);
      const { content } = z.object({ content: z.string() }).parse(result.structuredContent);
      expect(JSON.parse(content)).toMatchObject({ status: "archived" });
      expect(result.structuredContent).toMatchObject({
        type: "experiment",
        id: archived.id,
        url: new URL(`/platform/experiments-archive/${archived.id}`, suite.webBaseUrl).href,
      });
    } finally {
      await client.close();
    }
  });

  it("returns the experiment and the owner shown to an outside reader", async () => {
    const ownerId = await app.createTestUser({ name: "Ada Researcher" });
    const readerId = await app.createTestUser();
    const orgName = "Canopy Lab";
    const orgId = await app.createOrganization(orgName, { visibility: "private" });
    await app.addOrganizationMember(orgId, ownerId, "owner");
    const { experiment: orgExperiment } = await app.createExperiment({
      name: "Organization trial",
      description: "Public results from the lab",
      status: "published",
      userId: ownerId,
      organizationId: orgId,
      visibility: "public",
    });
    const { experiment: personalExperiment } = await app.createExperiment({
      name: "Personal trial",
      userId: ownerId,
      visibility: "public",
    });
    const { experiment: archivedExperiment } = await app.createExperiment({
      name: "Archived organization trial",
      status: "archived",
      userId: ownerId,
      organizationId: orgId,
      visibility: "public",
    });
    const client = await connect(readerId);

    try {
      for (const [experiment, ownerName, segment] of [
        [orgExperiment, orgName, "experiments"],
        [personalExperiment, null, "experiments"],
        [archivedExperiment, orgName, "experiments-archive"],
      ] as const) {
        const { id, name, description, status, visibility, organizationId } = experiment;
        const result = await client.callTool({
          name: TOOL_REGISTRY.fetch.name,
          arguments: { id },
        });
        expect(result.isError).not.toBe(true);
        const answer = z
          .object({ content: z.string(), title: z.string(), url: z.string() })
          .parse(result.structuredContent);
        expect(answer.title).toBe(name);
        expect(answer.url).toBe(new URL(`/platform/${segment}/${id}`, suite.webBaseUrl).href);
        expect(JSON.parse(answer.content)).toMatchObject({
          name,
          description,
          status,
          visibility,
          owner: { id: organizationId, name: ownerName },
        });
      }
    } finally {
      await client.close();
    }
  });

  it("matches the REST refusal for private, missing and malformed experiment IDs", async () => {
    const userId = await app.createTestUser();
    const otherId = await app.createTestUser();
    const { experiment: active } = await app.createExperiment({
      name: "Private trial",
      userId: otherId,
    });
    const { experiment: archived } = await app.createExperiment({
      name: "Archived private trial",
      status: "archived",
      userId: otherId,
    });
    const client = await connect(userId);
    const name = TOOL_REGISTRY.fetch.name;

    try {
      for (const [id, status] of [
        [active.id, 403],
        [archived.id, 403],
        [crypto.randomUUID(), 404],
        ["invalid", 400],
      ] as const) {
        const path = app.resolveOrpcPath(experimentContract.getExperiment, { id });
        const response = await app.get(path).withAuth(userId).expect(status);
        const { message } = z.object({ message: z.string().min(1) }).parse(response.body);
        const result = await client.callTool({ name, arguments: { id, type: "experiment" } });
        expectToolRefusal(result, message, `REST ${status} for ${id}`);
      }
    } finally {
      await client.close();
    }
  });
});
