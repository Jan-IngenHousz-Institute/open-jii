import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Opt-in: exercises the real handlers and wrappers inside their Lambda containers.
// Run with `pnpm test:container`.
const ENABLED = process.env.MACRO_SB_CONTAINER === "1";
const __dirname = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(__dirname, "..");

const INVOKE_PATH = "/2015-03-31/functions/function/invocations";

interface LangSpec {
  language: string;
  image: string;
  dockerfile: string;
  port: number;
  echoScript: string;
  isolationScript: string;
  // Sets an output JSON cannot carry when the item asks for one.
  unsendableScript: string;
  silentScript: string;
  timeoutScript: string;
}

const JAVASCRIPT_PORT = 9101;
const PYTHON_PORT = 9102;
const R_PORT = 9103;

// Unique localhost tags rebuilt every run, so stale images cannot satisfy the suite.
const LANGS: LangSpec[] = [
  {
    language: "javascript",
    image: "localhost/macro-sandbox-passthrough-js",
    dockerfile: "functions/javascript/Dockerfile",
    port: JAVASCRIPT_PORT,
    echoScript: 'output["seen"] = json',
    isolationScript: 'if (json["fail"]) throw new Error("boom"); output["tag"] = json["tag"]',
    unsendableScript: 'output["value"] = json["bad"] ? BigInt(1) : 1',
    silentScript: "const unused = 1",
    timeoutScript: "while (true) {}",
  },
  {
    language: "python",
    image: "localhost/macro-sandbox-passthrough-py",
    dockerfile: "functions/python/Dockerfile",
    port: PYTHON_PORT,
    echoScript: 'output["seen"] = json',
    isolationScript:
      'if json.get("fail"):\n    raise ValueError("boom")\noutput["tag"] = json["tag"]',
    unsendableScript: 'output["value"] = np.int64(1) if json.get("bad") else 1',
    silentScript: "unused = 1",
    timeoutScript: "while True: pass",
  },
  {
    language: "r",
    image: "localhost/macro-sandbox-passthrough-r",
    dockerfile: "functions/r/Dockerfile.local",
    port: R_PORT,
    echoScript: "output$seen <- json; invisible(NULL)",
    isolationScript: 'if (isTRUE(json$fail)) stop("boom"); output$tag <- json$tag',
    unsendableScript: "output$value <- if (isTRUE(json$bad)) emptyenv() else 1",
    silentScript: "unused <- 1",
    timeoutScript: "while (TRUE) {}",
  },
];

function b64(s: string): string {
  return Buffer.from(s, "utf8").toString("base64");
}

function dockerAvailable(): boolean {
  return spawnSync("docker", ["--version"], { encoding: "utf8" }).status === 0;
}

function buildImage(spec: LangSpec): void {
  const build = spawnSync("docker", ["build", "-f", spec.dockerfile, "-t", spec.image, "."], {
    cwd: appDir,
    encoding: "utf8",
  });
  if (build.status !== 0) {
    throw new Error(`docker build failed for ${spec.language}: ${build.stderr || build.stdout}`);
  }
}

const containerIds: string[] = [];

function runContainer(name: string, image: string, port: number, options: string[] = []): void {
  const args = ["create", "--name", name, "-p", `${port}:8080`, ...options, image];
  const created = spawnSync("docker", args, { encoding: "utf8" });
  if (created.status !== 0) throw new Error(`docker create ${name} failed: ${created.stderr}`);
  const id = created.stdout.trim();
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error(`Missing container ID for ${name}`);
  containerIds.push(id);
  const started = spawnSync("docker", ["start", id], { encoding: "utf8" });
  if (started.status !== 0) throw new Error(`docker start ${name} failed: ${started.stderr}`);
}

interface ResultRow {
  id: string;
  success: boolean;
  output?: Record<string, unknown>;
  error?: string;
  errorKind?: string;
  missingKey?: string;
}

interface Envelope {
  status: string;
  results: ResultRow[];
  errors?: string[];
}

async function invoke(port: number, event: unknown): Promise<Envelope> {
  const res = await fetch(`http://localhost:${port}${INVOKE_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  const raw = (await res.json()) as { encoding?: string; payload?: string };
  if (raw.encoding === "gzip+base64" && typeof raw.payload === "string") {
    return JSON.parse(gunzipSync(Buffer.from(raw.payload, "base64")).toString("utf8")) as Envelope;
  }
  return raw as unknown as Envelope;
}

async function waitReady(port: number, event: unknown, attempts = 90): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await invoke(port, event);
      return;
    } catch {
      await new Promise((resolveReady) => setTimeout(resolveReady, 1000));
    }
  }
  throw new Error(`container on port ${port} never became ready`);
}

const containerName = (language: string) => `mstest-${language}-passthrough-${process.pid}`;

describe.skipIf(!ENABLED)("handler container data contract", () => {
  beforeAll(async () => {
    if (!dockerAvailable()) {
      throw new Error("MACRO_SB_CONTAINER=1 but Docker is unavailable");
    }
    for (const spec of LANGS) {
      buildImage(spec);
      const name = containerName(spec.language);
      runContainer(name, spec.image, spec.port);
      await waitReady(spec.port, {
        script: b64(spec.echoScript),
        items: [{ id: "warm", data: { ready: true } }],
        timeout: 10,
      });
    }
  }, 900_000);

  afterAll(() => {
    if (containerIds.length === 0) return;
    const removed = spawnSync("docker", ["rm", "-fv", ...containerIds], { encoding: "utf8" });
    if (removed.status !== 0) throw new Error(`docker rm failed: ${removed.stderr}`);
  });

  for (const spec of LANGS) {
    describe(spec.language, () => {
      it("keeps input and warning text out of runtime logs", async () => {
        const marker = `private-measurement-${spec.language}`;
        const script =
          spec.language === "r"
            ? "base::warning(json$marker); output$seen <- json; invisible(NULL)"
            : spec.echoScript;
        const response = await invoke(spec.port, {
          script: b64(script),
          items: [{ id: "sample", data: { marker } }],
          timeout: 10,
        });
        expect(response.results[0]?.output?.seen).toEqual({ marker });

        const logs = spawnSync("docker", ["logs", containerName(spec.language)], {
          encoding: "utf8",
        });
        expect(logs.status).toBe(0);
        const text = logs.stdout + logs.stderr;
        expect(text).not.toContain(marker);
        if (spec.language === "r") {
          expect(text).toContain('{"language":"r","itemCount":1,"errorKind":"wrapper_stderr"}');
        }
      });

      it("passes every JSON root type unchanged and does not reshape sample envelopes", async () => {
        const values: unknown[] = [
          { kind: "object", nested: { value: 1 } },
          {},
          42,
          null,
          [{ value: 1 }],
          [{ value: 1 }, { value: 2 }],
          [],
          [1, 2],
          { sample: [{ value: 1 }, { value: 2 }] },
        ];
        const items = values.map((data, index) => ({ id: `value-${index}`, data }));

        const response = await invoke(spec.port, {
          script: b64(spec.echoScript),
          items,
          timeout: 10,
        });

        expect(response.status).toBe("success");
        expect(response.results).toHaveLength(values.length);
        expect(response.results.map((result) => result.id)).toEqual(items.map((item) => item.id));
        expect(response.results.map((result) => result.success)).toEqual(values.map(() => true));
        expect(response.results.map((result) => result.output?.seen)).toEqual(values);
      });

      it("isolates per-item failures while preserving order and duplicate or empty IDs", async () => {
        const response = await invoke(spec.port, {
          script: b64(spec.isolationScript),
          items: [
            { id: "dup", data: { tag: "first" } },
            { id: "dup", data: { tag: "failed", fail: true } },
            { id: "", data: { tag: "third" } },
            { id: "dup", data: { tag: "fourth" } },
          ],
          timeout: 10,
        });

        expect(response.status).toBe("success");
        expect(response.results.map((result) => result.id)).toEqual(["dup", "dup", "", "dup"]);
        expect(response.results.map((result) => result.success)).toEqual([true, false, true, true]);
        expect(response.results[0]?.output).toEqual({ tag: "first" });
        expect(response.results[1]?.errorKind).toBe("runtime_error");
        expect(response.results[1]?.error).toContain("boom");
        expect(response.results[2]?.output).toEqual({ tag: "third" });
        expect(response.results[3]?.output).toEqual({ tag: "fourth" });
      });

      it("fails only the item whose output cannot be sent as JSON", async () => {
        const response = await invoke(spec.port, {
          script: b64(spec.unsendableScript),
          items: [
            { id: "good", data: {} },
            { id: "bad", data: { bad: true } },
          ],
          timeout: 10,
        });

        expect(response.status).toBe("success");
        expect(response.results[0]).toEqual({ id: "good", success: true, output: { value: 1 } });
        expect(response.results[1]?.success).toBe(false);
        expect(response.results[1]?.errorKind).toBe("invalid_output");
        expect(response.results[1]?.error).toContain("output cannot be sent as JSON");
      });

      it("distinguishes per-item timeouts from script failures", async () => {
        const response = await invoke(spec.port, {
          script: b64(spec.timeoutScript),
          items: [{ id: "timeout", data: {} }],
          timeout: 10,
        });

        expect(response.results[0]).toMatchObject({ success: false, errorKind: "timeout" });
      });

      it("returns an empty object for a macro that sets no output", async () => {
        const response = await invoke(spec.port, {
          script: b64(spec.silentScript),
          items: [{ id: "silent", data: {} }],
          timeout: 10,
        });

        expect(response.results[0]).toEqual({ id: "silent", success: true, output: {} });
      });
    });
  }

  describe("R diagnostics", () => {
    it.each(["reached elapsed time limit", "reached CPU time limit"])(
      "keeps an immediate %s message as a runtime error",
      async (message) => {
        const response = await invoke(R_PORT, {
          script: b64(`stop("${message}")`),
          items: [{ id: "error", data: {} }],
        });
        expect(response.results[0]).toMatchObject({ errorKind: "runtime_error", error: message });
      },
    );

    it.each(["NULL", 'c("one", "two")'])(
      "isolates a non-scalar R condition message %s",
      async (message) => {
        const response = await invoke(R_PORT, {
          script: b64(`
          if (isTRUE(json$bad)) {
            stop(structure(list(message = ${message}, call = NULL), class = c("error", "condition")))
          }
          output$ok <- TRUE
        `),
          items: [
            { id: "bad", data: { bad: true } },
            { id: "good", data: {} },
          ],
        });
        expect(response.results).toMatchObject([
          {
            id: "bad",
            success: false,
            errorKind: "runtime_error",
            error: "Macro execution failed",
          },
          { id: "good", success: true, output: { ok: true } },
        ]);
      },
    );

    it.each([
      ["event", "Failed to parse event"],
      ["wrapper", "Wrapper returned invalid JSON"],
    ])("keeps malformed %s JSON out of R decoder errors", (stage, message) => {
      const script = `
        event <- tempfile()
        marker <- '{"measurement":"PRIVATE_MARKER"'
        writeLines(if ("${stage}" == "event") marker else '{"script":"YQ==","items":[]}', event)
        commandArgs <- function(...) event
        system2 <- function(command, args, ...) {
          writeLines(marker, tail(args, 1))
          0L
        }
        source("/var/task/handler.R")
      `;
      const run = spawnSync("docker", ["exec", containerName("r"), "Rscript", "-e", script], {
        encoding: "utf8",
      });
      expect(run.status).toBe(0);
      const raw = JSON.parse(run.stdout) as { payload?: string };
      const response = raw.payload
        ? gunzipSync(Buffer.from(raw.payload, "base64")).toString()
        : run.stdout;
      expect(response + run.stderr).not.toContain("PRIVATE_MARKER");
      expect(JSON.parse(response)).toMatchObject({ status: "error", errors: [message] });
    });

    it.each([
      [1, "invocation_failed"],
      [0, "no_output"],
    ])("classifies an empty R response with exit code %i", (exitCode, kind) => {
      const script = `
        export AWS_LAMBDA_RUNTIME_API=unused
        curl() {
          if [ "$2" = "-LD" ]; then
            printf 'Lambda-Runtime-Aws-Request-Id: test\\n' > "$3"
            printf '%s' '{"items":[{}]}'
          else
            exit 0
          fi
        }
        Rscript() { return ${exitCode}; }
        . /var/runtime/bootstrap
      `;
      const run = spawnSync("docker", ["exec", containerName("r"), "sh", "-c", script], {
        encoding: "utf8",
        timeout: 10000,
      });
      expect(run.status).toBe(0);
      expect(run.stderr).toContain(`{"language":"r","itemCount":1,"errorKind":"${kind}"}`);
    });
  });

  describe("javascript row globals", () => {
    it.each(["json", "input_data", "ctx"])(
      "preserves the non-strict this.%s alias",
      async (name) => {
        const response = await invoke(JAVASCRIPT_PORT, {
          script: b64(`return { same: this.${name} === ${name}, reading: this.${name}.reading };`),
          items: [
            { id: "first", data: { reading: 2 }, context: { reading: 5 } },
            { id: "second", data: { reading: 3 }, context: { reading: 7 } },
          ],
        });
        expect(response.results.map((row) => row.output)).toEqual([
          { same: true, reading: name === "ctx" ? 5 : 2 },
          { same: true, reading: name === "ctx" ? 7 : 3 },
        ]);
      },
    );

    it("starts each measurement with a fresh global running total", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64("this.total = (this.total || 0) + json.reading; output.total = this.total;"),
        items: [
          { id: "first", data: { reading: 2 } },
          { id: "second", data: { reading: 3 } },
        ],
      });
      expect(response.results.map((row) => row.output?.total)).toEqual([2, 3]);
    });

    it("freezes context records without inherited keys and keeps local arrays", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          const records = [ctx, ctx.source, ctx.source.items[0]];
          return {
            plain: records.every(record => Object.getPrototypeOf(record) === null && !("constructor" in record)),
            frozen: records.every(Object.isFrozen) && Object.isFrozen(ctx.source.items),
            array: ctx.source.items instanceof Array,
          };
        `),
        items: [{ id: "one", data: {}, context: { source: { items: [{ value: 1 }] } } }],
      });
      expect(response.results[0]?.output).toEqual({ plain: true, frozen: true, array: true });
    });

    it("prevents deferred cleanup jobs and flushes large sibling results", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          if (json.register) {
            const registry = new FinalizationRegistry(() => {});
            registry.register({}, "cleanup");
          }
          return { weakRef: typeof WeakRef, registry: typeof FinalizationRegistry, value: "x".repeat(256 * 1024) };
        `),
        items: [
          { id: "cleanup", data: { register: true } },
          { id: "good", data: {} },
        ],
      });
      expect(response.results[0]).toMatchObject({ success: false, errorKind: "runtime_error" });
      expect(response.results[1]?.output).toMatchObject({
        weakRef: "undefined",
        registry: "undefined",
      });
      expect(response.results[1]?.output?.value).toHaveLength(256 * 1024);
    });
  });

  it("clamps a one-second request to ten seconds plus five for the wrapper", async () => {
    const start = performance.now();
    const response = await invoke(JAVASCRIPT_PORT, {
      script: b64("while (true) {}"),
      items: Array.from({ length: 20 }, (_, i) => ({ id: String(i), data: {} })),
      timeout: 1,
    });
    expect(response).toMatchObject({ status: "error", errors: ["Execution timed out"] });
    expect(performance.now() - start).toBeGreaterThanOrEqual(14_000);
  }, 30_000);

  describe("javascript errors", () => {
    it.each([
      ["invalid_output", "Wrapper returned invalid JSON"],
      ["no_output", "Wrapper returned no output"],
    ])("logs only fixed fields on %s with private stderr", (kind, message) => {
      const probe = `
        const marker = "private-decoder-input";
        require("node:child_process").execFile = (_, args, options, done) => done(null, "${kind}" === "no_output" ? "" : marker, marker);
        const { handler } = require("/var/task/handler.js");
        handler({ script: "YQ==", items: [{ id: "sample", data: { marker } }] }).then(result => {
          const body = require("node:zlib").gunzipSync(Buffer.from(result.payload, "base64"));
          process.stdout.write(body);
        });
      `;
      const result = spawnSync(
        "docker",
        ["exec", containerName("javascript"), "node", "-e", probe],
        {
          encoding: "utf8",
        },
      );
      expect(result.status).toBe(0);
      expect(result.stdout + result.stderr).not.toContain("private-decoder-input");
      expect(result.stderr).toContain(kind);
      expect(JSON.parse(result.stdout)).toMatchObject({
        status: "error",
        errors: [message],
      });
    });

    it("reads errors with the original descriptor helper and keeps the next row intact", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          if (json.bad) {
            Object.getOwnPropertyDescriptor = () => ({ value: "replaced" });
            throw new Error("original");
          }
          output.ok = true;
        `),
        items: [
          { id: "bad", data: { bad: true } },
          { id: "good", data: {} },
        ],
      });
      expect(response.results[0]).toMatchObject({ errorKind: "runtime_error", error: "original" });
      expect(response.results[1]).toMatchObject({ success: true, output: { ok: true } });
    });

    it("allows own properties that override inherited methods and error names", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          "use strict";
          class VErr extends Error {
            constructor(message) { super(message); this.name = "VErr"; }
          }
          const o = {};
          o.toString = () => "custom";
          const error = new Error();
          error.message = "assigned";
          return { name: new VErr("bad").name, text: String(o), message: error.message };
        `),
        items: [{ id: "own", data: {} }],
      });
      expect(response.results[0]?.output).toEqual({
        name: "VErr",
        text: "custom",
        message: "assigned",
      });
    });

    it("uses context intrinsics for literals, nested input, and read-only context", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          function blocksCodeGeneration(array) {
            try {
              array.constructor.constructor("return 1")();
              return false;
            } catch (error) {
              return error instanceof EvalError;
            }
          }
          return {
            isolated: [[], json.x, input_data.x, ctx.x].every(blocksCodeGeneration),
            local: Object.getPrototypeOf(json.x[0]) === Object.prototype && json.x instanceof Array,
            frozen: Object.isFrozen(ctx.x[0]),
            runtime: typeof process,
          };
        `),
        items: [{ id: "realm", data: { x: [{}] }, context: { x: [{}] } }],
      });
      expect(response.results[0]?.output).toEqual({
        isolated: true,
        local: true,
        frozen: true,
        runtime: "undefined",
      });
    });

    it("counts promise work against the item timeout", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          if (json.slow) Promise.resolve().then(() => { while (true) {} });
          output.ok = true;
        `),
        items: [
          { id: "slow", data: { slow: true } },
          { id: "good", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results[0]?.errorKind).toBe("timeout");
      expect(response.results[1]?.output).toEqual({ ok: true });
    });

    it("serializes output arrays without calling species or changing the next input", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          Object.defineProperty(Array, Symbol.species, { get() { throw new Error("unexpected species"); } });
          output.values = json;
        `),
        items: [
          { id: "one", data: [1] },
          { id: "two", data: [2] },
        ],
      });
      expect(response.results.map((row) => row.output)).toEqual([{ values: [1] }, { values: [2] }]);
    });

    it("passes the original output property name to a root toJSON", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64("return { toJSON(key) { return { key }; } };"),
        items: [{ id: "key", data: {} }],
      });
      expect(response.results[0]?.output).toEqual({ key: "output" });
    });

    it("protects the VM prototypes used for timeout errors", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          if (json.slow) {
            if (Reflect.defineProperty(Error.prototype, "code", { set() {} })) {
              throw new Error("prototype was writable");
            }
            while (true) {}
          }
          output.protected = [Object, Error, EvalError, RangeError, ReferenceError, SyntaxError,
            TypeError, URIError, AggregateError, SuppressedError].every(type => !Object.isExtensible(type.prototype));
        `),
        items: [
          { id: "timeout", data: { slow: true } },
          { id: "good", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results[0]).toMatchObject({ errorKind: "timeout" });
      expect(response.results[1]).toMatchObject({ success: true, output: { protected: true } });
    });

    it("times out slow output serialization and serializes healthy rows only once", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`
          let calls = 0;
          output.value = { toJSON() {
            if (json.slow) while (true) {}
            return ++calls;
          }};
        `),
        items: [
          { id: "timeout", data: { slow: true } },
          { id: "good", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results[0]).toMatchObject({ errorKind: "timeout" });
      expect(response.results[1]).toMatchObject({ success: true, output: { value: 1 } });
    });

    it("preserves an empty native error message", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64("throw new Error()"),
        items: [{ id: "empty", data: {} }],
      });
      expect(response.results[0]).toMatchObject({ errorKind: "runtime_error", error: "" });
    });

    it.each([
      [
        '{ message: "original", get code() { this.message = "unexpected getter"; return "unused"; } }',
        "original",
      ],
      [
        "new Proxy({}, { get() { return 'unexpected trap'; }, getOwnPropertyDescriptor() { return { value: 'unexpected trap' }; } })",
        "the macro threw a value that cannot be read as an error message",
      ],
      ['{ message: "original", code: "ERR_SCRIPT_EXECUTION_TIMEOUT" }', "original"],
      [
        'Object.assign(new Error("original"), { code: "ERR_SCRIPT_EXECUTION_TIMEOUT" })',
        "original",
      ],
    ])("does not run accessors or trust timeout codes on %s", async (value, message) => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64(`if (json.bad) throw ${value};
          output.ok = true;`),
        items: [
          { id: "bad", data: { bad: true } },
          { id: "good", data: {} },
        ],
      });
      expect(response.results).toEqual([
        { id: "bad", success: false, errorKind: "runtime_error", error: message },
        { id: "good", success: true, output: { ok: true } },
      ]);
    });

    it("keeps a thrown timeout message as a runtime error", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64('throw new Error("Script execution timed out after 1000ms")'),
        items: [{ id: "thrown", data: {} }],
      });

      expect(response.results[0]?.errorKind).toBe("runtime_error");
    });

    it("keeps the message of a thrown value that is not an Error", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64('throw "plain words"'),
        items: [{ id: "thrown", data: {} }],
        timeout: 10,
      });

      expect(response.results[0]).toEqual({
        id: "thrown",
        success: false,
        errorKind: "runtime_error",
        error: "plain words",
      });
    });

    it("fails only its own item when the thrown value cannot be read", async () => {
      const response = await invoke(JAVASCRIPT_PORT, {
        script: b64('if (json["bad"]) throw Object.create(null); output["ok"] = true'),
        items: [
          { id: "bad", data: { bad: true } },
          { id: "good", data: {} },
        ],
        timeout: 10,
      });

      expect(response.status).toBe("success");
      expect(response.results[0]).toEqual({
        id: "bad",
        success: false,
        errorKind: "runtime_error",
        error: "the macro threw a value that cannot be read as an error message",
      });
      expect(response.results[1]).toEqual({ id: "good", success: true, output: { ok: true } });
    });
  });

  describe("python input errors", () => {
    it("preserves completed rows when a loop catches every deadline", async () => {
      // On Python 3.12 a one-line pass loop can deliver the alarm outside the try block.
      const response = await invoke(PYTHON_PORT, {
        script: b64(`if json.get("slow"):
    while True:
        try:
            while True:
                pass
        except:
            pass
output["ok"] = True`),
        items: [
          { id: "done", data: {} },
          { id: "stuck", data: { slow: true } },
          { id: "pending", data: {} },
        ],
        timeout: 10,
      });
      expect(response.status).toBe("success");
      expect(response.results).toMatchObject([
        { id: "done", success: true, output: { ok: true } },
        { id: "stuck", success: false, errorKind: "timeout" },
        {
          id: "pending",
          success: false,
          errorKind: "invocation_failed",
          error: "Not run: an earlier row in this batch exceeded its deadline",
        },
      ]);
    });

    it("reports a timeout if the macro catches the deadline and returns immediately", async () => {
      const response = await invoke(PYTHON_PORT, {
        script: b64(`if json.get("slow"):
    try:
        while True:
            pass
    except:
        pass
output["ok"] = True`),
        items: [
          { id: "late", data: { slow: true } },
          { id: "next", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results).toMatchObject([
        { id: "late", success: false, errorKind: "timeout" },
        { id: "next", success: true, output: { ok: true } },
      ]);
    });

    it("repeats the deadline after a bare except and disarms it for the next row", async () => {
      const response = await invoke(PYTHON_PORT, {
        script: b64(`if json.get("slow"):
    try:
        while True:
            pass
    except:
        pass
    while True: pass
output["ok"] = True`),
        items: [
          { id: "caught", data: { slow: true } },
          { id: "next", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results).toMatchObject([
        { id: "caught", errorKind: "timeout" },
        { id: "next", success: true, output: { ok: true } },
      ]);
    });

    it("omits the separator when a Python exception has no message", async () => {
      const response = await invoke(PYTHON_PORT, {
        script: b64("raise ValueError()"),
        items: [{ id: "empty", data: {} }],
      });
      expect(response.results[0]).toMatchObject({
        errorKind: "runtime_error",
        error: "ValueError",
      });
    });

    function runPythonCases(cases: string[]): ResultRow[] {
      // Supply a test helper in a separate interpreter without extending the macro's builtins.
      const probe = `
import json, runpy, signal, sys, tempfile
from pathlib import Path
sys.path.insert(0, "/var/task/src/helpers")
import helpers

class SlowRepr:
    def __repr__(self):
        while True: pass

class SlowOutput(dict):
    def items(self):
        while True: pass

def helper(case):
    if case == "deadline":
        from test_wrapper import _ItemDeadline
        raise _ItemDeadline
    if case == "library":
        raise TimeoutError("library deadline")
    if case == "format":
        raise KeyError(SlowRepr())
    if case == "output":
        return SlowOutput(x=1)
    return 42

helpers.MathMEAN = helper
folder = Path(tempfile.mkdtemp())
script = folder / "script"
data = folder / "input"
script.write_text('output["value"] = MathMEAN(json["case"])')
data.write_text(json.dumps([{"id": case, "data": {"case": case}} for case in sys.argv[1:]]))
sys.argv = ["/var/task/wrappers/wrapper.py", str(script), str(data)]
runpy.run_path(sys.argv[0], run_name="test_wrapper")
assert signal.getitimer(signal.ITIMER_REAL) == (0.0, 0.0)
`;
      const run = spawnSync(
        "docker",
        ["exec", containerName("python"), "python3", "-c", probe, ...cases],
        {
          encoding: "utf8",
          timeout: 15000,
        },
      );
      expect(run.status).toBe(0);
      const envelope = JSON.parse(run.stdout) as Envelope;
      return envelope.results;
    }

    it("keeps the first row when a deadline exception precedes the alarm", () => {
      expect(runPythonCases(["deadline", "next"])).toMatchObject([
        { id: "deadline", success: false, errorKind: "timeout" },
        { id: "next", success: true, output: { value: 42 } },
      ]);
    });

    it("never reuses a previous result when a deadline exception precedes the alarm", () => {
      expect(runPythonCases(["prior", "deadline", "next"])).toMatchObject([
        { id: "prior", success: true, output: { value: 42 } },
        { id: "deadline", success: false, errorKind: "timeout" },
        { id: "next", success: true, output: { value: 42 } },
      ]);
    });

    it("distinguishes library timeouts and bounds error formatting and output serialization", () => {
      expect(runPythonCases(["library", "format", "good", "output"])).toMatchObject([
        { id: "library", errorKind: "runtime_error", error: "TimeoutError: library deadline" },
        { id: "format", errorKind: "timeout" },
        { id: "good", output: { value: 42 } },
        { id: "output", errorKind: "timeout" },
      ]);
    });

    it("preserves the timeout message and continues with the next item", async () => {
      const response = await invoke(PYTHON_PORT, {
        script: b64('if json.get("slow"):\n    while True: pass\noutput["ok"] = True'),
        items: [
          { id: "timeout", data: { slow: true } },
          { id: "good", data: {} },
        ],
        timeout: 10,
      });
      expect(response.results[0]).toMatchObject({
        errorKind: "timeout",
        error: "TimeoutError: Script execution timed out",
      });
      expect(response.results[1]).toMatchObject({ success: true, output: { ok: true } });
    });

    it("distinguishes deleted keys from absent keys and keeps running siblings", async () => {
      const response = await invoke(PYTHON_PORT, {
        script: b64(
          'if json.get("remove"):\n    del json["light"]\noutput["value"] = json["light"]',
        ),
        items: [
          { id: "removed", data: { light: 23, remove: true } },
          { id: "missing", data: {} },
          { id: "good", data: { light: 42 } },
        ],
      });
      expect(response.results[0]?.errorKind).toBe("runtime_error");
      expect(response.results[0]?.missingKey).toBeUndefined();
      expect(response.results[1]).toMatchObject({
        errorKind: "missing_input",
        missingKey: "light",
      });
      expect(response.results[2]).toEqual({ id: "good", success: true, output: { value: 42 } });
    });

    it("identifies missing input keys without parsing the exception message", async () => {
      const key = "light_'value";
      const response = await invoke(PYTHON_PORT, {
        script: b64(`output["value"] = json["${key}"]`),
        items: [
          { id: "missing", data: { light: 1 } },
          { id: "present", data: { [key]: 2 } },
        ],
      });

      expect(response.results[0]).toMatchObject({
        success: false,
        errorKind: "missing_input",
        missingKey: key,
      });
      expect(response.results[0]?.error).toContain("KeyError");
      expect(response.results[1]?.output).toEqual({ value: 2 });
    });

    it.each([
      '{}["light_value"]',
      'ctx["light_value"]',
      'json["nested"]["light_value"]',
      'json = {}\njson["light_value"]',
      'raise KeyError("light_value")',
    ])("does not attribute %s to the input", async (script) => {
      const response = await invoke(PYTHON_PORT, {
        script: b64(script),
        items: [{ id: "other", data: { light: 1, nested: {} } }],
      });

      expect(response.results[0]?.errorKind).toBe("runtime_error");
      expect(response.results[0]?.missingKey).toBeUndefined();
    });
  });

  describe("python libraries", () => {
    const port = PYTHON_PORT;

    it("fails an item whose output holds a NaN, which JSON cannot carry", async () => {
      const response = await invoke(port, {
        script: b64('output["value"] = float("nan")'),
        items: [{ id: "nan", data: {} }],
        timeout: 10,
      });

      expect(response.results[0]?.success).toBe(false);
      expect(response.results[0]?.error).toContain("output cannot be sent as JSON");
    });

    it("gives a macro that names np, scipy, pd or their helpers what those libraries compute", async () => {
      // Savitzky-Golay returns a straight line unchanged; the moving-average fallback bends its ends.
      const script = [
        'output["max"] = float(np.max([1, 5, 2]))',
        'output["slope"] = MathLINREG([1, 2, 3, 4], [3, 5, 7, 9])["m"]',
        'output["smoothed"] = TransformTrace("sgf", [1, 2, 3, 4, 5, 6, 7])',
        'output["t"] = float(scipy.stats.ttest_1samp([1, 2, 3], 0).statistic)',
        'output["total"] = int(pd.Series([1, 2, 3]).sum())',
      ].join("\n");

      const response = await invoke(port, {
        script: b64(script),
        items: [{ id: "libraries", data: {} }],
        timeout: 10,
      });

      const output = response.results[0]?.output;
      expect(response.results[0]?.success).toBe(true);
      expect(output?.max).toBe(5);
      expect(output?.slope).toBeCloseTo(2);
      expect(output?.t).toBeCloseTo(2 * Math.sqrt(3));
      expect(output?.total).toBe(6);
      expect(output?.smoothed).toEqual([
        expect.closeTo(1),
        expect.closeTo(2),
        expect.closeTo(3),
        expect.closeTo(4),
        expect.closeTo(5),
        expect.closeTo(6),
        expect.closeTo(7),
      ]);
    });

    it("runs a macro that names none of them", async () => {
      const response = await invoke(port, {
        script: b64('output["mean"] = MathMEAN([1, 2, 3])'),
        items: [{ id: "plain", data: {} }],
        timeout: 10,
      });

      expect(response.results[0]).toEqual({ id: "plain", success: true, output: { mean: 2 } });
    });

    describe("on a quarter of a core", () => {
      const throttledPort = 9104;

      beforeAll(async () => {
        const name = `mstest-python-throttled-${process.pid}`;
        runContainer(name, "localhost/macro-sandbox-passthrough-py", throttledPort, [
          "--cpus=0.25",
        ]);
        await waitReady(throttledPort, {
          script: b64('output["ready"] = True'),
          items: [{ id: "warm", data: {} }],
          timeout: 30,
        });
      }, 300_000);

      it("loads the SciPy that pandas imports on its own before an item's one-second timer", async () => {
        // Kendall correlation and spline interpolation make pandas import SciPy itself.
        const script = [
          'output["tau"] = float(pd.Series([1, 2, 3, 4]).corr(pd.Series([1, 3, 2, 4]), method="kendall"))',
          'output["filled"] = pd.Series([1.0, None, 3.0]).interpolate(method="spline", order=1).tolist()',
        ].join("\n");

        const response = await invoke(throttledPort, {
          script: b64(script),
          items: [{ id: "pandas-scipy", data: {} }],
          timeout: 30,
        });

        expect(response.results[0]?.error).toBeUndefined();
        expect(response.results[0]?.output?.tau).toBeCloseTo(2 / 3);
        expect(response.results[0]?.output?.filled).toEqual([
          expect.closeTo(1),
          expect.closeTo(2),
          expect.closeTo(3),
        ]);
      });
    });
  });
});
