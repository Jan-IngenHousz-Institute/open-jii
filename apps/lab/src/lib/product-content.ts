import ambitSource from "../../content/products/ambit.md?raw";
import ambyteSource from "../../content/products/ambyte.md?raw";
import miniparSource from "../../content/products/minipar.md?raw";
import multispeqSource from "../../content/products/multispeq.md?raw";
import { parseMarkdown } from "./markdown.tsx";

export const products = [
  { slug: "ambyte", ...parseMarkdown(ambyteSource) },
  { slug: "ambit", ...parseMarkdown(ambitSource) },
  { slug: "minipar", ...parseMarkdown(miniparSource) },
  { slug: "multispeq", ...parseMarkdown(multispeqSource) },
];
