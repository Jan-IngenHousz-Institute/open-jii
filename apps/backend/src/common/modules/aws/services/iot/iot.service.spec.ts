import {
  IoTClient,
  CreateThingCommand,
  DeleteThingCommand,
  DescribeThingCommand,
  AddThingToThingGroupCommand,
  CreateKeysAndCertificateCommand,
  AttachThingPrincipalCommand,
  DetachThingPrincipalCommand,
  AttachPolicyCommand,
  UpdateCertificateCommand,
  DescribeEndpointCommand,
  ListThingPrincipalsCommand,
  SearchIndexCommand,
  InvalidRequestException,
  ResourceAlreadyExistsException,
} from "@aws-sdk/client-iot";
import type { SearchIndexCommandInput } from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";

import { TestHarness } from "../../../../../test/test-harness";
import { ErrorCodes } from "../../../../utils/error-codes";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { AwsIotService } from "./iot.service";

const iotMock = mockClient(IoTClient);

describe("AwsIotService", () => {
  const testApp = TestHarness.App;
  let service: AwsIotService;
  let awsConfig: AwsConfigService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    iotMock.reset();
    await testApp.beforeEach();
    service = testApp.module.get(AwsIotService);
    awsConfig = testApp.module.get(AwsConfigService);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("createThing", () => {
    const input = {
      thingName: "AMBYTE_E8:F6:0A:B1:1D:D4",
      attributes: { serialNumber: "E8:F6:0A:B1:1D:D4", deviceType: "ambyte" },
    };

    it("creates the thing, adds it to the group, and returns name + arn", async () => {
      iotMock.on(CreateThingCommand).resolves({
        thingName: input.thingName,
        thingArn: "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_E8:F6:0A:B1:1D:D4",
      });
      iotMock.on(AddThingToThingGroupCommand).resolves({});

      const result = await service.createThing(input);

      assertSuccess(result);
      expect(result.value).toEqual({
        thingName: input.thingName,
        thingArn: "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_E8:F6:0A:B1:1D:D4",
        created: true,
      });

      const createCall = iotMock.commandCalls(CreateThingCommand)[0].args[0].input;
      expect(createCall).toMatchObject({
        thingName: input.thingName,
        thingTypeName: awsConfig.deviceThingTypeName,
        attributePayload: { attributes: input.attributes },
      });

      const groupCall = iotMock.commandCalls(AddThingToThingGroupCommand)[0].args[0].input;
      expect(groupCall).toMatchObject({
        thingName: input.thingName,
        thingGroupName: awsConfig.deviceThingGroupName,
      });
    });

    it("reads a thing that already exists with other attributes, and puts it in the group again", async () => {
      const thingArn = "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_E8:F6:0A:B1:1D:D4";
      iotMock.on(CreateThingCommand).rejects(
        new ResourceAlreadyExistsException({
          message: "Thing already exists with different attributes",
          $metadata: {},
        }),
      );
      iotMock.on(DescribeThingCommand).resolves({ thingName: input.thingName, thingArn });
      iotMock.on(AddThingToThingGroupCommand).resolves({});

      const result = await service.createThing(input);

      assertSuccess(result);
      expect(result.value).toEqual({ thingName: input.thingName, thingArn, created: false });
      expect(iotMock.commandCalls(DescribeThingCommand)[0].args[0].input).toEqual({
        thingName: input.thingName,
      });
      expect(iotMock.commandCalls(AddThingToThingGroupCommand)).toHaveLength(1);
    });

    it("fails when the thing it was told exists cannot be read", async () => {
      iotMock
        .on(CreateThingCommand)
        .rejects(new ResourceAlreadyExistsException({ message: "exists", $metadata: {} }));
      iotMock.on(DescribeThingCommand).resolves({ thingName: input.thingName });

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      expect(iotMock.commandCalls(AddThingToThingGroupCommand)).toHaveLength(0);
    });

    it("fails and skips group attachment when CreateThing returns an incomplete response", async () => {
      iotMock.on(CreateThingCommand).resolves({ thingName: input.thingName });

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      expect(iotMock.commandCalls(AddThingToThingGroupCommand)).toHaveLength(0);
    });

    it("maps an SDK error to a create-thing failure", async () => {
      iotMock.on(CreateThingCommand).rejects(new Error("throttled"));

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      expect(result.error.message).toContain("throttled");
    });

    it("maps an AWS ValidationException to a 400, not an outage", async () => {
      const validationError = new Error("attribute value failed regex");
      validationError.name = "ValidationException";
      iotMock.on(CreateThingCommand).rejects(validationError);

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
    });

    it("maps the modeled InvalidRequestException to a 400 as well", async () => {
      iotMock.on(CreateThingCommand).rejects(
        new InvalidRequestException({
          message: "Invalid thing name",
          $metadata: {},
        }),
      );

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
    });
  });

  describe("deleteThing", () => {
    it("deletes the thing and returns success", async () => {
      iotMock.on(DeleteThingCommand).resolves({});

      const result = await service.deleteThing("AMBYTE_E8:F6:0A:B1:1D:D4");

      assertSuccess(result);
      expect(iotMock.commandCalls(DeleteThingCommand)[0].args[0].input).toEqual({
        thingName: "AMBYTE_E8:F6:0A:B1:1D:D4",
      });
    });

    it("maps an SDK error to a delete-thing failure", async () => {
      iotMock.on(DeleteThingCommand).rejects(new Error("not found"));

      const result = await service.deleteThing("missing-thing");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DELETE_THING_FAILED);
      expect(result.error.message).toContain("not found");
    });
  });

  describe("createKeysAndCertificate", () => {
    it("returns the id, arn, pem, and private key", async () => {
      iotMock.on(CreateKeysAndCertificateCommand).resolves({
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:123456789012:cert/cert-1",
        certificatePem: "PEM",
        keyPair: { PrivateKey: "KEY", PublicKey: "PUB" },
      });

      const result = await service.createKeysAndCertificate();

      assertSuccess(result);
      expect(result.value).toEqual({
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:123456789012:cert/cert-1",
        certificatePem: "PEM",
        publicKey: "PUB",
        privateKey: "KEY",
      });
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)[0].args[0].input).toEqual({
        setAsActive: true,
      });
    });

    it("fails when the certificate response is incomplete", async () => {
      iotMock.on(CreateKeysAndCertificateCommand).resolves({
        certificateId: "cert-1",
        certificateArn: "arn:cert",
        certificatePem: "PEM",
      });

      const result = await service.createKeysAndCertificate();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_CERT_FAILED);
    });
  });

  describe("attachThingPrincipal / detachThingPrincipal", () => {
    it("attaches the certificate principal to the thing", async () => {
      iotMock.on(AttachThingPrincipalCommand).resolves({});

      const result = await service.attachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(AttachThingPrincipalCommand)[0].args[0].input).toEqual({
        thingName: "thing-1",
        principal: "arn:cert",
      });
    });

    it("detaches the certificate principal from the thing", async () => {
      iotMock.on(DetachThingPrincipalCommand).resolves({});

      const result = await service.detachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(DetachThingPrincipalCommand)[0].args[0].input).toEqual({
        thingName: "thing-1",
        principal: "arn:cert",
      });
    });

    it("maps an SDK error to an attach-principal failure", async () => {
      iotMock.on(AttachThingPrincipalCommand).rejects(new Error("nope"));

      const result = await service.attachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });

    it("maps an SDK error to a detach-principal failure", async () => {
      iotMock.on(DetachThingPrincipalCommand).rejects(new Error("nope"));

      const result = await service.detachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });
  });

  describe("listThingPrincipals", () => {
    it("collects principals across pages", async () => {
      iotMock
        .on(ListThingPrincipalsCommand)
        .resolvesOnce({ principals: ["arn:cert-1"], nextToken: "next" })
        .resolvesOnce({ principals: ["eu-central-1:identity-1"] });

      const result = await service.listThingPrincipals("thing-1");

      assertSuccess(result);
      expect(result.value).toEqual(["arn:cert-1", "eu-central-1:identity-1"]);
    });

    it("maps an SDK error to a list-principals failure", async () => {
      iotMock.on(ListThingPrincipalsCommand).rejects(new Error("nope"));

      const result = await service.listThingPrincipals("thing-1");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_LIST_PRINCIPALS_FAILED);
    });
  });

  describe("attachPolicy", () => {
    it("attaches a policy to the certificate", async () => {
      iotMock.on(AttachPolicyCommand).resolves({});

      const result = await service.attachPolicy("policy-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(AttachPolicyCommand)[0].args[0].input).toEqual({
        policyName: "policy-1",
        target: "arn:cert",
      });
    });

    it("maps an SDK error to an attach-cert-policy failure", async () => {
      iotMock.on(AttachPolicyCommand).rejects(new Error("nope"));

      const result = await service.attachPolicy("policy-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED);
    });
  });

  describe("updateCertificateStatus", () => {
    it("sets the certificate status", async () => {
      iotMock.on(UpdateCertificateCommand).resolves({});

      const result = await service.updateCertificateStatus("cert-1", "REVOKED");

      assertSuccess(result);
      expect(iotMock.commandCalls(UpdateCertificateCommand)[0].args[0].input).toEqual({
        certificateId: "cert-1",
        newStatus: "REVOKED",
      });
    });

    it("maps an SDK error to an update-cert failure", async () => {
      iotMock.on(UpdateCertificateCommand).rejects(new Error("nope"));

      const result = await service.updateCertificateStatus("cert-1", "INACTIVE");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_UPDATE_CERT_FAILED);
    });
  });

  describe("describeDataEndpoint", () => {
    const ENDPOINT = "abc123-ats.iot.eu-central-1.amazonaws.com";

    // The cache lives on the instance, so these tests use fresh instances
    // instead of the module singleton.
    const freshService = () => new AwsIotService(awsConfig);

    it("resolves the ATS data endpoint", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({ endpointAddress: ENDPOINT });

      const result = await freshService().describeDataEndpoint();

      assertSuccess(result);
      expect(result.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)[0].args[0].input).toEqual({
        endpointType: "iot:Data-ATS",
      });
    });

    it("caches a resolved endpoint for the instance lifetime", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({ endpointAddress: ENDPOINT });
      const cached = freshService();

      const first = await cached.describeDataEndpoint();
      const second = await cached.describeDataEndpoint();

      assertSuccess(first);
      assertSuccess(second);
      expect(second.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(1);
    });

    it("does not cache a failure", async () => {
      iotMock
        .on(DescribeEndpointCommand)
        .rejectsOnce(new Error("throttled"))
        .resolves({ endpointAddress: ENDPOINT });
      const cached = freshService();

      const first = await cached.describeDataEndpoint();
      assertFailure(first);
      expect(first.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);

      const second = await cached.describeDataEndpoint();
      assertSuccess(second);
      expect(second.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(2);
    });

    it("fails when AWS returns no endpoint address", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({});

      const result = await freshService().describeDataEndpoint();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    });
  });

  describe("probeDataEndpoint", () => {
    it("asks AWS every time, even after the endpoint is cached", async () => {
      iotMock
        .on(DescribeEndpointCommand)
        .resolves({ endpointAddress: "abc123-ats.iot.amazonaws.com" });
      const probed = new AwsIotService(awsConfig);

      await probed.describeDataEndpoint();
      const first = await probed.probeDataEndpoint();
      const second = await probed.probeDataEndpoint();

      assertSuccess(first);
      assertSuccess(second);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(3);
    });

    it("reports a failure under the endpoint error code", async () => {
      iotMock.on(DescribeEndpointCommand).rejects(new Error("throttled"));

      const result = await new AwsIotService(awsConfig).probeDataEndpoint();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    });
  });

  describe("searchThingsConnectivity", () => {
    const namesFromQuery = (queryString: string | undefined): string[] => {
      if (!queryString) {
        throw new Error("SearchIndex requires a query");
      }

      const terms = queryString.split(" OR ");
      if (terms.length > 12) {
        throw new Error("InvalidQueryException: queries support at most 12 terms");
      }
      if (queryString.length > 900) {
        throw new Error("SearchIndex query exceeded the character budget");
      }

      return terms.map((term) => {
        expect(term).toMatch(/^thingName:"[^"]+"$/);
        return term.slice('thingName:"'.length, -1);
      });
    };

    const indexedThing = (thingName: string) => ({
      thingName,
      connectivity: { connected: true, timestamp: 1000 },
    });

    const expectConnectivity = (
      connectivity: Awaited<ReturnType<AwsIotService["searchThingsConnectivity"]>>,
      thingNames: string[],
    ) => {
      assertSuccess(connectivity);
      expect(connectivity.value).toEqual(
        new Map(
          thingNames.map((thingName) => [
            thingName,
            { thingName, connected: true, lastSeenAt: "1970-01-01T00:00:01.000Z" },
          ]),
        ),
      );
    };

    it("returns an empty map without asking AWS for empty input", async () => {
      const result = await service.searchThingsConnectivity([]);

      assertSuccess(result);
      expect(result.value).toEqual(new Map());
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(0);
    });

    it("maps indexed things to connectivity with an ISO last-seen", async () => {
      iotMock.on(SearchIndexCommand).resolves({
        things: [
          { thingName: "AMBYTE_A", connectivity: { connected: true, timestamp: 1755079200000 } },
          { thingName: "AMBYTE_B", connectivity: { connected: false, timestamp: 0 } },
        ],
      });

      const result = await service.searchThingsConnectivity(["AMBYTE_A", "AMBYTE_B"]);

      assertSuccess(result);
      expect(result.value.get("AMBYTE_A")).toEqual({
        thingName: "AMBYTE_A",
        connected: true,
        lastSeenAt: new Date(1755079200000).toISOString(),
      });
      // A zero timestamp means the index never recorded a state change.
      expect(result.value.get("AMBYTE_B")).toEqual({
        thingName: "AMBYTE_B",
        connected: false,
        lastSeenAt: null,
      });
    });

    it("omits things absent from the index response", async () => {
      iotMock.on(SearchIndexCommand).resolves({ things: [] });

      const result = await service.searchThingsConnectivity(["AMBYTE_MISSING"]);

      assertSuccess(result);
      expect(result.value.size).toBe(0);
    });

    it("follows nextToken pagination within a chunk", async () => {
      iotMock
        .on(SearchIndexCommand)
        .resolvesOnce({
          things: [{ thingName: "AMBYTE_A", connectivity: { connected: true, timestamp: 1 } }],
          nextToken: "page-2",
        })
        .resolvesOnce({
          things: [{ thingName: "AMBYTE_B", connectivity: { connected: true, timestamp: 2 } }],
        });

      const result = await service.searchThingsConnectivity(["AMBYTE_A", "AMBYTE_B"]);

      assertSuccess(result);
      expect(result.value.size).toBe(2);
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    });

    it.each([
      { count: 12, searches: 1 },
      { count: 13, searches: 2 },
      { count: 23, searches: 2 },
      { count: 120, searches: 10 },
    ])(
      "retrieves all $count short names in $searches valid searches",
      async ({ count, searches }) => {
        const thingNames = Array.from({ length: count }, (_, i) => `D${String(i)}`);
        iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
          things: namesFromQuery(input.queryString).map(indexedThing),
        }));

        const result = await service.searchThingsConnectivity(thingNames);

        expectConnectivity(result, thingNames);
        const calls = iotMock.commandCalls(SearchIndexCommand);
        expect(calls).toHaveLength(searches);
        expect(calls.flatMap((call) => namesFromQuery(call.args[0].input.queryString))).toEqual(
          thingNames,
        );
      },
    );

    it("splits long names by the character budget before reaching 12 terms", async () => {
      const thingNames = Array.from(
        { length: 13 },
        (_, i) => `device-${String(i).padStart(3, "0")}-${"a".repeat(117)}`,
      );
      iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
        things: namesFromQuery(input.queryString).map(indexedThing),
      }));

      const result = await service.searchThingsConnectivity(thingNames);

      expectConnectivity(result, thingNames);
      const calls = iotMock.commandCalls(SearchIndexCommand);
      expect(calls).toHaveLength(3);
      for (const call of calls) {
        expect(namesFromQuery(call.args[0].input.queryString).length).toBeLessThan(12);
      }
      expect(calls.flatMap((call) => namesFromQuery(call.args[0].input.queryString))).toEqual(
        thingNames,
      );
    });

    it("quotes names containing colons and hyphens", async () => {
      const thingNames = ["AMBYTE_E8:F6:0A:B1:1D:D4", "MULTISPEQ-123_abc"];
      iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
        things: namesFromQuery(input.queryString).map(indexedThing),
      }));

      const result = await service.searchThingsConnectivity(thingNames);

      expectConnectivity(result, thingNames);
      expect(iotMock.commandCalls(SearchIndexCommand)[0].args[0].input.queryString).toBe(
        'thingName:"AMBYTE_E8:F6:0A:B1:1D:D4" OR thingName:"MULTISPEQ-123_abc"',
      );
    });

    it("starts batches in parallel and follows each batch's own pagination token", async () => {
      const thingNames = Array.from({ length: 23 }, (_, i) => `D${String(i)}`);
      let releaseFirstPages!: () => void;
      const firstPages = new Promise<void>((resolve) => {
        releaseFirstPages = resolve;
      });
      let startedBatches = 0;
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        const names = namesFromQuery(input.queryString);
        const token = `next-${names[0]}`;
        if (input.nextToken === undefined) {
          startedBatches += 1;
          await firstPages;
          return { things: [indexedThing(names[0])], nextToken: token };
        }

        expect(input.nextToken).toBe(token);
        return { things: names.slice(1).map(indexedThing) };
      });

      const pending = service.searchThingsConnectivity(thingNames);
      const initialBatchCount = startedBatches;
      releaseFirstPages();
      const result = await pending;

      expect(initialBatchCount).toBe(2);
      expectConnectivity(result, thingNames);
      const calls = iotMock.commandCalls(SearchIndexCommand);
      expect(calls).toHaveLength(4);
      for (const firstPage of calls.filter((call) => call.args[0].input.nextToken === undefined)) {
        const queryString = firstPage.args[0].input.queryString;
        const names = namesFromQuery(queryString);
        expect(calls.filter((call) => call.args[0].input.queryString === queryString)).toHaveLength(
          2,
        );
        expect(
          calls.find(
            (call) =>
              call.args[0].input.queryString === queryString &&
              call.args[0].input.nextToken === `next-${names[0]}`,
          ),
        ).toBeDefined();
      }
    });

    it.each(["D0", "D12"])(
      "fails the whole lookup when the batch starting with %s rejects",
      async (failedBatch) => {
        const thingNames = Array.from({ length: 23 }, (_, i) => `D${String(i)}`);
        iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => {
          const names = namesFromQuery(input.queryString);
          if (names[0] === failedBatch) {
            throw new Error("batch unavailable");
          }
          return { things: names.map(indexedThing) };
        });

        const result = await service.searchThingsConnectivity(thingNames);

        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("batch unavailable");
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
      },
    );

    it.each([false, true])(
      "caps concurrent searches across lookups (two lookups: %s)",
      async (two) => {
        const names = Array.from({ length: 400 }, (_, i) => `D${String(i)}`);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let active = 0;
        let peak = 0;
        iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
          active++;
          peak = Math.max(peak, active);
          await gate;
          active--;
          return { things: namesFromQuery(input.queryString).map(indexedThing) };
        });
        const first = service.searchThingsConnectivity(names);
        const second = two ? service.searchThingsConnectivity(names) : undefined;
        await vi.waitFor(() => expect(active).toBe(4));
        release();
        expectConnectivity(await first, names);
        if (second) expectConnectivity(await second, names);
        expect(peak).toBe(4);
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(two ? 68 : 34);
      },
    );

    it("keeps a slot through pagination and skips queued chunks after a late failure", async () => {
      const names = Array.from({ length: 72 }, (_, i) => `D${String(i)}`);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const completed: string[] = [];
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        const batch = namesFromQuery(input.queryString);
        if (batch[0] === "D0") {
          if (input.nextToken) throw new Error("page unavailable");
          return { nextToken: "next" };
        }
        await gate;
        completed.push(batch[0]);
        return { things: batch.map(indexedThing) };
      });
      const result = await service.searchThingsConnectivity(names);
      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(5);
      expect(iotMock.commandCalls(SearchIndexCommand)[4].args[0].input.nextToken).toBe("next");
      release();
      await vi.waitFor(() => expect(completed).toEqual(["D12", "D24", "D36"]));
      let releaseNext!: () => void;
      const nextGate = new Promise<void>((resolve) => {
        releaseNext = resolve;
      });
      let active = 0;
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        active++;
        await nextGate;
        return { things: namesFromQuery(input.queryString).map(indexedThing) };
      });
      const nextLookups = Array.from({ length: 4 }, (_, i) =>
        service.searchThingsConnectivity([`later${String(i)}`]),
      );
      try {
        await vi.waitFor(() => expect(active).toBe(4));
      } finally {
        releaseNext();
      }
      const results = await Promise.all(nextLookups);
      results.forEach((value, i) => expectConnectivity(value, [`later${String(i)}`]));
    });

    it("aborts stalled batches and lets a queued lookup proceed", async () => {
      vi.useFakeTimers();
      try {
        const signals: AbortSignal[] = [];
        iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
          const batch = namesFromQuery(input.queryString);
          if (batch[0] === "healthy") return { things: batch.map(indexedThing) };
          const call = iotMock.commandCalls(SearchIndexCommand).at(-1);
          const args = call?.args as unknown as [SearchIndexCommand, { abortSignal?: AbortSignal }];
          const signal = args[1].abortSignal;
          if (!signal) throw new Error("Missing abort signal");
          signals.push(signal);
          return await new Promise<never>((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          });
        });
        const stalled = service.searchThingsConnectivity(
          Array.from({ length: 48 }, (_, i) => `D${String(i)}`),
        );
        const healthy = service.searchThingsConnectivity(["healthy"]);
        expect(signals).toHaveLength(4);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await stalled;
        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("timed out");
        expect(signals.every((signal) => signal.aborted)).toBe(true);
        expectConnectivity(await healthy, ["healthy"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("times out a batch that continues to return pages", async () => {
      vi.useFakeTimers();
      try {
        iotMock.on(SearchIndexCommand).callsFake(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
          return { nextToken: "next" };
        });
        const pending = service.searchThingsConnectivity(["D0"]);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await pending;
        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("timed out");
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(10);
      } finally {
        vi.useRealTimers();
      }
    });

    it("maps an AWS failure to the search-index error code", async () => {
      iotMock.on(SearchIndexCommand).rejects(new Error("index not ready"));

      const result = await service.searchThingsConnectivity(["AMBYTE_A"]);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
    });
  });
});
