---
name: ambit
description: Measure with an Ambit leaf sensor connected by cable, covering its protocols and commands, macros for leaf temperature and light, and fluorescence traces.
---

# Ambit, connected directly

## Decide first

1. **Is the Ambit connected to a computer or phone by cable?** Then use this guide. If an Ambyte gateway collects its data unattended, use the `ambyte` guide.
2. **What is measured?** Leaf temperature, light, or a fluorescence trace. Each has its own command and result.
3. **Which firmware?** Fields differ between versions. Ask for the firmware and a raw result before writing a macro for an existing setup.

You can find and read protocols, macros and workbooks, and write new ones in your answer. Your own rules say whether you may also save them. This guide does not. You cannot connect to an Ambit. Call every new or changed protocol an untested draft until someone has run it.

This guide is advice on method. It gives no permission to save, run or share anything, and it is not a source for a claim about someone's data.

## Protocol cell or command cell?

|                         | Protocol cell                                    | Command cell                                             |
| ----------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Use for                 | A measurement that a macro analyses              | One spot reading or a check, such as `hello`             |
| Content                 | An array of objects, family `ambit`              | Text such as `hello`, or JSON or YAML                    |
| Leaf temperature result | `leaf`, `ambient`, `reflect` under `json["set"]` | From a text command: `objectC`, `ambientC`, `objectRawC` |

A text command gives other field names than a protocol, so check the macro again after such a change. A JSON or YAML command with the same array gives the same fields as the protocol. In a web workbook a protocol must be an array of objects. ([Target the right device family](https://docs.openjii.org/guide/devices-protocols/writing-protocols#target-the-right-device-family))

Do not put `set_` commands or `clean_nvs` in a measurement. They change or erase the calibration stored on the Ambit. Calibration has its own procedure. ([Calibration](https://docs.openjii.org/guide/devices-protocols/calibration))

## Rules for an Ambit protocol

- `label` holds the command itself, with its arguments separated by commas. Keep the exact spelling and capitals: `PAR` and `get_par` are different commands.
- Each command gives one entry in `set`, in order. `protocol_repeats` gives several entries in a row.
- A failed command can leave `error` inside its entry while the rest succeeds. Check every entry.

## Commands

| Command   | Gives                                                        | Take care                                                                                                                                                                  |
| --------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `temp`    | Leaf, ambient and reflected temperature in °C                | `ambient` is the sensor's own temperature, not the air in the canopy.                                                                                                      |
| `get_par` | Light value without the stored coefficient, and ten channels | Not calibrated. The channels are scaled values, not raw counts.                                                                                                            |
| `PAR`     | Light value with the stored coefficient, and ten channels    | Can read about 4.3 times too high, see below. The channels are scaled values, not raw counts. Do not mix it with an Ambyte's raw spectrum, which uses another calibration. |
| `arrun`   | A fluorescence trace                                         | Read [fluorescence traces](references/fluorescence-traces.md).                                                                                                             |

## `PAR` can read too high

After JII's calibration, `PAR` can read **about 4.3 times too high** for as long as the Ambit's old light coefficient is still at 1.0.

- Tell the researcher this before using such a value. Do not report it as light.
- Do not divide by 4.3. The factor is approximate, and each Ambit has its own calibration.
- Ask when and how the Ambit was calibrated before the reading. If nobody knows, treat the value as unconfirmed.
- A light coefficient written from openJII after that replaces the 1.0, so later readings are another case. The device's **Calibration** tab shows what was written, when, and whether it was confirmed. Approved alone does not mean written.

**Zero can mean a failed sensor.** When the light sensor fails, `PAR` and `get_par` return light `0` and ten channels of `0`, without an error. If everything is zero, say that it can be darkness or a failed reading, and leave it out of averages until that is clear.

## Worked example: leaf minus ambient temperature

Protocol, family `ambit`:

```json protocol
[{ "label": "temp" }]
```

Macro, Python. It runs on the web and on the phone:

```python macro
def temperature_difference(measurement):
    blocks = measurement.get("set") if isinstance(measurement, dict) else None
    if not isinstance(blocks, list) or len(blocks) != 1 or not isinstance(blocks[0], dict):
        return {"leaf_minus_ambient_c": None, "qc": "unexpected_set"}
    block = blocks[0]
    if "error" in block:
        return {"leaf_minus_ambient_c": None, "qc": "device_error"}
    leaf = block.get("leaf")
    ambient = block.get("ambient")
    for value in (leaf, ambient):
        if value is True or value is False or not isinstance(value, (int, float)):
            return {"leaf_minus_ambient_c": None, "qc": "invalid_temperature"}
        if not -273.15 < value < float("inf"):
            return {"leaf_minus_ambient_c": None, "qc": "invalid_temperature"}
    return {"leaf_minus_ambient_c": round(leaf - ambient, 2), "qc": "ok"}


return temperature_difference(json)
```

- Leaf 18.5 and ambient 21 give −2.5: the leaf reads cooler than the sensor itself. Keep the sign.
- Equal temperatures give `0`, which is a real result.
- The sensor reports −273.15 when a reading failed. That becomes `None`, not a very cold leaf.
- Other Python code on the web has only some built-in names, for example no `bool`. The `workbooks-and-macros` guide lists them.

In the workbook, ask for the leaf first, then run the protocol, then this macro directly after it.

## Before the method is used

1. Replay the macro on a result with a known answer, and on a failed or partial one.
2. Run it on the Ambit. Compare the raw response, units and firmware with what the macro expects.
3. Say which of the two was done. A replay does not test the instrument.

## Not covered here

Say so, and suggest asking a JII scientist:

- `arrun` settings for a species or a question.
- Limits for a good temperature, light or fluorescence reading.
- How leaf minus ambient temperature relates to transpiration or stress.
- What the real light was behind a `PAR` value that reads too high.
