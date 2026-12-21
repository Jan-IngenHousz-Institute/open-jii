import { createDeviceGroupDetail, createDeviceGroupMember } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { useParams } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import DeviceGroupBenchPage, { generateMetadata } from "../page";

vi.mock("@/lib/platform-metadata", () => ({
  buildDeviceGroupMetadata: vi.fn(({ groupId, section }: { groupId: string; section: string }) => ({
    title: `${section}:${groupId}`,
  })),
}));

const GROUP_ID = "11111111-1111-4111-8111-111111111111";

describe("generateMetadata", () => {
  it("titles the route by its bench section", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en-US", groupId: GROUP_ID }),
    });

    expect(metadata.title).toBe(`bench:${GROUP_ID}`);
  });
});

describe("DeviceGroupBenchPage", () => {
  it("lists the group's members, none of them on this computer yet", async () => {
    vi.mocked(useParams).mockReturnValue({ groupId: GROUP_ID });
    server.mount(contract.iot.getIotDeviceGroup, {
      body: createDeviceGroupDetail({ id: GROUP_ID }),
    });
    server.mount(contract.iot.listIotDeviceGroupMembers, {
      body: [createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })],
    });

    render(<DeviceGroupBenchPage />);

    expect(await screen.findByText("iot.groups.bench.title")).toBeInTheDocument();
    expect(screen.getByText("PAR 1")).toBeInTheDocument();
    expect(screen.getByText("iot.groups.bench.notOnComputer")).toBeInTheDocument();
  });
});
