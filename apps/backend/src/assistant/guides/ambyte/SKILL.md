---
name: ambyte
description: Plan or check unattended Ambyte gateway measurements with Ambit heads, covering schedules, result types, light and fluorescence data, and daily averages.
---

# Ambyte gateway measurements

## Decide first

1. **Unattended or by hand?** An Ambyte is a gateway that collects from Ambit heads over time and sends the results to openJII. For an Ambit on a cable, use the `ambit` guide.
2. **Plan or analyse?** For a plan, ask what should be measured, how often, by day or night, and on which heads. For existing data, first find out which schedule and firmware produced it.
3. **Which results are in the table?** Look at the `schema` of the results before choosing a calculation. One gateway sends several kinds.

You can read the data an Ambyte has sent, read its workbook and macros, and draft a schedule. You cannot reach a gateway or install a schedule. Whoever manages the device does that.

This guide is advice on method. It gives no permission to save, run or share anything, and it is not a source for a claim about someone's data.

## How data gets into openJII

- **Live.** The device is registered, holds credentials, and is onboarded to an experiment. It then sends measurements by itself. ([Continuous sensors](https://docs.openjii.org/guide/devices-protocols/continuous-sensors))
- **By upload.** An Ambyte folder can be uploaded to a data table. ([Uploading data](https://docs.openjii.org/guide/data-analysis/uploading-data))
- **From a web workbook, for testing.** A command cell in YAML format is sent to a connected device. The mobile app does not measure with an Ambyte. ([Ambyte support by surface](https://docs.openjii.org/guide/devices-protocols/continuous-sensors#ambyte-support-by-surface))

Never ask for a device's credentials or repeat them in the chat.

## Result types

| `schema`           | Holds                                                           | Take care                                                                                                        |
| ------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ambit.trace/3`    | A fluorescence trace                                            | Match signal and reference by time.                                                                              |
| `ambit.spectrum/2` | Raw spectrum, a light value and quality flags                   | The light value is provisional for now. Read [light from a spectrum](references/light-from-a-spectrum.md) first. |
| `ambit.spectrum/1` | The older spectrum                                              | Its light value can read about 4.3 times too high, see below. Never average it with version 2.                   |
| No `schema`        | The earlier layout. New firmware also uses it for some results. | Read the field names from the rows. Do not take it as a sign of age.                                             |

For a schedule, or how often things are measured, read [schedules](references/schedules.md). For light from a spectrum, read [light from a spectrum](references/light-from-a-spectrum.md).

## Older spectrum: light can read too high

This concerns `ambit.spectrum/1`, and rows without a `schema` that hold `data.spec` and `data.par`. After JII's calibration, their light value can read **about 4.3 times too high** for as long as the Ambit's old light coefficient is still at 1.0.

- Tell the researcher this before using such a value. Do not report it as light.
- Do not divide by 4.3. The factor is approximate, and each Ambit has its own calibration.
- Ask when and how the Ambit was calibrated before the reading. If nobody knows, treat the value as unconfirmed.
- A light coefficient written from openJII after that replaces the 1.0, so later readings are another case.
- For new measurements, use the raw spectrum, `ambit.spectrum/2`.

**Zero can mean a failed sensor.** The older spectrum has no error flag: a failed reading gives light `0` and ten channels of `0`, as darkness can. Leave such rows out of averages until it is clear which one it was. The raw spectrum marks a failure in `quality.fault`.

## Fluorescence and daily averages

1. Divide signal by reference **within each reading**, then average. Averaging first can give another answer. For readings (10, 5) and (30, 10), the ratios are 2 and 3, and the mean is 2.5.
2. Leave out pairs where signal or reference is 65535. Counts are capped there, so the ratio can be wrong.
3. Choose a rule for a missing or zero reference, such as leaving the pair out, and say which one you used.
4. Report how many pairs the average rests on, and how many were left out for each reason.
5. Keep steady-state readings and flashes apart.
6. Keep the head, plot and measurement type apart when comparing plants. An average over all heads describes the gateway, not a plant.
7. Ask what should count equally before calling something a daily average: each reading, each trace or each head. Otherwise long or frequent traces count more.
8. Use the times in the data, not the planned frequency. Check the time zone before calling a date a field day.

When the chart in a workbook can show a ratio, it fills a zero reference with the mean of the references above zero, and it keeps pairs with 65535. So it can differ from your average. The result is a signal ratio, not Fv/Fm. ([Ambit traces](https://docs.openjii.org/guide/experiments/workbooks#ambit-traces))

## Check who measured what

- Which head, channel and plot belong together is often recorded outside the readings. Ask for that list. Do not work it out from the order of the rows.
- Older rows stored as `ambyte` can hold data from an Ambit. openJII keeps them as they were. ([Continuous sensors](https://docs.openjii.org/guide/devices-protocols/continuous-sensors#see-the-devices-behind-an-experiment))
- Fewer rows than planned can mean skipped slots, a head that did not answer, or a silent device. The experiment's Devices tab shows what was sent day by day over the last 30 days, and can lag behind.
- The gateway adds the workbook version when it sends a reading, from the schedule that is active then. A reading that waited on the gateway can carry a later version than the one it was measured with. Compare the times before saying which method produced it.

## A macro result is missing

In the raw data table, `workbook_version_id` holds the version of a row, and `macros` lists the macros that apply to it. Each of them can be empty.

- **The macro is not in `macros`:** the platform does not run it for that row. The installed schedule can hold a rule for each macro. A rule for `ambit.spectrum/1` does not match `ambit.spectrum/2`, and a macro without a rule applies to every row. Compare the `schema` of the row with the installed rules, and ask whoever manages the device for them.
- **The macro is in `macros`:** look at the error column of its results table. If the row has no workbook version, the platform runs the macro's current code.

## Not covered here

Say so, and suggest asking a JII scientist:

- How often to measure for a given question, and how many heads per plot.
- A reviewed calculation of Phi2 or NPQ from Ambyte traces.
- What the real light was behind an older spectrum that reads too high.
