import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { OrcidConfigService } from "./config.service";

const ID = "APP-TESTCLIENT";
const SECRET = "test-client-secret-value";

function configWith(orcid: Record<string, string | undefined>): OrcidConfigService {
  return new OrcidConfigService(new ConfigService({ orcid }));
}

describe("OrcidConfigService", () => {
  it("holds the client when both halves are set", () => {
    const config = configWith({ clientId: ` ${ID} `, clientSecret: SECRET });

    expect(config.client).toEqual({ clientId: ID, clientSecret: SECRET });
  });

  it.each([
    ["neither is set", { clientId: undefined, clientSecret: undefined }],
    ["both are blank", { clientId: " ", clientSecret: "" }],
  ])("has no client, and reads anonymously, when %s", (_, orcid) => {
    expect(configWith(orcid).client).toBeNull();
  });

  it.each([
    ["the id without its secret", { clientId: ID }],
    ["the secret without its id", { clientSecret: SECRET }],
    ["the id with a blank secret", { clientId: ID, clientSecret: "  " }],
  ])("refuses %s, without naming the value", (_, orcid) => {
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const build = () => configWith(orcid);

    expect(build).toThrow(/ORCID configuration validation failed/);
    expect(build).toThrow(/AUTH_ORCID_ID and AUTH_ORCID_SECRET are set together or not at all/);
    expect(build).not.toThrow(new RegExp(`${ID}|${SECRET}`));
  });

  it.each([
    ["sandbox", "sandbox"],
    ["production", "production"],
    [undefined, "production"],
  ])("reads the environment %s as %s", (environment, expected) => {
    expect(configWith({ environment }).environment).toBe(expected);
  });
});
