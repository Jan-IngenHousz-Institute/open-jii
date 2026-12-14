import { join } from "path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: process.env.NEXT_PUBLIC_ENABLE_DEVTOOLS === "true",
  transpilePackages: ["@repo/api", "@repo/auth", "@repo/iot", "@repo/ui", "@repo/analytics"],

  output: "standalone",
  outputFileTracingRoot: join(import.meta.dirname, "../../"),
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.ctfassets.net",
      },
      {
        protocol: "https",
        hostname: "images.pexels.com",
      },
      {
        protocol: "https",
        hostname: "upload.wikimedia.org",
      },
    ],
  },

  async rewrites() {
    // A missed Playwright interception must not forward the browser's request to PostHog.
    const sink = process.env.OPENJII_ANALYTICS_E2E === "1" ? "http://127.0.0.1:1" : undefined;
    return [
      {
        source: "/ingest/static/:path*",
        destination: (sink ?? "https://eu-assets.i.posthog.com") + "/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: (sink ?? "https://eu.i.posthog.com") + "/:path*",
      },
    ];
  },
  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,

  // Externalize posthog-node for server-side only
  serverExternalPackages: ["posthog-node"],

  // For PostHog error tracking; the deploy uploads them and removes them before publishing assets.
  productionBrowserSourceMaps: true,

  experimental: {
    // The deploy build prerenders the public pages from Contentful. Three attempts with backoff ride
    // out a rate-limited burst or a stray 5xx; an outage still fails the build.
    staticGenerationRetryCount: 3,
    // A page visited in the last 30 s is shown again without a server round trip, matching how
    // long the query cache treats its data as fresh.
    staleTimes: { dynamic: 30 },
  },
};

export default nextConfig;
