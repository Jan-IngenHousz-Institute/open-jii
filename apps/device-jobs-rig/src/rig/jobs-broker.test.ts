import { connectAsync } from "mqtt";
import type { IClientOptions, MqttClient } from "mqtt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RigBench } from "../../test/rig-bench.ts";

const THING = "ambyte_28:37:2F:FF:E7:04";
const JOBS = `$aws/things/${THING}/jobs`;

/** Speaks to the broker as any MQTT client would, without the virtual Ambyte's rules. */
describe("the device API over MQTT", () => {
  let bench: RigBench;
  let clients: MqttClient[];

  beforeEach(async () => {
    bench = await RigBench.start({ cancelDelayMs: 60_000 });
    clients = [];
  });

  afterEach(async () => {
    await Promise.all(clients.map((client) => client.endAsync()));
    await bench.stop();
  });

  const connect = async (hasJobsPolicy = true, options: IClientOptions = {}) => {
    const issued = await bench.rig.issueCertificate({ thingName: THING, hasJobsPolicy });
    const client = await connectAsync(bench.rig.mqttUrl, {
      clientId: THING,
      key: issued.key,
      cert: issued.certificate,
      ca: bench.rig.authorityCertificate,
      protocolVersion: 5,
      reconnectPeriod: 0,
      ...options,
    });
    clients.push(client);

    return client;
  };

  /** Subscribes to all a unit may read and keeps the last message of each topic. */
  const listen = async (client: MqttClient) => {
    const last = new Map<string, unknown>();
    client.on("message", (topic, payload) => {
      last.set(topic.slice(JOBS.length + 1), JSON.parse(payload.toString()));
    });
    await client.subscribeAsync(
      ["notify-next", "$next/get/+", "+/update/+"].map((filter) => `${JOBS}/${filter}`),
      { qos: 1 },
    );

    return (topic: string) =>
      vi.waitFor(() => {
        expect([...last.keys()]).toContain(topic);
        return last.get(topic);
      });
  };

  const ask = (client: MqttClient, request: string, body: object | string = {}) =>
    client.publishAsync(
      `${JOBS}/${request}`,
      typeof body === "string" ? body : JSON.stringify(body),
      { qos: 1 },
    );

  it("announces a new job with its document and its signed link", async () => {
    const received = await listen(await connect());
    const document = await bench.publish(Buffer.from("image"), "v1.3.0");

    await bench.createJob("job", [THING], document);

    const announced = await received("notify-next");
    expect(announced).toMatchObject({
      execution: {
        jobId: "job",
        thingName: THING,
        status: "QUEUED",
        versionNumber: 1,
        executionNumber: 1,
        jobDocument: { version: document.version, sha256: document.sha256 },
      },
    });
    expect(announced).toHaveProperty(
      "execution.jobDocument.url",
      expect.stringMatching(`^${bench.rig.downloadUrl}/`),
    );
  });

  it("answers no execution to a thing with nothing to do", async () => {
    const client = await connect();
    const received = await listen(client);

    await ask(client, "$next/get", { clientToken: "mine" });

    const answer = await received("$next/get/accepted");
    expect(answer).toMatchObject({ clientToken: "mine" });
    expect(answer).not.toHaveProperty("execution");
  });

  it("answers an update with the state, and says there is no next job once it is done", async () => {
    const client = await connect();
    const received = await listen(client);
    await bench.createJob("job", [THING]);
    await received("notify-next");

    await ask(client, "job/update", { status: "SUCCEEDED", includeJobExecutionState: true });

    expect(await received("job/update/accepted")).toMatchObject({
      executionState: { status: "SUCCEEDED", versionNumber: 2 },
    });
    await vi.waitFor(async () =>
      expect(await received("notify-next")).not.toHaveProperty("execution"),
    );
  });

  it("still hands out a canceled job for a while, and takes the report on it", async () => {
    const client = await connect();
    const received = await listen(client);
    await bench.createJob("job", [THING], await bench.publish(Buffer.from("image"), "v1.3.0"));
    await received("notify-next");
    await bench.cancelJob("job");

    await ask(client, "$next/get");
    expect(await received("$next/get/accepted")).toMatchObject({
      execution: { jobId: "job", status: "QUEUED" },
    });
    expect(await received("$next/get/accepted")).toHaveProperty(
      "execution.jobDocument.url",
      expect.stringMatching(`^${bench.rig.downloadUrl}/`),
    );

    await ask(client, "job/update", { status: "IN_PROGRESS" });
    await received("job/update/accepted");
    await ask(client, "job/update", { status: "SUCCEEDED" });
    expect(await bench.outcome("job", THING, "SUCCEEDED")).toEqual({});
    expect(await bench.describeJob("job")).toMatchObject({ status: "CANCELED" });
  });

  it("tells a unit that has not started that its canceled job is gone", async () => {
    await bench.stop();
    bench = await RigBench.start({ cancelDelayMs: 50 });
    const client = await connect();
    const received = await listen(client);
    await bench.createJob("job", [THING]);
    expect(await received("notify-next")).toHaveProperty("execution");

    await bench.cancelJob("job");

    await vi.waitFor(async () =>
      expect(await received("notify-next")).not.toHaveProperty("execution"),
    );
    await ask(client, "job/update", { status: "IN_PROGRESS" });
    expect(await received("job/update/rejected")).toMatchObject({
      code: "InvalidStateTransition",
    });
  });

  it.each([
    ["job/update", { status: "SUCCEEDED", expectedVersion: 9 }, "VersionMismatch"],
    ["job/update", { status: "CANCELED" }, "InvalidRequest"],
    ["job/update", "{", "InvalidJson"],
    ["other/update", { status: "SUCCEEDED" }, "ResourceNotFound"],
  ])("refuses %s with %j as %s", async (request, body, code) => {
    const client = await connect();
    const received = await listen(client);
    await bench.createJob("job", [THING]);
    await received("notify-next");

    await ask(client, request, body);

    expect(await received(`${request}/rejected`)).toMatchObject({ code });
  });

  it("refuses an update of a finished execution", async () => {
    const client = await connect();
    const received = await listen(client);
    await bench.createJob("job", [THING]);
    await received("notify-next");

    await ask(client, "job/update", { status: "FAILED" });
    await ask(client, "job/update", { status: "SUCCEEDED" });

    expect(await received("job/update/rejected")).toMatchObject({
      code: "InvalidStateTransition",
    });
  });

  it.each([
    ["no jobs policy on the certificate", false, THING, JOBS],
    ["a client id that is not the thing's name", true, "other", JOBS],
    ["another thing's topics", true, THING, "$aws/things/other/jobs"],
  ])("refuses the subscription and the publish with %s", async (_name, policy, clientId, root) => {
    const client = await connect(policy, { clientId });

    await expect(client.subscribeAsync(`${root}/notify-next`, { qos: 1 })).rejects.toThrow(
      "Subscribe error: Not authorized",
    );
    await expect(client.publishAsync(`${root}/$next/get`, "{}", { qos: 1 })).rejects.toMatchObject({
      code: 0x87,
    });
  });

  it.each(["#", "notify", "job/get/+", "job/update/+", "start-next/+"])(
    "refuses a subscription to %s, which the platform's policy leaves out",
    async (filter) => {
      const client = await connect();

      await expect(client.subscribeAsync(`${JOBS}/${filter}`, { qos: 1 })).rejects.toThrow(
        "Subscribe error: Not authorized",
      );
    },
  );

  it.each(["get", "job/get", "start-next", "notify-next", "job/update/accepted"])(
    "refuses a publish to %s, which the platform's policy leaves out",
    async (topic) => {
      const client = await connect();

      await expect(ask(client, topic)).rejects.toMatchObject({ code: 0x87 });
    },
  );

  it("serves an MQTT 3.1.1 client too", async () => {
    const client = await connect(true, { protocolVersion: 4 });
    const received = await listen(client);

    await ask(client, "$next/get");

    expect(await received("$next/get/accepted")).toHaveProperty("timestamp");
  });

  it("lets nobody in without a certificate it signed", async () => {
    await expect(
      connectAsync(
        bench.rig.mqttUrl,
        { clientId: THING, ca: bench.rig.authorityCertificate, reconnectPeriod: 0 },
        false,
      ),
    ).rejects.toThrow();
  });
});
