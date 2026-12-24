import { SITE_URL } from "@/lib/site-url";
import { source } from "@/lib/source";
import type { StructuredData } from "fumadocs-core/mdx-plugins";

/** Every docs page as plain text by section, for the assistant's library in apps/backend. */
export function libraryPages() {
  return source.getPages().map((page) => {
    const { headings, contents } = page.data._exports.libraryData as StructuredData;
    const names = new Map(headings.map(({ id, content }) => [id, content]));
    const sections = new Map<string | undefined, string[]>();
    for (const { heading, content } of contents) {
      const texts = sections.get(heading);
      if (texts) texts.push(content);
      else sections.set(heading, [content]);
    }

    return {
      url: `${SITE_URL}${page.url}`,
      title: page.data.title,
      description: page.data.description ?? null,
      sections: [...sections].map(([anchor, texts]) => ({
        heading: anchor === undefined ? null : (names.get(anchor) ?? null),
        anchor: anchor ?? null,
        text: texts.join("\n"),
      })),
    };
  });
}
