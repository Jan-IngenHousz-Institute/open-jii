import termsSource from "../../../../../content/legal/terms.md?raw";
import { parseMarkdown } from "../../../../lib/markdown-metadata.ts";

// The published document is the single source of the current contract version.
const { data } = parseMarkdown(termsSource);
if (!data.version?.trim())
	throw new Error("Published terms must declare a version");
export const TERMS_VERSION = data.version;
