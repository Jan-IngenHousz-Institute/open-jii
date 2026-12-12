import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { useIotDevices } from "./useIotDevices";

describe("useIotDevices", () => {
  it("fetches the owner's devices", async () => {
    server.mount("device", {
      body: [createIotDevice(), createIotDevice()],
    });

    const { result } = renderHook(() => useIotDevices());

    await waitFor(() => {
      expect(result.current.data).toHaveLength(2);
    });
  });

  it("surfaces an error response", async () => {
    server.mount("device", { status: 401 });

    const { result } = renderHook(() => useIotDevices());

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
