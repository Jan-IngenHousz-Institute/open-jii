import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RigBench } from "../../test/rig-bench.ts";
import { buildExampleImage } from "../virtual-ambyte/example-image.ts";
import { StatusBoard } from "./status-board.ts";

describe("StatusBoard", () => {
  let bench: RigBench;

  beforeEach(async () => {
    bench = await RigBench.start();
  });

  afterEach(() => bench.stop());

  it("prints every change as it happens and every unit once the job ends", async () => {
    const fleet = await bench.startFleet({
      members: [
        { thingName: "unit-1", behaviour: "healthy" },
        { thingName: "unit-2", behaviour: "rolls-back" },
      ],
    });
    const lines: string[] = [];
    new StatusBoard(bench.rig.jobs, fleet, (line) => lines.push(stripVTControlCharacters(line)));

    await bench.createJob(
      "job",
      ["unit-1", "unit-2"],
      await bench.publish(buildExampleImage("1.3.0"), "v1.3.0"),
    );

    await vi.waitFor(() => expect(lines.join("\n")).toContain("Job job is COMPLETED"), 5000);
    const ending = lines.findIndex((line) => line.includes("Job job is COMPLETED"));
    const changes = lines.slice(0, ending).filter((line) => line.includes("unit-1"));

    expect(changes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/unit-1 {2}QUEUED/),
        expect.stringMatching(/unit-1 {2}IN_PROGRESS {2}downloading, running 1\.2\.0/),
        expect.stringMatching(/unit-1 {2}SUCCEEDED {4}running this version, running 1\.3\.0/),
      ]),
    );
    expect(lines[ending]).toContain("1 succeeded, 1 failed");
    expect(lines.slice(ending).join("\n")).toMatch(
      /unit-2 {2}rolls-back +FAILED +new image rolled back after reboot, running 1\.2\.0/,
    );
  });
});
