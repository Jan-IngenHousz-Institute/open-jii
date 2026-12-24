import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  RecordedBenchInstrument,
  RecordedBenchInstrumentList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { eq, organizations } from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../core/repositories/iot-bench-instrument-declaration.repository";
import { RunDeclaredInstruments } from "./run-declared-instruments";

const LIGHT_METER: BenchInstrumentDeclarationContent = {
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

const LAMP_SUPPLY: BenchInstrumentDeclarationContent = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL TECHNOLOGIES,DP832,",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [{ name: "current_out", unit: "A", command: "MEAS:CURR?", pattern: "^([-+0-9.eE]+)$" }],
  isReference: false,
  safeCommand: "OUTP OFF",
};

// Sets and reads in one unit, as a light board does with its integration time.
const LIGHT_BOARD: BenchInstrumentDeclarationContent = {
  name: "Chamber light board",
  identityCommand: "*IDN?",
  identityText: "ACME,LB-8,",
  baudRate: 115200,
  lineEnding: "lf",
  setpoints: [
    { name: "integration", unit: "count", command: "ATIME {value}", min: 0, max: 255, decimals: 0 },
  ],
  readings: [{ name: "channel_1", unit: "count", command: "READ? 1", pattern: "^([0-9]+)$" }],
  isReference: true,
  safeCommand: "ATIME 0",
};

const connected = (
  role: string,
  declaration?: { id: string; revision: number },
): RecordedBenchInstrument => ({
  role,
  connected: true,
  model: declaration ? `declared:${declaration.id}` : "minipar-reference",
  identityLine: "ACME,LS-100,SN0007,1.04",
  acceptedByOperator: false,
  ...(declaration && { declaration }),
});

describe("RunDeclaredInstruments", () => {
  const testApp = TestHarness.App;
  let service: RunDeclaredInstruments;
  let repository: IotBenchInstrumentDeclarationRepository;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    service = testApp.module.get(RunDeclaredInstruments);
    repository = testApp.module.get(IotBenchInstrumentDeclarationRepository);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const declare = async (content: BenchInstrumentDeclarationContent) => {
    const declared = await repository.create(content, userId, null);
    assertSuccess(declared);
    return declared.value.id;
  };

  const describeRun = async (instruments: RecordedBenchInstrumentList | null) => {
    const described = await service.describe([{ id: "run-1", instruments }]);
    assertSuccess(described);
    return described.value[0];
  };

  it("names a declared meter as the reference it was", async () => {
    const id = await declare(LIGHT_METER);

    const run = await describeRun([connected("par_ref", { id, revision: 1 })]);

    expect(run).toEqual({
      id: "run-1",
      instruments: [
        {
          ...connected("par_ref", { id, revision: 1 }),
          declaration: { id, revision: 1, name: "Growth chamber light meter", isReference: true },
        },
      ],
    });
  });

  it("calls a meter a reference that reads in the unit of one of its own settings", async () => {
    const id = await declare(LIGHT_BOARD);

    const run = await describeRun([connected("par_ref", { id, revision: 1 })]);

    expect(run.instruments?.[0]).toMatchObject({
      declaration: { name: "Chamber light board", isReference: true },
    });
  });

  it("does not call a supply a reference for what it reads, set by it or not", async () => {
    const watts = { name: "power_out", unit: "W", command: "MEAS:POW?", pattern: "^([0-9.]+)$" };
    const id = await declare({ ...LAMP_SUPPLY, readings: [...LAMP_SUPPLY.readings, watts] });

    const run = await describeRun([connected("lamp", { id, revision: 1 })]);

    expect(run.instruments?.[0]).toMatchObject({
      declaration: { name: "Rigol lamp supply", isReference: false },
    });
  });

  it("keeps what the revision that ran said when a later one says otherwise", async () => {
    const id = await declare(LIGHT_METER);
    const revised = { ...LIGHT_METER, name: "Meter 2", isReference: false };
    assertSuccess(await repository.addRevision(id, revised, userId));

    const run = await describeRun([connected("par_ref", { id, revision: 1 })]);

    expect(run.instruments?.[0]).toMatchObject({
      declaration: { revision: 1, name: "Growth chamber light meter", isReference: true },
    });
  });

  it("names an instrument whose organization was deleted since", async () => {
    const organizationId = await testApp.createOrganization("Photosynthesis Lab");
    const declared = await repository.create(LIGHT_METER, userId, organizationId);
    assertSuccess(declared);
    const { id } = declared.value;
    await testApp.database.delete(organizations).where(eq(organizations.id, organizationId));

    const run = await describeRun([connected("par_ref", { id, revision: 1 })]);

    expect(run.instruments?.[0]).toMatchObject({
      declaration: { id, revision: 1, name: "Growth chamber light meter", isReference: true },
    });
  });

  it("leaves the name out of a revision that is not stored", async () => {
    const ref = { id: crypto.randomUUID(), revision: 1 };

    const run = await describeRun([connected("par_ref", ref)]);

    expect(run.instruments?.[0]).toMatchObject({
      declaration: { ...ref, name: null, isReference: null },
    });
  });

  it("leaves built-in and missing instruments, and a run without any, as recorded", async () => {
    const instruments = [connected("par_ref"), { role: "lamp", connected: false as const }];

    expect((await describeRun(instruments)).instruments).toEqual(instruments);
    expect((await describeRun(null)).instruments).toBeNull();
  });

  it("reads the revisions of every run at once", async () => {
    const id = await declare(LIGHT_METER);
    const findRevisions = vi.spyOn(repository, "findRevisions");
    const instruments = [connected("par_ref", { id, revision: 1 })];

    assertSuccess(
      await service.describe([{ instruments }, { instruments }, { instruments: null }]),
    );

    expect(findRevisions).toHaveBeenCalledTimes(1);
  });
});
