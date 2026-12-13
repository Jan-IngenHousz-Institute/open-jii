import { afterEach, expect, it, vi } from "vitest";

import { continueWithOpenjii } from "./openjii-signin.ts";

afterEach(() => vi.unstubAllGlobals());
it("uses a same-origin POST and forwards the return nonce before navigating", async () => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { assign } });
  const fetch = vi.fn().mockResolvedValue(Response.json({ url: "/requests" }));
  vi.stubGlobal("fetch", fetch);
  await continueWithOpenjii("/requests", true, "return-nonce");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    redirect: "/requests",
    returning: true,
    state: "return-nonce",
  });
  expect(fetch.mock.calls[0][1]).toMatchObject({
    method: "POST",
    credentials: "same-origin",
  });
  expect(assign).toHaveBeenCalledWith("/requests");
});
it("shows a stable explanation for an HTML gateway error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("<html>private gateway data</html>", { status: 502 })),
  );
  await expect(continueWithOpenjii("/")).rejects.toThrow(
    "openJII sign-in could not be completed. Please try again.",
  );
});
