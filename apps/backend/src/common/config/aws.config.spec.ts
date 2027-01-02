import awsConfig from "./aws.config";

describe("awsConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["true", true],
    ["false", false],
    ["TRUE", false],
    ["1", false],
    ["", false],
    [undefined, false],
  ])("with IMAGES_SELF_CHECK_ENABLED=%s the image self-check is on: %s", (value, enabled) => {
    vi.stubEnv("IMAGES_SELF_CHECK_ENABLED", value);

    expect(awsConfig().images.selfCheckEnabled).toBe(enabled);
  });
});
