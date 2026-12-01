import { Controller, Get, Req, Res } from "@nestjs/common";
import { AllowAnonymous } from "@thallesp/nestjs-better-auth";
import type { Request, Response } from "express";

import {
  oauthAuthorizationServerMetadata,
  oauthOpenIdConfigurationMetadata,
} from "@repo/auth/server";

const ISSUER_PATH = "api/v1/auth";

/**
 * Better Auth is mounted under a base path, so its issuer has a path and RFC 8414 puts the
 * metadata at the origin's root with that path appended, outside what Better Auth serves.
 */
@AllowAnonymous()
@Controller(".well-known")
export class OAuthMetadataController {
  @Get(`oauth-authorization-server/${ISSUER_PATH}`)
  authorizationServerMetadata(@Req() request: Request, @Res() response: Response) {
    return this.send(oauthAuthorizationServerMetadata, request, response);
  }

  @Get(`openid-configuration/${ISSUER_PATH}`)
  openIdConfigurationMetadata(@Req() request: Request, @Res() response: Response) {
    return this.send(oauthOpenIdConfigurationMetadata, request, response);
  }

  private async send(
    handler: (request: globalThis.Request) => Promise<globalThis.Response>,
    request: Request,
    response: Response,
  ): Promise<void> {
    const url = `${request.protocol}://${request.get("host") ?? "localhost"}${request.originalUrl}`;
    const result = await handler(new globalThis.Request(url, { method: "GET" }));
    result.headers.forEach((value, name) => response.setHeader(name, value));
    response.status(result.status).send(await result.text());
  }
}
