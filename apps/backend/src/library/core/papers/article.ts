import { DOMParser } from "@xmldom/xmldom";
import type { Element, Node } from "@xmldom/xmldom";
import { createHash } from "node:crypto";

import type { LibrarySection } from "../models/library.model";

// Europe PMC serves its open-access full text as JATS XML: https://jats.nlm.nih.gov/publishing/

export interface Article {
  doi: string | null;
  sections: LibrarySection[];
}

const LEFT_OUT = new Set([
  "table-wrap",
  "table-wrap-group",
  "table",
  "fig",
  "fig-group",
  "graphic",
  "inline-graphic",
  "media",
  "supplementary-material",
  "fn",
  "fn-group",
  "ref-list",
  "label",
  "title",
]);
const FORMULAS = new Set([
  "inline-formula",
  "disp-formula",
  "disp-formula-group",
  "math",
  "tex-math",
]);
// Stands where a citation number was, until the brackets and commas around it are gone too.
const CITATION = "\uE000";

function isElement(node: Node): node is Element {
  return node.nodeType === 1;
}

function children(node: Node): Node[] {
  return Array.from(node.childNodes);
}

function child(node: Node | undefined, name: string): Element | undefined {
  return (
    node &&
    children(node)
      .filter(isElement)
      .find((element) => element.localName === name)
  );
}

function rawText(node: Node): string {
  if (!isElement(node)) {
    return node.nodeType === 3 || node.nodeType === 4 ? (node.nodeValue ?? "") : "";
  }
  const name = node.localName ?? "";
  if (LEFT_OUT.has(name)) return " ";
  if (FORMULAS.has(name)) return " (equation not included) ";

  const text = children(node).map(rawText).join("");
  switch (name) {
    case "xref":
      switch (node.getAttribute("ref-type")) {
        case "bibr":
          return /\p{L}/u.test(text) ? text : CITATION;
        case "table":
          return `${text} (table not included)`;
        case "fig":
          return `${text} (figure not included)`;
        case "supplementary-material":
          return `${text} (supplement not included)`;
        default:
          return text;
      }
    case "sup":
      // 10^5 must not read as 105.
      return /^\s*[\d+\-−–]/.test(text) ? `^${text.trim()}` : text;
    case "p":
    case "list-item":
    case "break":
      return ` ${text} `;
    default:
      return text;
  }
}

function plainText(node: Node): string {
  return (
    children(node)
      .map(rawText)
      .join("")
      .replace(/\s+/g, " ")
      .replace(/\uE000(?:[\s,;–-]*\uE000)*/g, CITATION)
      .replace(/ ?(?:\[\s*\uE000\s*\]|\(\s*\uE000\s*\)|\uE000)/g, "")
      // Most mentions are links, which are marked above. This marks the ones in plain text.
      .replace(
        /\b(Tab|Fig)(?:les?|ures?|s?\.?)\s+S?\d+[A-Za-z]?\b(?!\.\d)(?! \((?:table|figure|supplement) not included\))/g,
        (mention, kind) => `${mention} (${kind === "Tab" ? "table" : "figure"} not included)`,
      )
      .replace(/ ([,.;:)])/g, "$1")
      .trim()
  );
}

function sectionsOf(
  container: Element,
  heading: string | null,
  anchor: string | null,
): LibrarySection[] {
  const sections: LibrarySection[] = [];
  let paragraphs: string[] = [];
  const close = () => {
    if (paragraphs.length) sections.push({ heading, anchor, text: paragraphs.join("\n") });
    paragraphs = [];
  };

  const read = (node: Node) => {
    for (const element of children(node).filter(isElement)) {
      const name = element.localName ?? "";
      if (name === "sec") {
        close();
        const title = child(element, "title");
        const own = title ? plainText(title) : "";
        sections.push(
          ...sectionsOf(
            element,
            [heading, own].filter(Boolean).join(" > ") || null,
            element.getAttribute("id") ?? anchor,
          ),
        );
      } else if (name === "p" || name === "list-item" || FORMULAS.has(name)) {
        const text = FORMULAS.has(name) ? "(equation not included)" : plainText(element);
        if (text) paragraphs.push(text);
      } else if (!LEFT_OUT.has(name)) {
        read(element);
      }
    }
  };
  read(container);
  close();
  return sections;
}

export function parseArticle(xml: string): Article {
  const document = new DOMParser({
    onError: (level) => {
      if (level !== "warning") throw new Error("not well-formed XML");
    },
  }).parseFromString(xml, "text/xml");
  const article = document.documentElement;
  const body = article ? child(article, "body") : undefined;
  if (article?.localName !== "article" || !body) {
    throw new Error("The answer is not an article with full text");
  }

  const meta = child(child(article, "front"), "article-meta");
  const abstract =
    meta &&
    children(meta)
      .filter(isElement)
      .find(
        (element) => element.localName === "abstract" && !element.hasAttribute("abstract-type"),
      );
  const doi =
    meta &&
    children(meta)
      .filter(isElement)
      .find(
        (element) =>
          element.localName === "article-id" && element.getAttribute("pub-id-type") === "doi",
      );

  const sections = [
    ...(abstract ? sectionsOf(abstract, "Abstract", abstract.getAttribute("id")) : []),
    ...sectionsOf(body, null, null),
  ];
  if (sections.length === 0) throw new Error("The article has no text");
  // Postgres cannot store a NUL character.
  if (sections.some(({ heading, text }) => [heading, text].join("\n").includes("\0"))) {
    throw new Error("The article holds a NUL character");
  }
  return {
    doi: doi?.textContent?.trim() ?? null,
    sections,
  };
}

/** Identifies the exact text JII approved: any change in it, or in how it is read, changes this. */
export function articleDigest(sections: LibrarySection[]): string {
  return createHash("sha256").update(JSON.stringify(sections)).digest("hex");
}

export function fullTextUrl(pmcid: string): string {
  return `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`;
}
