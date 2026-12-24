# MultispeQ pulse traces

Use this to work out which raw readings belong to which pulse phase, or to check a macro after a protocol change.

## Which run does a value belong to?

| In the protocol    | Meaning                                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `set_repeats`      | The whole `_protocol_set_` runs this many times.                                                           |
| `protocol_repeats` | One step runs this many times before the next step.                                                        |
| `do_once`          | `1` runs the step only in the first set repeat, `-1` only in the last.                                     |
| `do_when`          | A list of set repeats, counted from 1, in which the step runs.                                             |
| `@s0`              | The value in `v_arrays[0]` for this set repeat. It starts again at the first value when the list runs out. |
| `@p0`              | The same, counted by the step's own repeats.                                                               |
| `@n0:2`            | Always entry 2 of `v_arrays[0]`, counted from 0.                                                           |
| `#l0`              | The length of `v_arrays[0]`.                                                                               |

The same label can appear once per set repeat. Match each result to its repeat and its applied light setting. Taking the first match silently drops the other conditions. If one is missing, report a partial run.

## Which readings belong to which phase?

Each entry in `pulses` is one phase. Every pulse goes through that phase's lights in order, and a light that is on and has a detector gives one reading.

**Readings in a phase = number of pulses × lights that are on and have a detector.**

This is how the editor's preview counts. If a detector is paired with light `0`, ask for a real result, because the count can differ.

An example with two phases. The light and detector numbers only show the layout. This is not a method, and it was checked without an instrument.

```json protocol
[
  {
    "_protocol_set_": [
      {
        "label": "Trace",
        "pulses": [4, 3],
        "pulse_distance": [1000, 1000],
        "pulse_length": [[30, 30], [30]],
        "pulsed_lights": [[3, 10], [3]],
        "pulsed_lights_brightness": [[80, 80], [80]],
        "detectors": [[1, 1], [1]]
      }
    ]
  }
]
```

- Phase 1: 4 pulses × 2 lights = 8 readings, positions 0 to 7. Light 3 is at 0, 2, 4 and 6, light 10 at 1, 3, 5 and 7.
- Phase 2: 3 pulses × 1 light = 3 readings, positions 8 to 10. It starts at 8, not at 4.
- Total: 11 readings, 11 milliseconds of pulses.

A macro that averages light 3 over the last two pulses of phase 1:

```python macro
blocks = json.get("set") if isinstance(json, dict) else None
if not isinstance(blocks, list):
    return {"mean_light3_counts": None, "qc": "missing_set"}

traces = [b for b in blocks if isinstance(b, dict) and b.get("label") == "Trace"]
if len(traces) != 1:
    return {"mean_light3_counts": None, "qc": "unexpected_trace_count"}

raw = traces[0].get("data_raw")
if not isinstance(raw, list) or len(raw) != 11:
    return {"mean_light3_counts": None, "qc": "unexpected_trace_length"}

light3 = raw[0:8:2]
window = light3[-2:]
for value in window:
    if value is True or value is False or not isinstance(value, (int, float)):
        return {"mean_light3_counts": None, "qc": "invalid_reading"}
    # Also refuses NaN and infinity, and keeps the sum finite.
    if not 0 <= value < 1e300:
        return {"mean_light3_counts": None, "qc": "invalid_reading"}
return {"mean_light3_counts": sum(window) / len(window), "qc": "ok"}
```

## Check every window

For each window a macro uses, write down the start, the stop, the light, the expected length and why it stands for the quantity.

- Refuse a short trace before calculating a mean.
- The right length does not prove the right channel. Compare against a real capture, because the order can differ from the calculation.
- Keep the original counts. A chart that scales each trace separately is good for finding phases, not for calculating.
- Compare steps one at a time, for example Fs and Fm′ before the yield. Handle a zero denominator, and look for saturation and missing phases.
- After a new pulse schedule, an old capture no longer fits. Ask for a new one.

## How long does it take?

The editor's timing preview adds up pulses, waits and pre-illumination. It uses the MultispeQ v2 profile for firmware 3.211. Sensors, the clamp and data transfer take extra time, so the real run is longer. ([Read the timing preview](https://docs.openjii.org/guide/devices-protocols/writing-protocols#read-the-timing-preview))

To compare the schedule with the instrument's clock, the protocol needs `e_time` steps before and after the part of interest. They cannot be added to an old result. ([Compare calculated and measured time](https://docs.openjii.org/guide/experiments/workbooks#compare-calculated-and-measured-time))
