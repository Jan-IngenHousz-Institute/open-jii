import { IoTClient } from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";
import { createServer } from "http";
import type { RequestListener, Server } from "http";
import { Socket } from "net";

import { TestHarness } from "../../../../../test/test-harness";
import { ErrorCodes } from "../../../../utils/error-codes";
import { assertFailure } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { AwsIotService } from "./iot.service";

describe("AwsIotService, when AWS IoT stops answering", () => {
  const testApp = TestHarness.App;
  const ATTEMPTS = 3;
  let server: Server;
  let requests: number;
  let answer: RequestListener;
  let service: AwsIotService;

  const calls: [string, () => Promise<Result<unknown>>, ErrorCodes][] = [
    ["a job call", () => service.describeJob("j"), ErrorCodes.AWS_IOT_READ_JOB_FAILED],
    [
      "a certificate call",
      () => service.attachPolicy("jobs-policy", "arn:cert/a"),
      ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED,
    ],
  ];

  beforeAll(async () => {
    // Spec files share a worker, and a mocked client left by another one opens no connection.
    mockClient(IoTClient).restore();
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();

    requests = 0;
    server = createServer((request, response) => {
      requests += 1;
      answer(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("The test server has no port");
    }
    const url = `http://127.0.0.1:${address.port}`;

    vi.stubEnv("AWS_ENDPOINT_URL_IOT", url);
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
    const awsConfig = testApp.module.get(AwsConfigService);
    vi.spyOn(awsConfig, "iotJobsEndpoint", "get").mockReturnValue(url);
    service = new AwsIotService(awsConfig);

    // Only the timers: the connections stay real.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it.each(calls)(
    "gives up each attempt at %s after 30 seconds without an answer",
    async (_, call, code) => {
      answer = () => {
        /* never answers */
      };

      const pending = call();
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        await vi.waitFor(() => expect(requests).toBe(attempt));
        await vi.advanceTimersByTimeAsync(30_000);
      }
      const result = await pending;

      assertFailure(result);
      expect(result.error.code).toBe(code);
      expect(result.error.message).toContain("30000 ms");
      expect(requests).toBe(ATTEMPTS);
    },
  );

  it.each(calls)(
    "gives up each attempt at %s after 30 idle seconds in the middle of an answer",
    async (_, call, code) => {
      answer = (_request, response) => {
        response.writeHead(200, { "content-type": "application/json", "content-length": "100" });
        response.write('{"job":');
      };
      // Socket timers are out of reach of the fake clock, so the test fires them itself.
      const socketTimeout = vi.spyOn(Socket.prototype, "setTimeout");
      const idleHandlers = () =>
        socketTimeout.mock.calls.flatMap(([limit, onIdle], index) => {
          const socket: unknown = socketTimeout.mock.contexts[index];
          const hasPartOfAnswer = socket instanceof Socket && socket.bytesRead > 0;
          return limit === 30_000 && onIdle && hasPartOfAnswer ? [onIdle] : [];
        });

      const pending = call();
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        await vi.waitFor(() => expect(requests).toBe(attempt));
        await vi.advanceTimersByTimeAsync(3_000);
        await vi.waitFor(() => expect(idleHandlers()).toHaveLength(attempt));

        idleHandlers()[attempt - 1]();
      }
      const result = await pending;

      assertFailure(result);
      expect(result.error.code).toBe(code);
      expect(result.error.message).toContain("30000 ms of inactivity");
    },
  );
});
