import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";

import { notificationSesClient } from "./notification-delivery.server.ts";

it("aborts a stalled SES HTTP request instead of merely logging a timeout warning", async () => {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const server = createServer((_req, res) => {
    timers.push(
      setTimeout(() => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ MessageId: "fixture-message" }));
      }, 500),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No mock SES address");
  const client = notificationSesClient(
    {},
    {
      endpoint: `http://127.0.0.1:${address.port}`,
      credentials: {
        accessKeyId: "fixture-key",
        secretAccessKey: "fixture-secret",
      },
    },
    30,
  );
  try {
    await expect(
      client.send(
        new SendEmailCommand({
          FromEmailAddress: "equipment@example.invalid",
          Destination: { ToAddresses: ["recipient@example.invalid"] },
          Content: {
            Simple: {
              Subject: { Data: "Test" },
              Body: { Text: { Data: "Local timeout test" } },
            },
          },
        }),
      ),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  } finally {
    client.destroy();
    timers.forEach(clearTimeout);
    server.closeAllConnections();
    server.close();
  }
});
