import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import { zExperimentDashboardSummary } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { eq, experimentDashboards } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { CreateExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/create-experiment-dashboard";
import { DeleteExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/delete-experiment-dashboard";
import { GetExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/get-experiment-dashboard";
import { ListExperimentDashboardsUseCase } from "../application/use-cases/experiment-dashboards/list-experiment-dashboards";
import { UpdateExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/update-experiment-dashboard";
import type { ExperimentDashboardDto } from "../core/models/experiment-dashboards.model";

const createTestDashboardBody = (overrides: Partial<Record<string, unknown>> = {}) => ({
  name: "Test Dashboard",
  description: "Test Description",
  layout: { columns: 12, rowHeight: 80, gap: 16 },
  widgets: [],
  ...overrides,
});

const createMockDashboardDto = (
  experimentId: string,
  userId: string,
  overrides: Partial<ExperimentDashboardDto> = {},
): ExperimentDashboardDto => ({
  id: faker.string.uuid(),
  experimentId,
  name: "Test Dashboard",
  description: "Test Description",
  layout: { columns: 12, rowHeight: 80, gap: 16 },
  widgets: [],
  createdBy: userId,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe("ExperimentDashboardsController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let readableExperimentId: string;
  let listExperimentDashboardsUseCase: ListExperimentDashboardsUseCase;
  let createExperimentDashboardUseCase: CreateExperimentDashboardUseCase;
  let getExperimentDashboardUseCase: GetExperimentDashboardUseCase;
  let updateExperimentDashboardUseCase: UpdateExperimentDashboardUseCase;
  let deleteExperimentDashboardUseCase: DeleteExperimentDashboardUseCase;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({
      name: "Readable experiment",
      userId: testUserId,
    });
    readableExperimentId = experiment.id;

    listExperimentDashboardsUseCase = testApp.module.get(ListExperimentDashboardsUseCase);
    createExperimentDashboardUseCase = testApp.module.get(CreateExperimentDashboardUseCase);
    getExperimentDashboardUseCase = testApp.module.get(GetExperimentDashboardUseCase);
    updateExperimentDashboardUseCase = testApp.module.get(UpdateExperimentDashboardUseCase);
    deleteExperimentDashboardUseCase = testApp.module.get(DeleteExperimentDashboardUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("counts widgets and previews the latest edits even beyond the first 50 dashboards", async () => {
    const ids = Array.from({ length: 51 }, () => faker.string.uuid())
      .sort()
      .reverse();
    await testApp.database.insert(experimentDashboards).values(
      ids.map((id, i) => ({
        id,
        experimentId: readableExperimentId,
        createdBy: testUserId,
        name: "Board " + i,
        createdAt: new Date("2026-01-01"),
        updatedAt: new Date(Date.UTC(2026, 1, 1, 0, 0, i)),
        widgets: [
          {
            id: faker.string.uuid(),
            type: "richText",
            layout: { col: 0, row: 0, colSpan: 4, rowSpan: 2 },
            config: { html: "Example" },
          },
        ],
      })),
    );
    const path = testApp.resolveOrpcPath(contract.experiments.listExperimentDashboardSummaries, {
      id: readableExperimentId,
    });
    const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
    const rows = zExperimentDashboardSummary.array().parse(response.body);
    expect(rows.map((row) => row.id)).toEqual(ids);
    expect(rows[0].widgetCount).toBe(1);
    expect(rows[0].preview).toBeUndefined();
    expect(response.body).not.toHaveProperty([0, "widgets"]);
    expect(rows.flatMap((row) => (row.preview ? [row.preview.id] : []))).toEqual(ids.slice(-3));
    const page = await testApp
      .get(path)
      .query({ limit: 1, offset: 50 })
      .withAuth(testUserId)
      .expect(StatusCodes.OK);
    expect(page.body).toEqual([expect.objectContaining({ id: ids[50] })]);
    const unrelated = await testApp.createTestUser({});
    await testApp.get(path).withAuth(unrelated).expect(StatusCodes.FORBIDDEN);
  });

  it("keeps the next dashboard reachable after a deletion, including tied creation times", async () => {
    const ids = Array.from({ length: 3 }, () => faker.string.uuid())
      .sort()
      .reverse();
    await testApp.database.insert(experimentDashboards).values(
      ids.map((id) => ({
        id,
        experimentId: readableExperimentId,
        createdBy: testUserId,
        name: "Board " + id,
        createdAt: new Date("2026-01-01"),
      })),
    );
    const path = testApp.resolveOrpcPath(contract.experiments.listExperimentDashboardSummaries, {
      id: readableExperimentId,
    });
    const page = (afterId?: string) =>
      testApp.get(path).query({ limit: 2, afterId }).withAuth(testUserId);
    const first = await page().expect(StatusCodes.OK);
    const rows = zExperimentDashboardSummary.array().parse(first.body);
    expect(rows.map((row) => row.id)).toEqual(ids.slice(0, 2));
    await testApp.database
      .delete(experimentDashboards)
      .where(eq(experimentDashboards.id, rows[0].id));
    const next = await page(rows[1].id).expect(StatusCodes.OK);
    expect(next.body).toEqual([expect.objectContaining({ id: ids[2] })]);
    const end = await page(ids[2]).expect(StatusCodes.OK);
    expect(end.body).toEqual([]);
    const stale = await page(rows[0].id).expect(StatusCodes.CONFLICT);
    expect(stale.body).toMatchObject({
      defined: true,
      code: "CONFLICT",
      data: { code: "STALE_LIST_CURSOR" },
    });
  });

  describe("listDashboards", () => {
    it("should successfully list experiment dashboards", async () => {
      const experimentId = readableExperimentId;
      const mockDashboards: ExperimentDashboardDto[] = [
        createMockDashboardDto(experimentId, testUserId, { name: "Dashboard 1" }),
        createMockDashboardDto(experimentId, testUserId, { name: "Dashboard 2" }),
      ];

      vi.spyOn(listExperimentDashboardsUseCase, "execute").mockResolvedValue(
        success(mockDashboards),
      );

      const response: SuperTestResponse<ExperimentDashboardDto[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentDashboards, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(2);
      expect(response.body[0]).toMatchObject({ id: mockDashboards[0].id, name: "Dashboard 1" });
      expect(response.body[1]).toMatchObject({ id: mockDashboards[1].id, name: "Dashboard 2" });
    });

    it("should handle not found errors when listing dashboards", async () => {
      const experimentId = readableExperimentId;
      const errorMessage = "Experiment not found";

      vi.spyOn(listExperimentDashboardsUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentDashboards, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("createDashboard", () => {
    it("should successfully create a dashboard", async () => {
      const experimentId = readableExperimentId;
      const body = createTestDashboardBody({ name: "New Dashboard" });
      const mockDashboard = createMockDashboardDto(experimentId, testUserId, {
        name: "New Dashboard",
      });

      vi.spyOn(createExperimentDashboardUseCase, "execute").mockResolvedValue(
        success(mockDashboard),
      );

      const response = await testApp
        .post(
          testApp.resolveOrpcPath(contract.experiments.createExperimentDashboard, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .send(body)
        .expect(StatusCodes.CREATED);

      expect(response.body).toMatchObject({
        name: "New Dashboard",
        experimentId,
        createdBy: testUserId,
      });
    });

    it("should handle use case errors when creating dashboard", async () => {
      const experimentId = readableExperimentId;
      const errorMessage = "Failed to create dashboard";

      vi.spyOn(createExperimentDashboardUseCase, "execute").mockResolvedValue(
        failure(AppError.internal(errorMessage)),
      );

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.experiments.createExperimentDashboard, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .send(createTestDashboardBody())
        .expect(StatusCodes.INTERNAL_SERVER_ERROR)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("getDashboard", () => {
    it("should successfully get a dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();
      const mockDashboard = createMockDashboardDto(experimentId, testUserId, { id: dashboardId });

      vi.spyOn(getExperimentDashboardUseCase, "execute").mockResolvedValue(success(mockDashboard));

      const response = await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.getExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveProperty("id", dashboardId);
      expect(response.body).toHaveProperty("experimentId", experimentId);
    });

    it("should handle not found errors when getting dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();
      const errorMessage = "Dashboard not found";

      vi.spyOn(getExperimentDashboardUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.getExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("updateDashboard", () => {
    it("should successfully update a dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();
      const mockUpdated = createMockDashboardDto(experimentId, testUserId, {
        id: dashboardId,
        name: "Updated Dashboard",
      });

      vi.spyOn(updateExperimentDashboardUseCase, "execute").mockResolvedValue(success(mockUpdated));

      const response = await testApp
        .patch(
          testApp.resolveOrpcPath(contract.experiments.updateExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .send({ name: "Updated Dashboard" })
        .expect(StatusCodes.OK);

      expect(response.body).toHaveProperty("id", dashboardId);
      expect(response.body).toHaveProperty("name", "Updated Dashboard");
    });

    it("should handle forbidden errors when updating dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();
      const errorMessage = "You do not have permission to modify this dashboard";

      vi.spyOn(updateExperimentDashboardUseCase, "execute").mockResolvedValue(
        failure(AppError.forbidden(errorMessage)),
      );

      await testApp
        .patch(
          testApp.resolveOrpcPath(contract.experiments.updateExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .send({ name: "Updated Dashboard" })
        .expect(StatusCodes.FORBIDDEN)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("deleteDashboard", () => {
    it("should successfully delete a dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();

      vi.spyOn(deleteExperimentDashboardUseCase, "execute").mockResolvedValue(success(undefined));

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.experiments.deleteExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NO_CONTENT);
    });

    it("should handle not found errors when deleting dashboard", async () => {
      const experimentId = readableExperimentId;
      const dashboardId = faker.string.uuid();
      const errorMessage = "Dashboard not found";

      vi.spyOn(deleteExperimentDashboardUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.experiments.deleteExperimentDashboard, {
            id: experimentId,
            dashboardId: dashboardId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("authorization", () => {
    it.each([
      {
        name: "list dashboards",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.experiments.listExperimentDashboards, {
                id: experimentId,
              }),
            )
            .withAuth(userId),
      },
      {
        name: "create dashboard",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .post(
              testApp.resolveOrpcPath(contract.experiments.createExperimentDashboard, {
                id: experimentId,
              }),
            )
            .withAuth(userId)
            .send(createTestDashboardBody()),
      },
      {
        name: "get dashboard",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.experiments.getExperimentDashboard, {
                id: experimentId,
                dashboardId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
      {
        name: "update dashboard",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .patch(
              testApp.resolveOrpcPath(contract.experiments.updateExperimentDashboard, {
                id: experimentId,
                dashboardId: faker.string.uuid(),
              }),
            )
            .withAuth(userId)
            .send({ name: "Blocked dashboard update" }),
      },
      {
        name: "delete dashboard",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .delete(
              testApp.resolveOrpcPath(contract.experiments.deleteExperimentDashboard, {
                id: experimentId,
                dashboardId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const unrelatedUserId = await testApp.createTestUser({});
      const canSpy = vi.spyOn(testApp.module.get(AuthorizationService), "can");

      await request(readableExperimentId, unrelatedUserId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledTimes(1);
      expect(canSpy).toHaveBeenCalledWith(unrelatedUserId, {
        resourceType: "experiment",
        resourceId: readableExperimentId,
        action,
      });
    });
  });
});
