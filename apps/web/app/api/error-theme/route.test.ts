import { isPublicSiteLaunched } from "@/components/cms/public-home/load-public-home";
import { describe, expect, it, vi } from "vitest";

import { GET } from "./route";

vi.mock("@/components/cms/public-home/load-public-home", () => ({ isPublicSiteLaunched: vi.fn() }));

describe("error theme", () => {
  it("returns only the launch decision for the page locale and never caches it", async () => {
    vi.mocked(isPublicSiteLaunched).mockResolvedValueOnce(true);
    const response = await GET(new Request("http://localhost/api/error-theme?locale=de-DE"));
    expect(isPublicSiteLaunched).toHaveBeenCalledWith("de-DE");
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.json()).resolves.toBe(true);
  });
  it("keeps the previous theme if even the launch check throws", async () => {
    vi.mocked(isPublicSiteLaunched).mockRejectedValueOnce(new Error("offline"));
    const response = await GET(new Request("http://localhost/api/error-theme?locale=unknown"));
    expect(isPublicSiteLaunched).toHaveBeenCalledWith("en-US");
    await expect(response.json()).resolves.toBe(false);
  });
});
