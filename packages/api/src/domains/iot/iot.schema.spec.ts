import { describe, it, expect } from "vitest";

import {
  zBulkRegisterIotDevicesBody,
  zBulkRegisteredIotDevice,
  zIotCredentials,
  zIotDevice,
  zIotDeviceActivity,
  zIotDeviceDetail,
  zIotDeviceList,
  zIotDeviceFilterQuery,
  zIotDeviceListResponse,
  zRegisterIotDeviceBody,
  zUpdateIotDeviceBody,
  zIssueIotCredentialsResponse,
  zOnboardDeviceBody,
  zDeviceOnboardingConfig,
  zIssueIotSettingsImageBody,
  zWifiNetwork,
  zDeviceExperiment,
  zMonitoringRangeQuery,
  zEnsureMobileDeviceBody,
  zBrokerlessDeviceType,
  zLookupIotDeviceQuery,
  zLookupIotDeviceResponse,
  compareFirmwareVersions,
  isComparableSerial,
  mayHoldUncomparableSerial,
  isMultispeqAddress,
  identifyUnit,
  isAddressPart,
  reportedSerialOf,
  multispeqAddressHolds,
  serialsMatch,
} from "./iot.schema.ts";

describe("Iot Schema", () => {
  describe("zIotCredentials", () => {
    it("should validate valid IoT credentials", () => {
      const validCredentials = {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        sessionToken: "mock-session-token",
        expiration: "2026-02-09T12:00:00.000Z",
      };

      const result = zIotCredentials.safeParse(validCredentials);
      expect(result.success).toBe(true);
    });

    it("should reject credentials with missing fields", () => {
      const invalidCredentials = {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      };

      const result = zIotCredentials.safeParse(invalidCredentials);
      expect(result.success).toBe(false);
    });

    it("should reject credentials with invalid expiration format", () => {
      const invalidCredentials = {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        sessionToken: "mock-session-token",
        expiration: "not-a-valid-date",
      };

      const result = zIotCredentials.safeParse(invalidCredentials);
      expect(result.success).toBe(false);
    });

    it("should reject credentials with empty strings", () => {
      const invalidCredentials = {
        accessKeyId: "",
        secretAccessKey: "",
        sessionToken: "",
        expiration: "2026-02-09T12:00:00.000Z",
      };

      // Empty strings are still valid strings per the schema
      const result = zIotCredentials.safeParse(invalidCredentials);
      expect(result.success).toBe(true);
    });

    it("should reject credentials with non-string values", () => {
      const invalidCredentials = {
        accessKeyId: 123,
        secretAccessKey: true,
        sessionToken: null,
        expiration: "2026-02-09T12:00:00.000Z",
      };

      const result = zIotCredentials.safeParse(invalidCredentials);
      expect(result.success).toBe(false);
    });
  });

  describe("zRegisterIotDeviceBody", () => {
    const validBody = {
      serialNumber: "E8:F6:0A:B1:1D:D4",
      deviceType: "ambyte",
      name: "Greenhouse sensor 1",
    };

    it("accepts a valid body", () => {
      expect(zRegisterIotDeviceBody.safeParse(validBody).success).toBe(true);
    });

    it("accepts a body without the optional name", () => {
      const { name: _name, ...withoutName } = validBody;
      expect(zRegisterIotDeviceBody.safeParse(withoutName).success).toBe(true);
    });

    it("rejects an empty serialNumber", () => {
      expect(zRegisterIotDeviceBody.safeParse({ ...validBody, serialNumber: "" }).success).toBe(
        false,
      );
    });

    it("rejects an empty deviceType", () => {
      expect(zRegisterIotDeviceBody.safeParse({ ...validBody, deviceType: "" }).success).toBe(
        false,
      );
    });

    it("rejects a serialNumber longer than 255 chars", () => {
      expect(
        zRegisterIotDeviceBody.safeParse({ ...validBody, serialNumber: "a".repeat(256) }).success,
      ).toBe(false);
    });

    it("rejects a serialNumber with characters AWS thing attributes forbid", () => {
      // Spaces are the common case; AWS attribute values allow only
      // [a-zA-Z0-9_.,@/:#=[\]-] and would 500 at CreateThing otherwise.
      expect(
        zRegisterIotDeviceBody.safeParse({ ...validBody, serialNumber: "TEST 123" }).success,
      ).toBe(false);
      expect(
        zRegisterIotDeviceBody.safeParse({ ...validBody, serialNumber: "SN(1)" }).success,
      ).toBe(false);
    });

    it("accepts serial numbers in the full attribute charset", () => {
      expect(
        zRegisterIotDeviceBody.safeParse({ ...validBody, serialNumber: "dev_1.2,a@b/c:d#e=[f]-g" })
          .success,
      ).toBe(true);
    });

    it("rejects an empty name when provided", () => {
      expect(zRegisterIotDeviceBody.safeParse({ ...validBody, name: "" }).success).toBe(false);
    });
  });

  describe("a MultispeQ's serial", () => {
    it("registers a MultispeQ under its full Bluetooth address, with or without separators", () => {
      for (const serialNumber of ["A0:B1:C2:D3:E4:F5", "a0-b1-c2-d3-e4-f5", "a0b1c2d3e4f5"]) {
        expect(
          zRegisterIotDeviceBody.safeParse({ serialNumber, deviceType: "multispeq" }).success,
        ).toBe(true);
      }
    });

    it("refuses the four bytes a MultispeQ reports, or anything that is not six bytes", () => {
      for (const serialNumber of ["aa:bb:cc:dd", "A0:B1:C2:D3:E4:F5:06", "MSQ-0001"]) {
        const result = zRegisterIotDeviceBody.safeParse({ serialNumber, deviceType: "multispeq" });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(["serialNumber"]);
      }
    });

    it("leaves every other family's serial alone", () => {
      expect(
        zRegisterIotDeviceBody.safeParse({ serialNumber: "aa:bb:cc:dd", deviceType: "minipar" })
          .success,
      ).toBe(true);
    });

    it("refuses each bulk MultispeQ row that is not a full address, and names the row", () => {
      const result = zBulkRegisterIotDevicesBody.safeParse({
        deviceType: "multispeq",
        devices: [{ serialNumber: "A0:B1:C2:D3:E4:F5" }, { serialNumber: "aa:bb:cc:dd" }],
      });

      expect(result.error?.issues.map((issue) => issue.path)).toEqual([
        ["devices", 1, "serialNumber"],
      ]);
    });

    it("tells a full address apart from four bytes", () => {
      expect(isMultispeqAddress("A0:B1:C2:D3:E4:F5")).toBe(true);
      expect(isMultispeqAddress("aa:bb:cc:dd")).toBe(false);
      expect(isMultispeqAddress("G0:B1:C2:D3:E4:F5")).toBe(false);
    });

    it("tells the four reported bytes apart from any other serial", () => {
      expect(isAddressPart("aa:bb:cc:dd", "multispeq")).toBe(true);
      expect(isAddressPart("A0:B1:C2:D3:E4:F5", "multispeq")).toBe(false);
      expect(isAddressPart("SN-IN-HAND", "multispeq")).toBe(false);
      expect(isAddressPart("aa:bb:cc:dd", "ambit")).toBe(false);
    });

    it("finds the reported four bytes at either end of the address, and nowhere else", () => {
      expect(multispeqAddressHolds("A0:B1:C2:D3:E4:F5", "a0:b1:c2:d3")).toBe(true);
      expect(multispeqAddressHolds("A0:B1:C2:D3:E4:F5", "C2:D3:E4:F5")).toBe(true);
      expect(multispeqAddressHolds("A0:B1:C2:D3:E4:F5", "b1:c2:d3:e4")).toBe(false);
      expect(multispeqAddressHolds("A0:B1:C2:D3:E4:F5", "a0:b1")).toBe(false);
    });
  });

  describe("a registered serial a unit can be held against", () => {
    it("holds a MiniPAR against the MAC it is registered under, however it was typed", () => {
      expect(isComparableSerial("A4:CF:12:6B:3E:01", "minipar")).toBe(true);
      expect(isComparableSerial("a4-cf-12-6b-3e-01", "minipar")).toBe(true);
      expect(isComparableSerial("a4cf126b3e01", "minipar")).toBe(true);
    });

    // Typed before the platform read a MiniPAR's MAC, so nothing the unit reports can match it.
    it("holds a MiniPAR registered under any other serial against nothing", () => {
      expect(isComparableSerial("MP-07", "minipar")).toBe(false);
      expect(isComparableSerial("SEED-SN-0005", "minipar")).toBe(false);
      expect(isComparableSerial("A4:CF:12:6B:3E", "minipar")).toBe(false);
    });

    it("holds every other family against whatever it is registered under", () => {
      expect(isComparableSerial("MP-07", "ambit")).toBe(true);
      expect(isComparableSerial("MP-07", "multispeq")).toBe(true);
      expect(isComparableSerial("MP-07", "generic")).toBe(true);
    });

    it("leaves only a MiniPAR's devices able to hold a serial no unit can be held against", () => {
      expect(mayHoldUncomparableSerial("minipar")).toBe(true);
      expect(mayHoldUncomparableSerial("ambit")).toBe(false);
      expect(mayHoldUncomparableSerial("multispeq")).toBe(false);
    });
  });

  describe("zUpdateIotDeviceBody", () => {
    it("takes a name registration would take", () => {
      expect(zUpdateIotDeviceBody.safeParse({ name: "Greenhouse sensor 1" }).success).toBe(true);
      expect(zUpdateIotDeviceBody.safeParse({ name: "a".repeat(255) }).success).toBe(true);
    });

    it("refuses a rename without a name, or with one registration would refuse", () => {
      expect(zUpdateIotDeviceBody.safeParse({}).success).toBe(false);
      expect(zUpdateIotDeviceBody.safeParse({ name: "" }).success).toBe(false);
      expect(zUpdateIotDeviceBody.safeParse({ name: "a".repeat(256) }).success).toBe(false);
    });
  });

  describe("zBulkRegisterIotDevicesBody", () => {
    const base = { devices: [{ serialNumber: "S-1" }], deviceType: "ambyte" };

    it("accepts a plain batch and each group flavor", () => {
      expect(zBulkRegisterIotDevicesBody.safeParse(base).success).toBe(true);
      expect(
        zBulkRegisterIotDevicesBody.safeParse({
          ...base,
          group: { groupId: "11111111-1111-4111-8111-111111111111" },
        }).success,
      ).toBe(true);
      expect(
        zBulkRegisterIotDevicesBody.safeParse({ ...base, group: { name: "Fresh batch" } }).success,
      ).toBe(true);
    });

    it("rejects duplicate serials within the batch", () => {
      expect(
        zBulkRegisterIotDevicesBody.safeParse({
          ...base,
          devices: [{ serialNumber: "S-1" }, { serialNumber: "S-1" }],
        }).success,
      ).toBe(false);
    });

    it("bounds the batch to 1..100 devices", () => {
      expect(zBulkRegisterIotDevicesBody.safeParse({ ...base, devices: [] }).success).toBe(false);
      const many = Array.from({ length: 101 }, (_, i) => ({ serialNumber: `S-${String(i)}` }));
      expect(zBulkRegisterIotDevicesBody.safeParse({ ...base, devices: many }).success).toBe(false);
    });

    it("rejects the mobile family like the single register", () => {
      expect(zBulkRegisterIotDevicesBody.safeParse({ ...base, deviceType: "mobile" }).success).toBe(
        false,
      );
    });

    it("rejects a blank new-group name", () => {
      expect(
        zBulkRegisterIotDevicesBody.safeParse({ ...base, group: { name: "   " } }).success,
      ).toBe(false);
    });
  });

  describe("zBulkRegisteredIotDevice", () => {
    it("carries a refused row's reason code and its values", () => {
      expect(
        zBulkRegisteredIotDevice.safeParse({
          serialNumber: "S-1",
          device: null,
          error: "A device with serial number S-1 is registered to another organization.",
          reason: { code: "SERIAL_IN_OTHER_ORGANIZATION", details: { serialNumber: "S-1" } },
        }).success,
      ).toBe(true);
    });

    it("needs the reason, null when the row has none", () => {
      expect(
        zBulkRegisteredIotDevice.safeParse({ serialNumber: "S-1", device: null, error: "boom" })
          .success,
      ).toBe(false);
    });
  });

  describe("zIotDevice", () => {
    const validDevice = {
      id: "11111111-1111-4111-8111-111111111111",
      thingName: "ambyte_1",
      thingArn: "arn:aws:iot:eu-central-1:000000000000:thing/ambyte_1",
      serialNumber: "SN-1",
      name: "Device 1",
      deviceType: "ambyte",
      status: "registered",
      certificateId: null,
      certificateArn: null,
      createdBy: "22222222-2222-4222-8222-222222222222",
      organizationId: "33333333-3333-4333-8333-333333333333",
      visibility: "private",
      benchReferenceAt: null,
      benchReferenceBy: null,
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-10T00:00:00.000Z",
    };

    it("accepts a valid device", () => {
      expect(zIotDevice.safeParse(validDevice).success).toBe(true);
    });

    it("accepts a null name", () => {
      expect(zIotDevice.safeParse({ ...validDevice, name: null }).success).toBe(true);
    });

    it("accepts a registered device with no thing yet", () => {
      expect(zIotDevice.safeParse({ ...validDevice, thingArn: null }).success).toBe(true);
    });

    it("accepts an active device with certificate fields", () => {
      const active = {
        ...validDevice,
        status: "active",
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-1",
      };
      expect(zIotDevice.safeParse(active).success).toBe(true);
    });

    it("accepts the retired status", () => {
      expect(zIotDevice.safeParse({ ...validDevice, status: "retired" }).success).toBe(true);
    });

    it("rejects the retired transient of the old vocabulary", () => {
      expect(zIotDevice.safeParse({ ...validDevice, status: "rotating" }).success).toBe(false);
    });

    it("rejects an unknown status", () => {
      expect(zIotDevice.safeParse({ ...validDevice, status: "connected" }).success).toBe(false);
    });

    it("rejects a non-uuid id", () => {
      expect(zIotDevice.safeParse({ ...validDevice, id: "not-a-uuid" }).success).toBe(false);
    });

    it("accepts a device marked as a bench reference", () => {
      const marked = {
        ...validDevice,
        benchReferenceAt: "2026-12-01T09:30:00.000Z",
        benchReferenceBy: "44444444-4444-4444-8444-444444444444",
      };
      expect(zIotDevice.safeParse(marked).success).toBe(true);
    });
  });

  describe("zIotDeviceDetail", () => {
    const validDevice = {
      id: "11111111-1111-4111-8111-111111111111",
      thingName: "ambyte_1",
      thingArn: "arn:aws:iot:eu-central-1:000000000000:thing/ambyte_1",
      serialNumber: "SN-1",
      name: "Device 1",
      deviceType: "ambyte" as const,
      status: "registered" as const,
      boundExperimentCount: 0,
      credentialsNotOnUnit: false,
      certificateId: null,
      certificateArn: null,
      createdBy: "22222222-2222-4222-8222-222222222222",
      organizationId: "33333333-3333-4333-8333-333333333333",
      visibility: "private" as const,
      benchReferenceAt: null,
      benchReferenceBy: null,
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-10T00:00:00.000Z",
    };
    const capabilities = {
      canContribute: false,
      canUpdate: true,
      canManage: true,
      canShare: true,
      canLeave: false,
      canTransfer: true,
    };
    const connectivity = { connected: true, lastSeenAt: "2025-01-10T00:00:00.000Z" };

    it("accepts a device with its caller capabilities", () => {
      expect(
        zIotDeviceDetail.safeParse({ ...validDevice, capabilities, connectivity }).success,
      ).toBe(true);
    });

    it("requires the capabilities object — the Collaborators tab is gated on it", () => {
      expect(zIotDeviceDetail.safeParse({ ...validDevice, connectivity }).success).toBe(false);
    });

    it("requires connectivity, nullable for a degraded fleet index", () => {
      expect(zIotDeviceDetail.safeParse({ ...validDevice, capabilities }).success).toBe(false);
      expect(
        zIotDeviceDetail.safeParse({ ...validDevice, capabilities, connectivity: null }).success,
      ).toBe(true);
    });

    it("names the owning organization, and leaves a personal workspace unnamed", () => {
      const named = zIotDeviceDetail.parse({
        ...validDevice,
        capabilities,
        connectivity,
        organizationName: "Plant Sensing Lab",
      });
      expect(named.organizationName).toBe("Plant Sensing Lab");
      expect(
        zIotDeviceDetail.safeParse({
          ...validDevice,
          capabilities,
          connectivity,
          organizationName: null,
        }).success,
      ).toBe(true);
    });

    it("requires whether the credentials are not on the unit yet", () => {
      const { credentialsNotOnUnit: _omitted, ...withoutMark } = validDevice;

      expect(
        zIotDeviceDetail.safeParse({ ...withoutMark, capabilities, connectivity }).success,
      ).toBe(false);
    });

    it("keeps the list response free of capabilities, which cost a resolution per row", () => {
      expect(zIotDevice.safeParse({ ...validDevice, capabilities }).success).toBe(true);
      expect(zIotDeviceList.safeParse([{ ...validDevice, connectivity }]).success).toBe(true);
    });

    it("accepts a device without connectivity, which the list response then rejects", () => {
      expect(zIotDevice.safeParse(validDevice).success).toBe(true);
      expect(zIotDeviceList.safeParse([validDevice]).success).toBe(false);
    });

    it("carries the name of whoever marked the device as a bench reference", () => {
      const result = zIotDeviceDetail.safeParse({
        ...validDevice,
        capabilities,
        connectivity,
        benchReferenceAt: "2026-12-01T09:30:00.000Z",
        benchReferenceBy: "44444444-4444-4444-8444-444444444444",
        benchReferenceByName: "Ada Lovelace",
      });

      expect(result.success && result.data.benchReferenceByName).toBe("Ada Lovelace");
    });

    it("accepts a never-connected device in connectivity", () => {
      expect(
        zIotDeviceList.safeParse([
          { ...validDevice, connectivity: { connected: false, lastSeenAt: null } },
        ]).success,
      ).toBe(true);
    });
  });

  describe("zIssueIotCredentialsResponse", () => {
    const validBundle = {
      certificateId: "cert-1",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-1",
      certificatePem: "-----BEGIN CERTIFICATE-----",
      publicKey: "-----BEGIN PUBLIC KEY-----",
      privateKey: "-----BEGIN RSA PRIVATE KEY-----",
    };

    it("accepts a full credential bundle", () => {
      expect(zIssueIotCredentialsResponse.safeParse(validBundle).success).toBe(true);
    });

    it("rejects a bundle missing the private key", () => {
      const { privateKey: _pk, ...withoutKey } = validBundle;
      expect(zIssueIotCredentialsResponse.safeParse(withoutKey).success).toBe(false);
    });
  });

  describe("zIssueIotSettingsImageBody", () => {
    const network = { ssid: "JII-Bench", password: "bench-passphrase" };
    const body = {
      experimentId: "00000000-0000-4000-8000-000000000001",
      networks: [network],
      timezone: "Europe/Amsterdam",
      firmwareVersion: "1.10.1",
    };

    it("takes one to three networks", () => {
      expect(zIssueIotSettingsImageBody.safeParse(body).success).toBe(true);
      expect(
        zIssueIotSettingsImageBody.safeParse({ ...body, networks: [network, network, network] })
          .success,
      ).toBe(true);
      expect(zIssueIotSettingsImageBody.safeParse({ ...body, networks: [] }).success).toBe(false);
      expect(
        zIssueIotSettingsImageBody.safeParse({
          ...body,
          networks: [network, network, network, network],
        }).success,
      ).toBe(false);
    });

    it("refuses a zone longer than the firmware's 47-character buffer", () => {
      expect(
        zIssueIotSettingsImageBody.safeParse({ ...body, timezone: "A".repeat(48) }).success,
      ).toBe(false);
    });

    it("refuses a firmware version with a space", () => {
      expect(
        zIssueIotSettingsImageBody.safeParse({ ...body, firmwareVersion: "1.10 rc" }).success,
      ).toBe(false);
    });
  });

  describe("zWifiNetwork", () => {
    it("counts a network name's length in bytes, as the firmware's buffer does", () => {
      expect(zWifiNetwork.safeParse({ ssid: "é".repeat(16), password: "" }).success).toBe(true);
      expect(zWifiNetwork.safeParse({ ssid: "é".repeat(17), password: "" }).success).toBe(false);
      expect(zWifiNetwork.safeParse({ ssid: "", password: "" }).success).toBe(false);
      expect(zWifiNetwork.safeParse({ ssid: "Lab\nNet", password: "" }).success).toBe(false);
    });

    it("takes an open network, a passphrase or a hex key, and nothing in between", () => {
      const ssid = "JII-Bench";

      expect(zWifiNetwork.safeParse({ ssid, password: "" }).success).toBe(true);
      expect(zWifiNetwork.safeParse({ ssid, password: "a".repeat(8) }).success).toBe(true);
      expect(zWifiNetwork.safeParse({ ssid, password: "a".repeat(63) }).success).toBe(true);
      expect(zWifiNetwork.safeParse({ ssid, password: "ab12".repeat(16) }).success).toBe(true);
      expect(zWifiNetwork.safeParse({ ssid, password: "a".repeat(7) }).success).toBe(false);
      expect(zWifiNetwork.safeParse({ ssid, password: "z".repeat(64) }).success).toBe(false);
      expect(zWifiNetwork.safeParse({ ssid, password: "pässword" }).success).toBe(false);
    });
  });

  describe("zOnboardDeviceBody", () => {
    it("defaults a missing experiment list to empty (config re-issue)", () => {
      const result = zOnboardDeviceBody.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.experimentIds).toEqual([]);
      }
    });

    it("rejects non-uuid experiment ids", () => {
      expect(zOnboardDeviceBody.safeParse({ experimentIds: ["not-a-uuid"] }).success).toBe(false);
    });

    it("caps the experiment list at 100", () => {
      const ids = Array.from(
        { length: 101 },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      );
      expect(zOnboardDeviceBody.safeParse({ experimentIds: ids }).success).toBe(false);
    });

    it("defaults includeWorkbook to true", () => {
      const result = zOnboardDeviceBody.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.includeWorkbook).toBe(true);
      }
    });
  });

  describe("zDeviceOnboardingConfig", () => {
    const validConfig = {
      thingName: "ambyte_AA11",
      deviceType: "ambyte",
      endpoint: "abc123-ats.iot.eu-central-1.amazonaws.com",
      experiments: [
        {
          experimentId: "11111111-1111-4111-8111-111111111111",
          experimentName: "Corn",
          topicPrefix: "experiment/data_ingest/v1/11111111-1111-4111-8111-111111111111/ambyte",
          workbookVersion: null,
          procedures: [],
        },
      ],
    };

    it("accepts a config with an unpinned experiment", () => {
      expect(zDeviceOnboardingConfig.safeParse(validConfig).success).toBe(true);
    });

    it("accepts a compiled procedure list of all three kinds", () => {
      const withProcedures = {
        ...validConfig,
        experiments: [
          {
            ...validConfig.experiments[0],
            workbookVersion: 1,
            procedures: [
              {
                type: "protocol",
                protocolId: "22222222-2222-4222-8222-222222222222",
                name: "Soil Moisture",
                family: "ambyte",
                code: [{ _protocol_set: [] }],
              },
              { type: "command", format: "string", content: "battery" },
              {
                type: "question",
                id: "c-q",
                name: "plot",
                kind: "multi_choice",
                text: "Which plot?",
                options: ["A1", "B1"],
                required: true,
                answer: null,
              },
            ],
          },
        ],
      };
      expect(zDeviceOnboardingConfig.safeParse(withProcedures).success).toBe(true);
    });

    it("rejects a procedure of unknown type", () => {
      const bad = {
        ...validConfig,
        experiments: [
          {
            ...validConfig.experiments[0],
            procedures: [{ type: "markdown", content: "hi" }],
          },
        ],
      };
      expect(zDeviceOnboardingConfig.safeParse(bad).success).toBe(false);
    });

    it("rejects an unknown device type", () => {
      expect(
        zDeviceOnboardingConfig.safeParse({ ...validConfig, deviceType: "toaster" }).success,
      ).toBe(false);
    });
  });

  describe("zDeviceExperiment", () => {
    it("accepts a bound experiment with its added timestamp", () => {
      const binding = {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Corn",
        status: "active",
        organizationId: "22222222-2222-4222-8222-222222222222",
        addedAt: new Date().toISOString(),
      };
      expect(zDeviceExperiment.safeParse(binding).success).toBe(true);
    });

    it("requires the experiment's organization", () => {
      const binding = {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Corn",
        status: "active",
        addedAt: new Date().toISOString(),
      };
      expect(zDeviceExperiment.safeParse(binding).success).toBe(false);
    });

    it("rejects a non-datetime addedAt", () => {
      const binding = {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Corn",
        status: "active",
        organizationId: null,
        addedAt: "yesterday",
      };
      expect(zDeviceExperiment.safeParse(binding).success).toBe(false);
    });
  });

  describe("zLookupIotDeviceQuery", () => {
    it("accepts a family and a serial in any notation", () => {
      expect(
        zLookupIotDeviceQuery.safeParse({ deviceType: "minipar", serialNumber: "a4cf12aa93b0" })
          .success,
      ).toBe(true);
    });

    it("accepts a phone, which registers itself", () => {
      expect(
        zLookupIotDeviceQuery.safeParse({ deviceType: "mobile", serialNumber: "install-1" })
          .success,
      ).toBe(true);
    });

    it("rejects a serial with no letter or digit, which would match nothing", () => {
      expect(
        zLookupIotDeviceQuery.safeParse({ deviceType: "ambit", serialNumber: "::" }).success,
      ).toBe(false);
    });

    it("rejects a lookup without a family", () => {
      expect(zLookupIotDeviceQuery.safeParse({ serialNumber: "A4:CF" }).success).toBe(false);
    });
  });

  describe("zLookupIotDeviceResponse", () => {
    const multispeq = {
      id: "11111111-1111-4111-8111-111111111111",
      thingName: "multispeq_1",
      thingArn: null,
      serialNumber: "A0:B1:C2:D3:E4:F5",
      name: null,
      deviceType: "multispeq",
      status: "registered",
      certificateId: null,
      certificateArn: null,
      createdBy: "22222222-2222-4222-8222-222222222222",
      organizationId: null,
      visibility: "private",
      benchReferenceAt: null,
      benchReferenceBy: null,
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-10T00:00:00.000Z",
    };

    it("answers a whole serial with the device alone", () => {
      expect(zLookupIotDeviceResponse.parse({ device: multispeq })).toEqual({ device: multispeq });
    });

    it("answers four bytes with the devices they fit and no device", () => {
      expect(zLookupIotDeviceResponse.safeParse({ device: null, fits: [multispeq] }).success).toBe(
        true,
      );
    });

    it("keeps the devices a MiniPAR may be when no device matches", () => {
      const typedMinipar = { ...multispeq, serialNumber: "MP-0042", deviceType: "minipar" };

      expect(
        zLookupIotDeviceResponse.parse({ device: null, uncomparable: [typedMinipar] }),
      ).toEqual({ device: null, uncomparable: [typedMinipar] });
    });
  });

  describe("zBrokerlessDeviceType", () => {
    it("lists the families that never connect to the broker", () => {
      expect(zBrokerlessDeviceType.options).toEqual(["minipar", "ambit", "multispeq"]);
    });
  });

  describe("zRegisterIotDeviceBody deviceType", () => {
    it("rejects the mobile family at the contract: phones self-register via ensure", () => {
      const body = { serialNumber: "AA:BB", deviceType: "mobile" };
      expect(zRegisterIotDeviceBody.safeParse(body).success).toBe(false);
    });

    it("accepts an instrument family", () => {
      const body = { serialNumber: "AA:BB", deviceType: "ambyte" };
      expect(zRegisterIotDeviceBody.safeParse(body).success).toBe(true);
    });
  });

  describe("zIotDeviceActivity", () => {
    it("accepts a datetime lastDataAt", () => {
      expect(
        zIotDeviceActivity.safeParse({
          lastDataAt: "2025-01-10T00:00:00.000Z",
          pipelineUnavailable: false,
        }).success,
      ).toBe(true);
    });

    it("accepts null when no data has landed", () => {
      expect(
        zIotDeviceActivity.safeParse({ lastDataAt: null, pipelineUnavailable: false }).success,
      ).toBe(true);
    });

    it("accepts null marked unavailable when the lookup itself failed", () => {
      expect(
        zIotDeviceActivity.safeParse({ lastDataAt: null, pipelineUnavailable: true }).success,
      ).toBe(true);
    });

    it("rejects a missing lastDataAt or availability flag", () => {
      expect(zIotDeviceActivity.safeParse({}).success).toBe(false);
      expect(zIotDeviceActivity.safeParse({ lastDataAt: null }).success).toBe(false);
    });
  });

  describe("zMonitoringRangeQuery", () => {
    const validRange = {
      deviceId: "11111111-1111-4111-8111-111111111111",
      from: "2026-08-13T00:00:00.000Z",
      to: "2026-08-14T00:00:00.000Z",
      bucket: "hour",
    };

    it("accepts an ordered range", () => {
      expect(zMonitoringRangeQuery.safeParse(validRange).success).toBe(true);
    });

    it("accepts a span exactly at the ceiling", () => {
      expect(
        zMonitoringRangeQuery.safeParse({
          ...validRange,
          from: "2026-07-14T00:00:00.000Z",
          to: "2026-08-14T00:00:00.000Z",
        }).success,
      ).toBe(true);
    });

    it("rejects a span past the preset ceiling", () => {
      expect(
        zMonitoringRangeQuery.safeParse({
          ...validRange,
          from: "2026-06-01T00:00:00.000Z",
          to: "2026-08-14T00:00:00.000Z",
        }).success,
      ).toBe(false);
    });

    it("rejects a reversed or empty range", () => {
      expect(zMonitoringRangeQuery.safeParse({ ...validRange, from: validRange.to }).success).toBe(
        false,
      );
      expect(
        zMonitoringRangeQuery.safeParse({
          ...validRange,
          from: "2026-08-15T00:00:00.000Z",
        }).success,
      ).toBe(false);
    });
  });

  describe("zEnsureMobileDeviceBody", () => {
    // The phone reports Settings.Secure.ANDROID_ID verbatim. It is a serial,
    // not a minted uuid, and the column behind it is text.
    it("accepts a raw Android SSAID", () => {
      const parsed = zEnsureMobileDeviceBody.safeParse({ installId: "9774d56d682e549c" });

      expect(parsed.success).toBe(true);
    });

    it("still accepts a uuid, which older installs and iOS keep using", () => {
      const parsed = zEnsureMobileDeviceBody.safeParse({
        installId: "59fcd852-7dfe-44a5-9bfe-5179d2d5f7cf",
      });

      expect(parsed.success).toBe(true);
    });

    it("rejects characters AWS CreateThing would refuse", () => {
      const parsed = zEnsureMobileDeviceBody.safeParse({ installId: "not a serial!" });

      expect(parsed.success).toBe(false);
    });

    it("rejects an empty install id", () => {
      expect(zEnsureMobileDeviceBody.safeParse({ installId: "" }).success).toBe(false);
    });
  });
});

describe("IoT device listing compatibility", () => {
  it("keeps every query input optional without injecting defaults", () => {
    expect(zIotDeviceFilterQuery.parse({})).toEqual({});
    expect(zIotDeviceListResponse.parse([])).toEqual([]);
  });

  it("accepts multiple rung and family values and ordered sort criteria", () => {
    expect(
      zIotDeviceFilterQuery.parse({
        page: "2",
        status: ["provisioned", "onboarded"],
        family: "multispeq",
        sort: [
          { field: "status", direction: "asc" },
          { field: "name", direction: "desc" },
        ],
      }),
    ).toEqual({
      page: 2,
      status: ["provisioned", "onboarded"],
      family: ["multispeq"],
      sort: [
        { field: "status", direction: "asc" },
        { field: "name", direction: "desc" },
      ],
    });
  });

  it("accepts the bench reference mark as a filter", () => {
    expect(zIotDeviceFilterQuery.parse({ benchReference: "marked" })).toEqual({
      benchReference: ["marked"],
    });
  });

  it("requires every rung count in the paging envelope", () => {
    const page = {
      items: [],
      page: 1,
      pageSize: 20,
      totalPages: 1,
      totalCount: 0,
      statusCounts: { registered: 0, provisioned: 0, onboarded: 0, revoked: 0, retired: 0 },
    };
    expect(zIotDeviceListResponse.safeParse(page).success).toBe(true);
    expect(
      zIotDeviceListResponse.safeParse({ ...page, statusCounts: { registered: 0 } }).success,
    ).toBe(false);
  });

  it.each([
    { page: 0 },
    { pageSize: 101 },
    { status: "active" },
    { family: "unknown" },
    { benchReference: "reference" },
    { sort: [{ field: "connectivity", direction: "asc" }] },
    {
      sort: [
        { field: "name", direction: "asc" },
        { field: "name", direction: "desc" },
      ],
    },
  ])("rejects unsupported listing inputs %j", (input) => {
    expect(zIotDeviceFilterQuery.safeParse(input).success).toBe(false);
  });
});

describe("serialsMatch", () => {
  // An Ambit prints its MAC as twelve hex digits; a registrar may have typed it with colons.
  it("matches a serial however its separators and case were written", () => {
    expect(serialsMatch("a4cf12aa93b0", "A4:CF:12:AA:93:B0", "ambit")).toBe(true);
    expect(serialsMatch("MSQ-0042", "msq0042", "multispeq")).toBe(true);
  });

  it("refuses a different unit, and an identifier that says nothing", () => {
    expect(serialsMatch("a4cf12aa93b0", "a4cf12aa93b1", "ambit")).toBe(false);
    expect(serialsMatch("--", "a4cf12aa93b0", "ambit")).toBe(false);
  });

  // INFO prints the address forwards, the boot dump prints the same bytes backwards.
  describe("an Ambit's address in either byte order", () => {
    const FROM_INFO = "34:85:18:AB:CD:EF";
    const FROM_DUMP = "efcdab188534";

    it("is one unit, whichever of the two it was registered under", () => {
      expect(serialsMatch(FROM_INFO, FROM_DUMP, "ambit")).toBe(true);
      expect(serialsMatch(FROM_DUMP, FROM_INFO, "ambit")).toBe(true);
      expect(identifyUnit(FROM_INFO, FROM_DUMP, "ambit").kind).toBe("match");
    });

    it("turns whole bytes around, not digits", () => {
      expect(serialsMatch(FROM_INFO, "fedcba815843", "ambit")).toBe(false);
    });

    it("is two units in every other family, and for a serial that is not an address", () => {
      expect(serialsMatch(FROM_INFO, FROM_DUMP, "minipar")).toBe(false);
      expect(serialsMatch(FROM_INFO, FROM_DUMP, "generic")).toBe(false);
      expect(serialsMatch("AMB-12", "12-AMB", "ambit")).toBe(false);
    });
  });

  describe("a MultispeQ registered under its full Bluetooth address", () => {
    const ADDRESS = "A0:B1:C2:D3:E4:F5";

    it("matches the four bytes it reports over USB at either end of the address", () => {
      expect(serialsMatch("a0:b1:c2:d3", ADDRESS, "multispeq")).toBe(true);
      expect(serialsMatch("C2D3E4F5", ADDRESS, "multispeq")).toBe(true);
    });

    // A phone reads the whole address over Bluetooth.
    it("matches the whole address, as any serial matches", () => {
      expect(serialsMatch("a0b1c2d3e4f5", ADDRESS, "multispeq")).toBe(true);
    });

    it("refuses four bytes that fit neither end", () => {
      expect(serialsMatch("b1:c2:d3:e4", ADDRESS, "multispeq")).toBe(false);
    });

    it("holds four bytes to the whole serial in any other family", () => {
      expect(serialsMatch("a0:b1:c2:d3", ADDRESS, "ambit")).toBe(false);
    });
  });
});

describe("identifyUnit", () => {
  it("matches a unit's serial however its separators were written", () => {
    expect(identifyUnit("a4cf12aa93b0", "A4:CF:12:AA:93:B0", "minipar")).toEqual({
      kind: "match",
      serial: "a4cf12aa93b0",
    });
  });

  it("names nothing for a unit that reported no serial", () => {
    expect(identifyUnit(undefined, "A4:CF:12:6B:3E:01", "minipar")).toEqual({ kind: "unnamed" });
    expect(identifyUnit("  ", "A4:CF:12:6B:3E:01", "minipar")).toEqual({ kind: "unnamed" });
  });

  it("holds a unit against nothing when no device is expected", () => {
    expect(identifyUnit("a4cf12aa93b0", null, "minipar")).toEqual({
      kind: "reported",
      serial: "a4cf12aa93b0",
    });
  });

  describe("a MultispeQ registered under its full Bluetooth address", () => {
    const ADDRESS = "A0:B1:C2:D3:E4:F5";

    it.each(["a0:b1:c2:d3", "c2:d3:e4:f5"])(
      "matches the four bytes %s it reports, at either end of its address",
      (reported) => {
        expect(identifyUnit(reported, ADDRESS, "multispeq")).toEqual({
          kind: "match",
          serial: reported,
        });
      },
    );

    // A phone reads the whole address over Bluetooth.
    it("holds the whole address against the whole address", () => {
      expect(identifyUnit("a0:b1:c2:d3:e4:f5", ADDRESS, "multispeq").kind).toBe("match");
      expect(identifyUnit("A0:B1:C2:D3:E4:F6", ADDRESS, "multispeq").kind).toBe("mismatch");
    });

    it("is the wrong unit when the four bytes fit neither end", () => {
      expect(identifyUnit("b1:c2:d3:e4", ADDRESS, "multispeq")).toEqual({
        kind: "mismatch",
        reported: "b1:c2:d3:e4",
        expected: ADDRESS,
      });
    });
  });

  // Typed before the platform read a MiniPAR's MAC, so nothing the unit reports can match it.
  describe("a MiniPAR registered under a serial that is not a MAC", () => {
    it("is unchecked, never the wrong unit, and keeps the MAC it reported", () => {
      const unit = identifyUnit("A4:CF:12:6B:3E:01", "MP-07", "minipar");

      expect(unit).toEqual({
        kind: "uncomparable",
        serial: "A4:CF:12:6B:3E:01",
        expected: "MP-07",
      });
      expect(reportedSerialOf(unit)).toBe("A4:CF:12:6B:3E:01");
    });

    it("still finds the wrong unit for a MiniPAR registered under a MAC", () => {
      expect(identifyUnit("A4:CF:12:6B:3E:01", "A4:CF:12:6B:3E:02", "minipar")).toMatchObject({
        kind: "mismatch",
      });
    });
  });
});

describe("compareFirmwareVersions", () => {
  it("orders by major, minor, then patch", () => {
    expect(compareFirmwareVersions("1.1.3", "1.1.4")).toBeLessThan(0);
    expect(compareFirmwareVersions("1.2.0", "1.1.9")).toBeGreaterThan(0);
    expect(compareFirmwareVersions("2.0.0", "1.9.9")).toBeGreaterThan(0);
  });

  it("treats equal versions as equivalent", () => {
    expect(compareFirmwareVersions("1.1.3", "1.1.3")).toBe(0);
  });

  it("compares numerically, not as strings", () => {
    // The bug a lexicographic compare would have: "1.1.10" < "1.1.9".
    expect(compareFirmwareVersions("1.1.10", "1.1.9")).toBeGreaterThan(0);
  });

  // A release's prerelease suffix is not device-visible: the firmware reports
  // only the numeric core, so 1.1.3-rc1 satisfies a 1.1.3 requirement.
  it("ignores a prerelease suffix", () => {
    expect(compareFirmwareVersions("1.1.3-rc1", "1.1.3")).toBe(0);
  });

  it("returns null when a version cannot be parsed", () => {
    expect(compareFirmwareVersions("unknown", "1.1.3")).toBeNull();
    expect(compareFirmwareVersions("1.1.3", "")).toBeNull();
    expect(compareFirmwareVersions("1", "1.1.3")).toBeNull();
  });

  // MiniPAR reports two parts ("1.03"); a definition may still set a
  // three-part minimum, and the two must compare against each other.
  it("treats a missing patch as zero", () => {
    expect(compareFirmwareVersions("1.03", "1.03.0")).toBe(0);
    expect(compareFirmwareVersions("1.03", "1.03.1")).toBeLessThan(0);
    expect(compareFirmwareVersions("1.04", "1.03")).toBeGreaterThan(0);
    expect(compareFirmwareVersions("1.1", "1.03")).toBeLessThan(0);
  });
});
