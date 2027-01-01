import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { draftMode } from "next/headers";
import { withinTimeLimit } from "~/lib/time-limit";

/** Nobody waits for a page that is made ahead. */
// eslint-disable-next-line no-restricted-properties
const isBuild = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;

/** What Contentful said last about published content, for as long as this server runs. */
const lastAnswers = new Map<string, unknown>();

/**
 * What `read` finds, for a page that does not wait long for it. When Contentful fails or is slow, it
 * is the last answer to the same question, or `none` without one. So a slow moment does not bring
 * the site from before the launch back, and content that is taken offline goes.
 */
export async function orLastAnswer<T>(key: string, read: () => Promise<T>, none: T): Promise<T> {
  if (isBuild) return read().catch(() => none);
  const { isEnabled: preview } = await draftMode();
  if (preview) return withinTimeLimit(read(), none);

  const answer = read().then((found) => {
    lastAnswers.set(key, found);
    return found;
  });
  return withinTimeLimit(answer, lastAnswers.has(key) ? (lastAnswers.get(key) as T) : none);
}
