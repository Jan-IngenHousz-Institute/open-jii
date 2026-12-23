import { describe, expect, it } from "vitest";

import { numberWord, plotFacts } from "./plot-facts";

describe("plotFacts", () => {
  it("computes what the English pages say", () => {
    expect(plotFacts("en-US")).toMatchObject({
      flashDate: "28 September 2026",
      flashTime: "13:00",
      flashYield: "0.53",
      flashYieldPercent: "53",
      flashSeconds: "0.85",
      weekDays: "eight",
      weekStart: "26 September",
      weekEnd: "3 October 2026",
      weekHourYield: "0.50",
      sensorsAbout: "800",
      flashInterval: "ten",
      flashCount: "447,544",
      flashesLeftOutPercent: "0.5",
      lightLeftOutPercent: "3",
      lightLimit: "2,500",
      tomatoDay1: "21 July",
      tomatoGap1: "1.8",
      tomatoGap2: "0.6",
      tomatoGap3: "1.2",
    });
  });

  it("writes the same facts the German and Dutch way", () => {
    expect(plotFacts("de-DE")).toMatchObject({
      flashDate: "28. September 2026",
      flashYield: "0,53",
      flashCount: "447.544",
      weekDays: "acht",
    });
    expect(plotFacts("nl-NL")).toMatchObject({ weekEnd: "3 oktober 2026", weekDays: "acht" });
  });

  it("fills every fact in every language", () => {
    for (const locale of ["en-US", "de-DE", "nl-NL"]) {
      for (const [name, value] of Object.entries(plotFacts(locale))) {
        expect(value, `${locale} ${name}`).toMatch(/\S/);
        expect(value, `${locale} ${name}`).not.toMatch(/NaN|undefined|Invalid/);
      }
    }
  });
});

describe("numberWord", () => {
  it("uses figures above twelve and in languages without a list", () => {
    expect(numberWord(3, "en-US")).toBe("three");
    expect(numberWord(13, "en-US")).toBe("13");
    expect(numberWord(3, "fr-FR")).toBe("3");
  });
});
