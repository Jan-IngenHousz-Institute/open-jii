import { Controller, Get, Header, Res } from "@nestjs/common";
import { AllowAnonymous } from "@thallesp/nestjs-better-auth";
import type { Response } from "express";

import { localAppMetadata, mcpIssuer } from "@repo/auth/mcp";
import {
  oauthAuthorizationServerMetadata,
  oauthOpenIdConfigurationMetadata,
} from "@repo/auth/server";

const issuerPath = new URL(mcpIssuer).pathname;

// RFC 8414 inserts the well-known suffix before the issuer path.
@AllowAnonymous()
@Controller(".well-known")
export class OAuthMetadataController {
  @Get(`oauth-authorization-server${issuerPath}`)
  authorizationServerMetadata(@Res() response: Response) {
    return this.send(oauthAuthorizationServerMetadata, "oauth-authorization-server", response);
  }

  @Get(`openid-configuration${issuerPath}`)
  openIdConfigurationMetadata(@Res() response: Response) {
    return this.send(oauthOpenIdConfigurationMetadata, "openid-configuration", response);
  }

  @Get("oauth-local-app.json")
  @Header("Cache-Control", "public, max-age=3600")
  localAppMetadata() {
    return localAppMetadata;
  }

  private async send(
    handler: (request: globalThis.Request) => Promise<globalThis.Response>,
    document: string,
    response: Response,
  ): Promise<void> {
    const url = new URL(`/.well-known/${document}${issuerPath}`, mcpIssuer);
    const result = await handler(new globalThis.Request(url));
    result.headers.forEach((value, name) => response.setHeader(name, value));
    response.status(result.status).send(await result.text());
  }
}
