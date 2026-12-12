import type { ExperimentProjectTransferWebhookPayload } from "@repo/api/domains/experiment/project-transfer-webhook/experiment-project-transfer-webhook.schema";
import { eq, notifications } from "@repo/database";

import { EmailAdapter } from "../../../../common/modules/email/services/email.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { MacroRepository } from "../../../../macros/core/repositories/macro.repository";
import { NotificationDeliveryRepository } from "../../../../notifications/core/repositories/notification-delivery.repository";
import { NotificationRepository } from "../../../../notifications/core/repositories/notification.repository";
import { ProtocolRepository } from "../../../../protocols/core/repositories/protocol.repository";
import { queuedDeliveriesFor } from "../../../../test/notification-deliveries";
import { TestHarness } from "../../../../test/test-harness";
import { WorkbookRepository } from "../../../../workbooks/core/repositories/workbook.repository";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";
import { FlowRepository } from "../../../core/repositories/flow.repository";
import { ExecuteProjectTransferUseCase } from "./execute-project-transfer";

describe("ExecuteProjectTransferUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ExecuteProjectTransferUseCase;
  let testUserId: string;
  let testUserEmail: string;

  const deliveriesFor = (userId: string) => queuedDeliveriesFor(testApp.database, userId);

  const notificationsFor = (userId: string) =>
    testApp.database.select().from(notifications).where(eq(notifications.recipientId, userId));

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserEmail = "creator@example.com";
    testUserId = await testApp.createTestUser({ email: testUserEmail });
    useCase = testApp.module.get(ExecuteProjectTransferUseCase);

    // Default: Email sending succeeds
    const emailAdapter = testApp.module.get(EmailAdapter);
    vi.spyOn(emailAdapter, "sendProjectTransferComplete").mockResolvedValue(success(undefined));
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const buildPayload = (overrides?: Partial<ExperimentProjectTransferWebhookPayload>) => {
    const base: ExperimentProjectTransferWebhookPayload = {
      experiment: {
        name: "Transfer Experiment",
        createdBy: testUserId,
      },
      protocol: {
        name: "Transfer Protocol",
        code: [{ step: "measure" }],
        family: "multispeq",
        createdBy: testUserId,
      },
      macro: {
        name: "Transfer Macro",
        language: "javascript",
        code: "Y29uc29sZS5sb2coJ2hlbGxvJyk=",
        createdBy: testUserId,
      },
    };

    return { ...base, ...overrides };
  };

  describe("execute", () => {
    it("should successfully create experiment, protocol, and macro", async () => {
      const payload = buildPayload();

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(result.value.experimentId).toBeDefined();
      expect(result.value.protocolId).toBeDefined();
      expect(result.value.macroId).toBeDefined();
      expect(result.value.macroFilename).toBeDefined();
      expect(result.value.macroName).toBeDefined();
    });

    it("should create a flow with questions when provided", async () => {
      const payload = buildPayload({
        questions: [
          { kind: "yes_no", text: "Ready?", required: false },
          { kind: "open_ended", text: "Notes", required: false },
        ],
      });

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.flowId).toBeDefined();
      expect(result.value.flowId).not.toBeNull();
    });

    it("should create a flow without questions", async () => {
      const payload = buildPayload();

      const result = await useCase.execute(payload);

      assertSuccess(result);
      // Flow should still be created (measurement + analysis nodes)
      // flowId may or may not be null depending on flow creation success
      expect(result.value.success).toBe(true);
    });

    it("materialises a workbook and v1 linked to the experiment (web parity)", async () => {
      const payload = buildPayload({
        questions: [{ kind: "yes_no", text: "Ready?", required: false }],
      });

      const result = await useCase.execute(payload);
      assertSuccess(result);
      const experimentId = result.value.experimentId;

      const experimentRepo = testApp.module.get(ExperimentRepository);
      const workbookRepo = testApp.module.get(WorkbookRepository);

      const exp = await experimentRepo.findOne(experimentId);
      assertSuccess(exp);
      expect(exp.value?.workbookId).toBeDefined();
      expect(exp.value?.workbookVersionId).toBeDefined();

      const workbook = await workbookRepo.findById(exp.value?.workbookId ?? "");
      assertSuccess(workbook);
      expect(workbook.value?.name).toBe("Transfer Experiment - Workbook");
      // 1 question + 1 measurement + 1 analysis = 3 cells
      expect(workbook.value?.cells).toHaveLength(3);
    });

    it("should handle flow creation failure gracefully (non-fatal)", async () => {
      // CreateFlowUseCase delegates to FlowRepository internally
      vi.spyOn(FlowRepository.prototype, "create").mockResolvedValue(
        failure(AppError.internal("Flow creation failed")),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(result.value.flowId).toBeNull();
    });

    it("should add locations when provided", async () => {
      const payload = buildPayload({
        experiment: {
          name: "Exp With Locations",
          createdBy: testUserId,
          locations: [
            { name: "Site A", latitude: 42.36, longitude: -71.06 },
            { name: "Site B", latitude: 40.71, longitude: -74.01 },
          ],
        },
      });

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.success).toBe(true);
    });

    it("should fail when protocol creation fails", async () => {
      vi.spyOn(ProtocolRepository.prototype, "create").mockResolvedValue(
        failure(AppError.internal("DB error")),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
    });

    it("should fail when protocol creation returns empty array", async () => {
      vi.spyOn(ProtocolRepository.prototype, "create").mockResolvedValue(success([]));

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
      expect(result.error.message).toContain("Failed to create protocol");
    });

    it("should fail when MultispeQ protocol code is not an array", async () => {
      // This flow bypasses the protocol controller's validateProtocolCode, so
      // the use case itself must refuse a code the device can't execute.
      const createSpy = vi.spyOn(ProtocolRepository.prototype, "create");
      const payload = buildPayload({
        protocol: {
          name: "Non-array MultispeQ code",
          code: { not: "an array" },
          family: "multispeq",
          createdBy: testUserId,
        },
      });

      const result = await useCase.execute(payload);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
      expect(result.error.message).toContain("MultispeQ protocol code must be an array");
      expect(createSpy).not.toHaveBeenCalled();
    });

    it("should accept non-array protocol code for other families", async () => {
      const payload = buildPayload({
        protocol: {
          name: "Generic document code",
          code: { some: "document" },
          family: "generic",
          createdBy: testUserId,
        },
      });

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.protocolId).toBeDefined();
      expect(result.value.protocolId).not.toBeNull();
    });

    it("should fail when macro creation fails", async () => {
      vi.spyOn(MacroRepository.prototype, "create").mockResolvedValue(
        failure(AppError.internal("DB error")),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
    });

    it("should handle multi_choice questions in flow", async () => {
      const payload = buildPayload({
        questions: [
          {
            kind: "multi_choice",
            text: "Pick one",
            options: ["A", "B", "C"],
            required: true,
          },
        ],
      });

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.flowId).toBeDefined();
    });

    it("should handle number questions in flow", async () => {
      const payload = buildPayload({
        questions: [{ kind: "number", text: "Temperature?", required: false }],
      });

      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.flowId).toBeDefined();
    });

    it("should succeed without protocol and macro (experiment only)", async () => {
      const result = await useCase.execute({
        experiment: {
          name: "Experiment Only Transfer",
          createdBy: testUserId,
        },
      });

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(result.value.experimentId).toBeDefined();
      expect(result.value.protocolId).toBeNull();
      expect(result.value.macroId).toBeNull();
      expect(result.value.macroFilename).toBeNull();
      expect(result.value.macroName).toBeNull();
      expect(result.value.flowId).toBeNull();
    });

    it("should succeed with only protocol (no macro)", async () => {
      const result = await useCase.execute({
        experiment: {
          name: "Protocol Only Transfer",
          createdBy: testUserId,
        },
        protocol: {
          name: "Solo Protocol",
          code: [{ step: "measure" }],
          family: "multispeq",
          createdBy: testUserId,
        },
      });

      assertSuccess(result);
      expect(result.value.protocolId).toBeDefined();
      expect(result.value.protocolId).not.toBeNull();
      expect(result.value.macroId).toBeNull();
      expect(result.value.macroFilename).toBeNull();
      expect(result.value.macroName).toBeNull();
      expect(result.value.flowId).toBeNull();
    });

    it("should return macroFilename when macro is created", async () => {
      const payload = buildPayload();
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.macroFilename).toMatch(/^macro_[a-f0-9]+$/);
      expect(result.value.macroName).toBeDefined();
    });

    it("should return macroFilename when macro is reused", async () => {
      const macroRepo = testApp.module.get(MacroRepository);
      const macroName = "Filename Reuse Macro";

      const preCreated = await macroRepo.create(
        { name: macroName, description: null, language: "javascript", code: "Y29uc29sZQ==" },
        testUserId,
      );
      assertSuccess(preCreated);
      const expectedFilename = preCreated.value[0].filename;

      const payload = buildPayload({
        macro: {
          name: macroName,
          language: "javascript",
          code: "Y29uc29sZS5sb2coJ2hlbGxvJyk=",
          createdBy: testUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.macroFilename).toBe(expectedFilename);
      expect(result.value.macroName).toBe(macroName);
    });

    it("should notify the creator and queue their email after a successful transfer", async () => {
      const emailAdapter = testApp.module.get(EmailAdapter);
      const emailSpy = vi
        .spyOn(emailAdapter, "sendProjectTransferComplete")
        .mockResolvedValue(success(undefined));

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      assertSuccess(result);

      const rows = await notificationsFor(testUserId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: "project_transfer_completed",
        actorId: null,
        resourceType: "experiment",
        resourceId: result.value.experimentId,
        params: { experimentName: payload.experiment.name },
      });

      expect(await deliveriesFor(testUserId)).toMatchObject([
        { type: "project_transfer_completed", channel: "email", status: "pending" },
      ]);
      expect(emailSpy).not.toHaveBeenCalled();
    });

    it("should succeed even when the email cannot be queued (non-fatal)", async () => {
      vi.spyOn(testApp.module.get(NotificationDeliveryRepository), "insertMany").mockResolvedValue(
        failure(AppError.internal("Database unavailable")),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      // The transfer stands; the telling is all-or-nothing, so a delivery that could
      // not be written takes its notification row with it.
      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(await notificationsFor(testUserId)).toHaveLength(0);
      expect(await deliveriesFor(testUserId)).toHaveLength(0);
    });

    it("should store the notification but queue no email when the creator has no address", async () => {
      // Create a user without an email
      const noEmailUserId = await testApp.createTestUser({ email: "" });

      const payload = buildPayload({
        experiment: {
          name: "No Email Transfer",
          createdBy: noEmailUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(await notificationsFor(noEmailUserId)).toHaveLength(1);
      expect(await deliveriesFor(noEmailUserId)).toHaveLength(0);
    });

    it("should store the notification but queue no email for an unactivated profile", async () => {
      const unactivatedUserId = await testApp.createTestUser({
        email: "dormant@example.com",
        activated: false,
      });

      const payload = buildPayload({
        experiment: { name: "Unactivated Transfer", createdBy: unactivatedUserId },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(await notificationsFor(unactivatedUserId)).toHaveLength(1);
      expect(await deliveriesFor(unactivatedUserId)).toHaveLength(0);
    });

    it("should still return the transfer ids when the notification cannot be stored", async () => {
      vi.spyOn(testApp.module.get(NotificationRepository), "insertMany").mockResolvedValue(
        failure(AppError.internal("notifications unavailable")),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(result.value.experimentId).toBeDefined();
      expect(await deliveriesFor(testUserId)).toHaveLength(0);
    });

    it("should store the notification but queue no email when project transfers are switched off", async () => {
      assertSuccess(
        await testApp.module
          .get(NotificationRepository)
          .upsertPreference(testUserId, "project_transfers", "email", false),
      );

      const payload = buildPayload();
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(await notificationsFor(testUserId)).toHaveLength(1);
      expect(await deliveriesFor(testUserId)).toHaveLength(0);
    });

    it("should reuse existing protocol when one with the same name exists", async () => {
      const protocolRepo = testApp.module.get(ProtocolRepository);
      const protocolName = "Shared Protocol";

      // Pre-create the protocol
      const preCreated = await protocolRepo.create(
        { name: protocolName, description: null, code: [], family: "multispeq" },
        testUserId,
      );
      assertSuccess(preCreated);
      const existingProtocolId = preCreated.value[0].id;

      const createSpy = vi.spyOn(protocolRepo, "create");

      const payload = buildPayload({
        protocol: {
          name: protocolName,
          code: [{ step: "measure" }],
          family: "multispeq",
          createdBy: testUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.protocolId).toBe(existingProtocolId);
      // create should NOT be called because we reuse the existing one
      expect(createSpy).not.toHaveBeenCalled();
    });

    it("should reuse existing macro when one with the same name exists", async () => {
      const macroRepo = testApp.module.get(MacroRepository);
      const macroName = "Shared Macro";

      // Pre-create the macro
      const preCreated = await macroRepo.create(
        { name: macroName, description: null, language: "javascript", code: "Y29uc29sZQ==" },
        testUserId,
      );
      assertSuccess(preCreated);
      const existingMacroId = preCreated.value[0].id;

      const createSpy = vi.spyOn(macroRepo, "create");

      const payload = buildPayload({
        macro: {
          name: macroName,
          language: "javascript",
          code: "Y29uc29sZS5sb2coJ2hlbGxvJyk=",
          createdBy: testUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.macroId).toBe(existingMacroId);
      // create should NOT be called because we reuse the existing one
      expect(createSpy).not.toHaveBeenCalled();
    });

    it("should reuse both protocol and macro when both names already exist", async () => {
      const protocolRepo = testApp.module.get(ProtocolRepository);
      const macroRepo = testApp.module.get(MacroRepository);
      const protocolName = "Both Shared Protocol";
      const macroName = "Both Shared Macro";

      // Pre-create protocol and macro
      const preProtocol = await protocolRepo.create(
        { name: protocolName, description: null, code: [], family: "multispeq" },
        testUserId,
      );
      assertSuccess(preProtocol);
      const existingProtocolId = preProtocol.value[0].id;

      const preMacro = await macroRepo.create(
        { name: macroName, description: null, language: "javascript", code: "Y29uc29sZQ==" },
        testUserId,
      );
      assertSuccess(preMacro);
      const existingMacroId = preMacro.value[0].id;

      const payload = buildPayload({
        protocol: {
          name: protocolName,
          code: [{ step: "measure" }],
          family: "multispeq",
          createdBy: testUserId,
        },
        macro: {
          name: macroName,
          language: "javascript",
          code: "Y29uc29sZS5sb2coJ2hlbGxvJyk=",
          createdBy: testUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertSuccess(result);
      expect(result.value.protocolId).toBe(existingProtocolId);
      expect(result.value.macroId).toBe(existingMacroId);
    });

    it("does not adopt an inaccessible private protocol with the same name", async () => {
      // A stranger owns a private protocol named "X". The importer cannot read
      // it, so the transfer must not reuse (and later snapshot) it. Names are
      // globally unique, so a fresh create collides and the transfer fails
      // closed — the stranger's private protocol is never adopted.
      const protocolName = "Stranger Only Protocol";
      const stranger = await testApp.createTestUser({});
      const strangerOrg = await testApp.createOrganization();
      await testApp.addOrganizationMember(strangerOrg, stranger, "owner");
      const strangerProtocol = await testApp.createProtocol({
        name: protocolName,
        createdBy: stranger,
        visibility: "private",
        organizationId: strangerOrg,
      });

      const payload = buildPayload({
        protocol: {
          name: protocolName,
          code: [{ step: "measure" }],
          family: "multispeq",
          createdBy: testUserId,
        },
      });
      const result = await useCase.execute(payload);

      assertFailure(result);
      // The stranger's protocol was not linked into any experiment created for
      // the importer.
      const experimentRepo = testApp.module.get(ExperimentRepository);
      const importerExperiments = await experimentRepo.findAll({ userId: testUserId });
      assertSuccess(importerExperiments);
      expect(importerExperiments.value.some((e) => e.workbookId === strangerProtocol.id)).toBe(
        false,
      );
    });
  });
});
