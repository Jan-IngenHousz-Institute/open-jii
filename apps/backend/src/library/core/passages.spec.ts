import { toPassages } from "./passages";

describe("toPassages", () => {
  const url = "https://docs.example.org/page";

  it("links each passage to its own heading", () => {
    expect(
      toPassages(
        [
          { heading: null, anchor: null, text: "Intro." },
          { heading: "Uses", anchor: "uses", text: "First.\nSecond." },
        ],
        url,
      ),
    ).toEqual([
      { heading: null, link: url, text: "Intro." },
      { heading: "Uses", link: `${url}#uses`, text: "First.\nSecond." },
    ]);
  });

  it("splits long text between sentences and loses none of it", () => {
    const sentences = Array.from({ length: 60 }, (_, index) => `Sentence ${index} says something.`);
    const text = `${sentences.join(" ")} ${"word ".repeat(400).trim()}`;

    const passages = toPassages([{ heading: "Long", anchor: "long", text }], url);

    expect(passages.length).toBeGreaterThan(3);
    expect(passages.every((passage) => passage.text.length <= 1000)).toBe(true);
    expect(passages[0].text).toMatch(/something\.$/);
    expect(passages.map((passage) => passage.text).join(" ")).toBe(text);
  });

  it("splits a single word that is too long", () => {
    const word = "🌿x".repeat(900);

    const passages = toPassages([{ heading: null, anchor: null, text: word }], url);

    expect(passages.every((passage) => passage.text.length <= 1000)).toBe(true);
    expect(passages.map((passage) => passage.text).join("")).toBe(word);
  });

  it.each([
    ["between words", `${"word ".repeat(197)}Table 1 (table not included) here`],
    ["between sentences", `${"word ".repeat(198)}Fig. 1 (figure not included) here`],
  ])("keeps a reference with its mark when it splits %s", (_name, text) => {
    const passages = toPassages([{ heading: null, anchor: null, text }], url);

    expect(passages).toHaveLength(2);
    expect(passages[1].text).toMatch(/^(Table|Fig\.) 1 \(\w+ not included\) here$/);
  });

  it("makes no passage of blank text", () => {
    expect(toPassages([{ heading: "Empty", anchor: null, text: " \n\t" }], url)).toEqual([]);
  });
});
