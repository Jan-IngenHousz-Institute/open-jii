import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
