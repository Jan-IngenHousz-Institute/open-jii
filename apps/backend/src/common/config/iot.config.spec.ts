import iotConfig from "./iot.config";

describe("iotConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("only lists what device maintenance would change when no mode is set", () => {
    vi.stubEnv("DEVICE_MAINTENANCE_MODE", undefined);

    expect(iotConfig().deviceMaintenanceMode).toBe("list");
  });

  it("applies the changes when told to", () => {
    vi.stubEnv("DEVICE_MAINTENANCE_MODE", "apply");

    expect(iotConfig().deviceMaintenanceMode).toBe("apply");
  });

  it("refuses a word it does not know", () => {
    vi.stubEnv("DEVICE_MAINTENANCE_MODE", "Apply");

    expect(() => iotConfig()).toThrow();
  });
});
