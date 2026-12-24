import type { ChapterProps } from "./chapter-text";
import { ChapterText, PartText, partsOf } from "./chapter-text";

/** The request that our API reference opens with. It lists the experiments the key's owner can open. */
const REQUEST = `curl -H "x-api-key: jii_..." \\
"https://api.openjii.org/api/v1/search?view=experiment"`;

/** One request, as large as a headline: with a key, this is all a script needs. */
export function ApiChapter({ chapter, locale }: ChapterProps) {
  const parts = partsOf(chapter, locale);

  return (
    <div className="public-wrap grid gap-8">
      <pre
        // The address is long, and a reader copies it: it breaks rather than scrolls.
        className="text-primary min-w-0 whitespace-pre-wrap font-mono text-[clamp(1.0625rem,0.6rem+1.75vw,2.125rem)] leading-[1.45] tracking-tight [overflow-wrap:anywhere]"
      >
        <code>{REQUEST}</code>
      </pre>
      <div className="grid gap-10 min-[1000px]:grid-cols-[5fr_7fr]">
        <ChapterText
          chapter={chapter}
          locale={locale}
          className="max-w-[40rem] min-[1000px]:col-start-2"
        />
        {parts.map((part) => (
          <PartText
            key={part.sys.id}
            part={part}
            locale={locale}
            className="min-[1000px]:col-start-2"
          />
        ))}
      </div>
    </div>
  );
}
