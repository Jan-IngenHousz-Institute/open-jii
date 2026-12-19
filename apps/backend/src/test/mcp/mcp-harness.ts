import { ConfigService } from "@nestjs/config";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";

import { startPostHogFlagReceiver } from "../posthog-flag-receiver";
import { TestHarness } from "../test-harness";

export const protocolEras = ["modern", "legacy"] as const;
export function useMcpHarness(): {
  app: TestHarness;
  tokenFor: (sub: string, extra?: Record<string, unknown>) => Promise<string>;
  written: string[];
  calibrationEnabledEmail: string;
  readonly auth: typeof AuthServer.auth;
  readonly webBaseUrl: string;
} {
  const app = TestHarness.App;

  const written: string[] = [];

  let auth: typeof AuthServer.auth;
  let webBaseUrl: string;
  let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

  const calibrationEnabledEmail = "calibrations-enabled@example.com";

  beforeAll(async () => {
    ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
    postHog = await startPostHogFlagReceiver(({ distinct_id }) => ({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
      [FEATURE_FLAGS.PROTOCOL_DELETION]: distinct_id.startsWith("delete-on-"),
      [FEATURE_FLAGS.MACRO_DELETION]: distinct_id.startsWith("delete-on-"),
      [FEATURE_FLAGS.WORKBOOK_DELETION]: distinct_id.startsWith("delete-on-"),
      [FEATURE_FLAGS.EXPERIMENT_DELETION]: distinct_id.startsWith("delete-on-"),
      [FEATURE_FLAGS.CALIBRATION]:
        distinct_id === calibrationEnabledEmail ||
        /^calibrations-enabled-[a-f0-9-]+@example\.com$/.test(distinct_id),
      [FEATURE_FLAGS.STORE_EXPERIMENT_READS]: true,
    }));
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("POSTHOG_HOST", postHog.origin);
    await app.setup({
      useProductionBodyParser: true,
      logTo: { write: (line) => written.push(line) },
    });
    webBaseUrl = app.module.get(ConfigService).getOrThrow<string>("email.baseUrl");
  });

  beforeEach(async () => {
    await app.beforeEach();
    app.sessionLookup.mockClear();
    written.length = 0;
  });

  afterAll(async () => {
    await app.teardown();
    vi.unstubAllEnvs();
    await postHog.close();
  });

  async function tokenFor(sub: string, extra: Record<string, unknown> = {}) {
    const { token } = await auth.api.signJWT({
      body: {
        payload: {
          sub,
          iss: mcpIssuer,
          aud: mcpResource,
          exp: Math.floor(Date.now() / 1000) + 60,
          azp: "mcp-spec-client",
          scope: MCP_SCOPES.read,
          ...extra,
        },
      },
    });
    return token;
  }

  return {
    app,
    tokenFor,
    written,
    calibrationEnabledEmail,
    get auth() {
      return auth;
    },
    get webBaseUrl() {
      return webBaseUrl;
    },
  };
}

export function expectToolRefusal(
  result: { isError?: boolean; content?: unknown; structuredContent?: unknown },
  message: string,
  tool?: string,
) {
  expect(result.isError, tool).toBe(true);
  expect(result.content, tool).toEqual([{ type: "text", text: message }]);
  expect(result.structuredContent, tool).toBeUndefined();
}
