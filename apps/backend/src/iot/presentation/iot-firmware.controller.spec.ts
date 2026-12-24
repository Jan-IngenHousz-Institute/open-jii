import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { FirmwareReleaseList } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

import { AppError, failure, success } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { DownloadIotFirmwareAssetUseCase } from "../application/use-cases/download-iot-firmware-asset/download-iot-firmware-asset";
import { ListIotFirmwareReleasesUseCase } from "../application/use-cases/list-iot-firmware-releases/list-iot-firmware-releases";

const RELEASE = {
  version: "v1.3.0",
  name: "Spring release",
  publishedAt: "2026-08-01T10:00:00.000Z",
  prerelease: false,
  latest: true,
  notesHtml: "<ul><li>fixes</li></ul>",
  releaseUrl: "https://github.com/org/repo/releases/tag/v1.3.0",
  assets: [
    {
      name: "firmware.bin",
      sizeBytes: 2048,
      downloadUrl: "https://github.com/org/repo/releases/download/v1.3.0/firmware.bin",
    },
  ],
};

describe("IotFirmwareController", () => {
  const testApp = TestHarness.App;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const path = (family: string) =>
    testApp.resolveOrpcPath(contract.iot.listIotFirmwareReleases, { family });

  it("returns the family's releases (200)", async () => {
    const useCase = testApp.module.get(ListIotFirmwareReleasesUseCase);
    vi.spyOn(useCase, "execute").mockResolvedValue(success([RELEASE]));

    const response: SuperTestResponse<FirmwareReleaseList> = await testApp
      .get(path("ambyte"))
      .withAuth(userId)
      .expect(StatusCodes.OK);

    expect(response.body.releases).toEqual([RELEASE]);
  });

  it("returns 401 when unauthenticated", async () => {
    await testApp.get(path("ambyte")).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
  });

  it("rejects a family with no JII firmware line (400)", async () => {
    await testApp.get(path("mobile")).withAuth(userId).expect(StatusCodes.BAD_REQUEST);
  });

  it("maps a use-case failure through the error contract (500)", async () => {
    const useCase = testApp.module.get(ListIotFirmwareReleasesUseCase);
    vi.spyOn(useCase, "execute").mockResolvedValue(failure(AppError.internal("boom")));

    await testApp.get(path("ambyte")).withAuth(userId).expect(StatusCodes.INTERNAL_SERVER_ERROR);
  });

  it("surfaces an unconfigured family as not found (404)", async () => {
    const useCase = testApp.module.get(ListIotFirmwareReleasesUseCase);
    vi.spyOn(useCase, "execute").mockResolvedValue(
      failure(AppError.notFound("No firmware repository is configured for minipar")),
    );

    await testApp.get(path("minipar")).withAuth(userId).expect(StatusCodes.NOT_FOUND);
  });

  describe("downloadIotFirmwareAsset", () => {
    const assetPath = (family: string, version: string, asset: string) =>
      testApp.resolveOrpcPath(contract.iot.downloadIotFirmwareAsset, { family, version, asset });

    it("returns the asset's bytes as a binary body (200)", async () => {
      const useCase = testApp.module.get(DownloadIotFirmwareAssetUseCase);
      const execute = vi.spyOn(useCase, "execute").mockResolvedValue(
        success(
          new File([new Uint8Array([0xe9, 0x03, 0x02, 0x4f])], "bootloader.bin", {
            type: "application/octet-stream",
          }),
        ),
      );

      const response = await testApp
        .get(assetPath("ambit", "v1.4.0", "bootloader.bin"))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.headers["content-type"]).toContain("application/octet-stream");
      expect(response.headers["content-length"]).toBe("4");
      expect(execute).toHaveBeenCalledWith({
        family: "ambit",
        version: "v1.4.0",
        asset: "bootloader.bin",
      });
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .get(assetPath("ambit", "v1.4.0", "bootloader.bin"))
        .withoutAuth()
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("rejects an asset name that could leave the release's path (400)", async () => {
      const useCase = testApp.module.get(DownloadIotFirmwareAssetUseCase);
      const execute = vi.spyOn(useCase, "execute");

      await testApp
        .get(assetPath("ambit", "v1.4.0", "..%2Fsecrets"))
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
      expect(execute).not.toHaveBeenCalled();
    });

    it("rejects a family with no JII firmware line (400)", async () => {
      await testApp
        .get(assetPath("multispeq", "v1.0.0", "firmware.bin"))
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("surfaces an asset GitHub does not have as not found (404)", async () => {
      const useCase = testApp.module.get(DownloadIotFirmwareAssetUseCase);
      vi.spyOn(useCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Could not download firmware.bin")),
      );

      await testApp
        .get(assetPath("ambit", "v9.9.9", "firmware.bin"))
        .withAuth(userId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("allows sixty files a minute per person, then returns 429", async () => {
      vi.spyOn(testApp.module.get(DownloadIotFirmwareAssetUseCase), "execute").mockResolvedValue(
        failure(AppError.notFound("Could not download firmware.bin")),
      );
      const otherId = await testApp.createTestUser({ name: "Second operator" });
      const send = (caller: string) =>
        testApp.get(assetPath("ambit", "v1.4.0", "firmware.bin")).withAuth(caller);

      const statuses: number[] = [];
      for (let i = 0; i < 61; i++) {
        statuses.push((await send(userId)).status);
      }

      expect(statuses.slice(0, 60)).toEqual(Array<number>(60).fill(StatusCodes.NOT_FOUND));
      expect(statuses[60]).toBe(StatusCodes.TOO_MANY_REQUESTS);
      expect((await send(otherId)).status).toBe(StatusCodes.NOT_FOUND);
    });
  });
});
