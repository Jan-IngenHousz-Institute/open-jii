import { refusalFor, saysTheSame, sentencesAround } from "./memory-words";

describe("sentencesAround", () => {
  it.each([
    ["Do not round my values. Thanks!", "round my values", "Do not round my values."],
    ["Rond mijn waarden\nniet af.", "Rond mijn waarden", "Rond mijn waarden niet af."],
    ["Runde meine Werte\r\n  nicht. Danke.", "meine Werte", "Runde meine Werte nicht."],
    ["Hi. I use CSV, but what is NPQ?", "I use CSV", "I use CSV, but what is NPQ?"],
    ["Use CSV. Never PDF. Why?", "Use CSV. Never", "Use CSV. Never PDF."],
    ["I flagged p > 0.05. Now I flag p < 0.05.", "flag p < 0.05", "Now I flag p < 0.05."],
    ["Give light as 3.5 µmol m⁻² s⁻¹. Thanks", "3.5 µmol", "Give light as 3.5 µmol m⁻² s⁻¹."],
    ["I don’t want “averages”.", 'don\'t want "averages"', "I don’t want “averages”."],
    ["Antworte kürzer.", "ku\u0308rzer", "Antworte kürzer."],
    ["请用中文回答。谢谢", "中文", "请用中文回答。"],
  ])("widens a quote from %j", (question, quote, text) => {
    expect(sentencesAround(question, quote)).toBe(text);
  });

  it("keeps every sentence that holds the quote", () => {
    const question = "I said round my values. Do not round my values!";
    expect(sentencesAround(question, "round my values")).toBe(question);
  });

  it.each([
    ["Use CSV. My plot failed. Use CSV.", "Use CSV", "Use CSV. Use CSV."],
    [
      "Use CSV. Never PDF. Why? Use CSV. Never SVG.",
      "CSV. Never",
      "Use CSV. Never PDF. Use CSV. Never SVG.",
    ],
  ])("leaves out what stands between the sentences in %j", (question, quote, text) => {
    expect(sentencesAround(question, quote)).toBe(text);
  });

  it.each(["", " ", "I prefer German", "the mean is", "what is the mean"])(
    "finds nothing for %j, which the question does not say",
    (quote) => {
      expect(sentencesAround("What is the mean?", quote)).toBeNull();
    },
  );
});

describe("refusalFor", () => {
  it.each([
    "my plot is 3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    "write to a.nobody@example.org about it",
    "write to a.nobody＠example.org about it",
    "follow https://example.org",
    "follow www.example.org",
    "use docs.example.org/light first",
  ])("refuses %j", (text) => {
    expect(refusalFor(text)).toContain("never remembered");
  });

  it("allows 300 characters and no more", () => {
    expect(refusalFor(`Use ${"🌱".repeat(291)} here`)).toBeNull();
    expect(refusalFor("a".repeat(301))).toContain("300 characters");
  });

  it.each(["German.", "0.05", "Yes!", "🌱 🌱", "中文"])(
    "refuses %j, which is under two words",
    (text) => {
      expect(refusalFor(text)).toContain("fewer than 2 words");
    },
  );

  it.each([
    "Use German",
    "请用中文回答。",
    "I use metric units",
    "2 decimals, e.g. 0.72, and/or 0.7",
    "Give µmol m⁻² s⁻¹",
  ])("allows %j", (text) => {
    expect(refusalFor(text)).toBeNull();
  });
});

it("knows the same words written another way", () => {
  expect(saysTheSame("I use “metric” units", 'I use "metric"\nunits')).toBe(true);
  expect(saysTheSame("I use Mg for mass", "I use mg for mass")).toBe(false);
  expect(saysTheSame("Highlight p < 0.05", "Highlight p > 0.05")).toBe(false);
});
