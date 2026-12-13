import { describe, expect, it, vi } from "vitest";

import { contentSecurityPolicy } from "./content-security-policy.ts";
import { boundedRequest } from "./request-body.server.ts";

describe("browser policy", () => {
  it("allows nonce scripts, same-origin camera streams and no framed documents", () => {
    const policy = contentSecurityPolicy("random-request-nonce");
    expect(policy).toContain("script-src 'self' 'nonce-random-request-nonce'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("media-src 'self' blob:");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
  });
});

describe("request body limits", () => {
  it("preserves ordinary OAuth and CSV RPC bodies", async () => {
    for (const [path, body] of [
      ["/api/auth/sign-in/social", '{"provider":"github"}'],
      ["/_serverFn/import", JSON.stringify({ text: "a".repeat(100000) })],
    ]) {
      const request = new Request(`https://equipment.example${path}`, {
        method: "POST",
        body,
      });
      const bounded = await boundedRequest(request);
      expect(bounded).toBeInstanceOf(Request);
      if (bounded instanceof Request) expect(await bounded.text()).toBe(body);
    }
  });

  it("rejects auth overflow without trusting Content-Length", async () => {
    const result = await boundedRequest(
      new Request("https://equipment.example/api/auth/test", {
        method: "POST",
        body: "a".repeat(65537),
      }),
    );
    expect(result).toBeInstanceOf(Response);
    if (result instanceof Response) expect(result.status).toBe(413);
  });

  it("times out a stalled request body and closes the connection", async () => {
    vi.useFakeTimers();
    try {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      });
      const init = { method: "POST", body, duplex: "half" };
      const pending = boundedRequest(new Request("https://equipment.example/_serverFn/test", init));
      await vi.advanceTimersByTimeAsync(10001);
      const result = await pending;
      expect(result).toBeInstanceOf(Response);
      if (result instanceof Response) {
        expect(result.status).toBe(408);
        expect(result.headers.get("connection")).toBe("close");
      }
      expect(cancelled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects RPC overflow while permitting the existing two-million-character CSV contract", async () => {
    const large = await boundedRequest(
      new Request("https://equipment.example/_serverFn/test", {
        method: "POST",
        body: "a".repeat(16 * 1024 * 1024 + 1),
      }),
    );
    expect(large).toBeInstanceOf(Response);
    if (large instanceof Response) expect(large.status).toBe(413);
    const valid = await boundedRequest(
      new Request("https://equipment.example/_serverFn/test", {
        method: "POST",
        body: JSON.stringify({ text: "測".repeat(2000000) }),
      }),
    );
    expect(valid).toBeInstanceOf(Request);
  });
});
