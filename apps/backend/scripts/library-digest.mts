import axios, { isAxiosError } from "axios";

import { answerLimits } from "../src/common/utils/answer-limits.ts";
import { articleDigest, fullTextUrl, parseArticle } from "../src/library/core/papers/article.ts";

const [pmcid] = process.argv.slice(2).filter((argument) => argument !== "--");
if (!/^PMC\d+$/.test(pmcid ?? "")) {
  console.error("Usage: pnpm --filter backend library:digest PMC1234567");
  process.exit(1);
}

try {
  const { data } = await axios.get<string>(fullTextUrl(pmcid), {
    ...answerLimits(30_000),
    responseType: "text",
  });
  const { doi, sections } = parseArticle(data);
  const length = sections.reduce((sum, { text }) => sum + text.length, 0);
  console.log(`PMC id:   ${pmcid}
DOI:      ${doi ?? "not stated"}
Text:     ${length} characters in ${sections.length} sections
Digest:   ${articleDigest(sections)}`);
} catch (error) {
  // A parser's own message can quote the article, so it is not printed.
  console.error(
    isAxiosError(error)
      ? `Europe PMC did not serve ${pmcid} (${error.response?.status ?? error.code}). It may hold no open-access text for it.`
      : `Europe PMC's answer for ${pmcid} is not a readable article.`,
  );
  process.exit(1);
}
