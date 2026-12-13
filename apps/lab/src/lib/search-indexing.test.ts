import { afterEach, expect, it, vi } from "vitest";

import { applyResponseHeaders } from "../../server/response-headers.ts";
import { robots } from "../routes/robots[.]txt.ts";
import { allowSearchIndexing, ROBOTS_HEADER, robotsMeta } from "./search-indexing.ts";

afterEach(() => vi.unstubAllEnvs());

it.each([undefined, "", "false", "TRUE", "1", " true ", "true"])(
  "keeps indexing off unless the switch is exactly true (%s)",
  async (value) => {
    vi.stubEnv("ALLOW_SEARCH_INDEXING", value);
    const allowed = value === "true";
    expect(allowSearchIndexing(process.env)).toBe(allowed);
    const response = new Response("page");
    applyResponseHeaders(response, "/");
    expect(response.headers.get("X-Robots-Tag")).toBe(allowed ? null : ROBOTS_HEADER);
    expect(robotsMeta(allowed)).toEqual(
      allowed ? [] : [{ name: "robots", content: "noindex, nofollow" }],
    );
    const responseText = robots();
    expect(responseText.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await responseText.text()).toBe(`User-agent: *\n${allowed ? "Allow" : "Disallow"}: /\n`);
  },
);
