import nock from "nock";

import { TestHarness } from "../../../test/test-harness";
import { assertSuccess } from "../../utils/fp-utils";
import { OrcidAdapter } from "./orcid.adapter";
import { ORCID_BASES, OrcidRecordsService } from "./services/records/records.service";

const API = "https://pub.orcid.org";
// ORCID's own fictional example record.
const ID = "0000-0002-1825-0097";

const person = {
  name: null,
  biography: null,
  "researcher-urls": { "researcher-url": [] },
  addresses: { address: [] },
  keywords: { keyword: [] },
  "external-identifiers": { "external-identifier": [] },
};
const employments = {
  "affiliation-group": [
    {
      summaries: [
        {
          "employment-summary": {
            "role-title": "PhD candidate",
            "start-date": { year: { value: "2024" }, month: null, day: null },
            "end-date": { year: { value: "2028" }, month: { value: "08" }, day: null },
            organization: { name: "Wageningen University & Research" },
          },
        },
      ],
    },
  ],
};

describe("OrcidAdapter", () => {
  const testApp = TestHarness.App;
  let adapter: OrcidAdapter;
  let service: OrcidRecordsService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    adapter = testApp.module.get(OrcidAdapter);
    service = testApp.module.get(OrcidRecordsService);
    service.bases = ORCID_BASES.production;
    service.client = null;
    service.forgetToken();
    service.pausedUntil = 0;
    nock.cleanAll();
  });

  afterEach(() => {
    service.now = () => Date.now();
    nock.cleanAll();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it.each([
    ["before", Date.UTC(2028, 7, 31, 23), "PhD candidate"],
    ["after", Date.UTC(2028, 8, 1), null],
  ])("judges an end date by the service's clock, %s it passes", async (_, now, position) => {
    service.now = () => now;
    nock(API).get(`/v3.0/${ID}/person`).reply(200, person);
    nock(API).get(`/v3.0/${ID}/employments`).reply(200, employments);

    const result = await adapter.readImport(ID);

    assertSuccess(result);
    expect(result.value.record.position).toBe(position);
  });
});
