import { describe, expect, it } from "vitest";

import { decideJob, isSameVersion } from "./job-decision.ts";
import type { JobDocument, UnitState } from "./job-decision.ts";

const document: JobDocument = {
  operation: "firmware-update",
  family: "ambyte",
  version: "v1.3.0",
  sha256: "a".repeat(64),
  url: "https://127.0.0.1/firmware.bin",
};
const unit: UnitState = {
  family: "ambyte",
  runningVersion: "1.2.0",
  isPendingVerify: false,
  hasAppliedThisJob: false,
};

describe("decideJob", () => {
  it.each<[string, Partial<JobDocument>, string]>([
    ["another operation", { operation: "configuration" }, "unsupported operation"],
    ["no operation", { operation: undefined }, "unsupported operation"],
    ["another family", { family: "ambit" }, "job is for another device family"],
    ["no version", { version: undefined }, "job document has no version"],
    ["an empty version", { version: "" }, "job document has no version"],
    ["a short digest", { sha256: "abc" }, "job document has no valid sha256"],
    ["no digest", { sha256: undefined }, "job document has no valid sha256"],
    ["a plain link", { url: "http://127.0.0.1/x" }, "job document has no https url"],
    ["no link", { url: undefined }, "job document has no https url"],
    [
      "a link past the unit's buffer",
      { url: `https://${"x".repeat(2040)}` },
      "job document exceeds device limits",
    ],
    ["a version too long", { version: "1".repeat(40) }, "job document exceeds device limits"],
  ])("rejects a job with %s", (_name, change, reason) => {
    expect(decideJob({ ...document, ...change }, unit)).toEqual({ action: "reject", reason });
  });

  it("installs a job it has nothing against", () => {
    expect(decideJob(document, unit)).toEqual({
      action: "install",
      order: { version: document.version, sha256: document.sha256, url: document.url },
    });
  });

  it("takes the longest link and version its buffers hold", () => {
    const url = `https://${"x".repeat(2039)}`;
    const decision = decideJob({ ...document, url, version: "1".repeat(39) }, unit);

    expect(decision.action).toBe("install");
  });

  it("checks the family before the version, and the version before the unconfirmed image", () => {
    const pending = { ...unit, isPendingVerify: true };

    expect(decideJob({ ...document, family: "ambit", version: "" }, pending)).toMatchObject({
      reason: "job is for another device family",
    });
    expect(decideJob({ ...document, version: "" }, pending)).toMatchObject({
      reason: "job document has no version",
    });
  });

  it("waits while its new image is unconfirmed, though that image is the job's", () => {
    const pending = { ...unit, runningVersion: "1.3.0", isPendingVerify: true };

    expect(decideJob(document, pending)).toEqual({
      action: "defer",
      reason: "waiting for the running image to be confirmed",
    });
  });

  it("succeeds on the running version without reading the digest or the link", () => {
    const running = { ...unit, runningVersion: "1.3.0", hasAppliedThisJob: true };

    expect(decideJob({ ...document, sha256: undefined, url: undefined }, running)).toEqual({
      action: "succeed",
      reason: "running this version",
    });
  });

  it("fails a job whose image it applied and no longer runs, before it reads the digest", () => {
    const rolledBack = { ...unit, hasAppliedThisJob: true };

    expect(decideJob({ ...document, sha256: undefined }, rolledBack)).toEqual({
      action: "fail",
      reason: "new image rolled back after reboot",
    });
  });
});

describe("isSameVersion", () => {
  it.each([
    ["v1.3.0", "1.3.0", true],
    ["V1.3.0", "v1.3.0", true],
    ["1.3.0", "1.3.0-2-gabc123", false],
    ["v", "v", false],
  ])("compares %s with %s", (first, second, isSame) => {
    expect(isSameVersion(first, second)).toBe(isSame);
  });
});
