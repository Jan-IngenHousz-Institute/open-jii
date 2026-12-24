import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationOutputSchema } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { assertFailure, assertSuccess, success } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import type { CalibrationDefinitionDto } from "../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../core/repositories/iot-calibration-definition.repository";
import { CalibrationVersionResolver } from "./calibration-version-resolver";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
};

const OUTPUT_SCHEMA: CalibrationOutputSchema = { blocks: { par: { spec: { type: "number" } } } };

interface Range {
  minFirmwareVersion: string | null;
  maxFirmwareVersion: string | null;
}

describe("CalibrationVersionResolver", () => {
  const testApp = TestHarness.App;
  let resolver: CalibrationVersionResolver;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let definition: CalibrationDefinitionDto;

  /** Releases one version per range, in order, as New version, an edit and Release would. */
  const releaseVersions = async (...ranges: Range[]) => {
    for (const [index, range] of ranges.entries()) {
      if (index > 0) {
        assertSuccess(await definitionRepository.openDraft(definition.id));
      }
      assertSuccess(await definitionRepository.update(definition.id, range));
      assertSuccess(await definitionRepository.release(definition.id, userId));
    }
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    resolver = testApp.module.get(CalibrationVersionResolver);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const created = await definitionRepository.create(
      {
        family: "minipar",
        name: "MiniPAR PAR calibration",
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: OUTPUT_SCHEMA,
      },
      userId,
    );
    assertSuccess(created);
    definition = created.value[0];
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("forFirmware", () => {
    // A lab ends version 1 at 1.05 when 1.06 changes the unit its coefficients are stored in.
    beforeEach(async () => {
      await releaseVersions(
        { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
      );
    });

    it("answers the latest released version before the unit reports its firmware", async () => {
      const picked = await resolver.latest(definition);

      assertSuccess(picked);
      expect(picked.value.version).toBe(2);
    });

    it("refuses a unit that reports no firmware when every released version has a range", async () => {
      const picked = await resolver.forFirmware(definition, undefined);

      assertFailure(picked);
      expect(picked.error.code).toBe("FIRMWARE_NOT_REPORTED");
      expect(picked.error.statusCode).toBe(400);
      expect(picked.error.details).toEqual({
        ranges: [
          { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
          { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        ],
      });
    });

    it("picks the version whose range holds the firmware, at both edges", async () => {
      const edges: [string, number][] = [
        ["1.03", 1],
        ["1.05", 1],
        ["1.06", 2],
      ];

      for (const [firmware, version] of edges) {
        const picked = await resolver.forFirmware(definition, firmware);

        assertSuccess(picked);
        expect(picked.value.version).toBe(version);
      }
    });

    it("holds any newer firmware in a version with no newest", async () => {
      const picked = await resolver.forFirmware(definition, "4.0.1");

      assertSuccess(picked);
      expect(picked.value.version).toBe(2);
    });

    it("refuses firmware no released version holds, naming every released range", async () => {
      const picked = await resolver.forFirmware(definition, "1.02");

      assertFailure(picked);
      expect(picked.error.code).toBe("FIRMWARE_OUT_OF_RANGE");
      expect(picked.error.statusCode).toBe(400);
      expect(picked.error.details).toEqual({
        firmwareVersion: "1.02",
        ranges: [
          { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
          { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        ],
      });
    });

    // An open draft changes no run: the wizard and the phone only ever see released versions.
    it("ignores an open draft", async () => {
      assertSuccess(await definitionRepository.openDraft(definition.id));
      assertSuccess(
        await definitionRepository.update(definition.id, { minFirmwareVersion: "1.00" }),
      );

      const latest = await resolver.latest(definition);
      const older = await resolver.forFirmware(definition, "1.01");

      assertSuccess(latest);
      expect(latest.value.version).toBe(2);
      assertFailure(older);
      expect(older.error.code).toBe("FIRMWARE_OUT_OF_RANGE");
    });
  });

  it("picks the higher number where two released ranges overlap", async () => {
    await releaseVersions(
      { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.06" },
      { minFirmwareVersion: "1.05", maxFirmwareVersion: null },
    );

    const overlap = await resolver.forFirmware(definition, "1.05");
    const onlyFirst = await resolver.forFirmware(definition, "1.04");

    assertSuccess(overlap);
    expect(overlap.value.version).toBe(2);
    assertSuccess(onlyFirst);
    expect(onlyFirst.value.version).toBe(1);
  });

  it("refuses a calibration with no released version under its own code", async () => {
    const picked = await resolver.forFirmware(definition, "1.05");

    assertFailure(picked);
    expect(picked.error.code).toBe("CALIBRATION_NOT_RELEASED");
    expect(picked.error.statusCode).toBe(404);
    expect(picked.error.details).toEqual({ definitionName: "MiniPAR PAR calibration" });
  });

  // What the route picks, the create route accepts: an open earlier version runs on a unit that
  // reports no firmware, and the latest one with a range would refuse it.
  it("gives a unit that reports no firmware the latest version open at both ends", async () => {
    await releaseVersions(
      { minFirmwareVersion: null, maxFirmwareVersion: null },
      { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
    );

    const shownFirst = await resolver.latest(definition);
    const picked = await resolver.forFirmware(definition, undefined);

    assertSuccess(shownFirst);
    expect(shownFirst.value.version).toBe(2);
    assertSuccess(picked);
    expect(picked.value.version).toBe(1);
    assertSuccess(await resolver.byNumber(definition.id, picked.value.version, undefined));
    assertFailure(await resolver.byNumber(definition.id, 2, undefined));
  });

  it("reads only the version it picks in full", async () => {
    await releaseVersions(
      { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
      { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
    );
    const findRelease = vi.spyOn(definitionRepository, "findRelease");

    assertSuccess(await resolver.latest(definition));
    assertSuccess(await resolver.forFirmware(definition, "1.04"));
    assertSuccess(await resolver.byNumber(definition.id, 1, "1.04"));

    expect(findRelease.mock.calls).toEqual([
      [definition.id, 2],
      [definition.id, 1],
      [definition.id, 1],
    ]);
    findRelease.mockRestore();
  });

  describe("fits", () => {
    const createNamed = async (name: string, captureProcedure: CaptureProcedure) => {
      const created = await definitionRepository.create(
        {
          family: "minipar",
          name,
          description: null,
          captureProcedure,
          script: "submit({})",
          outputSchema: OUTPUT_SCHEMA,
        },
        userId,
      );
      assertSuccess(created);
      return created.value[0];
    };

    // The list route and the version route answer for the same unit, so they may never disagree.
    it("answers each calibration as forFirmware does", async () => {
      const neverReleased = await createNamed("Never released", PROCEDURE);
      const open = await createNamed("Open at both ends", PROCEDURE);
      assertSuccess(await definitionRepository.release(open.id, userId));
      await releaseVersions(
        { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.06" },
        { minFirmwareVersion: "1.05", maxFirmwareVersion: null },
      );
      assertSuccess(await definitionRepository.openDraft(definition.id));
      const definitions = [definition, neverReleased, open];

      for (const firmware of ["1.02", "1.04", "1.05", "4.0.1", undefined]) {
        const fits = await resolver.fits(definitions, firmware);
        assertSuccess(fits);

        for (const each of definitions) {
          const picked = await resolver.forFirmware(each, firmware);
          expect(fits.value.get(each.id)).toEqual(
            picked.isSuccess()
              ? {
                  fits: true,
                  version: picked.value.version,
                  instruments: picked.value.captureProcedure.instruments,
                  writesDeviceName: false,
                }
              : {
                  fits: false,
                  reason: { code: picked.error.code, details: picked.error.details },
                },
          );
        }
      }
    });

    it("names the rig of the fitting version, and says when it writes the device's name", async () => {
      const withLamp = await createNamed("Lamp bench", {
        instruments: [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM" }],
        steps: [
          {
            kind: "read",
            series: "naming",
            read: [{ instrument: "dut", command: "set_name+{device.name}+", as: "name" }],
          },
        ],
      });
      assertSuccess(await definitionRepository.release(withLamp.id, userId));

      const fits = await resolver.fits([withLamp], "1.05");

      assertSuccess(fits);
      expect(fits.value.get(withLamp.id)).toEqual({
        fits: true,
        version: 1,
        instruments: [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM" }],
        writesDeviceName: true,
      });
    });

    it("leaves out a calibration deleted since it was listed", async () => {
      await releaseVersions({ minFirmwareVersion: null, maxFirmwareVersion: null });
      const findCaptureProcedures = vi
        .spyOn(definitionRepository, "findCaptureProcedures")
        .mockResolvedValueOnce(success(new Map()));

      const fits = await resolver.fits([definition], "1.05");

      assertSuccess(fits);
      expect(fits.value.size).toBe(0);
      findCaptureProcedures.mockRestore();
    });
  });

  describe("byNumber", () => {
    beforeEach(async () => {
      await releaseVersions(
        { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
      );
    });

    it("answers the version the run names when its range holds the firmware", async () => {
      const release = await resolver.byNumber(definition.id, 1, "1.04");

      assertSuccess(release);
      expect(release.value).toMatchObject({ version: 1, maxFirmwareVersion: "1.05" });
    });

    it("refuses a version that is not released, the open draft included", async () => {
      assertSuccess(await definitionRepository.openDraft(definition.id));

      const draft = await resolver.byNumber(definition.id, 3, "1.06");

      assertFailure(draft);
      expect(draft.error.statusCode).toBe(400);
      expect(draft.error.message).toBe("Version 3 of this calibration is not released");
    });

    it("refuses firmware outside the named version's range with the route's code", async () => {
      const release = await resolver.byNumber(definition.id, 1, "1.06");

      assertFailure(release);
      expect(release.error.code).toBe("FIRMWARE_OUT_OF_RANGE");
      expect(release.error.message).toBe(
        "This calibration applies up to firmware 1.05; the device reports 1.06",
      );
      expect(release.error.details).toMatchObject({ firmwareVersion: "1.06" });
    });

    it("refuses a unit that reported no firmware with the route's code", async () => {
      const release = await resolver.byNumber(definition.id, 2, undefined);

      assertFailure(release);
      expect(release.error.code).toBe("FIRMWARE_NOT_REPORTED");
      expect(release.error.message).toBe(
        "This calibration requires firmware 1.06; the device did not report a version",
      );
    });
  });
});
