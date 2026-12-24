import { describe, expect, it } from "vitest";

import deCommon from "@repo/i18n/locales/de-DE/common.json";
import deIot from "@repo/i18n/locales/de-DE/iot.json";
import enCommon from "@repo/i18n/locales/en-US/common.json";
import enIot from "@repo/i18n/locales/en-US/iot.json";
import nlCommon from "@repo/i18n/locales/nl-NL/common.json";
import nlIot from "@repo/i18n/locales/nl-NL/iot.json";

const NOTES = [
  ["en-US", enCommon.organizations.transfer.deviceNote, enIot.iot],
  ["nl-NL", nlCommon.organizations.transfer.deviceNote, nlIot.iot],
  ["de-DE", deCommon.organizations.transfer.deviceNote, deIot.iot],
] as const;

// The test setup's `t` returns the key it is given, so the words on screen are only checked here.
describe.each(NOTES)("the note on moving a device in %s", (_locale, note, iot) => {
  it("says to export the runs, by the names the reader finds on the device's pages", () => {
    expect(note).toContain(iot.devices.detailTabs.calibration);
    expect(note).toContain(iot.calibration.runs.title);
    expect(note).toContain(iot.calibration.run.export);
  });
});
