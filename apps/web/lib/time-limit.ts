import { cache } from "react";

/** The longest a page waits for what it could do without, all of it together. */
const LIMIT_MS = 2000;
/** What still loads after that comes from the cache or not at all. */
const LEAST_MS = 200;

const requestDeadline = cache(() => Date.now() + LIMIT_MS);

/** What comes from Contentful, or the fallback when that fails or takes too long. */
export async function withinTimeLimit<T>(content: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(LEAST_MS, requestDeadline() - Date.now()));
  });
  try {
    return await Promise.race([content.catch(() => fallback), limit]);
  } finally {
    clearTimeout(timer);
  }
}
