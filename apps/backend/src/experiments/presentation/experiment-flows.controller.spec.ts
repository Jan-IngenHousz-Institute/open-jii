import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { ExperimentFlowGraph } from "@repo/api/domains/experiment/experiment.schema";
import { flows } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { TestHarness } from "../../test/test-harness";

describe("ExperimentFlowsController", () => {
  const testApp = TestHarness.App;
  let ownerId: string;
  let memberId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    ownerId = await testApp.createTestUser({});
    memberId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("GET /api/v1/experiments/:id/flow", () => {
    it("returns 404 when flow not found", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.getFlow, { id: experiment.id });
      await testApp.get(path).withAuth(ownerId).expect(StatusCodes.NOT_FOUND);
    });

    it("returns 400 for invalid experiment id", async () => {
      const path = testApp.resolveOrpcPath(contract.experiments.getFlow, { id: "not-a-uuid" });
      await testApp.get(path).withAuth(ownerId).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 401 when unauthorized", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.getFlow, { id: experiment.id });
      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    const refusedNodes: ExperimentFlowGraph["nodes"] = [
      {
        id: "n1",
        type: "question",
        name: "Leaf temperature at the youngest fully expanded leaf, on the sunlit side",
        content: { kind: "open_ended", text: "?", required: false },
        isStart: true,
      },
      { id: "n1", type: "instruction", name: "Read", content: { text: "" }, isStart: true },
    ];

    it.each(refusedNodes)("reads a stored $type that a save would refuse", async (node) => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const graph: ExperimentFlowGraph = { nodes: [node], edges: [] };
      await testApp.database.insert(flows).values({ experimentId: experiment.id, graph });
      const path = testApp.resolveOrpcPath(contract.experiments.getFlow, { id: experiment.id });

      const res = await testApp.get(path).withAuth(ownerId).expect(StatusCodes.OK);

      expect(res.body).toMatchObject({ graph });
      const updatePath = testApp.resolveOrpcPath(contract.experiments.updateFlow, {
        id: experiment.id,
      });
      await testApp.put(updatePath).withAuth(ownerId).send(graph).expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("POST /api/v1/experiments/:id/flow", () => {
    it("creates flow for admin", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      const body = testApp.sampleFlowGraph({ includeInstruction: true });
      const res = await testApp.post(path).withAuth(ownerId).send(body).expect(StatusCodes.CREATED);
      const resBody = res.body as { graph: typeof body };
      expect(resBody.graph).toEqual(body);

      // GET should now return the flow
      const getPath = testApp.resolveOrpcPath(contract.experiments.getFlow, {
        id: experiment.id,
      });
      const getRes = await testApp.get(getPath).withAuth(ownerId).expect(StatusCodes.OK);
      const getResBody = getRes.body as { graph: typeof body };
      expect(getResBody.graph).toEqual(body);
    });

    it("returns 403 when non-admin members try to create", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      await testApp.addExperimentCollaborator(experiment.id, memberId);
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      await testApp
        .post(path)
        .withAuth(memberId)
        .send(testApp.sampleFlowGraph({ includeInstruction: true }))
        .expect(StatusCodes.FORBIDDEN);
    });

    it("requires auth", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      await testApp
        .post(path)
        .withoutAuth()
        .send(testApp.sampleFlowGraph({ includeInstruction: true }))
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 400 for invalid body", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      const invalidBody = { nodes: [] }; // missing edges
      await testApp.post(path).withAuth(ownerId).send(invalidBody).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 when no nodes are provided", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      const invalidGraph = { nodes: [] as unknown[], edges: [] as unknown[] };
      await testApp.post(path).withAuth(ownerId).send(invalidGraph).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 when nodes exist but none is a start node", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      const badGraph = {
        nodes: [
          {
            id: "n1",
            type: "question" as const,
            name: "Q1",
            content: { kind: "yes_no" as const, text: "Q1" },
            // isStart omitted -> false by default
          },
        ],
        edges: [],
      };
      await testApp.post(path).withAuth(ownerId).send(badGraph).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 404 when experiment does not exist", async () => {
      const nonExistentId = "00000000-0000-0000-0000-000000000000";
      const path = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: nonExistentId,
      });
      await testApp
        .post(path)
        .withAuth(ownerId)
        .send(testApp.sampleFlowGraph({ includeInstruction: true }))
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("PUT /api/v1/experiments/:id/flow", () => {
    it("updates flow for admin", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      // create first
      const createPath = testApp.resolveOrpcPath(contract.experiments.createFlow, {
        id: experiment.id,
      });
      const body = testApp.sampleFlowGraph({ includeInstruction: true });
      await testApp.post(createPath).withAuth(ownerId).send(body).expect(StatusCodes.CREATED);

      const updatePath = testApp.resolveOrpcPath(contract.experiments.updateFlow, {
        id: experiment.id,
      });
      const updated = { ...body, edges: [{ id: "e1", source: "n1", target: "n1" }] } as typeof body;
      const res = await testApp
        .put(updatePath)
        .withAuth(ownerId)
        .send(updated)
        .expect(StatusCodes.OK);
      const resBody = res.body as { graph: typeof body };
      expect(resBody.graph).toEqual(updated);
    });

    it("returns 404 when updating without existing flow", async () => {
      const { experiment } = await testApp.createExperiment({ name: "Exp", userId: ownerId });
      const updatePath = testApp.resolveOrpcPath(contract.experiments.updateFlow, {
        id: experiment.id,
      });
      await testApp
        .put(updatePath)
        .withAuth(ownerId)
        .send(testApp.sampleFlowGraph({ includeInstruction: true }))
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("authorization", () => {
    it.each([
      {
        name: "get flow",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.experiments.getFlow, { id: experimentId }))
            .withAuth(userId),
      },
      {
        name: "create flow",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.experiments.createFlow, { id: experimentId }))
            .withAuth(userId)
            .send(testApp.sampleFlowGraph({ includeInstruction: true })),
      },
      {
        name: "update flow",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .put(testApp.resolveOrpcPath(contract.experiments.updateFlow, { id: experimentId }))
            .withAuth(userId)
            .send(testApp.sampleFlowGraph({ includeInstruction: true })),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const { experiment } = await testApp.createExperiment({
        name: "Guarded private experiment",
        userId: ownerId,
        visibility: "private",
      });
      const canSpy = vi.spyOn(testApp.module.get(AuthorizationService), "can");

      await request(experiment.id, memberId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledTimes(1);
      expect(canSpy).toHaveBeenCalledWith(memberId, {
        resourceType: "experiment",
        resourceId: experiment.id,
        action,
      });
    });
  });
});
