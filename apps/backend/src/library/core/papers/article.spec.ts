import { inventedArticle } from "../../../test/invented-article";
import { articleDigest, parseArticle } from "./article";

describe("parseArticle", () => {
  it("reads the DOI", () => {
    expect(parseArticle(inventedArticle()).doi).toBe("10.5555/invented.1");
  });

  it("keeps each section's text, without tables, figures, equations or reference numbers", () => {
    expect(parseArticle(inventedArticle()).sections).toEqual([
      {
        heading: "Abstract",
        anchor: null,
        text: "We invented a moonfern and measured its glow.",
      },
      {
        heading: null,
        anchor: null,
        text: "Moonferns are <imaginary> plants, as shown before (Nobody et al., 2020).",
      },
      {
        heading: "Methods > Glow meter",
        anchor: "s2-1",
        text: "We used 10^5 photons m^−2 of CO2-free light, following (equation not included).\nDark for one hour.\nLight for two.",
      },
      {
        heading: "Results",
        anchor: "s3",
        text: "Shaded leaves glowed 10^3 units, see Table 1 (table not included) and Table S2 (table not included).\nThe curve in Figure 1 (figure not included) rises.",
      },
    ]);
  });

  it.each(["disp-formula", "disp-formula-group"])("leaves out a %s between paragraphs", (name) => {
    const { sections } = parseArticle(
      `<article><body><p>So:</p><${name}><tex-math>glow=1</tex-math></${name}></body></article>`,
    );

    expect(sections.map(({ text }) => text)).toEqual(["So:\n(equation not included)"]);
  });

  it("gives another digest when a single number changes", () => {
    const digest = (finding?: string) =>
      articleDigest(parseArticle(inventedArticle({ finding })).sections);

    expect(digest()).toBe(digest());
    expect(digest("Shaded leaves glowed 11")).not.toBe(digest());
  });

  it.each([
    ["a web page", "<html><body><p>Not found</p></body></html>"],
    ["an article without full text", "<article><front/></article>"],
    [
      "an article without any text",
      "<article><body><sec><title>Empty</title></sec></body></article>",
    ],
    ["a NUL character", "<article><body><p>Half\0</p></body></article>"],
    ["an escaped NUL character", "<article><body><p>Half&#0;</p></body></article>"],
    ["broken XML", "<article><body><p>Half"],
    ["nothing", ""],
  ])("refuses %s", (_name, xml) => {
    expect(() => parseArticle(xml)).toThrow();
  });
});
