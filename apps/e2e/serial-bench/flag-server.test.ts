import { afterEach, describe, expect, it } from "vitest";

import { FlagServer } from "./flag-server.ts";

describe("FlagServer", () => {
  let server: FlagServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it("answers a flag evaluation with the given flags switched on", async () => {
    server = await FlagServer.start(["iot-devices"]);

    const response = await fetch(`${server.origin}/flags/?v=2`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ distinct_id: "seed-user", token: "phc_local" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      flags: { "iot-devices": { key: "iot-devices", enabled: true, variant: null } },
    });
  });

  it("accepts any other POST, as PostHog takes an event batch", async () => {
    server = await FlagServer.start(["iot-devices"]);

    const response = await fetch(`${server.origin}/batch/`, { method: "POST", body: "{}" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it("answers any other method with 404", async () => {
    server = await FlagServer.start(["iot-devices"]);

    const response = await fetch(`${server.origin}/flags/`);

    expect(response.status).toBe(404);
  });
});
