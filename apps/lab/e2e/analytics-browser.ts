import { expect } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";

export const token = "phc_fixture";
export const consent = "openjii_analytics_consent";
const sdk = dirname(createRequire(import.meta.url).resolve("posthog-js/package.json"));
const scripts = new Set([
  "lazy-recorder.js",
  "web-vitals-with-attribution.js",
  "dead-clicks-autocapture.js",
  "toolbar.js",
]);
const limit = 8 * 1024 * 1024;

export function decodeBody(body: Buffer, url: URL): unknown {
  let bytes = body;
  if (body[0] === 31) bytes = gunzipSync(body, { maxOutputLength: limit });
  else if (url.searchParams.get("compression") === "base64") {
    const raw = body.toString();
    bytes = Buffer.from(
      raw.startsWith("data=") ? (new URLSearchParams(raw).get("data") ?? "") : raw,
      "base64",
    );
  }
  let budget = limit;
  return JSON.parse(bytes.toString(), (_name, value: unknown) => {
    if (typeof value !== "string" || !value.startsWith("\x1f\x8b")) return value;
    const data = gunzipSync(Buffer.from(value, "latin1"), { maxOutputLength: budget });
    budget -= data.length;
    return data.toString();
  });
}

export async function interceptAnalytics(page: Page) {
  const requests: string[] = [];
  const bodies: { path: string; data: unknown; cookie: string; transport: string }[] = [];
  const unexpected: string[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice("/ingest/".length);
    requests.push(path);
    if (request.method() === "GET") {
      if (path === "array/" + token + "/config") return route.fulfill({ json: {} });
      const file = path.split("/").at(-1) ?? "";
      if (path === "static/1.458.9/" + file && scripts.has(file)) {
        return route.fulfill({
          contentType: "text/javascript",
          ...(file === "toolbar.js" ? { body: "" } : { path: join(sdk, "dist", file) }),
        });
      }
    } else if (request.method() === "POST" && ["e/", "i/v0/e/", "s/", "flags/"].includes(path)) {
      const data = decodeBody(request.postDataBuffer() ?? Buffer.alloc(0), url);
      bodies.push({
        path,
        data,
        cookie: (await request.headerValue("cookie")) ?? "",
        transport: request.resourceType(),
      });
      if (path === "flags/") {
        expect(url.searchParams.get("v")).toBe("4");
        return route.fulfill({ json: { flags: {}, featureFlags: {} } });
      }
      return route.fulfill({ json: {} });
    }
    unexpected.push(path);
    return route.fulfill({ status: 404 });
  };
  await page.route("**/ingest/**", handler);
  return { requests, bodies, unexpected };
}

export async function installRecorder(
  page: Page,
  projectMask = false,
  minimumDurationMilliseconds = 0,
) {
  await page.addInitScript(
    ({ key, projectMask, minimumDurationMilliseconds }) => {
      Object.assign(window, {
        _POSTHOG_REMOTE_CONFIG: {
          [key]: {
            config: {
              sessionRecording: {
                endpoint: "/s/",
                ...(projectMask ? { masking: { maskTextSelector: "*", maskAllInputs: true } } : {}),
                sampleRate: "1",
                minimumDurationMilliseconds,
                networkPayloadCapture: { capturePerformance: { network_timing: true } },
              },
              supportedCompression: ["gzip-js"],
              heatmaps: true,
              elementsChainAsString: true,
              autocapture_opt_out: false,
              capturePerformance: { web_vitals: true },
            },
          },
        },
      });
    },
    { key: token, projectMask, minimumDurationMilliseconds },
  );
}
export const sdkPath = join(sdk, "dist/module.mjs");
