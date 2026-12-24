import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { excludedFromBasicReads, nonDelegable } from "../../../shared/disclosure.ts";
import {
  zAddIotDeviceGroupMembersBody,
  zCreateIotDeviceGroupBody,
  zIotDeviceGroup,
  zIotDeviceGroupCredentialsBody,
  zIotDeviceGroupCredentialsResult,
  zIotDeviceGroupDetail,
  zIotDeviceGroupLatestActionList,
  zIotDeviceGroupList,
  zIotDeviceGroupMemberList,
  zIotDeviceGroupOnboardResult,
  zIotDeviceGroupMonitoring,
  zIotDeviceGroupMonitoringQuery,
  zIotDeviceGroupPathParam,
  zIotDeviceGroupRevokeResult,
  zOnboardIotDeviceGroupBody,
  zRemoveIotDeviceGroupMemberParams,
  zUpdateIotDeviceGroupBody,
} from "./iot-device-group.schema.ts";

export const iotDeviceGroupContract = {
  listIotDeviceGroups: basicRead(
    "List device groups you can see, with their IDs and member counts.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/device-groups", successStatus: 200 }))
    .output(zIotDeviceGroupList),
  createIotDeviceGroup: oc
    .meta(openapi({ method: "POST", path: "/api/v1/device-groups", successStatus: 201 }))
    .input(zCreateIotDeviceGroupBody)
    .output(zIotDeviceGroup),
  getIotDeviceGroup: basicRead(
    "Read a device group by groupId to check visibility, member count and your available actions.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/device-groups/{groupId}", successStatus: 200 }))
    .input(zIotDeviceGroupPathParam)
    .output(zIotDeviceGroupDetail),
  updateIotDeviceGroup: oc
    .meta(openapi({ method: "PATCH", path: "/api/v1/device-groups/{groupId}", successStatus: 200 }))
    .input(zIotDeviceGroupPathParam.merge(zUpdateIotDeviceGroupBody))
    .output(zIotDeviceGroup),
  deleteIotDeviceGroup: oc
    .meta(
      openapi({ method: "DELETE", path: "/api/v1/device-groups/{groupId}", successStatus: 204 }),
    )
    .input(zIotDeviceGroupPathParam)
    .output(z.void()),
  onboardIotDeviceGroup: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-groups/{groupId}/onboard",
        successStatus: 200,
      }),
    )
    .input(zOnboardIotDeviceGroupBody)
    .output(zIotDeviceGroupOnboardResult),
  issueIotDeviceGroupCredentials: nonDelegable
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-groups/{groupId}/credentials",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupCredentialsBody)
    .output(zIotDeviceGroupCredentialsResult),
  rotateIotDeviceGroupCredentials: nonDelegable
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-groups/{groupId}/credentials/rotate",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupCredentialsBody)
    .output(zIotDeviceGroupCredentialsResult),
  // POST, not DELETE: the selection travels in the body, and DELETE bodies
  // are dropped by enough intermediaries to be untrustworthy.
  revokeIotDeviceGroupCredentials: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-groups/{groupId}/credentials/revoke",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupCredentialsBody)
    .output(zIotDeviceGroupRevokeResult),
  getIotDeviceGroupMonitoring: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/device-groups/{groupId}/monitoring",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupMonitoringQuery)
    .output(zIotDeviceGroupMonitoring),
  listIotDeviceGroupMembers: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/device-groups/{groupId}/devices",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupPathParam)
    .output(zIotDeviceGroupMemberList),
  listIotDeviceGroupLatestActions: excludedFromBasicReads("device-state")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/device-groups/{groupId}/latest-actions",
        successStatus: 200,
      }),
    )
    .input(zIotDeviceGroupPathParam)
    .output(zIotDeviceGroupLatestActionList),
  addIotDeviceGroupMembers: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/device-groups/{groupId}/devices",
        successStatus: 200,
      }),
    )
    .input(zAddIotDeviceGroupMembersBody)
    .output(zIotDeviceGroupMemberList),
  removeIotDeviceGroupMember: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/device-groups/{groupId}/devices/{deviceId}",
        successStatus: 204,
      }),
    )
    .input(zRemoveIotDeviceGroupMemberParams)
    .output(z.void()),
};
