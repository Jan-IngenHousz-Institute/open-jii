import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { QueryClient } from "@tanstack/react-query";
import {
  persistQueryClientRestore,
  persistQueryClientSubscribe,
} from "@tanstack/react-query-persist-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownedPersister } from "~/shared/ui/offline-data-owner";

import { claimOfflineData } from "./claim-offline-data";

const { stored, teardownFlow, prefetchOfflineData } = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  teardownFlow: vi.fn(),
  prefetchOfflineData: vi.fn(),
}));

vi.mock("expo-secure-store", () => ({
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
}));
vi.mock("~/features/measurement-flow/services/flow-actions", () => ({ teardownFlow }));
vi.mock("~/shared/composition/prefetch-offline-data", () => ({ prefetchOfflineData }));

const LIST = ["experiments", "related"];
const ROWS = [{ name: "Private trial" }];
const UPDATE_RULE = ["contentful", "force-update", "en-US"];

function clientWithSavedList() {
  const client = new QueryClient();
  client.setQueryData(LIST, ROWS);
  return client;
}

beforeEach(() => {
  stored.clear();
  teardownFlow.mockReset();
  prefetchOfflineData.mockReset();
});

describe("claimOfflineData", () => {
  it("clears the previous account's lists and open measurement for a new account", () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = clientWithSavedList();

    claimOfflineData(client, "other");

    expect(client.getQueryData(LIST)).toBeUndefined();
    expect(teardownFlow).toHaveBeenCalledOnce();
  });

  it("refills the cleared data for the new account", () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = clientWithSavedList();

    claimOfflineData(client, "other");

    expect(prefetchOfflineData).toHaveBeenCalledExactlyOnceWith(client, "other", { restart: true });
  });

  it("keeps content that is the same for every account", () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = clientWithSavedList();
    client.setQueryData(UPDATE_RULE, { minimumVersion: "2.0.0" });

    claimOfflineData(client, "other");

    expect(client.getQueryData(UPDATE_RULE)).toEqual({ minimumVersion: "2.0.0" });
  });

  it("keeps saved data when the same account signs in again", () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = clientWithSavedList();

    claimOfflineData(client, "owner");

    expect(client.getQueryData(LIST)).toEqual(ROWS);
    expect(teardownFlow).not.toHaveBeenCalled();
    expect(prefetchOfflineData).not.toHaveBeenCalled();
  });

  it("keeps data saved by a build that never recorded an account", () => {
    const client = clientWithSavedList();

    claimOfflineData(client, "owner");

    expect(client.getQueryData(LIST)).toEqual(ROWS);
    expect(teardownFlow).not.toHaveBeenCalled();
  });

  it("clears once, so data the new account loads survives a second claim", () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = clientWithSavedList();
    claimOfflineData(client, "other");
    client.setQueryData(LIST, [{ name: "Own trial" }]);

    claimOfflineData(client, "other");

    expect(client.getQueryData(LIST)).toEqual([{ name: "Own trial" }]);
  });
});

describe("claimOfflineData across a restart", () => {
  const KEY = "offline-cache";

  function savedCache() {
    return ownedPersister(createAsyncStoragePersister({ storage: AsyncStorage, key: KEY }));
  }

  function saveAsYouGo(client: QueryClient) {
    persistQueryClientSubscribe({ queryClient: client, persister: savedCache() });
  }

  async function restart() {
    const restored = new QueryClient();
    await persistQueryClientRestore({ queryClient: restored, persister: savedCache() });
    return restored;
  }

  // The persister writes at most once a second.
  async function nextSave() {
    await vi.advanceTimersByTimeAsync(1000);
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    await AsyncStorage.removeItem(KEY);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops the previous account's save when the app stops before the cleared list is written", async () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = new QueryClient();
    saveAsYouGo(client);
    client.setQueryData(LIST, ROWS);
    await nextSave();

    claimOfflineData(client, "other");
    await vi.advanceTimersByTimeAsync(100);

    expect(await AsyncStorage.getItem(KEY)).toContain("Private trial");
    expect((await restart()).getQueryData(LIST)).toBeUndefined();
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it("restores what the new account saved", async () => {
    claimOfflineData(new QueryClient(), "owner");
    const client = new QueryClient();
    saveAsYouGo(client);
    client.setQueryData(LIST, ROWS);
    await nextSave();

    claimOfflineData(client, "other");
    client.setQueryData(LIST, [{ name: "Own trial" }]);
    await nextSave();

    expect((await restart()).getQueryData(LIST)).toEqual([{ name: "Own trial" }]);
  });

  it("restores a save from a build that never recorded an account", async () => {
    const client = new QueryClient();
    saveAsYouGo(client);
    client.setQueryData(LIST, ROWS);
    await nextSave();

    claimOfflineData(client, "owner");

    expect((await restart()).getQueryData(LIST)).toEqual(ROWS);
  });
});
