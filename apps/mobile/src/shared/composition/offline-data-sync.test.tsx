import AsyncStorage from "@react-native-async-storage/async-storage";
import { dehydrate, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { render, renderHook, waitFor } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

import { OfflineDataSync, useOfflineDataSync } from "./offline-data-sync";

const { stored, prefetchOfflineData, useSession, appStateHandler } = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  prefetchOfflineData: vi.fn(),
  useSession: vi.fn(),
  appStateHandler: { current: undefined as undefined | ((s: string) => void) },
}));

vi.mock("expo-secure-store", () => ({
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
}));
vi.mock("~/shared/composition/prefetch-offline-data", () => ({
  prefetchOfflineData: (...a: unknown[]) => prefetchOfflineData(...a),
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: { getState: () => ({ isExecuting: false }) },
}));
vi.mock("~/features/auth/hooks/use-session", () => ({ useSession: () => useSession() }));
vi.mock("~/shared/ui/hooks/use-app-state", () => ({
  useAppState: (h: (s: string) => void) => {
    appStateHandler.current = h;
  },
}));

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  vi.clearAllMocks();
  stored.clear();
  onlineManager.setOnline(true);
  useSession.mockReturnValue({ user: { id: "user-1" } });
});

describe("useOfflineDataSync", () => {
  it("re-prefetches (throttled) when connectivity returns", () => {
    renderHook(() => useOfflineDataSync(), { wrapper });

    onlineManager.setOnline(false);
    expect(prefetchOfflineData).not.toHaveBeenCalled();

    onlineManager.setOnline(true);
    expect(prefetchOfflineData).toHaveBeenCalledWith(expect.anything(), "user-1", {
      throttle: true,
    });
  });

  it("re-prefetches when the app returns to the foreground while online", () => {
    renderHook(() => useOfflineDataSync(), { wrapper });

    appStateHandler.current?.("active");
    expect(prefetchOfflineData).toHaveBeenCalledWith(expect.anything(), "user-1", {
      throttle: true,
    });
  });

  it("does nothing when signed out", () => {
    useSession.mockReturnValue({ user: undefined });
    renderHook(() => useOfflineDataSync(), { wrapper });

    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    appStateHandler.current?.("active");

    expect(prefetchOfflineData).not.toHaveBeenCalled();
  });
});

describe("switching accounts without a sign-out", () => {
  const LIST = ["experiments", "related"];
  const ROWS = [{ name: "Private trial" }];

  function signInAs(id: string | undefined) {
    useSession.mockReturnValue({ user: id ? { id } : undefined });
  }

  function mount(client: QueryClient) {
    return renderHook(() => useOfflineDataSync(), {
      wrapper: ({ children }: { children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client }, children),
    });
  }

  it("hides the first account's saved list from the next one", () => {
    const client = new QueryClient();
    const { rerender } = mount(client);
    client.setQueryData(LIST, ROWS);

    signInAs(undefined);
    rerender({});
    signInAs("user-2");
    rerender({});

    expect(client.getQueryData(LIST)).toBeUndefined();
    expect(prefetchOfflineData).toHaveBeenCalledWith(client, "user-2", { restart: true });
  });

  it("keeps the list when the same account signs in again", () => {
    const client = new QueryClient();
    const { rerender } = mount(client);
    client.setQueryData(LIST, ROWS);

    signInAs(undefined);
    rerender({});
    signInAs("user-1");
    rerender({});

    expect(client.getQueryData(LIST)).toEqual(ROWS);
  });

  it("waits for the saved list to load from disk before clearing it", async () => {
    mount(new QueryClient());
    const onDisk = new QueryClient();
    onDisk.setQueryData(LIST, ROWS);
    const client = new QueryClient();
    const onSuccess = vi.fn();
    const persister = {
      persistClient: vi.fn(),
      removeClient: vi.fn(),
      restoreClient: () =>
        Promise.resolve({ timestamp: Date.now(), buster: "", clientState: dehydrate(onDisk) }),
    };

    signInAs("user-2");
    renderHook(() => useOfflineDataSync(), {
      wrapper: ({ children }: { children: React.ReactNode }) =>
        React.createElement(
          PersistQueryClientProvider,
          { client, persistOptions: { persister }, onSuccess },
          children,
        ),
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());

    await waitFor(() => expect(client.getQueryData(LIST)).toBeUndefined());
  });

  it("waits for the open measurement to load from disk before clearing it", async () => {
    mount(new QueryClient()).unmount();
    useMeasurementFlowStore.setState({ experimentId: "previous-account-trial" });
    const release = holdNextRead();
    void useMeasurementFlowStore.persist.rehydrate();

    signInAs("user-2");
    mount(new QueryClient());
    release();
    await waitFor(() => expect(useMeasurementFlowStore.persist.hasHydrated()).toBe(true));

    await waitFor(() => expect(useMeasurementFlowStore.getState().experimentId).toBeUndefined());
  });
});

// Returns what was on disk when the read began, as a slow read on a phone does.
function holdNextRead() {
  let release: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const getItem = vi.mocked(AsyncStorage.getItem);
  const read = getItem.getMockImplementation();
  getItem.mockImplementationOnce(async (key: string) => {
    const value = (await read?.(key)) ?? null;
    await held;
    return value;
  });
  return () => release();
}

describe("OfflineDataSync", () => {
  it("mounts the sync hook as a render-free service", () => {
    const { toJSON } = render(React.createElement(OfflineDataSync), { wrapper });

    expect(toJSON()).toBeNull();
    // The mounted hook wired up the foreground trigger.
    appStateHandler.current?.("active");
    expect(prefetchOfflineData).toHaveBeenCalledWith(expect.anything(), "user-1", {
      throttle: true,
    });
  });
});
