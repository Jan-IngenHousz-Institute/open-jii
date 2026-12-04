import { AuthModule } from "@thallesp/nestjs-better-auth";

import { auth } from "@repo/auth/server";

import { setAuthClientKey } from "../../middleware/auth-client-address.middleware";

export const backendAuthModule = AuthModule.forRoot({
  auth,
  // AppModule registers the global guard and its session check.
  disableGlobalAuthGuard: true,
  middleware: setAuthClientKey,
});
