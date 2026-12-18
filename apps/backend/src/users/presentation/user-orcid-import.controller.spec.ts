import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type {
  ImportFromOrcidResponse,
  OrcidImportField,
  OrcidImportPreview,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";
import type { UserProfileResponse } from "@repo/api/domains/user/user.schema";
import type { ErrorResponse } from "@repo/api/shared/errors";
import { accounts, eq, experimentDataOutbox, profiles } from "@repo/database";

import { AppError, failure, success } from "../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../experiments/application/services/experiment-data-outbox.worker";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { ORCID_PORT } from "../core/ports/orcid.port";
import type { OrcidPort } from "../core/ports/orcid.port";

/** The application's own code, which an oRPC error carries under `data`. */
const appCode = (body: unknown) => (body as { data?: { code?: string } }).data?.code;

// ORCID's own fictional example record.
const ORCID_ID = "0000-0002-1825-0097";

const RECORD: OrcidImportRecord = {
  name: { firstName: "Josiah", lastName: "Carberry" },
  position: "Professor",
  bio: "Josiah Carberry is a fictitious person.",
  affiliation: "Wageningen University & Research",
  affiliationRor: "04qw24q55",
  country: "NL",
  links: [{ label: "Wikipedia Entry", url: "http://en.wikipedia.org/wiki/Josiah_Carberry" }],
  identifiers: [
    {
      label: "Scopus Author ID",
      url: "http://www.scopus.com/inward/authorDetails.url?authorID=7007156898&partnerID=MN8TOARS",
    },
  ],
  researchInterests: ["psychoceramics", "ionian philology"],
};

const LAB = { label: "Lab", url: "https://knust.edu.gh/x" };
const PROFILE = {
  firstName: "Amara",
  lastName: "Okafor",
  bio: "Plant physiologist",
  position: "Lab manager",
  affiliation: "Kwame Nkrumah University of Science and Technology",
  country: "GH",
  links: [LAB],
  researchInterests: ["cowpea"],
  expectedLinks: [],
  expectedResearchInterests: [],
};

describe("UserController ORCID import", () => {
  const testApp = TestHarness.App;
  const previewPath = () => testApp.resolveOrpcPath(contract.users.getOrcidImport);
  const importPath = () => testApp.resolveOrpcPath(contract.users.importFromOrcid);
  let userId: string;
  let port: OrcidPort;

  const saveProfile = (id: string, body: Record<string, unknown>) =>
    testApp
      .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
      .withAuth(id)
      .send(body)
      .expect(StatusCodes.CREATED);

  const connectOrcid = (id: string) =>
    testApp.database
      .insert(accounts)
      .values({ userId: id, providerId: "orcid", accountId: ORCID_ID });

  const offer = (record: OrcidImportRecord = RECORD) =>
    vi.spyOn(port, "readImport").mockResolvedValue(success({ record, notes: [] }));

  const row = async (id: string) => {
    const [stored] = await testApp.database
      .select({
        firstName: profiles.firstName,
        lastName: profiles.lastName,
        bio: profiles.bio,
        position: profiles.position,
        affiliation: profiles.affiliation,
        affiliationRor: profiles.affiliationRor,
        country: profiles.country,
        links: profiles.links,
        researchInterests: profiles.researchInterests,
        orcidImportedAt: profiles.orcidImportedAt,
      })
      .from(profiles)
      .where(eq(profiles.userId, id));
    return stored;
  };

  const readProfile = async (id: string, viewerId: string) => {
    const res: SuperTestResponse<UserProfileResponse> = await testApp
      .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id }))
      .withAuth(viewerId)
      .expect(StatusCodes.OK);
    return res.body;
  };

  const importFields = (fields: OrcidImportField[], extra: Record<string, unknown> = {}) =>
    testApp
      .post(importPath())
      .withAuth(userId)
      .send({ fields, shown: RECORD, ...extra });

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    port = testApp.module.get<OrcidPort>(ORCID_PORT);
    userId = await testApp.createTestUser({});
    await saveProfile(userId, PROFILE);
    await connectOrcid(userId);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("getOrcidImport", () => {
    it("refuses a signed-out caller", async () => {
      await testApp.get(previewPath()).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("answers what the caller's own record offers", async () => {
      const read = vi
        .spyOn(port, "readImport")
        .mockResolvedValue(
          success({ record: RECORD, notes: [{ field: "links", reason: "left_out", count: 2 }] }),
        );

      const res: SuperTestResponse<OrcidImportPreview> = await testApp
        .get(previewPath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(res.body).toEqual({
        record: RECORD,
        notes: [{ field: "links", reason: "left_out", count: 2 }],
      });
      expect(read).toHaveBeenCalledWith(ORCID_ID);
    });

    it("answers 404 with no ORCID account connected, without reading ORCID", async () => {
      const read = offer();
      const otherId = await testApp.createTestUser({});

      const res: SuperTestResponse<ErrorResponse> = await testApp
        .get(previewPath())
        .withAuth(otherId)
        .expect(StatusCodes.NOT_FOUND);

      expect(appCode(res.body)).toBe("ORCID_NOT_CONNECTED");
      expect(read).not.toHaveBeenCalled();
    });

    it("answers 404 with no profile", async () => {
      const otherId = await testApp.createTestUser({ createProfile: false });
      await connectOrcid(otherId);
      offer();

      await testApp.get(previewPath()).withAuth(otherId).expect(StatusCodes.NOT_FOUND);
    });

    it("answers 403 for a deactivated profile, without reading ORCID", async () => {
      const read = offer();
      await saveProfile(userId, { activated: false });

      await testApp.get(previewPath()).withAuth(userId).expect(StatusCodes.FORBIDDEN);

      expect(read).not.toHaveBeenCalled();
    });

    it("answers 503 when ORCID cannot be reached", async () => {
      vi.spyOn(port, "readImport").mockResolvedValue(
        failure(AppError.unavailable("ORCID could not be reached", "ORCID_UNAVAILABLE")),
      );

      const res: SuperTestResponse<ErrorResponse> = await testApp
        .get(previewPath())
        .withAuth(userId)
        .expect(StatusCodes.SERVICE_UNAVAILABLE);

      expect(appCode(res.body)).toBe("ORCID_UNAVAILABLE");
    });
  });

  describe("importFromOrcid", () => {
    it("refuses a signed-out caller", async () => {
      await testApp
        .post(importPath())
        .withoutAuth()
        .send({ fields: ["bio"], shown: RECORD })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it.each<[OrcidImportField, Record<string, unknown>, Record<string, unknown>]>([
      ["name", {}, { firstName: "Josiah", lastName: "Carberry" }],
      ["position", {}, { position: "Professor" }],
      ["bio", {}, { bio: "Josiah Carberry is a fictitious person." }],
      [
        "affiliation",
        {},
        { affiliation: "Wageningen University & Research", affiliationRor: "04qw24q55" },
      ],
      ["country", {}, { country: "NL" }],
      [
        "researchInterests",
        { expectedResearchInterests: ["cowpea"] },
        { researchInterests: ["psychoceramics", "ionian philology"] },
      ],
    ])("imports %s alone and writes only its columns", async (field, extra, written) => {
      offer();
      const before = await row(userId);

      const res: SuperTestResponse<ImportFromOrcidResponse> = await importFields(
        [field],
        extra,
      ).expect(StatusCodes.OK);

      expect(res.body.fields).toEqual([field]);
      const after = await row(userId);
      expect(after).toEqual({ ...before, ...written, orcidImportedAt: expect.any(Date) as Date });
      expect(after.orcidImportedAt?.toISOString()).toBe(res.body.importedAt);
    });

    it.each<[string, OrcidImportField[], (typeof LAB)[]]>([
      ["links alone, replacing the list", ["links"], RECORD.links],
      [
        "identifiers alone, added to the stored links",
        ["identifiers"],
        [LAB, ...RECORD.identifiers],
      ],
      [
        "links and identifiers together",
        ["links", "identifiers"],
        [...RECORD.links, ...RECORD.identifiers],
      ],
    ])("imports %s", async (_, fields, links) => {
      offer();
      const before = await row(userId);

      await importFields(fields, { expectedLinks: [LAB] }).expect(StatusCodes.OK);

      expect(await row(userId)).toEqual({
        ...before,
        links,
        orcidImportedAt: expect.any(Date) as Date,
      });
    });

    it("keeps a saved identifier link when Links alone is imported", async () => {
      const scopusSaved = { label: "My Scopus", url: RECORD.identifiers[0].url };
      await saveProfile(userId, { links: [LAB, scopusSaved], expectedLinks: [LAB] });
      offer();

      await importFields(["links"], { expectedLinks: [LAB, scopusSaved] }).expect(StatusCodes.OK);

      expect((await row(userId)).links).toEqual([...RECORD.links, scopusSaved]);
    });

    it("stops adding identifiers at five links", async () => {
      const four = [1, 2, 3, 4].map((n) => ({
        label: `Link ${n}`,
        url: `https://example.org/${n}`,
      }));
      await saveProfile(userId, { links: four, expectedLinks: [LAB] });
      const many = [5, 6].map((n) => ({ label: `Id ${n}`, url: `https://example.org/id/${n}` }));
      const record = { ...RECORD, identifiers: many };
      offer(record);

      await testApp
        .post(importPath())
        .withAuth(userId)
        .send({ fields: ["identifiers"], shown: record, expectedLinks: four })
        .expect(StatusCodes.OK);

      expect((await row(userId)).links).toEqual([...four, many[0]]);
    });

    it("keeps a saved identifier when the default ticks import five websites", async () => {
      const myScopus = { label: "My Scopus", url: RECORD.identifiers[0].url };
      await saveProfile(userId, { links: [myScopus], expectedLinks: [LAB] });
      const websites = [1, 2, 3, 4, 5].map((n) => ({
        label: `Site ${n}`,
        url: `https://example.org/site/${n}`,
      }));
      const record = { ...RECORD, links: websites };
      offer(record);

      await testApp
        .post(importPath())
        .withAuth(userId)
        .send({ fields: ["links", "identifiers"], shown: record, expectedLinks: [myScopus] })
        .expect(StatusCodes.OK);

      expect((await row(userId)).links).toEqual([myScopus, ...websites.slice(0, 4)]);
    });

    it("answers 409 and writes nothing when an identifier hidden since the preview would drop a saved link", async () => {
      const myScopus = { label: "My Scopus", url: RECORD.identifiers[0].url };
      await saveProfile(userId, { links: [myScopus], expectedLinks: [LAB] });
      const shown = { ...RECORD, links: [{ label: "New site", url: "https://example.org/new" }] };
      offer({ ...shown, identifiers: [] });
      const before = await row(userId);

      const res: SuperTestResponse<ErrorResponse> = await testApp
        .post(importPath())
        .withAuth(userId)
        .send({ fields: ["links"], shown, expectedLinks: [myScopus] })
        .expect(StatusCodes.CONFLICT);

      expect(appCode(res.body)).toBe("ORCID_RECORD_CHANGED");
      expect(await row(userId)).toEqual(before);
    });

    it("imports Links when an identifier changed in a way that leaves the written links as shown", async () => {
      offer({
        ...RECORD,
        identifiers: [...RECORD.identifiers, { label: "Loop", url: "https://example.org/loop" }],
      });

      await importFields(["links"], { expectedLinks: [LAB] }).expect(StatusCodes.OK);

      expect((await row(userId)).links).toEqual(RECORD.links);
    });

    it("shows the import date and the identifier to the owner, and neither to anyone else", async () => {
      offer();
      const res: SuperTestResponse<ImportFromOrcidResponse> = await importFields([
        "affiliation",
      ]).expect(StatusCodes.OK);

      expect(await readProfile(userId, userId)).toMatchObject({
        affiliation: "Wageningen University & Research",
        affiliationRor: "04qw24q55",
        orcidImportedAt: res.body.importedAt,
      });
      const viewerId = await testApp.createTestUser({});
      expect(await readProfile(userId, viewerId)).toMatchObject({
        affiliation: null,
        affiliationRor: null,
        orcidImportedAt: null,
      });
    });

    it("reads both as null before any import", async () => {
      expect(await readProfile(userId, userId)).toMatchObject({
        affiliationRor: null,
        orcidImportedAt: null,
      });
    });

    it("answers 409 and writes nothing when the record changed since it was shown", async () => {
      offer({ ...RECORD, bio: "Josiah Carberry is a fictitious person, edited." });
      const before = await row(userId);

      const res: SuperTestResponse<ErrorResponse> = await importFields(["bio", "position"]).expect(
        StatusCodes.CONFLICT,
      );

      expect(appCode(res.body)).toBe("ORCID_RECORD_CHANGED");
      expect(await row(userId)).toEqual(before);
    });

    it("answers 409 when the identifier alone changed under an unchanged affiliation", async () => {
      offer({ ...RECORD, affiliationRor: null });
      const before = await row(userId);

      await importFields(["affiliation"]).expect(StatusCodes.CONFLICT);

      expect(await row(userId)).toEqual(before);
    });

    it.each<[string, Partial<OrcidImportRecord>, OrcidImportField]>([
      ["a position ORCID does not offer", { position: null }, "position"],
      ["a name ORCID does not offer", { name: null }, "name"],
      ["links ORCID does not offer", { links: [] }, "links"],
    ])("answers 409 to a made-up shown naming %s", async (_, fresh, field) => {
      offer({ ...RECORD, ...fresh });
      const before = await row(userId);

      await importFields([field], { expectedLinks: [LAB] }).expect(StatusCodes.CONFLICT);

      expect(await row(userId)).toEqual(before);
    });

    it("answers 409 to a made-up value in shown", async () => {
      offer();
      const before = await row(userId);

      await testApp
        .post(importPath())
        .withAuth(userId)
        .send({ fields: ["position"], shown: { ...RECORD, position: "Director" } })
        .expect(StatusCodes.CONFLICT);

      expect(await row(userId)).toEqual(before);
    });

    it("passes the save's own 409 through when the links changed elsewhere", async () => {
      offer();
      const before = await row(userId);

      const res: SuperTestResponse<ErrorResponse> = await importFields(["links", "bio"], {
        expectedLinks: [],
      }).expect(StatusCodes.CONFLICT);

      expect(res.body.message).toBe(
        "The list was changed since this edit started, so the change was not saved",
      );
      expect(await row(userId)).toEqual(before);
    });

    it.each<[OrcidImportField]>([["links"], ["identifiers"]])(
      "answers 400 to %s without expectedLinks",
      async (field) => {
        const read = offer();

        await importFields([field]).expect(StatusCodes.BAD_REQUEST);

        expect(read).not.toHaveBeenCalled();
      },
    );

    it("answers 400 to research interests without expectedResearchInterests", async () => {
      offer();
      await importFields(["researchInterests"]).expect(StatusCodes.BAD_REQUEST);
    });

    it("answers 503 and writes nothing when ORCID cannot be reached", async () => {
      vi.spyOn(port, "readImport").mockResolvedValue(
        failure(AppError.unavailable("ORCID could not be reached", "ORCID_UNAVAILABLE")),
      );
      const before = await row(userId);

      await importFields(["bio"]).expect(StatusCodes.SERVICE_UNAVAILABLE);

      expect(await row(userId)).toEqual(before);
    });

    it("answers 404 with no ORCID account connected", async () => {
      const otherId = await testApp.createTestUser({});
      offer();

      const res: SuperTestResponse<ErrorResponse> = await testApp
        .post(importPath())
        .withAuth(otherId)
        .send({ fields: ["bio"], shown: RECORD })
        .expect(StatusCodes.NOT_FOUND);

      expect(appCode(res.body)).toBe("ORCID_NOT_CONNECTED");
    });

    it("answers 403 for a deactivated profile", async () => {
      offer();
      await saveProfile(userId, { activated: false });

      await importFields(["bio"]).expect(StatusCodes.FORBIDDEN);
    });

    it("answers 403 and writes nothing when the profile is deactivated during the ORCID read", async () => {
      vi.spyOn(port, "readImport").mockImplementation(async () => {
        await testApp.database
          .update(profiles)
          .set({ activated: false })
          .where(eq(profiles.userId, userId));
        return success({ record: RECORD, notes: [] });
      });
      const before = await row(userId);

      await importFields(["bio"]).expect(StatusCodes.FORBIDDEN);

      expect(await row(userId)).toEqual(before);
    });

    it.each([
      [
        "disconnected",
        async () => testApp.database.delete(accounts).where(eq(accounts.userId, userId)),
      ],
      [
        "connected to another iD",
        async () =>
          testApp.database
            .update(accounts)
            .set({ accountId: "0000-0000-0000-0000" })
            .where(eq(accounts.userId, userId)),
      ],
    ])("answers 404 and writes nothing when ORCID is %s during the read", async (_, change) => {
      vi.spyOn(port, "readImport").mockImplementation(async () => {
        await change();
        return success({ record: RECORD, notes: [] });
      });
      const before = await row(userId);

      const res: SuperTestResponse<ErrorResponse> = await importFields(["bio"]).expect(
        StatusCodes.NOT_FOUND,
      );

      expect(appCode(res.body)).toBe("ORCID_NOT_CONNECTED");
      expect(await row(userId)).toEqual(before);
    });

    it("owes the contributor record after a name import, and nudges the worker", async () => {
      offer();
      await testApp.database.delete(experimentDataOutbox);
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");

      await importFields(["name"]).expect(StatusCodes.OK);

      expect(await testApp.database.select().from(experimentDataOutbox)).toEqual([
        expect.objectContaining({
          recordType: "contributor",
          recordId: userId,
          experimentId: null,
        }),
      ]);
      expect(nudge).toHaveBeenCalledTimes(1);
    });
  });

  describe("the throttle", () => {
    // One address for everyone, as an office or a field site sends it.
    const ADDRESS = "198.51.100.7, 70.132.0.1";

    it.each([
      ["reading", (id: string) => testApp.get(previewPath()).withAuth(id)],
      [
        "importing",
        (id: string) =>
          testApp
            .post(importPath())
            .withAuth(id)
            .send({ fields: ["bio"], shown: RECORD }),
      ],
    ])("allows twenty %s requests a minute per person, then answers 429", async (_, send) => {
      offer();
      const statuses: number[] = [];
      for (let i = 0; i < 21; i++) {
        statuses.push((await send(userId).set("X-Forwarded-For", ADDRESS)).status);
      }

      expect(statuses.slice(0, 20)).toEqual(Array<number>(20).fill(StatusCodes.OK));
      expect(statuses[20]).toBe(StatusCodes.TOO_MANY_REQUESTS);

      const otherId = await testApp.createTestUser({});
      await connectOrcid(otherId);
      expect((await send(otherId).set("X-Forwarded-For", ADDRESS)).status).toBe(StatusCodes.OK);
    });
  });

  describe("the affiliation's identifier", () => {
    beforeEach(async () => {
      offer();
      await importFields(["affiliation"]).expect(StatusCodes.OK);
    });

    it("is not taken from a profile save", async () => {
      await saveProfile(userId, { bio: "Changed", affiliationRor: "05xvt9f17" });

      expect((await row(userId)).affiliationRor).toBe("04qw24q55");
    });

    it("is not set by a profile save that carries one with new text", async () => {
      await saveProfile(userId, { affiliation: "Elsewhere", affiliationRor: "05xvt9f17" });

      expect(await row(userId)).toMatchObject({ affiliation: "Elsewhere", affiliationRor: null });
    });

    it("is cleared when the affiliation text changes", async () => {
      await saveProfile(userId, { affiliation: "Wageningen University" });

      expect(await row(userId)).toMatchObject({
        affiliation: "Wageningen University",
        affiliationRor: null,
      });
    });

    it("is cleared when the affiliation is cleared", async () => {
      await saveProfile(userId, { affiliation: "" });

      expect(await row(userId)).toMatchObject({ affiliation: null, affiliationRor: null });
    });

    it("is kept when the same text is saved again", async () => {
      await saveProfile(userId, { affiliation: "Wageningen University & Research" });

      expect((await row(userId)).affiliationRor).toBe("04qw24q55");
    });

    it("is kept by a save that leaves the affiliation out", async () => {
      await saveProfile(userId, { position: "Director" });

      expect((await row(userId)).affiliationRor).toBe("04qw24q55");
    });

    it("and the import date are cleared when the account is deleted", async () => {
      expect((await row(userId)).orcidImportedAt).not.toBeNull();

      await testApp
        .delete(testApp.resolveOrpcPath(contract.users.deleteUser, { id: userId }))
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);

      expect(await row(userId)).toMatchObject({ affiliationRor: null, orcidImportedAt: null });
    });
  });
});
