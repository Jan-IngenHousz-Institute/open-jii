import type { APIRequestContext } from "@playwright/test";

import {
  zIotDeviceGroup,
  zIotDeviceGroupMemberList,
} from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { zIotDevice } from "@repo/api/domains/iot/iot.schema";
import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

/** Registers devices and puts them in a group through the API, as a user would. */
export class DeviceGroupApi {
  constructor(private readonly request: APIRequestContext) {}

  async register(body: RegisterIotDeviceBody): Promise<string> {
    return zIotDevice.parse(await this.post(`${apiUrl}/api/v1/devices`, body)).id;
  }

  /** A group holding the devices, in the seed user's personal organization. */
  async createGroup(name: string, deviceIds: string[]): Promise<string> {
    const group = zIotDeviceGroup.parse(
      await this.post(`${apiUrl}/api/v1/device-groups`, { name }),
    );
    await this.post(`${apiUrl}/api/v1/device-groups/${group.id}/devices`, { deviceIds });

    return group.id;
  }

  async members(groupId: string): Promise<IotDeviceGroupMember[]> {
    const response = await this.request.get(`${apiUrl}/api/v1/device-groups/${groupId}/devices`);
    if (!response.ok())
      throw new Error(`Listing the group's members answered ${response.status()}`);

    return zIotDeviceGroupMemberList.parse(await response.json());
  }

  private async post(url: string, data: unknown): Promise<unknown> {
    const response = await this.request.post(url, { data });
    if (!response.ok()) {
      throw new Error(`POST ${url} answered ${response.status()}: ${await response.text()}`);
    }

    return response.json();
  }
}
