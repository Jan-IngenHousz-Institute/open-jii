import { createLocation } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useExperimentSiteZones } from "./useExperimentSiteZones";

const EXPERIMENT_ID = "55555555-5555-4555-8555-555555555555";

describe("useExperimentSiteZones", () => {
  it("reads nothing while no experiment is picked", () => {
    const locations = server.mount(contract.experiments.getExperimentLocations, { body: [] });

    const { result } = renderHook(() => useExperimentSiteZones(""));

    expect(result.current).toEqual({ kind: "noExperiment" });
    expect(locations.called).toBe(false);
  });

  it("names the zone each site's coordinates are in", async () => {
    const chamwe = createLocation({ name: "Chamwe", latitude: -15.4, longitude: 28.3 });
    const wageningen = createLocation({ name: "Wageningen", latitude: 51.97, longitude: 5.66 });
    server.mount(contract.experiments.getExperimentLocations, { body: [chamwe, wageningen] });

    const { result } = renderHook(() => useExperimentSiteZones(EXPERIMENT_ID));

    expect(result.current).toEqual({ kind: "reading" });
    await waitFor(() => {
      expect(result.current).toEqual({
        kind: "read",
        sites: [
          { id: chamwe.id, name: "Chamwe", timezone: "Africa/Lusaka" },
          { id: wageningen.id, name: "Wageningen", timezone: "Europe/Amsterdam" },
        ],
      });
    });
  });

  it("tells an experiment without a site from sites that could not be read", async () => {
    server.mount(contract.experiments.getExperimentLocations, { body: [] });
    const empty = renderHook(() => useExperimentSiteZones(EXPERIMENT_ID));

    await waitFor(() => {
      expect(empty.result.current).toEqual({ kind: "read", sites: [] });
    });

    server.mount(contract.experiments.getExperimentLocations, { status: 500 });
    const failed = renderHook(() => useExperimentSiteZones(EXPERIMENT_ID));

    await waitFor(() => {
      expect(failed.result.current).toEqual({ kind: "unread" });
    });
  });
});
