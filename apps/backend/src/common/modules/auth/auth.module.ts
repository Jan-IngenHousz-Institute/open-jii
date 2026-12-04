import { AuthModule } from "@thallesp/nestjs-better-auth";

import { auth } from "@repo/auth/server";

import { setAuthClientNetworkKey } from "../../middleware/auth-client-network.middleware";

export const backendAuthModule = AuthModule.forRoot({
  auth,
  // AppModule registers the global guard and its session check.
  disableGlobalAuthGuard: true,
  middleware: setAuthClientNetworkKey,
});
