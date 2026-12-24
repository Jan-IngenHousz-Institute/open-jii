import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { BLOCK_REPLIES_MAX_CHARS } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationDefinition,
  CalibrationDefinitionRunChart,
  CalibrationDefinitionRunPage,
  CalibrationRun,
  CalibrationRunDetail,
  ActiveDeviceCalibration,
  DeviceCalibration,
  DeviceCalibrationSummary,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationDefinitions, eq, experimentDevices, organizations } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { AwsAdapter } from "../../common/modules/aws/aws.adapter";
import { success } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "par_raw", as: "par_raw" }],
    },
  ],
  verify: [
    {
      kind: "read",
      series: "par_check",
      read: [{ instrument: "dut", command: "par", as: "par" }],
    },
  ],
};

const DEFINITION_BODY = {
  family: "minipar",
  name: "PAR bench calibration",
  captureProcedure: PROCEDURE,
  script: "submit({})",
  outputSchema: { blocks: { par: { spec: { type: "number" } } } },
};

const LIGHT_METER = {
  name: "Growth chamber light meter",
  identityCommand: "*IDN?",
  identityText: "ACME,LS-100,",
  baudRate: 9600,
  lineEnding: "lf",
  setpoints: [],
  readings: [{ name: "light_umol", unit: "umol/m2/s", command: "READ?", pattern: "^([0-9.]+)$" }],
  isReference: true,
  safeCommand: "ABORT",
};

const PAYLOAD = { par_sweep: [{ par_raw: 148.2 }] };

const PARAMS = { lamp_output: 1523.456789, fixture_id: "FX-07", dark_corrected: true };

const PAR_EXCHANGES = {
  par: [
    { command: "cal_par_slope,1.19", reply: "1.19" },
    { command: "get_cal_par", reply: "slope=1.190000" },
  ],
};

const COMPUTED = {
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
};

describe("IotCalibrationRunController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let deviceId: string;
  let analyticsAdapter: MockAnalyticsAdapter;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    analyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);
    const awsAdapter = testApp.module.get(AwsAdapter);
    vi.spyOn(awsAdapter, "getCalibrationSandboxFunctionName").mockReturnValue("test-calibration");
    vi.spyOn(awsAdapter, "invokeLambda").mockResolvedValue(
      success({ statusCode: 200, payload: COMPUTED }),
    );

    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    deviceId = device.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function createDefinition(
    body: object = DEFINITION_BODY,
  ): Promise<SuperTestResponse<CalibrationDefinition>> {
    return testApp
      .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
      .withAuth(userId)
      .send(body)
      .expect(StatusCodes.CREATED);
  }

  async function createRun(
    definitionId: string,
    definitionVersion?: number,
  ): Promise<SuperTestResponse<CalibrationRun>> {
    return testApp
      .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
      .withAuth(userId)
      .send({
        definitionId,
        definitionVersion,
        payload: PAYLOAD,
        preInfo: { helloReply: "MiniPAR 1.03" },
      })
      .expect(StatusCodes.CREATED);
  }

  async function releaseDefinition(definitionId: string) {
    await testApp
      .post(testApp.resolveOrpcPath(contract.iot.releaseCalibrationDefinition, { definitionId }))
      .withAuth(userId)
      .send({})
      .expect(StatusCodes.CREATED);
  }

  async function approveRun(runId: string): Promise<SuperTestResponse<DeviceCalibration>> {
    return testApp
      .post(testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, { runId }))
      .withAuth(userId)
      .send({})
      .expect(StatusCodes.CREATED);
  }
  describe("calibration runs", () => {
    let definitionId: string;

    beforeEach(async () => {
      definitionId = (await createDefinition()).body.id;
      await releaseDefinition(definitionId);
    });

    it("records a computed run for the device (201)", async () => {
      const response = await createRun(definitionId, 1);

      expect(response.body.status).toBe("computed");
      expect(response.body.deviceId).toBe(deviceId);
      expect(response.body.definitionVersion).toBe(1);
      expect(response.body.preInfo).toEqual({ helloReply: "MiniPAR 1.03" });
      expect(response.body.blocks).toEqual(COMPUTED.blocks);
    });

    it("returns 400 when the payload misses a required series", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: {} })
        .expect(StatusCodes.BAD_REQUEST);
    });

    // A public procedure, so the device is the only thing the outsider cannot reach.
    it("returns 403 for a run on another user's private device", async () => {
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
      const publicDefinitionId = (
        await createDefinition({ ...DEFINITION_BODY, visibility: "public" })
      ).body.id;

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
            definitionId: publicDefinitionId,
          }),
        )
        .withAuth(outsider)
        .expect(StatusCodes.OK);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(outsider)
        .send({ definitionId: publicDefinitionId, definitionVersion: 1, payload: PAYLOAD })
        .expect(StatusCodes.FORBIDDEN);
    });

    describe("in production", () => {
      beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it("returns 400 UNIT_MISMATCH with both serials for another unit's run", async () => {
        const device = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "minipar",
          serialNumber: "A4:CF:12:AA:93:B0",
        });

        const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId: device.id }))
          .withAuth(userId)
          .send({
            definitionId,
            definitionVersion: 1,
            payload: PAYLOAD,
            reportedSerial: "a4cf12aa93b1",
          })
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body.message).toContain("reports serial");
        expect(response.body.data).toEqual({
          code: "UNIT_MISMATCH",
          details: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" },
        });
      });

      it("returns 400 OUTPUT_SCHEMA_FAILED with each check's values for a run past its bounds", async () => {
        const bounded = await createDefinition({
          ...DEFINITION_BODY,
          outputSchema: { blocks: { par: { spec: { type: "number", min: 0.1, max: 10 } } } },
        });
        await releaseDefinition(bounded.body.id);
        vi.spyOn(testApp.module.get(AwsAdapter), "invokeLambda").mockResolvedValue(
          success({
            statusCode: 200,
            payload: {
              status: "computed",
              blocks: { par: { status: "computed", coefficients: { spec: 24.5 } } },
            },
          }),
        );
        const run = await createRun(bounded.body.id, 1);

        const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, { runId: run.body.id }))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body.message).toContain("above the allowed maximum");
        expect(response.body.data).toEqual({
          code: "OUTPUT_SCHEMA_FAILED",
          details: {
            checks: [
              {
                code: "COEFFICIENT_ABOVE_MAX",
                values: { coefficient: "par.spec", value: 24.5, max: 10 },
              },
            ],
          },
        });
      });

      it("returns 409 CALIBRATION_SUPERSEDED with its time for a replaced calibration", async () => {
        const replaced = await approveRun((await createRun(definitionId, 1)).body.id);
        await approveRun((await createRun(definitionId, 1)).body.id);

        const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
          .post(
            testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
              calibrationId: replaced.body.id,
            }),
          )
          .withAuth(userId)
          .send({
            writeId: crypto.randomUUID(),
            writeResults: { par: { verified: true } },
            exchanges: {},
          })
          .expect(StatusCodes.CONFLICT);

        const history: SuperTestResponse<DeviceCalibration[]> = await testApp
          .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        const supersededAt = history.body.find((row) => row.id === replaced.body.id)?.supersededAt;

        expect(supersededAt).toEqual(expect.any(String));
        expect(response.body.data).toEqual({
          code: "CALIBRATION_SUPERSEDED",
          details: { supersededAt },
        });
      });

      it("returns 400 FIRMWARE_OUT_OF_RANGE for firmware past the named version's newest", async () => {
        const ranged = (await createDefinition({ ...DEFINITION_BODY, maxFirmwareVersion: "1.05" }))
          .body.id;
        await releaseDefinition(ranged);

        const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
          .withAuth(userId)
          .send({
            definitionId: ranged,
            definitionVersion: 1,
            payload: PAYLOAD,
            firmwareVersion: "1.06",
          })
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body.data).toEqual({
          code: "FIRMWARE_OUT_OF_RANGE",
          details: {
            firmwareVersion: "1.06",
            ranges: [{ version: 1, minFirmwareVersion: null, maxFirmwareVersion: "1.05" }],
          },
        });
      });

      describe("on a device marked as a bench reference", () => {
        let referenceId: string;

        const refusal = {
          code: "BENCH_REFERENCE",
          details: { deviceSerial: "A4:CF:12:AA:93:B0" },
        };

        beforeEach(async () => {
          const reference = await testApp.createIotDevice({
            createdBy: userId,
            deviceType: "minipar",
            serialNumber: "A4:CF:12:AA:93:B0",
          });
          referenceId = reference.id;
          await testApp
            .post(
              testApp.resolveOrpcPath(contract.iot.markIotDeviceBenchReference, {
                deviceId: referenceId,
              }),
            )
            .withAuth(userId)
            .expect(StatusCodes.OK);
        });

        async function removeMark() {
          await testApp
            .delete(
              testApp.resolveOrpcPath(contract.iot.unmarkIotDeviceBenchReference, {
                deviceId: referenceId,
              }),
            )
            .withAuth(userId)
            .expect(StatusCodes.OK);
        }

        it("returns 409 BENCH_REFERENCE with the serial for a run, then takes it once the mark is removed", async () => {
          const path = testApp.resolveOrpcPath(contract.iot.createCalibrationRun, {
            deviceId: referenceId,
          });
          const body = { definitionId, definitionVersion: 1, payload: PAYLOAD };

          const refused: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
            .post(path)
            .withAuth(userId)
            .send(body)
            .expect(StatusCodes.CONFLICT);
          await removeMark();
          const recorded: SuperTestResponse<CalibrationRun> = await testApp
            .post(path)
            .withAuth(userId)
            .send(body)
            .expect(StatusCodes.CREATED);

          expect(refused.body.message).toContain("bench reference");
          expect(refused.body.data).toEqual(refusal);
          expect(recorded.body.status).toBe("computed");
        });

        it("returns 409 BENCH_REFERENCE with the serial for an external run, then takes it once the mark is removed", async () => {
          const path = testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, {
            deviceId: referenceId,
          });
          const body = { definitionId, blocks: COMPUTED.blocks };

          const refused: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
            .post(path)
            .withAuth(userId)
            .send(body)
            .expect(StatusCodes.CONFLICT);
          await removeMark();
          const recorded: SuperTestResponse<CalibrationRun> = await testApp
            .post(path)
            .withAuth(userId)
            .send(body)
            .expect(StatusCodes.CREATED);

          expect(refused.body.message).toContain("bench reference");
          expect(refused.body.data).toEqual(refusal);
          expect(recorded.body.inputSource).toBe("external_bench");
        });
      });

      it("returns 400 NO_OPEN_DRAFT for a test run sent after its draft was released", async () => {
        const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
          .withAuth(userId)
          .send({ definitionId, payload: PAYLOAD })
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body.data).toEqual({
          code: "NO_OPEN_DRAFT",
          details: { definitionName: "PAR bench calibration" },
        });
      });
    });

    // Calibrate on a device keeps running version 1 while version 2 is a draft.
    it("records the version a run names while a new version is open as a draft (201)", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, { definitionId }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.OK);

      const numbered: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD })
        .expect(StatusCodes.CREATED);
      const unnumbered = await createRun(definitionId);

      expect(numbered.body).toMatchObject({ definitionVersion: 1, status: "computed" });
      expect(numbered.body.definitionVersionId).not.toBeNull();
      expect(unnumbered.body).toMatchObject({ definitionVersion: null, definitionVersionId: null });
      await approveRun(numbered.body.id);
    });

    // An external bench brings its own blocks; the platform records them
    // without invoking the script.
    it("records an externally computed run (201)", async () => {
      const response: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, blocks: COMPUTED.blocks, postInfo: { helloReply: "done" } })
        .expect(StatusCodes.CREATED);

      expect(response.body.inputSource).toBe("external_bench");
      expect(response.body.status).toBe("computed");
      expect(response.body.postInfo).toEqual({ helloReply: "done" });
    });

    it("returns 400 for external blocks the schema does not declare", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({
          definitionId,
          blocks: { led: { status: "computed", coefficients: { act: 1 } } },
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 for an external run with more run settings than the cap", async () => {
      const params = Object.fromEntries(
        Array.from({ length: 65 }, (_, index) => [`setting_${index}`, index]),
      );

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, blocks: COMPUTED.blocks, params })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 404 for a run nobody recorded", async () => {
      const runId = crypto.randomUUID();

      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId }))
        .withAuth(userId)
        .expect(StatusCodes.NOT_FOUND);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, { runId }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.NOT_FOUND);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, { runId }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.NOT_FOUND);
    });

    it("lists and fetches the device's runs (200)", async () => {
      const created = await createRun(definitionId, 1);

      const list: SuperTestResponse<CalibrationRun[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(list.body.map((run) => run.id)).toEqual([created.body.id]);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.id).toBe(created.body.id);
      expect(single.body.requestedByName).toBe("Bench Operator");
      expect(single.body.reviewedByName).toBeNull();

      // The readings a fit was computed from are what lets anyone re-derive or argue with
      // it later, so one run carries them. The list is read on every device page and does
      // not.
      expect(single.body.payload).toEqual(PAYLOAD);
      expect(list.body[0]).not.toHaveProperty("payload");
    });

    describe("across devices", () => {
      const runsPath = (id: string) =>
        testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitionRuns, { definitionId: id });
      const chartPath = (id: string) =>
        testApp.resolveOrpcPath(contract.iot.getCalibrationDefinitionRunChart, {
          definitionId: id,
        });

      it("lists the calibration's runs on the caller's devices, newest first, without the readings (200)", async () => {
        const first = await createRun(definitionId, 1);
        const otherDevice = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "minipar",
          name: null,
          serialNumber: "MP-0002",
        });
        const second: SuperTestResponse<CalibrationRun> = await testApp
          .post(
            testApp.resolveOrpcPath(contract.iot.createCalibrationRun, {
              deviceId: otherDevice.id,
            }),
          )
          .withAuth(userId)
          .send({ definitionId, definitionVersion: 1, payload: PAYLOAD })
          .expect(StatusCodes.CREATED);

        const response: SuperTestResponse<CalibrationDefinitionRunPage> = await testApp
          .get(runsPath(definitionId))
          .withAuth(userId)
          .expect(StatusCodes.OK);

        expect(response.body).toMatchObject({
          page: 1,
          pageSize: 20,
          totalPages: 1,
          totalCount: 2,
          testRunCount: 0,
        });
        expect(response.body.items).toMatchObject([
          { id: second.body.id, deviceId: otherDevice.id, deviceName: "MP-0002" },
          {
            id: first.body.id,
            deviceId,
            deviceName: "Test device",
            definitionVersion: 1,
            status: "computed",
            requestedByName: "Bench Operator",
            blocks: { par: { status: "computed", coefficients: { spec: 1.19 }, r2: null } },
            writtenToDeviceAt: null,
          },
        ]);
        expect(response.body.items[0]).not.toHaveProperty("payload");
        expect(response.body.items[0]).not.toHaveProperty("preInfo");

        const secondPage: SuperTestResponse<CalibrationDefinitionRunPage> = await testApp
          .get(runsPath(definitionId))
          .query({ page: 2, pageSize: 1 })
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(secondPage.body).toMatchObject({ page: 2, totalPages: 2, totalCount: 2 });
        expect(secondPage.body.items.map((run) => run.id)).toEqual([first.body.id]);
      });

      it("draws the same runs without their people and instruments, test runs only when asked (200)", async () => {
        const run = await createRun(definitionId, 1);
        await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, { definitionId }))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.OK);
        const testRun = await createRun(definitionId);

        const chartFor = async (query: object) => {
          const response: SuperTestResponse<CalibrationDefinitionRunChart> = await testApp
            .get(chartPath(definitionId))
            .query(query)
            .withAuth(userId)
            .expect(StatusCodes.OK);
          return response.body;
        };

        expect(await chartFor({})).toEqual({
          runs: [
            {
              id: run.body.id,
              deviceId,
              deviceName: "Test device",
              createdAt: run.body.createdAt,
              blocks: { par: { spec: 1.19 } },
            },
          ],
          totalCount: 1,
        });
        const withTestRuns = await chartFor({ testRuns: "true" });
        expect(withTestRuns.runs.map(({ id }) => id)).toEqual([testRun.body.id, run.body.id]);

        const listed: SuperTestResponse<CalibrationDefinitionRunPage> = await testApp
          .get(runsPath(definitionId))
          .query({ testRuns: "true" })
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(listed.body).toMatchObject({ totalCount: 2, testRunCount: 1 });
      });

      // As the calibration's other reads: a private one is refused to whoever cannot read it.
      it("returns 403 to a caller who cannot read the calibration, and 404 for none", async () => {
        await createRun(definitionId, 1);
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
        await testApp.database
          .update(calibrationDefinitions)
          .set({ visibility: "private" })
          .where(eq(calibrationDefinitions.id, definitionId));

        for (const path of [runsPath, chartPath]) {
          await testApp.get(path(definitionId)).withAuth(outsider).expect(StatusCodes.FORBIDDEN);
          await testApp
            .get(path(crypto.randomUUID()))
            .withAuth(userId)
            .expect(StatusCodes.NOT_FOUND);
        }
      });
    });

    // The fit script read these values, so a reviewer needs them beside the fit. Like the
    // readings, they stay off the list every device page reads.
    it("returns the run settings with the single run and leaves them off the list (200)", async () => {
      const created: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD, params: PARAMS })
        .expect(StatusCodes.CREATED);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.params).toEqual(PARAMS);

      const list: SuperTestResponse<CalibrationRun[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(list.body.map((run) => run.id)).toEqual([created.body.id]);
      expect(list.body[0]).not.toHaveProperty("params");
    });

    it("returns the run settings an external bench recorded (200)", async () => {
      const created: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, blocks: COMPUTED.blocks, params: PARAMS })
        .expect(StatusCodes.CREATED);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.params).toEqual(PARAMS);
    });

    it("returns no run settings for a run started without them (200)", async () => {
      const created = await createRun(definitionId, 1);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.params).toBeNull();
    });

    it("returns the bench instruments a run recorded, with the run and in the list (200)", async () => {
      const instruments = [
        {
          role: "lamp",
          connected: true,
          model: "kiprim-dc",
          identityLine: "KIPRIM,DC310S,25011669,FV:V5.2.0",
          acceptedByOperator: false,
        },
        { role: "par_ref", connected: false },
      ];

      const created: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD, instruments })
        .expect(StatusCodes.CREATED);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.instruments).toEqual(instruments);

      const list: SuperTestResponse<CalibrationRun[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(list.body[0].instruments).toEqual(instruments);
    });

    it("returns the sitting a run was recorded in, with the run and in the list (200)", async () => {
      const sittingId = crypto.randomUUID();

      const created: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD, sittingId })
        .expect(StatusCodes.CREATED);
      expect(created.body.sittingId).toBe(sittingId);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.sittingId).toBe(sittingId);

      const list: SuperTestResponse<CalibrationRun[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(list.body[0].sittingId).toBe(sittingId);
    });

    it("returns 400 for a sitting id that is not a UUID", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD, sittingId: "tray-1" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    describe("with an instrument the lab declared", () => {
      let declarationId: string;
      let declaredDefinitionId: string;

      const measuredWith = (revision: number) => [
        {
          role: "par_ref",
          connected: true,
          model: `declared:${declarationId}`,
          identityLine: "ACME,LS-100,SN0007,1.04",
          acceptedByOperator: false,
          declaration: { id: declarationId, revision },
        },
      ];

      const postRun = (instruments: object[]) =>
        testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
          .withAuth(userId)
          .send({
            definitionId: declaredDefinitionId,
            definitionVersion: 1,
            payload: PAYLOAD,
            instruments,
          });

      beforeEach(async () => {
        const declared: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createBenchInstrumentDeclaration))
          .withAuth(userId)
          .send(LIGHT_METER)
          .expect(StatusCodes.CREATED);
        declarationId = declared.body.id;

        const definition = await createDefinition({
          ...DEFINITION_BODY,
          name: "PAR against the lab's meter",
          captureProcedure: {
            ...PROCEDURE,
            instruments: [
              { role: "dut" },
              {
                role: "par_ref",
                handshake: "ACME",
                declaration: { id: declarationId, revision: 1 },
              },
            ],
          },
        });
        declaredDefinitionId = definition.body.id;
        await releaseDefinition(declaredDefinitionId);
      });

      it("returns its name with the run and in the calibration's runs (200)", async () => {
        const created: SuperTestResponse<CalibrationRun> = await postRun(measuredWith(1)).expect(
          StatusCodes.CREATED,
        );
        const named = {
          id: declarationId,
          revision: 1,
          name: "Growth chamber light meter",
          isReference: true,
        };

        const single: SuperTestResponse<CalibrationRunDetail> = await testApp
          .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(single.body.instruments).toEqual([{ ...measuredWith(1)[0], declaration: named }]);

        const list: SuperTestResponse<CalibrationDefinitionRunPage> = await testApp
          .get(
            testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitionRuns, {
              definitionId: declaredDefinitionId,
            }),
          )
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(list.body.items[0].instruments).toMatchObject([{ declaration: named }]);
      });

      it("returns its name after the organization that declared it was deleted (200)", async () => {
        const organizationId = await testApp.createOrganization("Photosynthesis Lab");
        await testApp.addOrganizationMember(organizationId, userId, "owner");
        const declared: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createBenchInstrumentDeclaration))
          .withAuth(userId)
          .send({ ...LIGHT_METER, organizationId })
          .expect(StatusCodes.CREATED);
        const declaration = { id: declared.body.id, revision: 1 };
        const openRole = await createDefinition({
          ...DEFINITION_BODY,
          name: "PAR against any meter",
          captureProcedure: {
            ...PROCEDURE,
            instruments: [{ role: "dut" }, { role: "par_ref", handshake: "ACME" }],
          },
        });
        declaredDefinitionId = openRole.body.id;
        await releaseDefinition(declaredDefinitionId);
        const created: SuperTestResponse<CalibrationRun> = await postRun([
          { ...measuredWith(1)[0], model: `declared:${declaration.id}`, declaration },
        ]).expect(StatusCodes.CREATED);

        await testApp.database.delete(organizations).where(eq(organizations.id, organizationId));

        const single: SuperTestResponse<CalibrationRunDetail> = await testApp
          .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(single.body.instruments).toMatchObject([
          {
            declaration: { ...declaration, name: "Growth chamber light meter", isReference: true },
          },
        ]);
      });

      it("returns 400 with the role when the run names another revision than its version", async () => {
        const refused: SuperTestResponse<{ data?: unknown }> = await postRun(
          measuredWith(2),
        ).expect(StatusCodes.BAD_REQUEST);

        expect(refused.body.data).toEqual({
          code: "RIG_INSTRUMENT_MISMATCH",
          details: { role: "par_ref" },
        });
      });
    });

    it("returns the unit's name around the write with the run and in the list (200)", async () => {
      const unitName = { before: "Bench-7", after: "Greenhouse PAR 7" };

      const created: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({ definitionId, definitionVersion: 1, payload: PAYLOAD, unitName })
        .expect(StatusCodes.CREATED);

      const single: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: created.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(single.body.unitName).toEqual(unitName);

      const list: SuperTestResponse<CalibrationRun[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(list.body[0].unitName).toEqual(unitName);
    });

    it("returns 400 for a connected bench instrument without its identity line", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(userId)
        .send({
          definitionId,
          definitionVersion: 1,
          payload: PAYLOAD,
          instruments: [
            { role: "lamp", connected: true, model: "kiprim-dc", acceptedByOperator: false },
          ],
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    // A run of a draft is a test run: it shows its fit, nothing may rely on it, and a
    // reviewer can still close it.
    describe("test runs", () => {
      let draftId: string;

      beforeEach(async () => {
        draftId = (await createDefinition({ ...DEFINITION_BODY, name: "PAR draft" })).body.id;
      });

      it("refuses to approve a test run without naming the draft (400)", async () => {
        const run = await createRun(draftId);
        expect(run.body.status).toBe("computed");
        expect(run.body.definitionVersionId).toBeNull();

        const response = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, { runId: run.body.id }))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body).toMatchObject({ data: { code: "TEST_RUN_NOT_APPROVABLE" } });
        expect(JSON.stringify(response.body)).not.toContain("PAR draft");
        const active: SuperTestResponse<ActiveDeviceCalibration | null> = await testApp
          .get(testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, { deviceId }))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(active.body).toBeNull();
      });

      it("rejects a test run like any computed run (200)", async () => {
        const run = await createRun(draftId);

        const rejected: SuperTestResponse<CalibrationRun> = await testApp
          .post(testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, { runId: run.body.id }))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.OK);

        expect(rejected.body.status).toBe("rejected");
      });
    });

    it("approves a run into the device's active calibration (201)", async () => {
      const run = await createRun(definitionId, 1);

      const applied = await approveRun(run.body.id);
      expect(applied.body.runId).toBe(run.body.id);
      expect(applied.body.blocks).toEqual({ par: { coefficients: { spec: 1.19 } } });

      // What is in force is composed per block, so it names the approval each one came
      // from rather than being one approval itself.
      const active: SuperTestResponse<ActiveDeviceCalibration | null> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(active.body?.blocks.par.calibrationId).toBe(applied.body.id);
      expect(active.body?.blocks.par.coefficients).toEqual({ spec: 1.19 });

      const history: SuperTestResponse<DeviceCalibration[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(history.body.map((row) => row.id)).toEqual([applied.body.id]);
    });

    it("reports no active calibration before any approval (200)", async () => {
      const active: SuperTestResponse<DeviceCalibration | null> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(active.body).toBeNull();
    });

    it("rejects a run (200)", async () => {
      const run = await createRun(definitionId, 1);

      const response: SuperTestResponse<CalibrationRun> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, { runId: run.body.id }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.OK);

      expect(response.body.status).toBe("rejected");
      expect(response.body.reviewedBy).toBe(userId);
    });

    it("records the device write and the post-write state (200)", async () => {
      const run = await createRun(definitionId, 1);
      const applied = await approveRun(run.body.id);

      const response: SuperTestResponse<DeviceCalibration> = await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
            calibrationId: applied.body.id,
          }),
        )
        .withAuth(userId)
        .send({
          writeId: crypto.randomUUID(),
          writeResults: { par: { verified: true } },
          exchanges: PAR_EXCHANGES,
          postInfo: { helloReply: "MiniPAR 1.03 cal_par_slope=1.19" },
          verification: { par_check: [{ par: 402.9 }] },
        })
        .expect(StatusCodes.OK);

      expect(response.body.writtenToDeviceAt).not.toBeNull();
      expect(response.body.writeResults).toEqual({ par: { verified: true } });
      expect(response.body.verification).toEqual({ par_check: [{ par: 402.9 }] });
      expect(response.body.writes).toHaveLength(1);
      expect(response.body.writes[0]).toMatchObject({
        reportedAt: response.body.writtenToDeviceAt,
        reportedBy: userId,
        reportedByName: "Bench Operator",
        reportedSerial: null,
        results: { par: { verified: true } },
        exchanges: PAR_EXCHANGES,
      });
      expect(response.body.blockWrittenAt).toEqual({ par: response.body.writtenToDeviceAt });

      const stored: SuperTestResponse<CalibrationRunDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: run.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(stored.body.postInfo).toEqual({ helloReply: "MiniPAR 1.03 cal_par_slope=1.19" });
      expect(stored.body.requestedByName).toBe("Bench Operator");
      expect(stored.body.reviewedByName).toBe("Bench Operator");

      const history: SuperTestResponse<DeviceCalibrationSummary[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(history.body[0].writes[0].reportedByName).toBe("Bench Operator");
      expect(history.body[0].writes[0]).not.toHaveProperty("exchanges");
      expect(history.body[0]).not.toHaveProperty("run");

      const ofTheRun: SuperTestResponse<DeviceCalibration> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getRunDeviceCalibration, { runId: run.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(ofTheRun.body).toEqual(response.body);
    });

    it("returns null for a run that has applied nothing yet (200)", async () => {
      const run = await createRun(definitionId, 1);

      const response: SuperTestResponse<DeviceCalibration | null> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getRunDeviceCalibration, { runId: run.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toBeNull();
    });

    it("returns 400 for a verification naming a series the verify phase does not produce", async () => {
      const run = await createRun(definitionId, 1);
      const applied = await approveRun(run.body.id);

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
            calibrationId: applied.body.id,
          }),
        )
        .withAuth(userId)
        .send({
          writeId: crypto.randomUUID(),
          writeResults: { par: { verified: true } },
          exchanges: {},
          verification: { par_sweep: [{ par_raw: 1 }] },
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 for a block whose replies go over the cap", async () => {
      const run = await createRun(definitionId, 1);
      const applied = await approveRun(run.body.id);

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
            calibrationId: applied.body.id,
          }),
        )
        .withAuth(userId)
        .send({
          writeId: crypto.randomUUID(),
          writeResults: { par: { verified: true } },
          exchanges: {
            par: [{ command: "reboot", reply: "x".repeat(BLOCK_REPLIES_MAX_CHARS + 1) }],
          },
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 for a write naming a block the calibration did not apply", async () => {
      const run = await createRun(definitionId, 1);
      const applied = await approveRun(run.body.id);

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
            calibrationId: applied.body.id,
          }),
        )
        .withAuth(userId)
        .send({
          writeId: crypto.randomUUID(),
          writeResults: { led: { verified: true } },
          exchanges: {},
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    // The calibration starts private, so a colleague who manages the device but was never
    // given the calibration cannot record a write against its procedure.
    describe("a Can edit grantee on the device", () => {
      let grantee: string;
      let calibrationId: string;

      const reportWrite = () =>
        testApp
          .post(
            testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, { calibrationId }),
          )
          .withAuth(grantee)
          .send({
            writeId: crypto.randomUUID(),
            writeResults: { par: { verified: true } },
            exchanges: PAR_EXCHANGES,
          });

      beforeEach(async () => {
        grantee = await testApp.createTestUser({ name: "Cora Colleague" });
        await testApp.addResourceGrant({
          resourceType: "device",
          resourceId: deviceId,
          granteeType: "user",
          granteeId: grantee,
          role: "admin",
        });
        const run = await createRun(definitionId, 1);
        calibrationId = (await approveRun(run.body.id)).body.id;
      });

      it("is refused the write report without read on the calibration (403)", async () => {
        await reportWrite().expect(StatusCodes.FORBIDDEN);

        const history: SuperTestResponse<DeviceCalibration[]> = await testApp
          .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(history.body).toEqual([
          expect.objectContaining({ id: calibrationId, writtenToDeviceAt: null }),
        ]);
      });

      it("records the write once the calibration is shared with them (200)", async () => {
        await testApp.addResourceGrant({
          resourceType: "calibration_definition",
          resourceId: definitionId,
          granteeType: "user",
          granteeId: grantee,
          role: "viewer",
        });

        const response: SuperTestResponse<DeviceCalibration> = await reportWrite().expect(
          StatusCodes.OK,
        );

        expect(response.body.writtenToDeviceAt).not.toBeNull();
      });
    });
  });

  describe("authorization", () => {
    // Nobody holds contribute on a device without manage, so no grantee's outcome tells the
    // two apart: only the action the guard asks for catches a run route asking for less.
    it.each([
      { name: "a run", route: contract.iot.createCalibrationRun },
      { name: "an external run", route: contract.iot.createExternalCalibrationRun },
    ])("requires manage access to record $name", async ({ route }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });

      await testApp
        .post(testApp.resolveOrpcPath(route, { deviceId }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(userId, {
        resourceType: "device",
        resourceId: deviceId,
        action: "manage",
      });
    });
  });

  describe("device action access", () => {
    let definitionId: string;
    let viewer: string;
    let editor: string;

    async function grant(
      resourceType: "device" | "experiment" | "calibration_definition",
      resourceId: string,
      granteeId: string,
      role: "viewer" | "admin",
    ) {
      await testApp.addResourceGrant({
        resourceType,
        resourceId,
        granteeType: "user",
        granteeId,
        role,
      });
    }

    beforeEach(async () => {
      definitionId = (await createDefinition()).body.id;
      await releaseDefinition(definitionId);
      viewer = await testApp.createTestUser({ name: "Vera Viewer" });
      editor = await testApp.createTestUser({ name: "Eddie Editor" });
      await grant("device", deviceId, viewer, "viewer");
      await grant("device", deviceId, editor, "admin");
      await grant("calibration_definition", definitionId, viewer, "viewer");
      await grant("calibration_definition", definitionId, editor, "viewer");
    });

    it("refuses a Can view grantee a run (403) and records a Can edit grantee's (201)", async () => {
      const path = testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId });
      const run = { definitionId, definitionVersion: 1, payload: PAYLOAD };

      await testApp.post(path).withAuth(viewer).send(run).expect(StatusCodes.FORBIDDEN);
      await testApp.post(path).withAuth(editor).send(run).expect(StatusCodes.CREATED);
    });

    it("refuses a Can view grantee an external run (403) and records a Can edit grantee's (201)", async () => {
      const path = testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, {
        deviceId,
      });
      const run = { definitionId, blocks: COMPUTED.blocks };

      await testApp.post(path).withAuth(viewer).send(run).expect(StatusCodes.FORBIDDEN);
      await testApp.post(path).withAuth(editor).send(run).expect(StatusCodes.CREATED);
    });

    it("refuses a Can edit grantee a run on a calibration they cannot view (403)", async () => {
      const unseen = await testApp.createCalibrationDefinition({
        name: "Private PAR",
        createdBy: userId,
        visibility: "private",
      });

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(editor)
        .send({ definitionId: unseen.id, payload: PAYLOAD })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("shows the calibration history to a Can view grantee and a Can edit grantee (200)", async () => {
      const run = await createRun(definitionId, 1);
      const paths = [
        testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }),
        testApp.resolveOrpcPath(contract.iot.getCalibrationRun, { runId: run.body.id }),
        testApp.resolveOrpcPath(contract.iot.getRunDeviceCalibration, { runId: run.body.id }),
        testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, { deviceId }),
        testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }),
      ];

      for (const grantee of [viewer, editor]) {
        for (const path of paths) {
          await testApp.get(path).withAuth(grantee).expect(StatusCodes.OK);
        }
      }
    });

    it("refuses a Can view grantee approval (403) and approves for a Can edit grantee (201)", async () => {
      const run = await createRun(definitionId, 1);
      const path = testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, {
        runId: run.body.id,
      });

      await testApp.post(path).withAuth(viewer).send({}).expect(StatusCodes.FORBIDDEN);
      await testApp.post(path).withAuth(editor).send({}).expect(StatusCodes.CREATED);
    });

    it("refuses a Can view grantee rejection (403) and rejects for a Can edit grantee (200)", async () => {
      const run = await createRun(definitionId, 1);
      const path = testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, {
        runId: run.body.id,
      });

      await testApp.post(path).withAuth(viewer).send({}).expect(StatusCodes.FORBIDDEN);
      await testApp.post(path).withAuth(editor).send({}).expect(StatusCodes.OK);
    });

    it("refuses a Can view grantee a write (403) and records a Can edit grantee's (200)", async () => {
      const applied = await approveRun((await createRun(definitionId, 1)).body.id);
      const path = testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
        calibrationId: applied.body.id,
      });
      const write = {
        writeId: crypto.randomUUID(),
        writeResults: { par: { verified: true } },
        exchanges: PAR_EXCHANGES,
        verification: { par_check: [{ par: 402.9 }] },
      };

      await testApp.post(path).withAuth(viewer).send(write).expect(StatusCodes.FORBIDDEN);
      await testApp.post(path).withAuth(editor).send(write).expect(StatusCodes.OK);
    });

    it("allows no run or approval through a public calibration or a bound experiment (403)", async () => {
      const collaborator = await testApp.createTestUser({ name: "Cleo Collaborator" });
      const publicDefinition = await testApp.createCalibrationDefinition({
        name: "Public PAR",
        createdBy: userId,
        visibility: "public",
      });
      const { experiment } = await testApp.createExperiment({ name: "Bound", userId });
      await testApp.database
        .insert(experimentDevices)
        .values({ experimentId: experiment.id, deviceId, addedBy: userId });
      await grant("experiment", experiment.id, collaborator, "viewer");
      const run = await createRun(definitionId, 1);

      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
        .withAuth(collaborator)
        .expect(StatusCodes.OK);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
        .withAuth(collaborator)
        .send({ definitionId: publicDefinition.id, payload: PAYLOAD })
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, { runId: run.body.id }))
        .withAuth(collaborator)
        .send({})
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("a MultispeQ's SPAD calibration", () => {
    const SPAD_BODY = {
      family: "multispeq",
      name: "SPAD calibration with the cards",
      captureProcedure: {
        instruments: [{ role: "dut" }],
        protocols: { spad: [{ label: "spad", spad: [[2, 3, 6], [-1]], protocol_repeats: 1 }] },
        steps: [
          {
            kind: "read",
            series: "panel_2",
            prompt: "Clamp panel 2",
            read: [
              { instrument: "dut", protocol: "spad", as: "spad" },
              { operator: "Panel 2's SPAD value", as: "spad_ref", type: "number" },
            ],
          },
        ],
      },
      script: "submit({})",
      outputSchema: {
        blocks: {
          spad: { offset: { type: "number" }, scale: { type: "number" }, yint: { type: "number" } },
        },
      },
    };
    const SPAD_PAYLOAD = { panel_2: [{ spad: '{"sample":[]}', spad_ref: 7.8 }] };
    let multispeqId: string;
    let spadDefinitionId: string;

    beforeEach(async () => {
      vi.spyOn(testApp.module.get(AwsAdapter), "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "computed",
            blocks: {
              spad: {
                status: "computed",
                coefficients: { offset: -40, scale: 85.1235, yint: -1.07 },
              },
            },
          },
        }),
      );
      multispeqId = (
        await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "multispeq",
          serialNumber: "0A:1B:2C:3D:4E:5F",
        })
      ).id;
      spadDefinitionId = (await createDefinition(SPAD_BODY)).body.id;
      await releaseDefinition(spadDefinitionId);
    });

    function createSpadRun(asUser: string) {
      return testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId: multispeqId }))
        .withAuth(asUser)
        .send({
          definitionId: spadDefinitionId,
          definitionVersion: 1,
          payload: SPAD_PAYLOAD,
          reportedSerial: "0a1b2c3d",
        });
    }

    it("returns 403 for a SPAD run by someone who may not calibrate the MultispeQ", async () => {
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

      await createSpadRun(outsider).expect(StatusCodes.FORBIDDEN);
    });

    it("leaves nothing to write once a SPAD run is rejected (200)", async () => {
      const run: SuperTestResponse<CalibrationRun> = await createSpadRun(userId).expect(
        StatusCodes.CREATED,
      );

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, { runId: run.body.id }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.OK);

      const active: SuperTestResponse<ActiveDeviceCalibration | null> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, {
            deviceId: multispeqId,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(active.body).toBeNull();
    });
  });

  // Hidden until PostHog targets someone: the gate sits in front of every handler, so a
  // caller who can reach the device still gets nothing from its calibration.
  describe("while calibration is flagged off", () => {
    it("refuses every run and device calibration endpoint (403)", async () => {
      const definitionId = (await createDefinition()).body.id;
      await releaseDefinition(definitionId);
      const approved = await createRun(definitionId, 1);
      const applied = await approveRun(approved.body.id);
      const pending = await createRun(definitionId, 1);
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, false);

      const endpoints = [
        {
          name: "createCalibrationRun",
          call: () =>
            testApp
              .post(testApp.resolveOrpcPath(contract.iot.createCalibrationRun, { deviceId }))
              .withAuth(userId)
              .send({ definitionId, definitionVersion: 1, payload: PAYLOAD }),
        },
        {
          name: "createExternalCalibrationRun",
          call: () =>
            testApp
              .post(
                testApp.resolveOrpcPath(contract.iot.createExternalCalibrationRun, { deviceId }),
              )
              .withAuth(userId)
              .send({ definitionId, blocks: COMPUTED.blocks }),
        },
        {
          name: "listDeviceCalibrationRuns",
          call: () =>
            testApp
              .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrationRuns, { deviceId }))
              .withAuth(userId),
        },
        {
          name: "listCalibrationDefinitionRuns",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitionRuns, {
                  definitionId,
                }),
              )
              .withAuth(userId),
        },
        {
          name: "getCalibrationDefinitionRunChart",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getCalibrationDefinitionRunChart, {
                  definitionId,
                }),
              )
              .withAuth(userId),
        },
        {
          name: "getRunDeviceCalibration",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getRunDeviceCalibration, {
                  runId: approved.body.id,
                }),
              )
              .withAuth(userId),
        },
        {
          name: "getCalibrationRun",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getCalibrationRun, {
                  runId: approved.body.id,
                }),
              )
              .withAuth(userId),
        },
        {
          name: "approveCalibrationRun",
          call: () =>
            testApp
              .post(
                testApp.resolveOrpcPath(contract.iot.approveCalibrationRun, {
                  runId: pending.body.id,
                }),
              )
              .withAuth(userId)
              .send({}),
        },
        {
          name: "rejectCalibrationRun",
          call: () =>
            testApp
              .post(
                testApp.resolveOrpcPath(contract.iot.rejectCalibrationRun, {
                  runId: pending.body.id,
                }),
              )
              .withAuth(userId)
              .send({}),
        },
        {
          name: "getActiveDeviceCalibration",
          call: () =>
            testApp
              .get(testApp.resolveOrpcPath(contract.iot.getActiveDeviceCalibration, { deviceId }))
              .withAuth(userId),
        },
        {
          name: "listDeviceCalibrations",
          call: () =>
            testApp
              .get(testApp.resolveOrpcPath(contract.iot.listDeviceCalibrations, { deviceId }))
              .withAuth(userId),
        },
        {
          name: "reportDeviceCalibrationWrite",
          call: () =>
            testApp
              .post(
                testApp.resolveOrpcPath(contract.iot.reportDeviceCalibrationWrite, {
                  calibrationId: applied.body.id,
                }),
              )
              .withAuth(userId)
              .send({
                writeId: crypto.randomUUID(),
                writeResults: { par: { verified: true } },
                exchanges: {},
              }),
        },
      ];

      for (const endpoint of endpoints) {
        const response = await endpoint.call();
        expect({ endpoint: endpoint.name, status: response.status }).toEqual({
          endpoint: endpoint.name,
          status: StatusCodes.FORBIDDEN,
        });
      }
    });
  });
});
