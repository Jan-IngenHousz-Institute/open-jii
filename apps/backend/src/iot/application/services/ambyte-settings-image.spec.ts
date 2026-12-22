import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

import { AmbyteSettingsImage } from "./ambyte-settings-image";

const FIXTURES = resolve(import.meta.dirname, "../../../../fixtures/ambyte-settings-image");

const zFixtureCase = z.object({
  name: z.string(),
  deviceName: z.string(),
  timezone: z.string(),
  endpoint: z.string(),
  thingName: z.string(),
  topicPrefix: z.string(),
  certificatePem: z.string(),
  privateKeyPem: z.string(),
  network: z.object({ ssid: z.string(), password: z.string() }),
  firmwareVersion: z.string(),
  flashTime: z.number().int(),
});

const { cases } = z
  .object({ cases: z.array(zFixtureCase) })
  .parse(JSON.parse(readFileSync(resolve(FIXTURES, "inputs.json"), "utf8")));

describe("AmbyteSettingsImage", () => {
  const image = new AmbyteSettingsImage();

  it.each(cases)("writes the flash GUI's bytes for the $name image", ({ name, ...settings }) => {
    const expected = readFileSync(resolve(FIXTURES, `${name}.bin`));

    const built = image.build(settings);

    expect(built.length).toBe(expected.length);
    expect(Buffer.compare(built, expected)).toBe(0);
  });

  it("holds a zone the firmware's table lists and refuses one it lacks", () => {
    expect(image.holdsTimezone("Europe/Amsterdam")).toBe(true);
    expect(image.holdsTimezone("Asia/Calcutta")).toBe(true);
    expect(image.holdsTimezone("europe/amsterdam")).toBe(false);
    expect(image.holdsTimezone("Mars/Olympus_Mons")).toBe(false);
  });
});
