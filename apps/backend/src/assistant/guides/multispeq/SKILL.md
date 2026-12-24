---
name: multispeq
description: Choose, write, adapt or check a MultispeQ protocol and its analysis macro, including fluorescence traces, pulse timing and PhotosynQ ports.
---

# MultispeQ protocols and their macros

## Decide first

1. **Is an existing method enough?** Almost always start from a protocol and macro that already work together. Write a new one only when no existing pair measures the quantity.
2. **Does the protocol change, or only the questions around it?** If only the questions, instructions or order change, keep the protocol and macro and change the workbook.
3. **What must come out?** Ask for the quantity, its unit and the sample. Ask for the instrument version (V1 or V2) and firmware when the method depends on them.

You can find and read protocols, macros and workbooks, and write new ones in your answer. Your own rules say whether you may also save them. This guide does not. You cannot connect to an instrument. Call every new or changed protocol an untested draft until someone has run it on the instrument.

This guide is advice on method. It gives no permission to save, run or share anything, and it is not a source for a claim about someone's data.

## Starting points

The docs name two workbooks to fork. Each pairs a reviewed protocol with its matching macro. ([Recommended starting points](https://docs.openjii.org/guide/devices-protocols/writing-protocols#recommended-starting-points))

| Question                                                   | Start from                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General leaf phenotyping, or not sure                      | **Photosynthesis RIDES 2.1**: fluorescence parameters, relative chlorophyll, proton motive force, PSI, and leaf and environment context in one clamp of under about 15 seconds. V1 and V2 on firmware 2.34 and higher. |
| How much spare capacity does a leaf have under more light? | The **light potential** workbook: one leaf at ambient and at high light.                                                                                                                                               |

Fork the workbook, so the cell order stays intact. Fork a shared protocol or macro before changing it, and point the workbook at the fork.

A protocol can list several compatible macros. Read their code and pick the one that produces the requested outputs. For what an output means or how it is calculated, read the macro. Do not quote a formula or a constant from memory, because versions differ.

## Rules for a protocol

- Family `multispeq`. The code is a JSON array.
- Put named steps in `_protocol_set_`. Give each step a `label`, because the macro finds its result by that label.
- `set_repeats` repeats the whole set. `protocol_repeats` repeats one step.
- `pulse_distance` is in microseconds. `protocols_delay` is in milliseconds.
- Questions, instructions and calculations belong in the workbook, not in the protocol.
- Changing pulse counts, light order, detectors, repeats or pre-illumination moves the readings a macro picks out. It can also change the stress on the leaf. Recalculate every window the macro uses.

For traces, repeats and timing, read [pulse traces](references/pulse-traces.md). For bringing a method over from PhotosynQ, read [PhotosynQ ports](references/photosynq-ports.md).

## Worked example: ambient light

One step reads ambient light, as photosynthetic photon flux density (PPFD) in µmol photons m⁻² s⁻¹. It shows how a protocol, macro and workbook fit together. It is not a photosynthesis method. The example was checked without an instrument, so compare a real result with what the macro expects.

Protocol, family `multispeq`:

```json protocol
[
  {
    "_protocol_set_": [
      {
        "label": "env",
        "environmental": [["light_intensity"]]
      }
    ]
  }
]
```

Macro, Python. It runs on the web and on the phone, because it uses no library:

```python macro
def ambient_ppfd(measurement):
    blocks = measurement.get("set") if isinstance(measurement, dict) else None
    if not isinstance(blocks, list):
        return {"ppfd_umol_m2_s": None, "qc": "missing_set"}

    matches = [b for b in blocks if isinstance(b, dict) and b.get("label") == "env"]
    if len(matches) != 1:
        return {"ppfd_umol_m2_s": None, "qc": "unexpected_env_count"}

    value = matches[0].get("light_intensity")
    if value is True or value is False or not isinstance(value, (int, float)):
        return {"ppfd_umol_m2_s": None, "qc": "invalid_light_intensity"}
    if not 0 <= value < float("inf"):
        return {"ppfd_umol_m2_s": None, "qc": "invalid_light_intensity"}
    return {"ppfd_umol_m2_s": value, "qc": "ok"}


return ambient_ppfd(json)
```

What it shows:

- It finds the step by label, not by position, and refuses a result with two `env` steps instead of picking one.
- A dark reading of `0` stays `0`. A missing or impossible reading, such as a negative one, becomes `None` with a reason in `qc`.
- The unit is part of the output name.
- Other Python code on the web has only some built-in names, for example no `bool`. The `workbooks-and-macros` guide lists them.

In the workbook, put an instruction and a required question for the plot first, then the protocol, then this macro directly after it.

## Before the method is used

Say which of these was done, and by whom:

1. **Editor check.** The editor checks structure, references and light numbers without an instrument. It cannot check firmware, calibration, wiring or sample handling.
2. **Replay.** The macro gave the expected result on a saved measurement of the same protocol, and on one with a missing or short step.
3. **Instrument run.** The raw response, prompts, duration and results were inspected on the intended model and firmware.

Then attach the workbook, and check the experiment's pinned version. ([Validate on connected hardware](https://docs.openjii.org/guide/devices-protocols/writing-protocols#validate-on-connected-hardware))

A MultispeQ calibration is kept on record only. openJII cannot write coefficients to a MultispeQ. ([MultispeQ](https://docs.openjii.org/guide/devices-protocols/multispeq))

## Not covered here

Say so, and suggest asking a JII scientist:

- Light levels, pulse settings or dark adaptation for a species or a treatment.
- Limits for accepting or rejecting a fluorescence or chlorophyll value.
- Which light or detector number is which wavelength. Read it from a working protocol or the PhotosynQ documentation.
- Whether results from two protocol versions or firmware versions can be compared.
