import { readdir, readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";

// Run after build, against a separately started Node server:
// BUILT_SERVER_ORIGIN=http://127.0.0.1:3115 pnpm run test server/response-headers.built.test.ts
describe.skipIf(!process.env.BUILT_SERVER_ORIGIN)("built response headers", () => {
  const indexingAllowed = process.env.ALLOW_SEARCH_INDEXING === "true";
  let buildFile: string;
  let sessionId: string;
  beforeAll(async () => {
    const files = await readdir(".output/public/_build");
    buildFile = files.find((file) => file.endsWith(".js")) ?? "";
    for (const file of await readdir(".output/server/_ssr")) {
      if (!file.startsWith("auth.functions-")) continue;
      const source = await readFile(`.output/server/_ssr/${file}`, "utf8");
      sessionId =
        source.match(/var getSession = [^\n]*createSsrRpc\("([a-f0-9]+)"/)?.[1] ?? sessionId;
    }
    expect(buildFile).toBeTruthy();
    expect(sessionId).toBeTruthy();
  });

  it.each([
    ["ambyte", "Ambyte"],
    ["ambit", "Ambit"],
    ["minipar", "miniPAR"],
    ["multispeq", "MultispeQ"],
  ])("renders %s content and its deployment link without signing in", async (slug, name) => {
    const response = await fetch(new URL(`/equipment/${slug}`, process.env.BUILT_SERVER_ORIGIN));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toMatch(new RegExp(`<h1[^>]*>${name}</h1>`));
    expect(html).toContain(`href="/proposals/new?instrument=${slug}"`);
    expect(html).toContain("https://docs.openjii.org/guide/devices-protocols/");
  });

  it("keeps request nonces on every streamed script and changes them per response", async () => {
    const url = new URL("/login?redirect=%2F&error=", process.env.BUILT_SERVER_ORIGIN);
    const responses = await Promise.all([fetch(url), fetch(url)]);
    const policies = responses.map((response) => response.headers.get("content-security-policy"));
    expect(policies[0]).not.toBe(policies[1]);
    for (const [index, response] of responses.entries()) {
      const nonce = policies[index]?.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      const html = await response.text();
      expect(html.includes('name="robots" content="noindex, nofollow"')).toBe(!indexingAllowed);
      const scripts = [...html.matchAll(/<script([^>]*)>/g)];
      expect(scripts.length).toBeGreaterThan(2);
      for (const script of scripts) expect(script[1]).toContain(`nonce="${nonce}"`);
      expect(policies[index]).toContain("frame-ancestors 'none'");
    }
  });

  it.each(["social", "oauth2"])("bounds sign-in bodies before routing %s", async (path) => {
    const url = new URL(`/api/auth/sign-in/${path}`, process.env.BUILT_SERVER_ORIGIN);
    const ordinary = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: url.origin },
      body: JSON.stringify(
        path === "social"
          ? { provider: "unknown-fixture-provider" }
          : { providerId: "unknown-fixture-provider" },
      ),
    });
    // Only the registered route parses JSON and returns a provider error.
    expect(ordinary.status).toBe(404);
    if (path === "social")
      expect(await ordinary.json()).toMatchObject({ code: "PROVIDER_NOT_FOUND" });
    else expect(await ordinary.text()).toBe("");
    const oversized = await fetch(url, {
      method: "POST",
      body: "x".repeat(65537),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("connection")).toBe("close");
    expect(oversized.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["page", "/", 200],
    ["equipment", "/equipment", 200],
    ["Ambyte", "/equipment/ambyte", 200],
    ["Ambit", "/equipment/ambit", 200],
    ["miniPAR", "/equipment/minipar", 200],
    ["MultispeQ", "/equipment/multispeq", 200],
    ["unknown equipment", "/equipment/unknown", 404],
    ["missing page", "/missing-idx1-page", 404],
    ["robots", "/robots.txt", 200],
    ["HTML", "/login?redirect=%2F&error=", 200],
    ["QR redirect", "/assets/AMB-0001", 307],
    ["register redirect", "/assets", 307],
    ["server function", "session", 200],
    ["auth API", "/api/auth/get-session", 200],
    ["hashed file", "build", 200],
    ["missing build file", "/_build/missing-12345678.js", 404],
  ])("protects %s", async (_label, target, status) => {
    const path =
      target === "session"
        ? `/_serverFn/${sessionId}`
        : target === "build"
          ? `/_build/${buildFile}`
          : target;
    const response = await fetch(new URL(path, process.env.BUILT_SERVER_ORIGIN), {
      redirect: "manual",
      headers: {
        "Sec-Fetch-Site": "same-origin",
        "x-tsr-serverfn": "true",
      },
    });
    expect(response.status).toBe(status);
    expect(response.headers.get("x-robots-tag")).toBe(
      indexingAllowed ? null : "noindex, nofollow, noarchive, nosnippet, noimageindex",
    );
    if (target === "/robots.txt") {
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(await response.text()).toBe(
        `User-agent: *\n${indexingAllowed ? "Allow" : "Disallow"}: /\n`,
      );
    }
    expect(response.headers.get("cache-control")).toBe(
      target === "build" ? "public, max-age=31536000, immutable" : "no-store",
    );
    for (const header of [
      "strict-transport-security",
      "x-content-type-options",
      "referrer-policy",
      "permissions-policy",
      "x-frame-options",
    ])
      expect(response.headers.has(header), header).toBe(true);
    if (target === "/assets/AMB-0001")
      expect(
        new URL(
          response.headers.get("location") ?? "",
          process.env.BUILT_SERVER_ORIGIN,
        ).searchParams.get("redirect"),
      ).toBe("/assets/AMB-0001");
    if (!response.bodyUsed) await response.body?.cancel();
  });
});
