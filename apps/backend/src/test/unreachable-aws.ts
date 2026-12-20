import type { AwsAdapter } from "../common/modules/aws/aws.adapter";
import type { AwsPort } from "../iot/core/ports/aws.port";

const AWS_CALLS = [
  "getIotCredentials",
  "getIotUploadUrl",
  "createThing",
  "deleteThing",
  "createDeviceCertificate",
  "attachThingPrincipal",
  "detachThingPrincipal",
  "listThingPrincipals",
  "attachDevicePolicies",
  "setCertificateStatus",
  "getIotDataEndpoint",
  "getCognitoIdentityId",
  "searchThingsConnectivity",
  "invokeLambda",
] as const satisfies readonly (keyof AwsPort)[];

/** Fails every call the IoT port makes, as with no cloud reachable. Returns the spies, so a spec can assert none ran. */
export function makeAwsUnreachable(awsAdapter: AwsAdapter) {
  return AWS_CALLS.map((call) =>
    vi.spyOn(awsAdapter, call).mockRejectedValue(new Error("AWS unreachable")),
  );
}
