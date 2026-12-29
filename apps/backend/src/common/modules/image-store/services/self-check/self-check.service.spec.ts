import { HttpModule } from "@nestjs/axios";
import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import nock from "nock";

import { AppError, failure, success } from "../../../../utils/fp-utils";
import { AwsAdapter } from "../../../aws/aws.adapter";
import { ImageStoreAdapter } from "../../image-store.adapter";
import { ImageStoreSelfCheckService } from "./self-check.service";

const HOST = "https://images.test.org";
const FOLDER = "avatars/self-check-0a1b2c3d";
const KEY = `${FOLDER}/3b1f6c0e-9d2a-4c57-8e41-6a0b5d7f2c93.webp`;
const SECOND_KEY = `${FOLDER}/c4e8a7d2-51f3-4b96-a0de-9f7c2b6e1a85.webp`;
const PATH = `/${KEY}`;
const SECOND_PATH = `/${SECOND_KEY}`;

interface LogLine {
  msg: string;
  step?: string;
  error?: string;
  url?: string;
}

async function setup({ selfCheckEnabled = true, bucketName = "test-images" } = {}) {
  const calls: string[] = [];
  const adapter = {
    store: vi.fn<ImageStoreAdapter["store"]>(() => {
      const key = calls.includes("store") ? SECOND_KEY : KEY;
      calls.push("store");
      return Promise.resolve(success({ key }));
    }),
    urlOf: vi.fn<ImageStoreAdapter["urlOf"]>((key) => `${HOST}/${key}`),
    delete: vi.fn<ImageStoreAdapter["delete"]>(() => {
      calls.push("delete");
      return Promise.resolve(success({ deleted: true }));
    }),
    deleteAll: vi.fn<ImageStoreAdapter["deleteAll"]>(() => {
      calls.push("delete all");
      return Promise.resolve(success({ deleted: 1 }));
    }),
  };
  const module = await Test.createTestingModule({
    imports: [HttpModule],
    providers: [
      ImageStoreSelfCheckService,
      { provide: ImageStoreAdapter, useValue: adapter },
      {
        provide: AwsAdapter,
        useValue: { getImagesConfig: () => ({ selfCheckEnabled, bucketName }) },
      },
    ],
  }).compile();
  const service = module.get(ImageStoreSelfCheckService);
  service.pollEveryMs = 5;
  service.giveUpAfterMs = 1000;

  /** Answers one request for the image's address. */
  const answer = (status: number, contentType = "image/webp") =>
    nock(HOST)
      .get(PATH)
      .reply(() => {
        calls.push(`get ${status}`);
        return [status, "body", { "content-type": contentType }];
      });
  /** Answers one request for the address of the image that the sweep stores. */
  const answerSecond = (status: number) =>
    nock(HOST)
      .get(SECOND_PATH)
      .reply(() => {
        calls.push(`get second ${status}`);
        return [status, "body"];
      });
  return { module, service, adapter, calls, answer, answerSecond };
}

describe("ImageStoreSelfCheckService", () => {
  let passed: LogLine[];
  let failed: LogLine[];
  let warned: LogLine[];

  beforeEach(() => {
    nock.cleanAll();
    passed = [];
    failed = [];
    warned = [];
    vi.spyOn(Logger.prototype, "log").mockImplementation((line: LogLine | string) => {
      // Nest's own start-up lines are plain text.
      if (typeof line !== "string") {
        passed.push(line);
      }
    });
    vi.spyOn(Logger.prototype, "error").mockImplementation((line: LogLine) => {
      failed.push(line);
    });
    vi.spyOn(Logger.prototype, "warn").mockImplementation((line: LogLine) => {
      warned.push(line);
    });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  const stepsPassed = () => passed.flatMap((line) => line.step ?? []);

  /** The failing step's own line, then the line that closes the run. */
  function expectFailureAt(step: string, error: unknown) {
    expect(failed).toEqual([
      expect.objectContaining({ msg: "Image store self-check step failed", step, error }),
      expect.objectContaining({ msg: `Image store self-check failed at step "${step}"` }),
    ]);
    expect(passed.map((line) => line.msg)).not.toContain("Image store self-check passed");
  }

  it.each([
    ["switched off", { selfCheckEnabled: false }],
    ["on without a store", { bucketName: "" }],
  ])("does nothing at start when it is %s", async (_, config) => {
    const { module, service } = await setup(config);
    const run = vi.spyOn(service, "run").mockResolvedValue();

    await module.init();

    expect(run).not.toHaveBeenCalled();
    expect(passed.concat(failed)).toEqual([]);
  });

  it("does not hold up the start", async () => {
    const { module, adapter } = await setup();
    adapter.store.mockReturnValue(new Promise(() => undefined));

    const started = await Promise.race([
      module.init().then(() => "started"),
      new Promise((resolve) => setTimeout(() => resolve("held up"), 500)),
    ]);

    expect(started).toBe("started");
    await vi.waitFor(() => expect(adapter.store).toHaveBeenCalledTimes(1));
  });

  it("stores, loads, deletes, watches the address stop and sweeps a second image, in that order", async () => {
    const { service, adapter, calls, answer, answerSecond } = await setup();
    answer(200);
    answer(403);
    answerSecond(200);
    answerSecond(403);

    await service.run();

    expect(calls).toEqual([
      "store",
      "get 200",
      "delete",
      "get 403",
      "store",
      "delete all",
      "get second 200",
      "get second 403",
    ]);
    expect(failed).toEqual([]);
    expect(stepsPassed()).toEqual(["store", "load", "delete", "gone", "sweep"]);
    expect(passed.flatMap((line) => line.url ?? [])).toEqual([
      ...Array<string>(4).fill(`${HOST}${PATH}`),
      `${HOST}${SECOND_PATH}`,
    ]);
    expect(passed.at(-1)?.msg).toBe("Image store self-check passed");
    const [{ kind, ownerId }] = adapter.store.mock.calls[0];
    expect(kind).toBe("avatar");
    expect(adapter.store.mock.calls[1][0]).toMatchObject({ kind, ownerId });
    expect(adapter.delete).toHaveBeenCalledWith({ kind, ownerId, key: KEY });
    expect(adapter.deleteAll).toHaveBeenCalledWith({ kind, ownerId });
  });

  it("uses an owner of its own for each run", async () => {
    const { service, adapter } = await setup();
    adapter.store.mockResolvedValue(failure(AppError.internal("stop here")));

    await service.run();
    await service.run();

    const [first, second] = adapter.store.mock.calls.map(([{ ownerId }]) => ownerId);
    expect(first).toMatch(/^self-check-[0-9a-f]{8}$/);
    expect(second).toMatch(/^self-check-[0-9a-f]{8}$/);
    expect(first).not.toBe(second);
  });

  it("stops at the store when the image cannot be stored", async () => {
    const { service, adapter, calls } = await setup();
    adapter.store.mockResolvedValue(failure(AppError.internal("Image write failed: no")));

    await service.run();

    expectFailureAt("store", "Image write failed: no");
    expect(stepsPassed()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it.each([
    ["refused", 403, "image/webp", "got 403 with image/webp"],
    ["not served as an image", 200, "text/html", "got 200 with text/html"],
  ])("stops at the load when the address is %s", async (_, status, type, reason) => {
    const { service, answer } = await setup();
    answer(status, type);

    await service.run();

    expectFailureAt("load", expect.stringContaining(reason));
    expect(stepsPassed()).toEqual(["store"]);
  });

  it("deletes its image when the load fails", async () => {
    const { service, answer, adapter, calls } = await setup();
    answer(403);

    await service.run();

    expect(calls).toEqual(["store", "get 403", "delete"]);
    const [{ kind, ownerId }] = adapter.store.mock.calls[0];
    expect(adapter.delete).toHaveBeenCalledWith({ kind, ownerId, key: KEY });
    expect(passed.at(-1)).toMatchObject({
      msg: "Image store self-check test image cleaned up",
      url: `${HOST}${PATH}`,
    });
    expect(warned).toEqual([]);
    expectFailureAt("load", expect.stringContaining("got 403"));
  });

  it("still reports the load when its image cannot be deleted either", async () => {
    const { service, answer, adapter } = await setup();
    answer(403);
    adapter.delete.mockResolvedValue(failure(AppError.internal("Image delete failed: no")));

    await expect(service.run()).resolves.toBeUndefined();

    expect(warned).toEqual([
      expect.objectContaining({
        msg: "Image store self-check test image could not be cleaned up",
        error: "Image delete failed: no",
      }),
    ]);
    expect(stepsPassed()).toEqual(["store"]);
    expectFailureAt("load", expect.stringContaining("got 403"));
  });

  it("stops at the store when there is no address for the image", async () => {
    const { service, adapter, calls } = await setup();
    adapter.urlOf.mockReturnValue(null);

    await service.run();

    expectFailureAt("store", "The image store is not configured");
    expect(calls).toEqual(["store"]);
  });

  it.each([
    ["the message", new Error("Access Denied"), "Access Denied"],
    [
      "the message before the code",
      Object.assign(new Error("Access Denied"), { code: "E1" }),
      "Access Denied",
    ],
    [
      "the code when the message is empty",
      Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }),
      "ECONNREFUSED",
    ],
    ["the name when there is neither", new TypeError(), "TypeError"],
    ["a fixed text for anything but an error", "boom", "Unknown error"],
  ])("logs %s as the reason", async (_, error, reason) => {
    const { service, adapter } = await setup();
    adapter.store.mockRejectedValue(error);

    await service.run();

    expectFailureAt("store", reason);
  });

  it("stops at the load when the request gets no answer, and does not throw", async () => {
    const { service } = await setup();
    nock(HOST).get(PATH).replyWithError("getaddrinfo ENOTFOUND");

    await expect(service.run()).resolves.toBeUndefined();

    expectFailureAt("load", expect.stringContaining("ENOTFOUND"));
  });

  it.each([
    ["fails", failure(AppError.internal("CloudFront invalidation failed")), "CloudFront"],
    ["finds nothing to delete", success({ deleted: false }), "did not recognise"],
  ])("stops at the delete when it %s", async (_, removed, reason) => {
    const { service, adapter, answer } = await setup();
    answer(200);
    adapter.delete.mockResolvedValue(removed);

    await service.run();

    expectFailureAt("delete", expect.stringContaining(reason));
    expect(stepsPassed()).toEqual(["store", "load"]);
  });

  it("passes when the address stops on the third request", async () => {
    const { service, calls, answer, answerSecond } = await setup();
    [200, 200, 200, 404].forEach((status) => answer(status));
    answerSecond(404);

    await service.run();

    expect(calls).toEqual([
      "store",
      "get 200",
      "delete",
      "get 200",
      "get 200",
      "get 404",
      "store",
      "delete all",
      "get second 404",
    ]);
    expect(stepsPassed()).toEqual(["store", "load", "delete", "gone", "sweep"]);
  });

  it.each([500, 429, 302])("does not take a %i for a deleted image", async (status) => {
    const { service, calls, answer, answerSecond } = await setup();
    [200, status, 404].forEach((next) => answer(next));
    answerSecond(404);

    await service.run();

    expect(calls.slice(0, 5)).toEqual(["store", "get 200", "delete", `get ${status}`, "get 404"]);
    expect(failed).toEqual([]);
  });

  it("does not take a request without an answer for a deleted image", async () => {
    const { service, answer } = await setup();
    answer(200);
    nock(HOST).get(PATH).times(500).replyWithError("socket hang up");
    service.giveUpAfterMs = 30;

    await service.run();

    expectFailureAt("gone", expect.stringContaining("socket hang up"));
  });

  it.each([
    [
      "the folder cannot be cleared",
      failure(AppError.internal("Image list failed: no")),
      "Image list failed: no",
    ],
    ["nothing was deleted", success({ deleted: 0 }), "found nothing to delete"],
  ])("stops at the sweep when %s", async (_, removed, reason) => {
    const { service, adapter, answer, answerSecond } = await setup();
    answer(200);
    answer(403);
    answerSecond(403);
    adapter.deleteAll.mockResolvedValue(removed);

    await service.run();

    expectFailureAt("sweep", expect.stringContaining(reason));
    expect(stepsPassed()).toEqual(["store", "load", "delete", "gone"]);
  });

  it("stops at the sweep when the second image cannot be stored", async () => {
    const { service, adapter, answer } = await setup();
    answer(200);
    answer(403);
    adapter.store
      .mockResolvedValueOnce(success({ key: KEY }))
      .mockResolvedValueOnce(failure(AppError.internal("Image write failed: no")));

    await service.run();

    expectFailureAt("sweep", "Image write failed: no");
    expect(adapter.deleteAll).not.toHaveBeenCalled();
  });

  it("stops at the sweep when the second address keeps answering", async () => {
    const { service, adapter, answer } = await setup();
    answer(200);
    answer(403);
    nock(HOST).get(SECOND_PATH).times(500).reply(200, "body");
    service.giveUpAfterMs = 30;

    await service.run();

    expectFailureAt("sweep", "Not gone after 30 ms: it still answers 200");
    expect(failed[0]).toMatchObject({ url: `${HOST}${SECOND_PATH}` });
    expect(adapter.delete).toHaveBeenCalledTimes(1);
  });

  it.each([200, 500])("gives up when the address keeps answering %i", async (status) => {
    const { service, answer } = await setup();
    answer(200);
    nock(HOST).get(PATH).times(500).reply(status, "body", { "content-type": "image/webp" });
    service.giveUpAfterMs = 30;

    await service.run();

    expectFailureAt("gone", `Not gone after 30 ms: it still answers ${status}`);
    expect(stepsPassed()).toEqual(["store", "load", "delete"]);
  });
});
