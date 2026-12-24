import { remarkStructure } from "fumadocs-core/mdx-plugins";
import type { StructureOptions } from "fumadocs-core/mdx-plugins";

type Stringify = Extract<StructureOptions["stringify"], (...args: never[]) => string>;
type Node = Parameters<Stringify>[0];
type Processor = ThisParameterType<typeof remarkStructure>;
type Transformer = (tree: Extract<Node, { type: "root" }>, file: unknown) => void;

function plainText(node: Node): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "break":
      return " ";
    case "tableRow":
      return node.children.map((cell) => plainText(cell).trim()).join(" | ");
    case "paragraph":
    case "heading":
    case "tableCell":
    case "strong":
    case "emphasis":
    case "delete":
    case "link":
      return node.children.map(plainText).join("");
    case "blockquote":
    case "mdxJsxFlowElement":
    case "mdxJsxTextElement":
      return node.children.map(plainText).filter(Boolean).join(" ");
    default:
      return "";
  }
}

/** Puts the title of a card in front of what it holds, as a reader sees it. */
function addTitles(node: Node): void {
  if (!("children" in node)) return;
  node.children.forEach(addTitles);
  if (node.type !== "mdxJsxFlowElement" && node.type !== "mdxJsxTextElement") return;

  const title = node.attributes.find(
    (attribute) => "name" in attribute && attribute.name === "title",
  )?.value;
  if (typeof title !== "string") return;
  const text = { type: "text" as const, value: title };
  if (node.type === "mdxJsxTextElement") node.children.unshift(text);
  else node.children.unshift({ type: "paragraph", children: [text] });
}

/** Puts the number or dash of a list item in front of its text. A task has neither on the page. */
function addListMarks(node: Node): void {
  if (!("children" in node)) return;
  node.children.forEach(addListMarks);
  if (node.type !== "list") return;

  node.children.forEach((item, index) => {
    if (typeof item.checked === "boolean") return;
    const first = item.children.find((child) => child.type === "paragraph" && plainText(child));
    if (first?.type !== "paragraph") return;
    const mark = node.ordered ? `${(node.start ?? 1) + index}. ` : "- ";
    first.children.unshift({ type: "text", value: mark });
  });
}

/**
 * The site search keeps Fumadocs' defaults. The assistant's copy needs text without Markdown marks,
 * the numbers and dashes of lists as a reader sees them, and table rows in one piece, because a cell
 * on its own says nothing about its row.
 *
 * A plugin of its own, because unified merges two uses of the same plugin into one.
 */
export function remarkLibrary(this: Processor): Transformer {
  const readStructure = remarkStructure.call(this, {
    exportAs: "libraryData",
    types: ["heading", "paragraph", "blockquote", "tableRow"],
    stringify: (node: Node) => plainText(node).replace(/\s+/g, " "),
  }) as Transformer;

  return (tree, file) => {
    // The titles and marks go into a copy, because the page itself renders from this tree.
    const copy = structuredClone(tree);
    addTitles(copy);
    addListMarks(copy);
    readStructure(copy, file);
    tree.children.unshift(copy.children[0]);
  };
}
