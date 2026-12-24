import { eq, scheduledTaskLeases, sql } from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { ScheduledTaskLeaseRepository } from "./scheduled-task-lease.repository";

const TASK = "a-task";
const LEASE_MS = 5 * 60_000;

describe("ScheduledTaskLeaseRepository", () => {
  const testApp = TestHarness.App;
  let repository: ScheduledTaskLeaseRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    repository = testApp.module.get(ScheduledTaskLeaseRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function claim(taskName = TASK) {
    const claimed = await repository.claim(taskName, LEASE_MS);
    assertSuccess(claimed);
    return claimed.value;
  }

  async function ageLease(ms: number): Promise<void> {
    await testApp.database
      .update(scheduledTaskLeases)
      .set({
        claimedAt: sql`${scheduledTaskLeases.claimedAt} - make_interval(secs => ${ms / 1000})`,
      })
      .where(eq(scheduledTaskLeases.taskName, TASK));
  }

  it("gives the lease to one of many copies that ask at once", async () => {
    const claims = await Promise.all(Array.from({ length: 8 }, () => claim()));

    expect(claims.filter((lease) => lease !== null)).toHaveLength(1);
  });

  it("gives a lease that ran out to one of many copies that ask at once", async () => {
    await claim();
    await ageLease(LEASE_MS + 1000);

    const claims = await Promise.all(Array.from({ length: 8 }, () => claim()));

    expect(claims.filter((lease) => lease !== null)).toHaveLength(1);
  });

  it("refuses a copy until the lease of a crashed one runs out", async () => {
    const crashed = await claim();

    await ageLease(LEASE_MS - 10_000);
    const early = await claim();
    await ageLease(10_000);
    const late = await claim();

    expect(crashed).not.toBeNull();
    expect(early).toBeNull();
    expect(late).toMatchObject({ taskName: TASK });
    expect(late?.holder).not.toBe(crashed?.holder);
  });

  it("keeps the leases of two tasks apart", async () => {
    await claim();

    expect(await claim("another-task")).not.toBeNull();
  });

  it("extends the lease of the copy that holds it", async () => {
    const lease = await claim();
    if (!lease) throw new Error("The lease was not claimed");
    await ageLease(LEASE_MS - 10_000);

    const renewed = await repository.renew(lease);
    await ageLease(10_000);

    assertSuccess(renewed);
    expect(renewed.value).toBe(true);
    expect(await claim()).toBeNull();
  });

  it("does not give a lease back to a copy that lost it", async () => {
    const stalled = await claim();
    if (!stalled) throw new Error("The lease was not claimed");
    await ageLease(LEASE_MS + 1000);
    const next = await claim();
    if (!next) throw new Error("The lease was not taken over");

    const renewed = await repository.renew(stalled);
    const kept = await repository.renew(next);

    assertSuccess(renewed);
    expect(renewed.value).toBe(false);
    assertSuccess(kept);
    expect(kept.value).toBe(true);
  });
});
