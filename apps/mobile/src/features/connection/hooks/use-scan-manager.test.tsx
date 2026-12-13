// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import React from "react";
import { expect, it, vi } from "vitest";
import { connectionKeys } from "~/features/connection/services/connection-keys";

import { useScanner } from "./use-scan-manager.ts";

const executeCommand = vi.hoisted(() => vi.fn());
vi.mock("./use-scanner-command-executor", () => ({
  useScannerCommandExecutor: () => ({ executeCommand }),
}));

it("updates the primary device battery only for numeric readings", async () => {
  const client = new QueryClient();
  client.setQueryData(connectionKeys.connectedDevices, [{ id: "usb-a" }]);
  const { result } = renderHook(useScanner, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });

  for (const reply of [{ device_battery: 87 }, {}, { device_battery: "unknown" }, null]) {
    executeCommand.mockResolvedValueOnce(reply);
    await act(async () => {
      await result.current.executeScan({ code: [] });
    });
    expect(client.getQueryData(connectionKeys.battery("usb-a"))).toBe(87);
  }
  client.clear();
});
