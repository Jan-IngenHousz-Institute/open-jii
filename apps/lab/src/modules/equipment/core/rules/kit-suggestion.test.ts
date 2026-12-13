import { describe, expect, it } from "vitest";

import {
  defaultKitParameters,
  defaultKitRules,
  kitRuleSchema,
  kitRuleSetSchema,
} from "../models/kit-rule.ts";
import { proposalAnswers } from "../models/proposal.ts";
import type { ProposalAnswers } from "../models/proposal.ts";
import { suggestKit } from "./kit-suggestion.ts";
import { loanDays, loanWindow } from "./proposal-loan.ts";

const answers = (changes: Partial<ProposalAnswers> = {}): ProposalAnswers => ({
  title: "Irrigation trial",
  aim: "Compare three irrigation levels",
  setting: "field",
  experimentUrl: "",
  projectId: null,
  collectOn: "2027-03-01",
  returnBy: "2027-03-31",
  measure: "both",
  otherMeasurement: "",
  text: "",
  sites: [
    {
      key: "north",
      name: "North block",
      place: "Field station",
      plots: 12,
      continuousPlots: 5,
      spotPeople: 2,
      mainsNearby: false,
      internet: "none",
      mobile: "good",
      exposed: true,
      shaded: false,
    },
  ],
  ...changes,
});
const siteAnswers = (
  changes: Partial<ProposalAnswers["sites"][number]>,
  more: Partial<ProposalAnswers> = {},
) => answers({ ...more, sites: [{ ...answers().sites[0], ...changes }] });
const quantity = (input: ProposalAnswers, key: string) =>
  suggestKit(input).lines.find((line) => line.itemKey === key)?.quantity ?? 0;
const notice = (input: ProposalAnswers, key: string) =>
  suggestKit(input).notices.find((row) => row.ruleKey === key);
describe("the fifteen kit rules", () => {
  it("1: one Ambit per continuously measured plot", () =>
    expect(quantity(answers(), "ambit")).toBe(6));
  it("2: Ambytes round up to four primary Ambits, without adding a gateway for the spare", () => {
    expect(quantity(answers(), "ambyte")).toBe(2);
    expect(quantity(siteAnswers({ continuousPlots: 4 }), "ambyte")).toBe(1);
  });
  it("3: one MultispeQ per concurrent person, with a minimum of one", () => {
    expect(quantity(answers(), "multispeq")).toBe(2);
    expect(quantity(siteAnswers({ spotPeople: 0 }), "multispeq")).toBe(1);
  });
  it("4: lab and chamber explain their power and network defaults", () => {
    for (const setting of ["lab", "growth_chamber"] as const) {
      const result = suggestKit(
        siteAnswers({ mainsNearby: true, internet: "institute_wifi" }, { setting }),
      );
      expect(result.lines.map((row) => row.itemKey)).toEqual(["ambit", "ambyte", "multispeq"]);
      expect(result.notices).toContainEqual(
        expect.objectContaining({ ruleKey: "rule_4", team: false }),
      );
    }
  });
  it("5: a chamber without internet gets one access point", () => {
    expect(quantity(answers({ setting: "growth_chamber" }), "wifi_access_point")).toBe(1);
    expect(
      quantity(
        siteAnswers({ internet: "institute_wifi" }, { setting: "growth_chamber" }),
        "wifi_access_point",
      ),
    ).toBe(0);
  });
  it("6: each outdoor Ambyte gets a battery when mains is not nearby", () => {
    expect(quantity(siteAnswers({ internet: "other_wifi" }), "battery_pack")).toBe(2);
    expect(quantity(siteAnswers({ mainsNearby: true }), "battery_pack")).toBe(0);
  });
  it("7: solar starts after seven inclusive loan days, without all-day shade", () => {
    expect(quantity(answers({ returnBy: "2027-03-07" }), "solar_panel")).toBe(0);
    expect(quantity(answers({ returnBy: "2027-03-08" }), "solar_panel")).toBe(2);
    expect(quantity(siteAnswers({ shaded: true }), "solar_panel")).toBe(0);
  });
  it("8: a shaded long deployment flags battery swaps", () => {
    expect(notice(siteAnswers({ shaded: true }), "rule_8")?.team).toBe(true);
    expect(
      notice(siteAnswers({ shaded: true }, { returnBy: "2027-03-07" }), "rule_8"),
    ).toBeUndefined();
  });
  it("9: absent Wi-Fi and good or patchy mobile coverage adds a router", () => {
    for (const mobile of ["good", "patchy"] as const)
      expect(quantity(siteAnswers({ mobile }), "router_4g")).toBe(1);
    expect(quantity(siteAnswers({ internet: "other_wifi" }), "router_4g")).toBe(0);
  });
  it("10: a router away from mains adds one battery per site", () =>
    expect(quantity(answers(), "battery_pack")).toBe(3));
  it("11: no internet and no mobile coverage flags offline collection", () => {
    expect(notice(siteAnswers({ mobile: "none" }), "rule_11")?.team).toBe(true);
    expect(quantity(siteAnswers({ mobile: "none" }), "router_4g")).toBe(0);
  });
  it("12: an exposed field gets an enclosure per Ambyte", () => {
    expect(quantity(answers(), "weatherproof_enclosure")).toBe(2);
    expect(quantity(siteAnswers({ exposed: false }), "weatherproof_enclosure")).toBe(0);
    expect(quantity(answers({ setting: "greenhouse" }), "weatherproof_enclosure")).toBe(0);
  });
  it("13: field mounting sets are consumables per Ambyte", () =>
    expect(suggestKit(answers()).lines).toContainEqual(
      expect.objectContaining({
        itemKind: "consumable",
        itemKey: "mounting_pole_set",
        quantity: 2,
      }),
    ));
  it("14: one spare per site only after thirty loan days", () => {
    expect(quantity(answers({ returnBy: "2027-03-30" }), "ambit")).toBe(5);
    expect(quantity(answers(), "ambit")).toBe(6);
    expect(quantity(answers({ setting: "greenhouse" }), "ambit")).toBe(5);
  });
  it("15: an additional measurement request flags every setting", () => {
    for (const setting of ["lab", "growth_chamber", "greenhouse", "field"] as const)
      expect(notice(answers({ setting, otherMeasurement: "MiniPAR" }), "rule_15")?.team).toBe(true);
  });
});
it("spot-only field work never receives continuous infrastructure or spare Ambits", () => {
  const result = suggestKit(answers({ measure: "spot" }));
  expect(result.lines.map((row) => [row.itemKey, row.quantity])).toEqual([["multispeq", 2]]);
  expect(result.notices).toEqual([]);
  expect(suggestKit(siteAnswers({ continuousPlots: 0 }, { measure: "continuous" })).lines).toEqual(
    [],
  );
});
it("sites remain independent, including aggregation of primary and spare lines", () => {
  const input = answers();
  input.sites.push({
    ...input.sites[0],
    key: "south",
    mobile: "none",
    shaded: true,
  });
  const result = suggestKit(input);
  expect(
    result.lines.filter((row) => row.itemKey === "battery_pack").map((row) => row.quantity),
  ).toEqual([3, 2]);
  expect(result.lines.filter((row) => row.itemKey === "ambit").map((row) => row.ruleKeys)).toEqual([
    ["rule_1", "rule_14"],
    ["rule_1", "rule_14"],
  ]);
  expect(result.notices.filter((row) => row.team).map((row) => row.ruleKey)).toEqual([
    "rule_8",
    "rule_11",
  ]);
});
it("parameter changes update quantities and reasons without mutating previous snapshots", () => {
  const first = suggestKit(answers());
  const second = suggestKit(answers(), defaultKitRules, {
    ...defaultKitParameters,
    ambitsPerAmbyte: 2,
    batteryDays: 90,
    spareAfterDays: 60,
    routerBatteryQuantity: 0,
  });
  expect(second.lines.find((row) => row.itemKey === "ambyte")).toMatchObject({
    quantity: 3,
    reasons: ["One Ambyte carries up to 2 Ambits."],
  });
  expect(second.lines.find((row) => row.itemKey === "solar_panel")).toBeUndefined();
  expect(second.lines.find((row) => row.itemKey === "ambit")?.quantity).toBe(5);
  expect(second.lines.find((row) => row.itemKey === "battery_pack")?.quantity).toBe(3);
  expect(first.lines.find((row) => row.itemKey === "ambyte")?.quantity).toBe(2);
  expect(first.parameters.ambitsPerAmbyte).toBe(4);
});
it("inactive rules stop contributing, including a router's dependent battery", () => {
  const result = suggestKit(
    answers(),
    defaultKitRules.map((row) => (row.key === "rule_9" ? { ...row, active: false } : row)),
  );
  expect(result.lines.find((row) => row.itemKey === "battery_pack")?.quantity).toBe(2);
  expect(result.lines.find((row) => row.itemKey === "router_4g")).toBeUndefined();
});
it("edits to quantity and reason are reflected in the next suggestion", () => {
  const result = suggestKit(
    answers(),
    defaultKitRules.map((row) =>
      row.key === "rule_3"
        ? {
            ...row,
            quantity: 2,
            reason: "Two handhelds per person for paired leaves.",
          }
        : row,
    ),
  );
  expect(result.lines.find((row) => row.itemKey === "multispeq")).toMatchObject({
    quantity: 4,
    reasons: ["Two handhelds per person for paired leaves."],
  });
  expect(kitRuleSchema.safeParse({ ...defaultKitRules[0], condition: "run-code" }).success).toBe(
    false,
  );
});
it("uses valid inclusive UTC loan dates over daylight-saving boundaries", () => {
  expect(loanDays("2027-03-27", "2027-03-29")).toBe(3);
  expect(loanWindow("2027-03-28", "2027-03-28")).toEqual({
    startsAt: new Date("2027-03-28T00:00:00Z"),
    endsAt: new Date("2027-03-28T23:59:00Z"),
  });
  expect(() => loanDays("2027-02-29", "2027-03-01")).toThrow();
  expect(() => loanDays("2027-03-02", "2027-03-01")).toThrow();
});
it("rejects invalid scale, duplicate sites, unsafe experiment links and unbounded quantities", () => {
  expect(() => suggestKit(siteAnswers({ continuousPlots: 13 }))).toThrow();
  const input = answers();
  input.sites.push({ ...input.sites[0] });
  expect(() => suggestKit(input)).toThrow();
  for (const url of [
    "https://openjii.org.evil.example/a",
    "http://openjii.org/a",
    "https://name@openjii.org/a",
    "https://openjii.org/experiments/123",
    "https://openjii.org/en-US/experiments/123",
  ])
    expect(proposalAnswers.safeParse(answers({ experimentUrl: url })).success).toBe(false);
  for (const url of [
    "https://openjii.org/platform/experiments/123",
    "https://openjii.org/en-US/platform/experiments/123",
    "https://openjii.org/en-US/platform/experiments/123/data",
    "https://app.openjii.org/platform/experiments/123",
  ])
    expect(proposalAnswers.safeParse(answers({ experimentUrl: url })).success).toBe(true);
  expect(() =>
    suggestKit(
      answers(),
      defaultKitRules.map((row) => ({ ...row, quantity: 1000 })),
    ),
  ).toThrow();
});
it("supports configured per-site gateways and quantity changes through their dependencies", () => {
  const rules = defaultKitRules.map((row) =>
    row.key === "rule_2"
      ? { ...row, basis: "per_site" as const, quantity: 3 }
      : row.key === "rule_9"
        ? { ...row, quantity: 2 }
        : row,
  );
  const result = suggestKit(answers(), rules);
  expect(result.lines.find((row) => row.itemKey === "ambyte")?.quantity).toBe(3);
  expect(result.lines.find((row) => row.itemKey === "battery_pack")?.quantity).toBe(5);
  expect(result.lines.find((row) => row.itemKey === "weatherproof_enclosure")?.quantity).toBe(3);
  expect(kitRuleSchema.safeParse({ ...defaultKitRules[1], basis: "per_ambyte" }).success).toBe(
    false,
  );
  expect(kitRuleSchema.safeParse({ ...defaultKitRules[0], basis: "ambyte_capacity" }).success).toBe(
    false,
  );
});

it("rejects router-dependent upstream rules and both reported dependency counterexamples", () => {
  const noRouter = defaultKitRules.map((row) =>
    row.key === "rule_2"
      ? { ...row, condition: "router_power" as const }
      : row.key === "rule_9"
        ? { ...row, active: false }
        : row,
  );
  const cycle = defaultKitRules.map((row) =>
    row.key === "rule_2"
      ? { ...row, condition: "router_power" as const }
      : row.key === "rule_9"
        ? { ...row, basis: "per_ambyte" as const }
        : row,
  );
  for (const rules of [noRouter, cycle]) {
    expect(kitRuleSetSchema.safeParse(rules).success).toBe(false);
    expect(() =>
      suggestKit(
        siteAnswers({ continuousPlots: 4 }, { measure: "continuous", returnBy: "2027-03-08" }),
        rules,
      ),
    ).toThrow();
  }
  expect(
    kitRuleSchema.safeParse({
      ...defaultKitRules[0],
      condition: "router_power",
    }).success,
  ).toBe(false);
  expect(
    kitRuleSetSchema.safeParse([
      ...defaultKitRules,
      { ...defaultKitRules[1], key: "second_gateway" },
    ]).success,
  ).toBe(false);
});
it("keeps dependency quantities unchanged when a gateway maps to another catalogue key", () => {
  const before = suggestKit(answers());
  const mappedRules = defaultKitRules.map((row) =>
    row.key === "rule_2" ? { ...row, itemKey: "existing_gateway" } : row,
  );
  const after = suggestKit(answers(), mappedRules);
  expect(
    after.lines.map((line) => ({
      ...line,
      itemKey: line.itemKey === "existing_gateway" ? "ambyte" : line.itemKey,
    })),
  ).toEqual(before.lines);
});
it("bases accessories only on emitted counts across the default setting and condition matrix", () => {
  let cases = 0;
  for (const setting of ["lab", "growth_chamber", "greenhouse", "field"] as const)
    for (const measure of ["continuous", "spot", "both"] as const)
      for (const continuousPlots of [0, 4, 5])
        for (const mainsNearby of [false, true])
          for (const internet of ["institute_wifi", "other_wifi", "none"] as const)
            for (const mobile of ["good", "patchy", "none"] as const)
              for (const exposed of [false, true])
                for (const shaded of [false, true])
                  for (const days of [7, 8, 30, 31]) {
                    const input = siteAnswers(
                      {
                        continuousPlots,
                        mainsNearby,
                        internet,
                        mobile,
                        exposed,
                        shaded,
                      },
                      {
                        setting,
                        measure,
                        returnBy: `2027-03-${String(days).padStart(2, "0")}`,
                      },
                    );
                    const result = suggestKit(input);
                    const qty = (key: string) =>
                      result.lines.find((line) => line.itemKey === key)?.quantity ?? 0;
                    const continuous = measure !== "spot" && continuousPlots > 0;
                    const outdoor = setting === "greenhouse" || setting === "field";
                    const expectedGateways = continuous ? Math.ceil(continuousPlots / 4) : 0;
                    const expectedRouters =
                      continuous && outdoor && internet === "none" && mobile !== "none" ? 1 : 0;
                    if (
                      qty("ambyte") !== expectedGateways ||
                      qty("router_4g") !== expectedRouters ||
                      qty("ambit") !==
                        (continuous
                          ? continuousPlots + (setting === "field" && days > 30 ? 1 : 0)
                          : 0) ||
                      qty("battery_pack") !==
                        (outdoor && !mainsNearby ? qty("ambyte") + qty("router_4g") : 0) ||
                      qty("solar_panel") !==
                        (outdoor && !mainsNearby && !shaded && days > 7 ? qty("ambyte") : 0) ||
                      qty("weatherproof_enclosure") !==
                        (setting === "field" && exposed ? qty("ambyte") : 0) ||
                      qty("mounting_pole_set") !== (setting === "field" ? qty("ambyte") : 0)
                    )
                      throw new Error(
                        `Inconsistent emitted kit: ${JSON.stringify(input)} ${JSON.stringify(result.lines)}`,
                      );
                    cases++;
                  }
  expect(cases).toBe(10368);
});
