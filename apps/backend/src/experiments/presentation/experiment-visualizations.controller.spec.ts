import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import { zExperimentVisualizationSummary } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { eq, experimentVisualizations } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { assertSuccess, success, failure, AppError } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import { CreateExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/create-experiment-visualization";
import { DeleteExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/delete-experiment-visualization";
import { GetExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/get-experiment-visualization";
import { ListExperimentVisualizationsUseCase } from "../application/use-cases/experiment-visualizations/list-experiment-visualizations";
import { UpdateExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/update-experiment-visualization";
import type {
  CreateExperimentVisualizationDto,
  ExperimentVisualizationDto,
} from "../core/models/experiment-visualizations.model";
import { ExperimentVisualizationRepository } from "../core/repositories/experiment-visualization.repository";

// Helper function to create test visualization data
const createTestVisualizationData = (
  overrides: Partial<CreateExperimentVisualizationDto> = {},
): CreateExperimentVisualizationDto => ({
  name: "Test Visualization",
  description: "Test Description",
  chartFamily: "basic" as const,
  chartType: "bar" as const,
  config: {
    chartType: "bar" as const,
    config: {
      xAxis: {
        dataSource: { tableName: "test_table", columnName: "column1", role: "x" },
      },
      yAxes: [{ dataSource: { tableName: "test_table", columnName: "column2", role: "y" } }],
    },
  },
  dataConfig: {
    tableName: "test_table",
    dataSources: [
      { tableName: "test_table", columnName: "column1", role: "x" },
      { tableName: "test_table", columnName: "column2", role: "y" },
    ],
  },
  ...overrides,
});

// Helper function to create mock visualization DTO
const createMockVisualizationDto = (
  experimentId: string,
  userId: string,
  overrides: Partial<ExperimentVisualizationDto> = {},
): ExperimentVisualizationDto => ({
  id: faker.string.uuid(),
  experimentId,
  name: "Test Visualization",
  description: "Test Description",
  chartFamily: "basic",
  chartType: "bar",
  config: {
    chartType: "bar",
    config: {
      xAxis: {
        dataSource: { tableName: "test_table", columnName: "column1", role: "x" },
      },
      yAxes: [{ dataSource: { tableName: "test_table", columnName: "column2", role: "y" } }],
    },
  },
  dataConfig: {
    tableName: "test_table",
    dataSources: [
      { tableName: "test_table", columnName: "column1", role: "x" },
      { tableName: "test_table", columnName: "column2", role: "y" },
    ],
  },
  createdBy: userId,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe("ExperimentVisualizationsController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let readableExperimentId: string;
  let listExperimentVisualizationsUseCase: ListExperimentVisualizationsUseCase;
  let createExperimentVisualizationUseCase: CreateExperimentVisualizationUseCase;
  let getExperimentVisualizationUseCase: GetExperimentVisualizationUseCase;
  let updateExperimentVisualizationUseCase: UpdateExperimentVisualizationUseCase;
  let deleteExperimentVisualizationUseCase: DeleteExperimentVisualizationUseCase;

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

    // Get use case instances for mocking
    listExperimentVisualizationsUseCase = testApp.module.get(ListExperimentVisualizationsUseCase);
    createExperimentVisualizationUseCase = testApp.module.get(CreateExperimentVisualizationUseCase);
    getExperimentVisualizationUseCase = testApp.module.get(GetExperimentVisualizationUseCase);
    updateExperimentVisualizationUseCase = testApp.module.get(UpdateExperimentVisualizationUseCase);
    deleteExperimentVisualizationUseCase = testApp.module.get(DeleteExperimentVisualizationUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("unreadable saved visualizations", () => {
    async function insertVisualization(
      dataConfig: unknown,
      createdAt = new Date(),
      config: unknown = {},
    ) {
      const [row] = await testApp.database
        .insert(experimentVisualizations)
        .values({
          experimentId: readableExperimentId,
          createdBy: testUserId,
          name: "Saved chart",
          chartFamily: "basic",
          chartType: "bar",
          config,
          dataConfig,
          createdAt,
        })
        .returning({ id: experimentVisualizations.id });
      return row;
    }

    const validDataConfig = {
      tableName: "test_table",
      dataSources: [{ tableName: "test_table", columnName: "value", role: "y" }],
    };
    const malformedConfigs = [
      {
        ...validDataConfig,
        filters: [{ column: "school", operator: "equals", value: "" }],
      },
      { ...validDataConfig, dataSources: [{ role: "unknown" }] },
    ];

    it("lists readable summaries with previews of the three most recently edited charts", async () => {
      const rows: { id: string }[] = [];
      for (let i = 1; i <= 5; i++) {
        rows.push(await insertVisualization(validDataConfig, new Date(Date.UTC(2026, 0, i))));
      }
      await insertVisualization(malformedConfigs[0], new Date("2026-01-06"));
      await testApp.database
        .update(experimentVisualizations)
        .set({ updatedAt: new Date("2100-01-01") })
        .where(eq(experimentVisualizations.id, rows[0].id));
      const path = testApp.resolveOrpcPath(
        contract.experiments.listExperimentVisualizationSummaries,
        { id: readableExperimentId },
      );
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
      const summaries = zExperimentVisualizationSummary.array().parse(response.body);
      expect(summaries.map((row) => row.id)).toEqual(rows.map((row) => row.id).reverse());
      expect(summaries.filter((row) => row.preview)).toHaveLength(3);
      expect(summaries.at(-1)?.preview?.dataConfig).toMatchObject(validDataConfig);
      for (const index of summaries.keys()) {
        expect(response.body).not.toHaveProperty([index, "dataConfig"]);
        expect(response.body).not.toHaveProperty([index, "config"]);
      }
      const next = await testApp
        .get(path)
        .query({ afterId: rows[2].id, limit: 1 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);
      expect(next.body).toEqual([expect.objectContaining({ id: rows[1].id })]);
      await testApp
        .get(path)
        .query({ limit: 1001 })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
      const outsider = await testApp.createTestUser({});
      await testApp.get(path).withAuth(outsider).expect(StatusCodes.FORBIDDEN);
    });

    it("distinguishes a deleted chart cursor from the end of the list", async () => {
      const last = await insertVisualization(validDataConfig, new Date("2026-01-01"));
      const first = await insertVisualization(validDataConfig, new Date("2026-01-02"));
      const paths = [
        contract.experiments.listExperimentVisualizationSummaries,
        contract.experiments.listExperimentVisualizations,
      ].map((route) => testApp.resolveOrpcPath(route, { id: readableExperimentId }));
      await testApp.database
        .delete(experimentVisualizations)
        .where(eq(experimentVisualizations.id, first.id));

      for (const path of paths) {
        const end = await testApp
          .get(path)
          .query({ afterId: last.id })
          .withAuth(testUserId)
          .expect(StatusCodes.OK);
        expect(end.body).toEqual([]);
        const stale = await testApp
          .get(path)
          .query({ afterId: first.id })
          .withAuth(testUserId)
          .expect(StatusCodes.CONFLICT);
        expect(stale.body).toMatchObject({
          defined: true,
          code: "CONFLICT",
          data: { code: "STALE_LIST_CURSOR" },
        });
      }
    });

    it("rejects malformed or oversized dashboard ID lists", async () => {
      const path = testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
        id: readableExperimentId,
      });
      for (const ids of [
        "bad",
        faker.string.uuid() + ",",
        Array.from({ length: 101 }, () => faker.string.uuid()).join(","),
      ]) {
        await testApp.get(path).query({ ids }).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
      }
    });

    it("returns valid charts in order when other saved charts fail validation", async () => {
      const oldest = await insertVisualization(validDataConfig, new Date("2026-01-01"));
      for (const dataConfig of malformedConfigs) {
        await insertVisualization(dataConfig, new Date("2026-01-02"));
      }
      const newest = await insertVisualization(validDataConfig, new Date("2026-01-03"));

      const response = await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
            id: readableExperimentId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([
        expect.objectContaining({ id: newest.id, createdBy: testUserId }),
        expect.objectContaining({ id: oldest.id, createdBy: testUserId }),
      ]);
    });

    it("returns an empty list when every saved chart fails validation", async () => {
      for (const dataConfig of malformedConfigs) {
        await insertVisualization(dataConfig);
      }
      await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
            id: readableExperimentId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK)
        .expect([]);
    });

    it.each(malformedConfigs)(
      "returns 404 for an unreadable chart and still allows deletion",
      async (dataConfig) => {
        const row = await insertVisualization(dataConfig);
        const path = testApp.resolveOrpcPath(contract.experiments.getExperimentVisualization, {
          id: readableExperimentId,
          visualizationId: row.id,
        });
        await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
        await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);
        expect(
          await testApp.database
            .select({ id: experimentVisualizations.id })
            .from(experimentVisualizations)
            .where(eq(experimentVisualizations.id, row.id)),
        ).toEqual([]);
      },
    );

    it("rejects a rename that leaves an unreadable config and accepts a repair", async () => {
      const brokenConfig = "unreadable";
      const brokenDataConfig = malformedConfigs[0];
      const row = await insertVisualization(brokenDataConfig, new Date(), brokenConfig);
      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentVisualization, {
        id: readableExperimentId,
        visualizationId: row.id,
      });
      const rename = {
        name: "Renamed chart",
        chartFamily: "basic",
        chartType: "bar",
        dataConfig: validDataConfig,
      };

      await testApp
        .patch(path)
        .withAuth(testUserId)
        .send(rename)
        .expect(StatusCodes.BAD_REQUEST)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", "Invalid saved chart fields: config");
        });
      expect(
        await testApp.database
          .select()
          .from(experimentVisualizations)
          .where(eq(experimentVisualizations.id, row.id)),
      ).toEqual([
        expect.objectContaining({
          name: "Saved chart",
          config: brokenConfig,
          dataConfig: brokenDataConfig,
        }),
      ]);

      const config = { title: "Repaired chart" };
      const repaired = await testApp
        .patch(path)
        .withAuth(testUserId)
        .send({ ...rename, config })
        .expect(StatusCodes.OK);
      expect(repaired.body).toMatchObject({ id: row.id, ...rename, config });
      const read = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
      expect(read.body).toEqual(repaired.body);
    });
  });

  describe("listVisualizations", () => {
    it("should successfully list experiment visualizations", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const mockVisualizations: ExperimentVisualizationDto[] = [
        createMockVisualizationDto(experimentId, testUserId, {
          name: "Test Visualization 1",
          chartType: "bar",
        }),
        createMockVisualizationDto(experimentId, testUserId, {
          name: "Test Visualization 2",
          chartType: "line",
        }),
      ];

      vi.spyOn(listExperimentVisualizationsUseCase, "execute").mockResolvedValue(
        success(mockVisualizations),
      );

      // Act
      const response = await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toBeInstanceOf(Array);
      expect(response.body).toHaveLength(2);
      const [firstViz, secondViz] = response.body as ExperimentVisualizationDto[];
      const [firstMock, secondMock] = mockVisualizations;
      expect(firstViz).toHaveProperty("id", firstMock.id);
      expect(firstViz).toHaveProperty("name", firstMock.name);
      expect(secondViz).toHaveProperty("id", secondMock.id);
      expect(secondViz).toHaveProperty("name", secondMock.name);
    });

    it("should handle errors when listing visualizations", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const errorMessage = "Experiment not found";

      vi.spyOn(listExperimentVisualizationsUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      // Act & Assert
      await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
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

  describe("createVisualization", () => {
    it("should successfully create a visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationData = createTestVisualizationData({
        name: "New Visualization",
      });

      const mockVisualization = createMockVisualizationDto(experimentId, testUserId, {
        name: "New Visualization",
      });

      vi.spyOn(createExperimentVisualizationUseCase, "execute").mockResolvedValue(
        success(mockVisualization),
      );

      // Act
      const response = await testApp
        .post(
          testApp.resolveOrpcPath(contract.experiments.createExperimentVisualization, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .send(visualizationData)
        .expect(StatusCodes.CREATED);

      // Assert
      expect(response.body).toHaveProperty("id");
      expect(response.body).toMatchObject({
        name: visualizationData.name,
        chartType: visualizationData.chartType,
        chartFamily: visualizationData.chartFamily,
        experimentId,
        createdBy: testUserId,
      });
    });

    it("should handle validation errors when creating visualization", async () => {
      // Arrive
      const experimentId = readableExperimentId;
      const invalidData = {
        // Missing required name field
        chartFamily: "basic",
        chartType: "bar",
        config: {
          chartType: "bar",
          config: {
            xAxis: { dataSource: { tableName: "test_table", columnName: "col1" } },
            yAxes: [{ dataSource: { tableName: "test_table", columnName: "col2" } }],
          },
        },
        dataConfig: {
          tableName: "test_table",
          dataSources: [{ tableName: "test_table", columnName: "col1" }],
        },
      };

      // Act & Assert
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.experiments.createExperimentVisualization, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .send(invalidData)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should handle use case errors when creating visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationData = createTestVisualizationData({
        name: "Test Visualization",
      });
      const errorMessage = "Failed to create visualization";

      vi.spyOn(createExperimentVisualizationUseCase, "execute").mockResolvedValue(
        failure(AppError.internal(errorMessage)),
      );

      // Act & Assert
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.experiments.createExperimentVisualization, {
            id: experimentId,
          }),
        )
        .withAuth(testUserId)
        .send(visualizationData)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("getVisualization", () => {
    it("should successfully get a visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();

      const mockVisualization = createMockVisualizationDto(experimentId, testUserId, {
        id: visualizationId,
        name: "Test Visualization",
      });

      vi.spyOn(getExperimentVisualizationUseCase, "execute").mockResolvedValue(
        success(mockVisualization),
      );

      // Act
      const response = await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.getExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toHaveProperty("id", visualizationId);
      expect(response.body).toHaveProperty("name", mockVisualization.name);
      expect(response.body).toHaveProperty("chartType", mockVisualization.chartType);
      expect(response.body).toHaveProperty("chartFamily", mockVisualization.chartFamily);
      expect(response.body).toHaveProperty("experimentId", experimentId);
    });

    it("should handle not found errors when getting visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();
      const errorMessage = "Visualization not found";

      vi.spyOn(getExperimentVisualizationUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      // Act & Assert
      await testApp
        .get(
          testApp.resolveOrpcPath(contract.experiments.getExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("updateVisualization", () => {
    it("should successfully update a visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();

      const updateData = createTestVisualizationData({
        name: "Updated Visualization",
        chartType: "line",
      });

      const mockUpdatedVisualization = createMockVisualizationDto(experimentId, testUserId, {
        id: visualizationId,
        name: "Updated Visualization",
        chartType: "line",
      });

      vi.spyOn(updateExperimentVisualizationUseCase, "execute").mockResolvedValue(
        success(mockUpdatedVisualization),
      );

      // Act
      const response = await testApp
        .patch(
          testApp.resolveOrpcPath(contract.experiments.updateExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .send(updateData)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toHaveProperty("id", visualizationId);
      expect(response.body).toHaveProperty("name", updateData.name);
      expect(response.body).toHaveProperty("chartType", updateData.chartType);
      expect(response.body).toHaveProperty("chartFamily", updateData.chartFamily);
    });

    it("should handle errors when updating visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();

      const updateData = createTestVisualizationData({
        name: "Updated Visualization",
        chartType: "line",
      });

      const errorMessage = "You do not have permission to update this visualization";

      vi.spyOn(updateExperimentVisualizationUseCase, "execute").mockResolvedValue(
        failure(AppError.forbidden(errorMessage)),
      );

      // Act & Assert
      await testApp
        .patch(
          testApp.resolveOrpcPath(contract.experiments.updateExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .send(updateData)
        .expect(StatusCodes.FORBIDDEN)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("deleteVisualization", () => {
    it("should successfully delete a visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();

      vi.spyOn(deleteExperimentVisualizationUseCase, "execute").mockResolvedValue(
        success(undefined),
      );

      // Act & Assert
      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.experiments.deleteExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NO_CONTENT);
    });

    it("should handle errors when deleting visualization", async () => {
      // Arrange
      const experimentId = readableExperimentId;
      const visualizationId = faker.string.uuid();
      const errorMessage = "Visualization not found";

      vi.spyOn(deleteExperimentVisualizationUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound(errorMessage)),
      );

      // Act & Assert
      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.experiments.deleteExperimentVisualization, {
            id: experimentId,
            visualizationId: visualizationId,
          }),
        )
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect((response) => {
          expect(response.body).toHaveProperty("message", errorMessage);
        });
    });
  });

  describe("experiment ownership", () => {
    it("treats a private chart like a missing chart on direct and continuation reads", async () => {
      const otherUserId = await testApp.createTestUser({});
      const { experiment: otherExperiment } = await testApp.createExperiment({
        name: "Private experiment",
        userId: otherUserId,
        visibility: "private",
      });
      const visualizationId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentVisualization, {
        id: readableExperimentId,
        visualizationId,
      });
      const get = () => testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
      const list = testApp.resolveOrpcPath(
        contract.experiments.listExperimentVisualizationSummaries,
        {
          id: readableExperimentId,
        },
      );
      const continuation = () =>
        testApp
          .get(list)
          .query({ afterId: visualizationId })
          .withAuth(testUserId)
          .expect(StatusCodes.CONFLICT);
      const missing = await get();
      const missingCursor = await continuation();

      const chart = createTestVisualizationData();
      await testApp.database.insert(experimentVisualizations).values({
        ...chart,
        config: chart.config ?? {},
        id: visualizationId,
        experimentId: otherExperiment.id,
        createdBy: otherUserId,
      });

      const foreign = await get();
      expect(foreign.body).toEqual(missing.body);
      expect((await continuation()).body).toEqual(missingCursor.body);
    });

    it.each(["update", "delete"] as const)(
      "returns the same 404 for a missing chart and a chart from another experiment on %s",
      async (action) => {
        const otherUserId = await testApp.createTestUser({});
        const { experiment: otherExperiment } = await testApp.createExperiment({
          name: "Private experiment",
          userId: otherUserId,
          visibility: "private",
        });
        const authorization = testApp.module.get(AuthorizationService);
        expect(
          await authorization.can(testUserId, {
            resourceType: "experiment",
            resourceId: readableExperimentId,
            action: "manage",
          }),
        ).toMatchObject({ allow: true });
        expect(
          await authorization.can(testUserId, {
            resourceType: "experiment",
            resourceId: otherExperiment.id,
            action: "read",
          }),
        ).toMatchObject({ allow: false });

        const repository = testApp.module.get(ExperimentVisualizationRepository);
        const created = await repository.create(
          otherExperiment.id,
          createTestVisualizationData(),
          otherUserId,
        );
        assertSuccess(created);
        const visualization = created.value[0];
        const writeSpy = vi.spyOn(repository, action);
        const sendRequest = (visualizationId: string) => {
          const params = { id: readableExperimentId, visualizationId };
          return action === "update"
            ? testApp
                .patch(
                  testApp.resolveOrpcPath(
                    contract.experiments.updateExperimentVisualization,
                    params,
                  ),
                )
                .withAuth(testUserId)
                .send(createTestVisualizationData({ name: "Changed name" }))
            : testApp
                .delete(
                  testApp.resolveOrpcPath(
                    contract.experiments.deleteExperimentVisualization,
                    params,
                  ),
                )
                .withAuth(testUserId);
        };

        const mismatchResponse = await sendRequest(visualization.id).expect(StatusCodes.NOT_FOUND);
        const missingId = faker.string.uuid();
        const missingResponse = await sendRequest(missingId).expect(StatusCodes.NOT_FOUND);

        expect(missingResponse.body).toHaveProperty(
          "message",
          `Visualization with ID ${missingId} not found`,
        );
        expect(mismatchResponse.body).toEqual({
          ...missingResponse.body,
          message: `Visualization with ID ${visualization.id} not found`,
        });
        expect(writeSpy).not.toHaveBeenCalled();
        const unchanged = await repository.findById(visualization.id);
        assertSuccess(unchanged);
        expect(unchanged.value).toEqual(visualization);
      },
    );

    it("lets an experiment admin update and delete another user's chart using an uppercase experiment ID", async () => {
      const adminId = await testApp.createTestUser({});
      await testApp.addExperimentAdmin(readableExperimentId, adminId);
      const repository = testApp.module.get(ExperimentVisualizationRepository);
      const created = await repository.create(
        readableExperimentId,
        createTestVisualizationData(),
        testUserId,
      );
      assertSuccess(created);
      const visualization = created.value[0];
      const params = { id: readableExperimentId.toUpperCase(), visualizationId: visualization.id };

      const response = await testApp
        .patch(testApp.resolveOrpcPath(contract.experiments.updateExperimentVisualization, params))
        .withAuth(adminId)
        .send(createTestVisualizationData({ name: "Updated name" }))
        .expect(StatusCodes.OK);
      expect(response.body).toMatchObject({ id: visualization.id, name: "Updated name" });
      const updated = await repository.findById(visualization.id);
      assertSuccess(updated);
      expect(updated.value).toMatchObject({ name: "Updated name" });

      await testApp
        .delete(testApp.resolveOrpcPath(contract.experiments.deleteExperimentVisualization, params))
        .withAuth(adminId)
        .expect(StatusCodes.NO_CONTENT);
      const deleted = await repository.findById(visualization.id);
      assertSuccess(deleted);
      expect(deleted.value).toBeNull();
    });
  });

  describe("authorization", () => {
    it.each([
      {
        name: "list visualizations",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.experiments.listExperimentVisualizations, {
                id: experimentId,
              }),
            )
            .withAuth(userId),
      },
      {
        name: "create visualization",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .post(
              testApp.resolveOrpcPath(contract.experiments.createExperimentVisualization, {
                id: experimentId,
              }),
            )
            .withAuth(userId)
            .send(createTestVisualizationData()),
      },
      {
        name: "get visualization",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.experiments.getExperimentVisualization, {
                id: experimentId,
                visualizationId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
      {
        name: "update visualization",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .patch(
              testApp.resolveOrpcPath(contract.experiments.updateExperimentVisualization, {
                id: experimentId,
                visualizationId: faker.string.uuid(),
              }),
            )
            .withAuth(userId)
            .send(createTestVisualizationData()),
      },
      {
        name: "delete visualization",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .delete(
              testApp.resolveOrpcPath(contract.experiments.deleteExperimentVisualization, {
                id: experimentId,
                visualizationId: faker.string.uuid(),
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
