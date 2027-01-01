import { paperList } from "./paper-list";
import { checkPaperList, isApproved } from "./paper-list.schema";

type PaperInput = Parameters<typeof checkPaperList>[0][number];

const paper = (changes: Partial<PaperInput> = {}): PaperInput => ({
  pmcid: "PMC1",
  doi: "10.5555/Invented.1",
  title: "An invented paper",
  authors: ["A. Nobody"],
  year: 2026,
  licence: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
  licenceStatedAt: "https://example.org/invented",
  digest: null,
  decision: { status: "proposed", date: "2026-12-24", role: "tester" },
  ...changes,
});
const decided = (status: "approved" | "removed") => ({
  decision: { status, date: "2026-12-25", role: "tester" },
});

describe("the paper list", () => {
  // Reading the list checks it, so an entry or a removal that breaks a rule fails here.
  it("follows its own rules", () => {
    expect(paperList.length).toBeGreaterThan(0);
  });
});

describe("checkPaperList", () => {
  it("accepts an approved paper and keeps a removed one", () => {
    const approved = paper({ ...decided("approved"), digest: "a".repeat(64) });
    const removed = paper({ ...decided("removed"), pmcid: "PMC2", doi: "10.5555/invented.2" });

    const list = checkPaperList([approved, removed], ["10.5555/INVENTED.2"]);

    expect(list.filter(isApproved).map(({ pmcid }) => pmcid)).toEqual(["PMC1"]);
  });

  it.each([
    ["an approval without a digest", [paper(decided("approved"))], []],
    [
      "an approval of a work Europe PMC does not hold",
      [paper({ ...decided("approved"), pmcid: null, unavailable: "no", digest: "a".repeat(64) })],
      [],
    ],
    ["a missing PMC id without a reason", [paper({ pmcid: null })], []],
    ["a work listed twice", [paper(), paper({ pmcid: "PMC2", doi: "10.5555/invented.1" })], []],
    ["a removed work that comes back", [paper()], ["10.5555/invented.1"]],
    ["a removed work that vanished", [paper()], ["10.5555/invented.1", "10.5555/invented.2"]],
    ["a removal that is not final", [paper(decided("removed"))], []],
  ])("refuses %s", (_name, papers, removed) => {
    expect(() => checkPaperList(papers, removed)).toThrow();
  });
});
