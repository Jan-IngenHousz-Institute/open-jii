import { Logger } from "@nestjs/common";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { zCreateMacroRequestBody } from "@repo/api/domains/macro/macro.schema";
import { validateInlineCommand } from "@repo/api/transforms/command-payload";
import { normalizeMacroInput } from "@repo/api/transforms/normalize-macro-input";
import { schedule } from "@repo/multispeq-protocol/schedule";

import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils";
import { validateWrite } from "../../../protocols/application/check-protocol";
import { AssistantGuidesService } from "./assistant-guides.service";

const run = promisify(execFile);
const APPS = join(import.meta.dirname, "../../../../..");
const GUIDES = join(import.meta.dirname, "../../guides");
const SANDBOX = join(APPS, "macro-sandbox/lib");

const service = new AssistantGuidesService();
const names = service.list().map((guide) => guide.name);

function text(guide: string, reference?: string) {
  const result = service.read(guide, reference);
  assertSuccess(result);
  return result.value.text;
}

function references(guide: string) {
  const folder = join(GUIDES, guide, "references");
  return existsSync(folder) ? readdirSync(folder).map((file) => `references/${file}`) : [];
}

const files = names.flatMap((guide) => [
  { guide, reference: undefined },
  ...references(guide).map((reference) => ({ guide, reference })),
]);

function example(kind: "protocol" | "macro" | "schedule", guide: string, reference?: string) {
  const blocks = [...text(guide, reference).matchAll(/^```\w+ (\w+)\n([\s\S]*?)^```$/gm)].filter(
    ([, name]) => name === kind,
  );
  expect(blocks).toHaveLength(1);
  return blocks[0][2];
}

/** Runs a macro through the wrapper the macro sandbox runs in production. */
async function runMacro(code: string, inputs: { data: unknown; ctx?: unknown }[]) {
  zCreateMacroRequestBody.parse({
    name: "Guide example",
    language: "python",
    code: Buffer.from(code).toString("base64"),
  });
  const folder = await mkdtemp(join(tmpdir(), "guide-macro-"));
  try {
    const script = join(folder, "macro.py");
    const batch = join(folder, "batch.json");
    const items = inputs.map(({ data, ctx }, index) => {
      const input = normalizeMacroInput(data);
      return { id: String(index), data: input.ok ? input.value : undefined, context: ctx };
    });
    await Promise.all([writeFile(script, code), writeFile(batch, JSON.stringify(items))]);
    const { stdout } = await run("python3", [join(SANDBOX, "wrappers/wrapper.py"), script, batch], {
      env: { ...process.env, PYTHONPATH: join(SANDBOX, "helpers") },
    });
    const { results } = JSON.parse(stdout) as { results: { success: boolean; output: unknown }[] };
    expect(results.map((result) => result.success)).toEqual(inputs.map(() => true));
    return results.map((result) => result.output);
  } finally {
    await rm(folder, { recursive: true });
  }
}

describe("AssistantGuidesService", () => {
  it("lists the five guides with a one-line description", () => {
    expect(names).toEqual(["ambit", "ambyte", "multispeq", "reading-data", "workbooks-and-macros"]);
    for (const { description } of service.list()) {
      expect(description).toMatch(/^[^\n]{40,200}$/);
    }
  });

  it.each(files)("reads $guide $reference with a hash of its text", ({ guide, reference }) => {
    const result = service.read(guide, reference);
    assertSuccess(result);
    const path = join(GUIDES, guide, reference ?? "SKILL.md");
    expect(result.value.text).toBe(readFileSync(path, "utf8"));
    expect(result.value.hash).toBe(createHash("sha256").update(result.value.text).digest("hex"));
  });

  it.each([
    "../multispeq",
    "./multispeq",
    "multispeq/SKILL.md",
    "multispeq/",
    "MultispeQ",
    "multispeq ",
    "README.md",
    "photosynq",
    "__proto__",
    "",
  ])("refuses the guide name %j", (name) => {
    const result = service.read(name);
    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it.each([
    "pulse-traces.md",
    "./references/pulse-traces.md",
    "references/../SKILL.md",
    "../ambit/SKILL.md",
    "SKILL.md",
    "references/pulse-traces",
    "references/Pulse-Traces.md",
    "references/schedules.md",
    "references/unknown.md",
    "references/",
    "",
  ])("refuses the MultispeQ reference %j", (reference) => {
    const result = service.read("multispeq", reference);
    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});

describe("Guide files", () => {
  it.each(files)("$guide $reference is small enough to give to the model", (file) => {
    expect(Buffer.byteLength(text(file.guide, file.reference))).toBeLessThan(24_000);
  });

  it.each(names)("%s holds only regular Markdown files", (guide) => {
    const folder = join(GUIDES, guide);
    const entries = readdirSync(folder, { withFileTypes: true });
    const directories = entries.filter((entry) => entry.isDirectory());
    expect(directories.map((entry) => entry.name)).toEqual(
      references(guide).length ? ["references"] : [],
    );
    const inside = directories.flatMap(({ name }) =>
      readdirSync(join(folder, name), { withFileTypes: true }),
    );
    const others = entries.filter((entry) => !entry.isDirectory());
    expect(others.map((entry) => entry.name)).toEqual(["SKILL.md"]);
    for (const entry of [...others, ...inside]) {
      // A symbolic link is not a regular file, so it cannot bring in a file from elsewhere.
      expect(entry.isFile() && entry.name.endsWith(".md"), entry.name).toBe(true);
    }
  });

  it.each(names)("%s links each of its references", (guide) => {
    const linked = [...text(guide).matchAll(/\]\((references\/[^)]+)\)/g)].map(([, path]) => path);
    expect([...new Set(linked)].sort()).toEqual(references(guide).sort());
  });

  it.each(files)(
    "$guide $reference links only to its own references and the docs guide",
    (file) => {
      const links = [...text(file.guide, file.reference).matchAll(/\]\(([^)]+)\)/g)];
      for (const [, link] of links) {
        if (!link.startsWith("https://")) {
          expect(references(file.guide)).toContain(link);
          continue;
        }
        const url = new URL(link);
        expect(url.origin + url.pathname).toMatch(/^https:\/\/docs\.openjii\.org\/guide\//);
        const page = join(APPS, "docs/content", url.pathname);
        const source = [`${page}.mdx`, join(page, "index.mdx")].find(existsSync);
        expect(source, link).toBeDefined();
        if (!source || !url.hash) continue;
        const anchors = [...readFileSync(source, "utf8").matchAll(/^#{2,6} (.+)$/gm)].map(
          ([, heading]) =>
            heading
              .toLowerCase()
              .replace(/[^\w\s-]/g, "")
              .trim()
              .replace(/\s/g, "-"),
        );
        expect(anchors, link).toContain(url.hash.slice(1));
      }
    },
  );
});

describe("Guide examples", () => {
  const light = (value?: unknown) => ({ label: "env", light_intensity: value });

  it.each([
    {
      guide: "multispeq",
      reference: undefined,
      family: "multispeq",
      expected: [{ _protocol_set_: [{ label: "env", environmental: [["light_intensity"]] }] }],
    },
    {
      guide: "multispeq",
      reference: "references/pulse-traces.md",
      family: "multispeq",
      expected: [
        {
          _protocol_set_: [
            {
              label: "Trace",
              pulses: [4, 3],
              pulse_distance: [1000, 1000],
              pulse_length: [[30, 30], [30]],
              pulsed_lights: [[3, 10], [3]],
              pulsed_lights_brightness: [[80, 80], [80]],
              detectors: [[1, 1], [1]],
            },
          ],
        },
      ],
    },
    { guide: "ambit", reference: undefined, family: "ambit", expected: [{ label: "temp" }] },
  ])("the $guide $reference protocol can be saved", ({ guide, reference, family, expected }) => {
    const code: unknown = JSON.parse(example("protocol", guide, reference));
    expect(code).toEqual(expected);
    expect(validateWrite(code, family, true, new Logger())).toBeUndefined();
  });

  it("the pulse trace has the readings and duration the text says", () => {
    const plan = schedule(
      JSON.parse(example("protocol", "multispeq", "references/pulse-traces.md")),
    );
    expect(plan).toMatchObject({ samples: 11, totalUs: 11_000 });
  });

  it("the ambient light macro reads its protocol's result and refuses bad ones", async () => {
    const outputs = await runMacro(example("macro", "multispeq"), [
      { data: { set: [{}, { label: "other", light_intensity: 700 }, light(312.75)] } },
      { data: { set: [light(0)] } },
      { data: { set: [light(-1)] } },
      { data: { set: [light()] } },
      { data: { set: [light(true)] } },
      { data: { set: [light(1), light(2)] } },
      { data: { set: [{}] } },
      { data: [{ set: [light(1)] }] },
      { data: { sample: [{ set: [light(5)] }] } },
    ]);
    expect(outputs).toEqual([
      { ppfd_umol_m2_s: 312.75, qc: "ok" },
      { ppfd_umol_m2_s: 0, qc: "ok" },
      { ppfd_umol_m2_s: null, qc: "invalid_light_intensity" },
      { ppfd_umol_m2_s: null, qc: "invalid_light_intensity" },
      { ppfd_umol_m2_s: null, qc: "invalid_light_intensity" },
      { ppfd_umol_m2_s: null, qc: "unexpected_env_count" },
      { ppfd_umol_m2_s: null, qc: "unexpected_env_count" },
      { ppfd_umol_m2_s: null, qc: "missing_set" },
      { ppfd_umol_m2_s: 5, qc: "ok" },
    ]);
  });

  it("the pulse trace macro averages light 3 at the end of phase 1", async () => {
    const trace = (data_raw: unknown[]) => ({ set: [{ label: "Trace", data_raw }] });
    const outputs = await runMacro(example("macro", "multispeq", "references/pulse-traces.md"), [
      { data: trace([1, 100, 2, 100, 30, 100, 50, 100, 900, 900, 900]) },
      { data: trace([1, 100, 2, 100, 30, 100, 50, 100]) },
      { data: trace([1, 100, 2, 100, true, 100, 50, 100, 900, 900, 900]) },
      { data: trace([1, 100, 2, 100, null, 100, 50, 100, 900, 900, 900]) },
      { data: trace([1, 100, 2, 100, -5, 100, 50, 100, 900, 900, 900]) },
      { data: trace([1, 100, 2, 100, 1e308, 100, 1e308, 100, 900, 900, 900]) },
      { data: { set: [{ label: "Trace" }] } },
      { data: { set: [] } },
      { data: { set: null } },
      { data: [trace([])] },
    ]);
    expect(outputs).toEqual([
      { mean_light3_counts: 40, qc: "ok" },
      { mean_light3_counts: null, qc: "unexpected_trace_length" },
      { mean_light3_counts: null, qc: "invalid_reading" },
      { mean_light3_counts: null, qc: "invalid_reading" },
      { mean_light3_counts: null, qc: "invalid_reading" },
      { mean_light3_counts: null, qc: "invalid_reading" },
      { mean_light3_counts: null, qc: "unexpected_trace_length" },
      { mean_light3_counts: null, qc: "unexpected_trace_count" },
      { mean_light3_counts: null, qc: "missing_set" },
      { mean_light3_counts: null, qc: "missing_set" },
    ]);
  });

  it("the leaf temperature macro keeps the sign and drops a failed sensor", async () => {
    const outputs = await runMacro(example("macro", "ambit"), [
      { data: { set: [{ label: "temp", leaf: 18.5, ambient: 21, reflect: 20 }] } },
      { data: { set: [{ label: "temp", leaf: 20, ambient: 20 }] } },
      { data: { set: [{ label: "temp", leaf: -273.15, ambient: 20 }] } },
      { data: { set: [{ label: "temp", leaf: -273.14, ambient: 20 }] } },
      { data: { set: [{ label: "temp", leaf: true, ambient: 20 }] } },
      { data: { set: [{ label: "temp", leaf: 20 }] } },
      { data: { set: [{ error: "timeout" }] } },
      { data: { set: [] } },
      { data: { set: null } },
      { data: [] },
    ]);
    expect(outputs).toEqual([
      { leaf_minus_ambient_c: -2.5, qc: "ok" },
      { leaf_minus_ambient_c: 0, qc: "ok" },
      { leaf_minus_ambient_c: null, qc: "invalid_temperature" },
      { leaf_minus_ambient_c: null, qc: "invalid_temperature" },
      { leaf_minus_ambient_c: null, qc: "invalid_temperature" },
      { leaf_minus_ambient_c: null, qc: "invalid_temperature" },
      { leaf_minus_ambient_c: null, qc: "device_error" },
      { leaf_minus_ambient_c: null, qc: "unexpected_set" },
      { leaf_minus_ambient_c: null, qc: "unexpected_set" },
      { leaf_minus_ambient_c: null, qc: "unexpected_set" },
    ]);
  });

  it("the spectrum macro keeps a provisional light value apart", async () => {
    const quality = {
      fault: false,
      saturated: false,
      analog_saturated: false,
      clipped: false,
      par_weight_fit: true,
      tier3_stored: true,
    };
    const spectrum = (v: unknown, flags = {}, other = {}) => ({
      schema: "ambit.spectrum/2",
      quality: { ...quality, ...flags },
      observations: { par: { v, u: "umol.m-2.s-1" } },
      ...other,
    });
    const row = (qc: string, value: number | null = null, provisional: number | null = null) => ({
      ppfd_umol_m2_s: value,
      ppfd_provisional_umol_m2_s: provisional,
      qc,
    });
    const flags = Object.keys(quality);
    const cases: [unknown, ReturnType<typeof row>][] = [
      [spectrum(312.75), row("ok", 312.75)],
      [spectrum(0), row("ok", 0)],
      [spectrum(312.75, { par_weight_fit: false }), row("provisional", null, 312.75)],
      [spectrum(0, { par_weight_fit: false }), row("provisional", null, 0)],
      [spectrum(5, { tier3_stored: false }), row("not_calibrated")],
      [spectrum(5, { par_weight_fit: false, tier3_stored: false }), row("not_calibrated")],
      ...["fault", "saturated", "analog_saturated", "clipped"].map(
        (flag): [unknown, ReturnType<typeof row>] => [
          spectrum(5, { [flag]: true, par_weight_fit: false }),
          row("optical_quality"),
        ],
      ),
      ...flags.flatMap((flag): [unknown, ReturnType<typeof row>][] => [
        [spectrum(5, { [flag]: undefined }), row("unknown_quality")],
        [spectrum(5, { [flag]: "garbage" }), row("unknown_quality")],
        [spectrum(5, { [flag]: 1 }), row("unknown_quality")],
      ]),
      [spectrum(-1, { par_weight_fit: false }), row("invalid_par")],
      [spectrum(true), row("invalid_par")],
      [spectrum("5"), row("invalid_par")],
      [spectrum(undefined), row("invalid_par")],
      [spectrum(5, {}, { observations: { par: { v: 5, u: "count" } } }), row("invalid_par")],
      [spectrum(5, {}, { observations: { par: { v: 5 } } }), row("invalid_par")],
      [spectrum(5, {}, { observations: null }), row("invalid_par")],
      [spectrum(5, {}, { quality: null }), row("missing_quality")],
      [spectrum(5, {}, { schema: "ambit.spectrum/1" }), row("other_schema")],
      [{}, row("other_schema")],
      [[], row("other_schema")],
    ];
    const outputs = await runMacro(
      example("macro", "ambyte", "references/light-from-a-spectrum.md"),
      cases.map(([data]) => ({ data })),
    );
    expect(outputs).toEqual(cases.map(([, output]) => output));
  });

  it("the macro guide lists exactly the built-in names the sandbox has", () => {
    const line = /^- Python macros on the web have only.*?Any other/m.exec(
      text("workbooks-and-macros"),
    )?.[0];
    const wrapper = readFileSync(join(SANDBOX, "wrappers/wrapper.py"), "utf8");
    const builtins = /"__builtins__": \{([^}]*)\}/.exec(wrapper)?.[1];
    const listed = [...`${line}`.matchAll(/`(\w+)`/g)].map(([, name]) => name);
    expect(listed.length).toBeGreaterThan(30);
    expect(listed).toEqual([...`${builtins}`.matchAll(/"(\w+)":/g)].map(([, name]) => name));
  });

  it("the baseline macro reads an earlier answer", async () => {
    const outputs = await runMacro(example("macro", "workbooks-and-macros"), [
      { data: { value: 12 }, ctx: { baseline: { answer: "10" } } },
      { data: { value: 0 }, ctx: { baseline: { answer: "0" } } },
      { data: { value: 12 }, ctx: { baseline: { answer: 10 } } },
      { data: { value: 12 }, ctx: { baseline: { answer: true } } },
      { data: { value: 12 }, ctx: { baseline: { answer: false } } },
      { data: { value: 12 }, ctx: { baseline: { answer: "" } } },
      { data: { value: 12 }, ctx: {} },
      { data: { value: 12 }, ctx: { baseline: { answer: "NaN" } } },
      { data: { value: 12 }, ctx: { baseline: { answer: "1e999" } } },
      { data: {}, ctx: { baseline: { answer: "10" } } },
      { data: { value: true }, ctx: { baseline: { answer: "10" } } },
      { data: { value: "12" }, ctx: { baseline: { answer: "10" } } },
      { data: [{ value: 12 }], ctx: { baseline: { answer: "10" } } },
    ]);
    expect(outputs).toEqual([
      { change_from_baseline: 2, qc: "ok" },
      { change_from_baseline: 0, qc: "ok" },
      { change_from_baseline: 2, qc: "ok" },
      { change_from_baseline: null, qc: "invalid_baseline" },
      { change_from_baseline: null, qc: "invalid_baseline" },
      { change_from_baseline: null, qc: "missing_baseline" },
      { change_from_baseline: null, qc: "missing_baseline" },
      { change_from_baseline: null, qc: "invalid_baseline" },
      { change_from_baseline: null, qc: "invalid_baseline" },
      { change_from_baseline: null, qc: "invalid_value" },
      { change_from_baseline: null, qc: "invalid_value" },
      { change_from_baseline: null, qc: "invalid_value" },
      { change_from_baseline: null, qc: "unexpected_measurement" },
    ]);
  });

  it("the Ambyte schedule is a command a workbook accepts", () => {
    const content = example("schedule", "ambyte", "references/schedules.md");
    expect(validateInlineCommand({ format: "yaml", content })).toEqual({
      ok: true,
      value: {
        schema: "jii.ambyte-schedule/v1-draft",
        jobs: {
          plot_spectrum: {
            schedule: { cron: "*/5 * * * *" },
            steps: [{ uses: "ambit/spectrum", with: { channels: [0], raw: true } }],
          },
        },
      },
    });
  });
});
