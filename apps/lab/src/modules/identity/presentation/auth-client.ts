import { adminClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { forgetLabUser } from "../../analytics/presentation/analytics-client.ts";

export const authClient = createAuthClient({
  plugins: [adminClient()],
  fetchOptions: {
    onSuccess({ response }) {
      // Sign-out can leave the document before React unmounts the authenticated layout.
      if (response.url.endsWith("/sign-out")) forgetLabUser();
    },
  },
});
