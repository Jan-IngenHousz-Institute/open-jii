import { describe, expect, it } from "vitest";

import deIot from "@repo/i18n/locales/de-DE/iot.json";
import enIot from "@repo/i18n/locales/en-US/iot.json";
import nlIot from "@repo/i18n/locales/nl-NL/iot.json";

/**
 * The test setup's `t` returns the key it is given, so the wording of a write's state is only
 * checked here: the record, the In force card and the wizard call a write verified, in one word.
 */
const BUNDLES = [
  [
    "en-US",
    enIot,
    {
      verified: "verified",
      notCompleted: "Not completed",
      confirmed: "confirm",
      inForce: "in force",
    },
  ],
  [
    "nl-NL",
    nlIot,
    {
      verified: "geverifieerd",
      notCompleted: "Niet voltooid",
      confirmed: "bevestig",
      inForce: "van kracht",
    },
  ],
  [
    "de-DE",
    deIot,
    {
      verified: "verifiziert",
      notCompleted: "Nicht abgeschlossen",
      confirmed: "bestätig",
      inForce: "in Kraft",
    },
  ],
] satisfies [string, typeof enIot, Record<string, string>][];

const WRITE_STATE_KEYS = [
  "active.unconfirmed",
  "run.writtenAt",
  "run.writtenAtRest",
  "run.writeIncomplete",
  "run.blockWritten",
  "run.blockUnwritten",
  "run.blockUnwrittenInForce",
  "write.hint",
  "write.verified",
  "write.failed",
  "write.partial",
  "done.writtenHint",
  "done.unconfirmedHint",
  "done.partlySentHint",
  "done.onDeviceValue_one",
  "done.onDeviceValue_other",
  "done.onDeviceUnrecorded",
];

/** A string by its dotted key under `iot.calibration`; groups nest, so it walks them. */
function lookup(tree: unknown, key: string): unknown {
  let node: unknown = tree;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = new Map(Object.entries(node)).get(part);
  }
  return node;
}

describe.each(BUNDLES)("calibration record strings in %s", (locale, bundle, words) => {
  const run: Record<string, string | undefined> = bundle.iot.calibration.run;

  it.each(WRITE_STATE_KEYS)("calls the write verified in %s", (key) => {
    const text = lookup(bundle.iot.calibration, key);
    if (typeof text !== "string") throw new Error(`${locale} is missing ${key}`);

    // `{{confirmed}}` is a variable's name, not a word the reader sees.
    const shown = text.replace(/\{\{\w+\}\}/g, "");
    expect(shown).toContain(words.verified);
    expect(shown.toLowerCase()).not.toContain(words.confirmed);
  });

  it("reads a write that did not verify every block as not completed", () => {
    expect(run.writeIncomplete).toMatch(new RegExp(`^${words.notCompleted}`));
  });

  // A write can still verify a block after a later approval replaced it, and the list shows that.
  it.each(["writtenAtRest", "blockUnwrittenInForce"])(
    "says a replaced block was not verified while it was in force in %s",
    (key) => {
      expect(run[key]).toContain(words.inForce);
    },
  );

  it("names both people and the review", () => {
    expect(run.requestedBy?.trim()).toBeTruthy();
    expect(run.approved?.trim()).toBeTruthy();
    expect(run.rejected?.trim()).toBeTruthy();
    expect(run.reviewedBy).toContain("{{date}}");
    expect(run.reviewedBy).toContain("{{name}}");
    expect(run).not.toHaveProperty("reviewed");
  });

  it("words the commands and replies of a write", () => {
    expect(run.exchangesTitle).toContain("{{block}}");
    for (const key of ["exchangesUnrecorded", "exchangesNone", "exchangeNoReply", "exchangeCut"]) {
      expect(run[key]?.trim(), `${locale} is missing run.${key}`).toBeTruthy();
    }
  });
});
