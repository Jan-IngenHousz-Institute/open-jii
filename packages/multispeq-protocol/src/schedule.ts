export const MODEL = "multispeq-1";
export const PROFILE = "v2/3.211";
export function matchesProfile(device?: {
  firmwareVersion?: string;
  raw?: Record<string, unknown>;
}) {
  return (
    device?.firmwareVersion === "3.211" &&
    (device.raw?.device_version === "2" || device.raw?.device_version === 2)
  );
}
export const headerFields = [
  "set_repeats",
  "v_arrays",
  "require_firmware",
  "share",
  "_protocol_set_",
  "protocol_id",
];
export const blockFields =
  `label averages averages_delay protocols protocols_delay measurements measurements_delay pulses pulsesize pulsedistance pulse_distance pulse_length act_background_light act1_lights act2_lights pulsed_lights nonpulsed_lights meas_lights act_intensities cal_intensities meas_intensities pulsed_lights_brightness nonpulsed_lights_brightness detectors environmental spad get_blank_cal get_ir_baseline get_offset autogain pre_illumination tcs_to_act par_led_start_on_open par_led_start_on_close energy_save_timeout energy_min_wake_time do_once do_when number_samples dw protocol_repeats recall indicator gs_air protocols_pre_delay set_light_intensity pulses_delay set_air_flow bleed_correction protocol_averages check_battery led_persist open_close_start indicate_red indicate_green set_led_delay message e_time s_time reset_start_time hello inc_ri mlx protocol_until`.split(
    " ",
  );
const integerFields = new Set([
  "measurements",
  "measurements_delay",
  "protocols_delay",
  "averages",
  "protocol_averages",
  "averages_delay",
  "do_once",
]);
const sensors = new Set(
  "light_intensity light_intensity_raw previous_light_intensity temperature relative_humidity co2 temperature_humidity_pressure temperature_humidity_pressure2 thp thp2 contactless_temp compass_and_angle thickness analog_read".split(
    " ",
  ),
);
export type Rule =
  | "base"
  | "layout"
  | "field.unknown"
  | "field.missing"
  | "field.integer"
  | "interval"
  | "light.range"
  | "sensor"
  | "reference"
  | "slot"
  | "channels"
  | "reuse"
  | "limit"
  | "never"
  | "runtime"
  | "clamp"
  | "serial"
  | "overlap"
  | "device";
export interface Finding {
  readonly rule: `multispeq.${Rule}`;
  readonly path: string;
  readonly related?: string;
  readonly suggestion?: string;
  readonly severity: "warning";
}
export interface Span {
  path: string;
  definition?: string;
  kind: "pulse" | "wait" | "illumination" | "unknown";
  durationUs: number;
  startUs: number | null;
  set: number;
  repeat: number;
  block: number;
  inner: number;
  average: number;
  cycle: number;
  label: string;
  lights: number[];
  detectors: number[];
  pulses: number;
  intervalUs: number;
}
export interface Occurrence {
  label: string;
  path: string;
  repeat: number;
  // Cumulative known work is still available after a device-dependent step.
  markerKnownUs?: number;
  first: number;
  end: number;
  samples: number;
}
type Obj = Record<string, unknown>;
function object(v: unknown): v is Obj {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
function array(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function pointer(base: string, key: string | number) {
  return base + "/" + String(key).replace(/~/g, "~0").replace(/\//g, "~1");
}
function blocks(value: unknown): value is Obj[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item: unknown) => object(item) && Object.keys(item).length > 0)
  );
}

// All dispatch paths, including saved snapshots, must check the actual payload.
// The optional strict editor schema can reject additional fields and expressions.
export function runnable(value: unknown, family: unknown = "multispeq"): value is Obj[] {
  return blocks(value) && (family !== "multispeq" || schedule(value).canRun);
}

function nonnegativeOrExpression(v: unknown) {
  return typeof v === "string"
    ? v.trim().length > 0
    : typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function typo(key: string, fields: string[]) {
  if (key.length > 48 || key.length < 5) return;
  return fields.find((field) => {
    let i = 0;
    while (i < key.length && key[i] === field[i]) i++;
    return (
      field.slice(i + 1) === key.slice(i) ||
      field.slice(i) === key.slice(i + 1) ||
      field.slice(i + 1) === key.slice(i + 1) ||
      (field[i] === key[i + 1] &&
        field[i + 1] === key[i] &&
        field.slice(i + 2) === key.slice(i + 2))
    );
  });
}
export function schedule(input: unknown) {
  const steps: Span[] = [],
    records: Occurrence[] = [],
    issues: Finding[] = [];
  const seen = new Set<string>();
  let totalUs = 0,
    pulseUs = 0,
    waitUs = 0,
    illuminationUs = 0,
    samples = 0,
    partial = false;
  const limit = new RangeError("Schedule budget exceeded");
  let budget = 40000;
  function work(n = 1) {
    budget -= n;
    if (budget < 0) throw limit;
  }
  function warn(rule: Rule, path: string, related?: string, suggestion?: string) {
    const key = rule + path;
    if (seen.has(key)) return;
    if (seen.size >= 200 && rule !== "limit") throw limit;
    seen.add(key);
    issues.push({ rule: `multispeq.${rule}`, path, related, suggestion, severity: "warning" });
  }
  let set = 0,
    repeat = 0,
    block = 0,
    inner = 0,
    average = 0,
    cycle = 0,
    label = "",
    distance = 0;
  function add(kind: Span["kind"], path: string, durationUs: number, details: Partial<Span> = {}) {
    work(5);
    if (!Number.isSafeInteger(totalUs + durationUs) || durationUs < 0) throw limit;
    steps.push({
      kind,
      path,
      durationUs,
      startUs: partial ? null : totalUs,
      set,
      repeat,
      block,
      inner,
      average,
      cycle,
      label,
      lights: [],
      detectors: [],
      intervalUs: 0,
      pulses: 0,
      ...details,
    });
    totalUs += durationUs;
    if (kind === "unknown") partial = true;
    if (kind === "pulse") pulseUs += durationUs;
    if (kind === "wait") waitUs += durationUs;
    if (kind === "illumination") illuminationUs += durationUs;
  }
  function unknown(path: string, reason: Rule = "runtime") {
    warn(reason, path);
    add("unknown", path, 0);
  }
  // Check every source block before spending the preview budget on repeats.
  function prepare(header: Obj, base: string, legacyBlocks?: unknown[]) {
    let uncheckedLight: string | undefined;
    const blocks = legacyBlocks ?? array(header._protocol_set_);
    const vars = array(header.v_arrays);
    const blockPath = (i: number) => (legacyBlocks ? "/" + i : base + "/_protocol_set_/" + i);
    function resolve(v: unknown, path: string) {
      work();
      if (typeof v === "number" && Number.isSafeInteger(v)) return { value: v };
      const m = typeof v === "string" && /^(#l|@[spn])(\d+)(?::(\d+))?$/.exec(v);
      if (!m) return;
      const [, kind, index] = m;
      const column = m.length > 3 && m[3] ? m[3] : undefined;
      const row = array(vars[Number(index)]);
      const target = base + "/v_arrays/" + index;
      if (kind === "#l" && row.length && column === undefined)
        return { value: row.length, definition: target };
      const col =
        kind === "@n"
          ? Number(column)
          : row.length
            ? (kind === "@p" ? inner : repeat) % row.length
            : 0;
      if (
        !row.length ||
        col >= row.length ||
        kind === "#l" ||
        (kind === "@n" ? column === undefined || index.length > 1 : column !== undefined)
      ) {
        warn("reference", path, target);
        return;
      }
      const item = row[col];
      return {
        value: typeof item === "number" && Number.isSafeInteger(item) ? item : undefined,
        definition: target + "/" + col,
      };
    }
    function checkFields(obj: Obj, path: string, fields: string[]) {
      for (const k of Object.keys(obj)) {
        work();
        if (!fields.includes(k)) {
          const suggestion =
            k === "averages_delay_ms" && fields === blockFields
              ? "averages_delay"
              : typo(k, fields);
          warn(
            "field.unknown",
            pointer(path, k),
            undefined,
            suggestion && !(suggestion in obj) ? suggestion : undefined,
          );
        }
      }
    }
    function checkValue(value: unknown, path: string, field: string, depth = 0) {
      work();
      if (depth > 32) throw limit;
      if (integerFields.has(field)) {
        if (!Number.isSafeInteger(value)) warn("field.integer", path);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((v: unknown, i) => checkValue(v, path + "/" + i, field, depth + 1));
        return;
      }
      if (field === "do_when" || field === "number_samples") {
        if (depth !== 1 || !Number.isInteger(value)) warn("field.integer", path);
        return;
      }
      if (field === "v_arrays" && typeof value === "string") {
        if (value.length > 15 || new TextEncoder().encode(value).length >= 16) warn("slot", path);
        return;
      }
      if (["label", "message", "recall", "protocol_id"].includes(field)) return;
      const n = resolve(value, path)?.value;
      if (field !== "pulsed_lights" && field !== "nonpulsed_lights") return;
      if (n !== undefined && (n < 0 || n > 10)) warn("light.range", path);
      // If expansion stops early, an unchecked repeat may still select another LED.
      const ref = typeof value === "string" && /^@[sp](\d+)$/.exec(value);
      if (ref && unsafeLightRows.has(Number(ref[1]))) uncheckedLight ??= path;
    }
    checkFields(header, base, headerFields);
    checkValue(header.v_arrays, base + "/v_arrays", "v_arrays");
    const unsafeLightRows = new Set<number>();
    vars.forEach((row, i) => {
      if (array(row).some((v) => typeof v === "number" && (v < 0 || v > 10)))
        unsafeLightRows.add(i);
    });
    blocks.forEach((b, i) => {
      work();
      const path = blockPath(i);
      if (!object(b)) {
        warn("layout", path);
        return;
      }
      if ("_protocol_set_" in b || Object.keys(b).length === 0) warn("layout", path);
      for (const key of ["pulses", "pulse_distance"]) {
        if (key in b && (!array(b[key]).length || !array(b[key]).every(nonnegativeOrExpression)))
          warn("base", path + "/" + key);
      }
      for (const key of ["pulsed_lights", "nonpulsed_lights"]) {
        const rows = b[key];
        if (
          key in b &&
          (!Array.isArray(rows) ||
            !rows.every((row: unknown) => Array.isArray(row) && row.every(nonnegativeOrExpression)))
        )
          warn("base", path + "/" + key);
      }
      checkFields(b, path, blockFields);
      const pulses = array(b.pulses);
      pulses.forEach((_, i) => {
        work();
        if (
          (i === 0 || i < array(b.nonpulsed_lights_brightness).length) &&
          i >= array(b.pulse_distance).length
        )
          warn("field.missing", path + "/pulse_distance/" + i);
        if (!array(array(b.pulsed_lights)[i]).length)
          warn("field.missing", path + "/pulsed_lights/" + i);
      });
      for (const [k, v] of Object.entries(b))
        if (blockFields.includes(k)) checkValue(v, pointer(path, k), k);
      array(b.environmental).forEach((row, j) => {
        const name = array(row)[0];
        if (typeof name !== "string" || !sensors.has(name))
          warn("sensor", path + "/environmental/" + j + "/0");
        else if (name === "analog_read" ? array(row).length !== 3 : array(row).length > 2)
          warn("sensor", path + "/environmental/" + j);
      });
    });
    return { header, base, blocks, blockPath, resolve, uncheckedLight };
  }
  function expand({ header, base, blocks, blockPath, resolve }: ReturnType<typeof prepare>) {
    function integer(v: unknown) {
      return typeof v === "number" && Number.isSafeInteger(v) ? v : 0;
    }
    function count(v: unknown, path: string, clamp = false) {
      if (v === undefined) return 1;
      const n = resolve(v, path)?.value;
      if (clamp && n !== undefined && n <= 0) return 1;
      if (!n || n < 0) {
        unknown(path);
        return 0;
      }
      return n;
    }
    function delay(
      v: unknown,
      path: string,
      kind: "illumination" | "wait" = "wait",
      lights: number[] = [],
    ) {
      if (v === undefined && kind === "wait") return;
      const result = resolve(v, path);
      if (result?.value === undefined || result.value < 0) {
        unknown(path, result?.value === undefined ? "runtime" : "serial");
        return;
      }
      if (result.value)
        add(kind, path, result.value * 1000, { definition: result.definition, lights });
    }
    repeat = inner = block = average = cycle = distance = 0;
    label = "";
    const originalBound = count(header.set_repeats, base + "/set_repeats");
    let bound = originalBound;
    let measurementDelay = 0,
      delayPath = "";
    const reached = new Set<number>();
    let boundChanged = false;
    for (repeat = 0; repeat < bound; repeat++) {
      work();
      for (block = 0; block < blocks.length; block++) {
        work();
        const b = blocks[block],
          path = blockPath(block);
        if (!object(b)) {
          partial = true;
          continue;
        }
        label = typeof b.label === "string" ? b.label : "";
        inner = average = cycle = 0;
        const when = array(b.do_when);
        work(when.length);
        const once = integer(b.do_once);
        if (b.do_when !== undefined) {
          if (!when.includes(repeat + 1)) continue;
        } else if (once !== 0 && once !== (once < 0 ? repeat - originalBound : repeat + 1))
          continue;
        reached.add(block);
        if (b.measurements !== undefined) {
          const next = integer(b.measurements) || 1;
          boundChanged ||= next !== bound;
          bound = next;
        }
        measurementDelay = integer(b.measurements_delay);
        delayPath = path + "/measurements_delay";
        const repeats = count(
          b.protocol_repeats ?? b.protocols,
          path + (b.protocol_repeats !== undefined ? "/protocol_repeats" : "/protocols"),
          true,
        );
        for (inner = 0; inner < repeats; inner++) {
          work();
          average = cycle = 0;
          const record: Occurrence = {
            first: steps.length,
            end: steps.length,
            label,
            path,
            repeat,
            samples: 0,
          };
          if ("e_time" in b) record.markerKnownUs = totalUs;
          records.push(record);
          for (const key of [
            "par_led_start_on_close",
            "par_led_start_on_open",
            "open_close_start",
            "protocol_until",
            "message",
          ]) {
            if (b[key] && (!Array.isArray(b[key]) || array(b[key]).length))
              unknown(
                path + "/" + key,
                key.startsWith("par_") || key === "open_close_start" ? "clamp" : "runtime",
              );
          }
          for (const key of [
            "autogain",
            "environmental",
            "spad",
            "get_blank_cal",
            "get_ir_baseline",
          ])
            if (b[key] && array(b[key]).length) unknown(path + "/" + key, "device");
          const pulseDelays = array(b.pulses_delay);
          work(pulseDelays.length);
          if (pulseDelays.some((v) => integer(v) > 0)) unknown(path + "/pulses_delay", "overlap");
          delay(b.protocols_pre_delay, path + "/protocols_pre_delay");
          const averages = count(
            integer(b.protocol_averages ?? b.averages) || 1,
            path + (b.protocol_averages !== undefined ? "/protocol_averages" : "/averages"),
          );
          for (average = 0; average < averages; average++) {
            work();
            cycle = 0;
            const pi = array(b.pre_illumination);
            if (pi.length) {
              const multi = Array.isArray(pi[0]);
              (multi ? pi : [pi]).forEach((tuple, j) => {
                work();
                const [led, , duration] = array(tuple);
                const source = path + "/pre_illumination/" + (multi ? j + "/" : "") + "2";
                const light = typeof led === "number" ? [led] : [];
                if (Array.isArray(duration))
                  duration.forEach((v: unknown, k) =>
                    delay(v, source + "/" + k, "illumination", light),
                  );
                else delay(duration, source, "illumination", light);
              });
            }
            delay(integer(b.averages_delay), path + "/averages_delay");
            const pulses = array(b.pulses);
            if (b.pulses !== undefined && !pulses.length)
              unknown(path + "/pulses", "field.missing");
            for (cycle = 0; cycle < pulses.length; cycle++) {
              work();
              if (array(b.nonpulsed_lights_brightness)[cycle] !== undefined) distance = cycle;
              const source = path + "/pulse_distance/" + distance;
              const distances = array(b.pulse_distance);
              if (distance !== cycle && distances[cycle] !== distances[distance])
                warn("reuse", path + "/pulses/" + cycle, source);
              const interval = resolve(distances[distance], source);
              const n = resolve(pulses[cycle], path + "/pulses/" + cycle)?.value;
              const row = (key: string) => {
                const items = array(array(b[key])[cycle]);
                work(items.length);
                return items.map((item, k) => {
                  const location = path + "/" + key + "/" + cycle + "/" + k;
                  const value = resolve(item, location)?.value;
                  if (key === "pulsed_lights" && value !== undefined && (value < 0 || value > 10))
                    warn("light.range", location);
                  return value ?? -1;
                });
              };
              const lights = row("pulsed_lights"),
                detectors = row("detectors");
              for (const key of ["detectors", "pulse_length", "pulsed_lights_brightness"]) {
                if (array(array(b[key])[cycle]).length !== lights.length)
                  warn("channels", path + "/" + key + "/" + cycle);
              }
              if (!lights.length) unknown(path + "/pulsed_lights/" + cycle, "field.missing");
              if (interval?.value === 0) warn("interval", source);
              if (interval?.value === undefined || interval.value < 0)
                unknown(
                  source,
                  interval?.value !== undefined || distances[distance] === undefined
                    ? "field.missing"
                    : "runtime",
                );
              if (n === undefined || n < 0)
                unknown(path + "/pulses/" + cycle, n === undefined ? "runtime" : "field.missing");
              if (
                !lights.length ||
                interval?.value === undefined ||
                interval.value < 0 ||
                !n ||
                n < 0
              )
                continue;
              const intervalUs = Math.max(1, interval.value);
              add("pulse", source, n * lights.length * intervalUs, {
                lights,
                detectors,
                pulses: n,
                intervalUs,
                definition: interval.definition,
              });
              if (average === 0) {
                const readings =
                  n * lights.filter((l, k) => l > 0 && Number(detectors[k]) > 0).length;
                samples += readings;
                record.samples += readings;
              }
            }
            if (average === 0) record.end = steps.length;
            if (average + 1 < averages) unknown(path + "/averages", "serial");
          }
          if (block + 1 < blocks.length || inner + 1 < repeats || repeat + 1 < bound)
            delay(integer(b.protocols_delay), path + "/protocols_delay");
        }
      }
      delay(measurementDelay, delayPath);
    }
    if (!partial && !boundChanged)
      blocks.forEach((_, i) => {
        if (!reached.has(i)) warn("never", blockPath(i));
      });
  }
  const prepared: ReturnType<typeof prepare>[] = [];
  let checked = false;
  try {
    const sets = Array.isArray(input) ? (input as unknown[]) : [input];
    if (!blocks(input)) {
      warn("layout", "");
      partial = true;
    }
    // Firmware wraps an old-style array once. Its members share repeat and wait state.
    if (Array.isArray(input) && !sets.some((item) => object(item) && "_protocol_set_" in item)) {
      prepared.push(prepare({}, "", sets));
    } else {
      for (set = 0; set < sets.length; set++) {
        work();
        const header = sets[set];
        if (!object(header)) continue;
        const path = Array.isArray(input) ? "/" + set : "";
        if ("_protocol_set_" in header) {
          if (!blocks(header._protocol_set_)) {
            warn("layout", path + "/_protocol_set_");
            partial = true;
          }
          prepared.push(prepare(header, path));
        } else {
          warn("layout", path);
          partial = true;
        }
      }
    }
    checked = true;
    for (set = 0; set < prepared.length; set++) expand(prepared[set]);
  } catch (e) {
    if (e !== limit) throw e;
    partial = true;
    const unsafe = prepared.slice(set).find((item) => item.uncheckedLight)?.uncheckedLight;
    if (unsafe) {
      if (seen.size < 200) warn("light.range", unsafe);
      checked = false;
    }
    warn("limit", "");
  }
  return {
    canRun:
      checked &&
      !issues.some(
        ({ rule }) =>
          rule === "multispeq.layout" ||
          rule === "multispeq.base" ||
          rule === "multispeq.light.range" ||
          rule === "multispeq.field.missing" ||
          rule === "multispeq.reference",
      ),
    model: MODEL,
    profile: PROFILE,
    setupUs: 10000,
    steps,
    records,
    issues,
    totalUs,
    pulseUs,
    waitUs,
    illuminationUs,
    samples,
    partial,
  };
}
export type Schedule = ReturnType<typeof schedule>;
