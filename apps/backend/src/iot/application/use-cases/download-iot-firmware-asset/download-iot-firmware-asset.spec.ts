import {
  assertFailure,
  assertSuccess,
  failure,
  success,
  AppError,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { GITHUB_PORT } from "../../../core/ports/github.port";
import type { GithubPort } from "../../../core/ports/github.port";
import { DownloadIotFirmwareAssetUseCase } from "./download-iot-firmware-asset";

describe("DownloadIotFirmwareAssetUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: DownloadIotFirmwareAssetUseCase;
  let githubPort: GithubPort;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(DownloadIotFirmwareAssetUseCase);
    githubPort = testApp.module.get<GithubPort>(GITHUB_PORT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("asks the port for the asset of the family's release", async () => {
    const file = new File([new Uint8Array([0xe9, 0x03])], "bootloader.bin");
    const download = vi.spyOn(githubPort, "downloadFirmwareAsset").mockResolvedValue(success(file));

    const result = await useCase.execute({
      family: "ambit",
      version: "v1.4.0",
      asset: "bootloader.bin",
    });

    assertSuccess(result);
    expect(result.value).toBe(file);
    expect(download).toHaveBeenCalledWith("ambit", "v1.4.0", "bootloader.bin");
  });

  it("passes a port failure through untouched", async () => {
    vi.spyOn(githubPort, "downloadFirmwareAsset").mockResolvedValue(
      failure(AppError.notFound("No firmware repository is configured for minipar")),
    );

    const result = await useCase.execute({
      family: "minipar",
      version: "v0.1.0",
      asset: "firmware.bin",
    });

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
