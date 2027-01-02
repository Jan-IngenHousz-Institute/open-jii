import { orLastAnswer } from "~/lib/last-answer";

import { loadPublicAssistant } from "./public-assistant/load-public-assistant";
import { isPublicSiteLaunched } from "./public-home/load-public-home";
import { loadPublicPlots } from "./public-plots/load-public-plots";
import { loadPublicProduct } from "./public-product/load-public-product";

const PAGES = [
  { path: "/product", load: loadPublicProduct },
  { path: "/plots", load: loadPublicPlots },
  { path: "/assistant", load: loadPublicAssistant },
];

/** Which of the pages that come with the launch lead somewhere now. Every other one is a 404. */
export async function loadLivePages(locale: string): Promise<string[]> {
  if (!(await isPublicSiteLaunched(locale))) return [];
  const areLive = await Promise.all(
    PAGES.map(({ path, load }) =>
      orLastAnswer(`${path} ${locale}`, async () => Boolean(await load(locale)), false),
    ),
  );
  return PAGES.flatMap(({ path }, index) => (areLive[index] ? [path] : []));
}
