import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { confirmSeedSowingsInput, createSeedTrialInput, saveSeedDraftInput } from "./trials.ts";

it("keeps exact label and replicate text, including leading zeros and whitespace", () => {
  const draft = {
    requestId: randomUUID(),
    trialId: randomUUID(),
    draftId: null,
    version: null,
    identifier: " 001 ",
    replicate: " 01 ",
    packetId: randomUUID(),
    unit: "grams",
    amount: "0.125",
    sownOn: "2027-03-01",
  };
  expect(saveSeedDraftInput.parse(draft)).toEqual(draft);
  for (const identifier of ["", "   "])
    expect(saveSeedDraftInput.safeParse({ ...draft, identifier }).success).toBe(false);
  for (const sownOn of ["2027-02-29", "2027-03-01T00:00:00Z"])
    expect(saveSeedDraftInput.safeParse({ ...draft, sownOn }).success).toBe(false);
});
it("bounds batches, rejects duplicate drafts and refuses supplied actor or tenant authority", () => {
  const ref = { draftId: randomUUID(), version: randomUUID() };
  const input = {
    requestId: randomUUID(),
    trialId: randomUUID(),
    drafts: [ref],
  };
  expect(confirmSeedSowingsInput.safeParse(input).success).toBe(true);
  for (const drafts of [
    [],
    [ref, ref],
    Array.from({ length: 201 }, () => ({
      draftId: randomUUID(),
      version: randomUUID(),
    })),
  ])
    expect(confirmSeedSowingsInput.safeParse({ ...input, drafts }).success).toBe(false);
  expect(confirmSeedSowingsInput.safeParse({ ...input, actorId: "admin" }).success).toBe(false);
  expect(
    createSeedTrialInput.safeParse({
      requestId: randomUUID(),
      name: "Trial",
      season: "Spring",
      site: "Lab",
      experimentReference: null,
      collectionId: randomUUID(),
    }).success,
  ).toBe(false);
});
