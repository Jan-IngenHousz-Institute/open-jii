import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { createOrganizationProfile } from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { getOpenAPIMeta } from "@orpc/openapi";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";
import { useSession } from "@repo/auth/client";

import { useLinkOrganizationRor } from "./useLinkOrganizationRor/useLinkOrganizationRor";
import { useOrganization } from "./useOrganization/useOrganization";
import { useUnlinkOrganizationRor } from "./useUnlinkOrganizationRor/useUnlinkOrganizationRor";

const UNLINKED = createOrganizationProfile({ id: "org-1", role: "owner", rorId: null });
const LINKED = { ...UNLINKED, rorId: "04qw24q55", location: "Wageningen, The Netherlands" };

/**
 * Serves the profile as the server holds it when each read arrives, and holds the second
 * read back until released, so it answers the state from before the write.
 */
function mountProfileReads(initial: OrganizationProfile) {
  let current = initial;
  let reads = 0;
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const path = (getOpenAPIMeta(contract.organizations.getOrganization)?.path ?? "").replace(
    /\{(\w+)\}/g,
    ":$1",
  );
  server.use(
    http.get(`${API_URL}${path}`, async () => {
      reads += 1;
      const answer = current;
      if (reads === 2) await held;
      return HttpResponse.json(answer);
    }),
  );
  return {
    write: (profile: OrganizationProfile) => {
      current = profile;
      return profile;
    },
    reads: () => reads,
    release,
  };
}

describe("storeRorWrite", () => {
  afterEach(() => {
    vi.mocked(useSession).mockReturnValue({ data: null, isPending: false } as ReturnType<
      typeof useSession
    >);
  });

  it.each([
    ["a link", UNLINKED, LINKED],
    ["an unlink", LINKED, UNLINKED],
  ])("keeps %s when an older profile read lands after it", async (operation, before, after) => {
    vi.mocked(useSession).mockReturnValue({
      data: { user: { id: "user-1" } },
      isPending: false,
    } as ReturnType<typeof useSession>);
    const profileReads = mountProfileReads(before);
    server.mount(contract.organizations.linkOrganizationRor, {
      body: () => profileReads.write(LINKED),
    });
    server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: () => profileReads.write(UNLINKED),
    });
    const queryClient = createTestQueryClient();
    const detailKey = withPrincipal(
      orpc.organizations.getOrganization.queryKey({ input: { id: "org-1" } }),
      "user-1",
    );
    const { result } = renderHook(
      () => ({
        profile: useOrganization("org-1"),
        link: useLinkOrganizationRor(),
        unlink: useUnlinkOrganizationRor(),
      }),
      { queryClient },
    );
    await waitFor(() => expect(result.current.profile.data?.rorId).toBe(before.rorId));

    // Started by hand rather than by staleness, so the read is in flight whatever the
    // client's freshness window; the handler has it once the count reaches two.
    void result.current.profile.refetch();
    await waitFor(() => expect(profileReads.reads()).toBe(2));

    if (operation === "a link") {
      await result.current.link.mutateAsync({
        id: "org-1",
        rorId: "04qw24q55",
        fill: [],
        shown: { type: null, location: null, website: null },
      });
    } else {
      await result.current.unlink.mutateAsync({ id: "org-1" });
    }
    expect(queryClient.getQueryData<OrganizationProfile>(detailKey)?.rorId).toBe(after.rorId);

    profileReads.release();
    await waitFor(() => expect(queryClient.isFetching({ queryKey: detailKey })).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(queryClient.getQueryData<OrganizationProfile>(detailKey)?.rorId).toBe(after.rorId);
    expect(result.current.profile.data?.rorId).toBe(after.rorId);
  });
});

describe("storeRorWrite, what it re-reads", () => {
  it.each(["a link", "an unlink"])(
    "invalidates the directory and the global search after %s",
    async (operation) => {
      server.mount(contract.organizations.linkOrganizationRor, { body: LINKED });
      server.mount(contract.organizations.unlinkOrganizationRor, { status: 200, body: UNLINKED });
      const queryClient = createTestQueryClient();
      const directory = orpc.organizations.listOrganizations.key();
      const palette = orpc.search.globalSearch.key();
      queryClient.setQueryData(directory, { seeded: true });
      queryClient.setQueryData(palette, { seeded: true });
      const { result } = renderHook(
        () => ({ link: useLinkOrganizationRor(), unlink: useUnlinkOrganizationRor() }),
        { queryClient },
      );

      if (operation === "a link") {
        await result.current.link.mutateAsync({
          id: "org-1",
          rorId: "04qw24q55",
          fill: [],
          shown: { type: null, location: null, website: null },
        });
      } else {
        await result.current.unlink.mutateAsync({ id: "org-1" });
      }

      expect(queryClient.getQueryState(directory)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(palette)?.isInvalidated).toBe(true);
    },
  );
});
