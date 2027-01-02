import type { Block, Document, Inline, Text } from "@contentful/rich-text-types";

import type { PageTermsAndConditionsQuery } from "./__generated/sdk.ts";

function hasText(node: Document | Block | Inline | Text): boolean {
  if ("value" in node) return node.nodeType === "text" && node.value.trim().length > 0;
  return node.content?.some(hasText) ?? false;
}

// Contentful can silently substitute a different language. Request each language explicitly
// so the acceptance record identifies the document that was actually offered.
export async function registrationTerms(
  locale: string,
  read: (locale: string) => Promise<PageTermsAndConditionsQuery>,
  signal?: AbortSignal,
) {
  const languages = locale === "en-US" ? [locale] : [locale, "en-US"];
  for (const language of languages) {
    if (signal?.aborted) return null;
    const result = await read(language).catch(() => null);
    const entry = result?.pageTermsAndConditionsCollection?.items[0];
    if (!entry?.content?.json) continue;
    if (!hasText(entry.content.json)) return null;
    return { entry, locale: language };
  }
  return null;
}
