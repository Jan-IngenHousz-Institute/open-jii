import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import {
  benchInstrumentDeclarationRevisions,
  benchInstrumentDeclarations,
  createSecondaryDatabase,
  eq,
  organizations,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "./iot-bench-instrument-declaration.repository";

const LAMP_SUPPLY: BenchInstrumentDeclarationContent = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [{ name: "current_out", unit: "A", command: "MEAS:CURR?", pattern: "^([-+0-9.eE]+)$" }],
  isReference: false,
  safeCommand: "OUTP OFF",
};

async function waitUntilBlockedBehind(observer: DatabaseInstance, holderPid: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const rows = await observer.execute(
      sql`SELECT 1 FROM pg_stat_activity WHERE ${holderPid} = ANY(pg_blocking_pids(pid))`,
    );
    if (rows.length > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Nothing ever waited on backend ${holderPid}'s locks`);
}

describe("IotBenchInstrumentDeclarationRepository", () => {
  const testApp = TestHarness.App;
  let repository: IotBenchInstrumentDeclarationRepository;
  let userId: string;
  let organizationId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, userId);
    repository = testApp.module.get(IotBenchInstrumentDeclarationRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const declare = async (content = LAMP_SUPPLY) => {
    const created = await repository.create(content, userId, organizationId);
    assertSuccess(created);
    return created.value;
  };

  const revisionNumbers = async (declarationId: string) => {
    const rows = await testApp.database
      .select({ revision: benchInstrumentDeclarationRevisions.revision })
      .from(benchInstrumentDeclarationRevisions)
      .where(eq(benchInstrumentDeclarationRevisions.declarationId, declarationId))
      .orderBy(benchInstrumentDeclarationRevisions.revision);
    return rows.map(({ revision }) => revision);
  };

  it("stores a declaration with its content as revision 1", async () => {
    const declaration = await declare();

    expect(declaration.organizationId).toBe(organizationId);
    expect(declaration.createdBy).toBe(userId);
    expect(declaration.latestRevision).toMatchObject({ ...LAMP_SUPPLY, revision: 1 });
  });

  it("puts a declaration that names no organization in the creator's personal one", async () => {
    const created = await repository.create(LAMP_SUPPLY, userId, null);
    assertSuccess(created);

    expect(created.value.organizationId).toBe(await testApp.personalOrganizationId(userId));
  });

  it("round-trips setpoints and readings through jsonb", async () => {
    const declaration = await declare();

    const found = await repository.findById(declaration.id);
    assertSuccess(found);
    expect(found.value?.latestRevision.setpoints).toEqual(LAMP_SUPPLY.setpoints);
    expect(found.value?.latestRevision.readings).toEqual(LAMP_SUPPLY.readings);
  });

  it("stores a change as the next revision and keeps the earlier one", async () => {
    const declaration = await declare();

    const revised = await repository.addRevision(
      declaration.id,
      { ...LAMP_SUPPLY, safeCommand: "CURR 0" },
      userId,
    );
    assertSuccess(revised);

    expect(revised.value.latestRevision.revision).toBe(2);
    expect(revised.value.latestRevision.safeCommand).toBe("CURR 0");
    const first = await repository.findRevision(declaration.id, 1);
    assertSuccess(first);
    expect(first.value?.safeCommand).toBe("OUTP OFF");
  });

  it("stores a changed answer to whether it is a reference as a revision of its own", async () => {
    const declaration = await declare();

    const revised = await repository.addRevision(
      declaration.id,
      { ...LAMP_SUPPLY, isReference: true },
      userId,
    );
    assertSuccess(revised);

    expect(revised.value.latestRevision).toMatchObject({ revision: 2, isReference: true });
    const first = await repository.findRevision(declaration.id, 1);
    assertSuccess(first);
    expect(first.value?.isReference).toBe(false);
  });

  it("stores nothing for content equal to the latest revision", async () => {
    const declaration = await declare();

    const unchanged = await repository.addRevision(
      declaration.id,
      { ...LAMP_SUPPLY, setpoints: LAMP_SUPPLY.setpoints.map((setpoint) => ({ ...setpoint })) },
      userId,
    );
    assertSuccess(unchanged);

    expect(unchanged.value.latestRevision.revision).toBe(1);
    expect(await revisionNumbers(declaration.id)).toEqual([1]);
  });

  /**
   * Another update holds the declaration on a connection of its own, with revision 2
   * inserted and not yet committed. This one must wait behind it and take 3. Without the
   * row lock it reads revision 1 as the latest, since the other's insert is invisible to
   * it, and fails on the primary key once the other commits.
   */
  it("numbers a change made while another is in flight after that one", async () => {
    const declaration = await declare();
    const secondary = createSecondaryDatabase();
    const observer = createSecondaryDatabase();

    try {
      const [{ pid }] = await secondary.database.execute<{ pid: number }>(
        sql`SELECT pg_backend_pid() AS pid`,
      );

      let lockTaken: () => void = () => undefined;
      const holdsLock = new Promise<void>((resolve) => {
        lockTaken = () => resolve();
      });
      let release: () => void = () => undefined;
      const mayCommit = new Promise<void>((resolve) => {
        release = () => resolve();
      });

      const inFlight = secondary.database.transaction(async (tx) => {
        await tx
          .select({ id: benchInstrumentDeclarations.id })
          .from(benchInstrumentDeclarations)
          .where(eq(benchInstrumentDeclarations.id, declaration.id))
          .for("update");
        await tx.insert(benchInstrumentDeclarationRevisions).values({
          ...LAMP_SUPPLY,
          name: "In flight",
          declarationId: declaration.id,
          revision: 2,
          createdBy: userId,
        });
        lockTaken();
        await mayCommit;
      });

      await holdsLock;
      const revising = repository.addRevision(
        declaration.id,
        { ...LAMP_SUPPLY, name: "Waited" },
        userId,
      );
      await waitUntilBlockedBehind(observer.database, Number(pid)).finally(release);
      await inFlight;

      const revised = await revising;
      assertSuccess(revised);
      expect(revised.value.latestRevision).toMatchObject({ revision: 3, name: "Waited" });
      expect(await revisionNumbers(declaration.id)).toEqual([1, 2, 3]);
    } finally {
      await secondary.close();
      await observer.close();
    }
  });

  it("lists an organization's declarations, newest first, each with its latest revision", async () => {
    const older = await declare({ ...LAMP_SUPPLY, name: "Older" });
    const newer = await declare({ ...LAMP_SUPPLY, name: "Newer" });
    await testApp.database
      .update(benchInstrumentDeclarations)
      .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
      .where(eq(benchInstrumentDeclarations.id, older.id));
    await repository.addRevision(older.id, { ...LAMP_SUPPLY, name: "Older, revised" }, userId);
    const elsewhere = await testApp.createOrganization();
    await repository.create(LAMP_SUPPLY, userId, elsewhere);

    const listed = await repository.listByOrganization(organizationId);
    assertSuccess(listed);

    expect(listed.value.map(({ id }) => id)).toEqual([newer.id, older.id]);
    expect(listed.value[1].latestRevision).toMatchObject({ revision: 2, name: "Older, revised" });
  });

  it("lists the declarations of every organization a user belongs to, and none of another", async () => {
    const own = await declare({ ...LAMP_SUPPLY, name: "Own lab" });
    const secondLab = await testApp.createOrganization();
    await testApp.addOrganizationMember(secondLab, userId);
    const fromSecondLab = await repository.create(
      { ...LAMP_SUPPLY, name: "Second lab" },
      userId,
      secondLab,
    );
    assertSuccess(fromSecondLab);
    await repository.addRevision(own.id, { ...LAMP_SUPPLY, name: "Own lab, revised" }, userId);
    const stranger = await testApp.createTestUser({ name: "Other Lab" });
    const otherLab = await testApp.createOrganization();
    await testApp.addOrganizationMember(otherLab, stranger);
    await repository.create(LAMP_SUPPLY, stranger, otherLab);

    const listed = await repository.listByMember(userId);
    assertSuccess(listed);

    expect(listed.value.map(({ id }) => id).sort()).toEqual(
      [own.id, fromSecondLab.value.id].sort(),
    );
    expect(listed.value.find(({ id }) => id === own.id)?.latestRevision).toMatchObject({
      revision: 2,
      name: "Own lab, revised",
    });
  });

  it("lists a declaration's revisions newest first", async () => {
    const declaration = await declare();
    await repository.addRevision(declaration.id, { ...LAMP_SUPPLY, name: "Revised" }, userId);

    const revisions = await repository.listRevisions(declaration.id);
    assertSuccess(revisions);

    expect(revisions.value.map(({ revision }) => revision)).toEqual([2, 1]);
  });

  it("finds no revision past the latest", async () => {
    const declaration = await declare();

    const missing = await repository.findRevision(declaration.id, 2);
    assertSuccess(missing);
    expect(missing.value).toBeNull();
  });

  describe("reading the revisions runs recorded", () => {
    it("returns the revisions asked for and none of the others", async () => {
      const lamp = await declare();
      const meter = await declare({ ...LAMP_SUPPLY, name: "Light meter" });
      assertSuccess(
        await repository.addRevision(lamp.id, { ...LAMP_SUPPLY, name: "Lamp supply 2" }, userId),
      );

      const found = await repository.findRevisions([
        { id: lamp.id, revision: 1 },
        { id: meter.id, revision: 1 },
        { id: meter.id, revision: 9 },
        { id: crypto.randomUUID(), revision: 1 },
      ]);

      assertSuccess(found);
      expect(found.value.map(({ name, revision }) => `${name} ${revision}`).sort()).toEqual([
        "Light meter 1",
        "Rigol lamp supply 1",
      ]);
    });

    it("returns none for no revisions", async () => {
      const found = await repository.findRevisions([]);

      assertSuccess(found);
      expect(found.value).toEqual([]);
    });
  });

  describe("rolesOutsideMemberships", () => {
    const outside = async (id: string, revision: number, asUser = userId) => {
      const roles = await repository.rolesOutsideMemberships(
        [{ role: "lamp", declaration: { id, revision } }],
        asUser,
      );
      assertSuccess(roles);
      return roles.value;
    };

    it("takes a stored revision of any organization the user is in", async () => {
      const declaration = await declare();
      await testApp.addOrganizationMember(await testApp.createOrganization(), userId);

      expect(await outside(declaration.id, 1)).toEqual([]);
    });

    it("names the role of a revision never stored", async () => {
      const declaration = await declare();

      expect(await outside(declaration.id, 2)).toEqual(["lamp"]);
    });

    it("names the role for someone outside the declaration's organization", async () => {
      const declaration = await declare();
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
      await testApp.addOrganizationMember(await testApp.createOrganization(), outsider);

      expect(await outside(declaration.id, 1, outsider)).toEqual(["lamp"]);
    });

    it("names the role once the declaration's organization was deleted", async () => {
      const declaration = await declare();

      await testApp.database.delete(organizations).where(eq(organizations.id, organizationId));

      expect(await outside(declaration.id, 1)).toEqual(["lamp"]);
    });
  });
});
