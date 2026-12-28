# Ambyte schedules

A schedule is a YAML file on the gateway. It says what to measure, on which heads and when. The gateway may run another schedule than the one in a workbook, so ask which one was installed before explaining gaps or counts.

## Patterns to start from

**Say this first about the qE pattern, or any protocol with `persist: true`.** Whoever manages the device must confirm, before using it, that the gateway switches the light off when a schedule is stopped or replaced. Older firmware can leave the light on a leaf. Firmware that switches it off resets all heads, and loses unfinished traces and traces still held on the heads.

JII publishes three example schedules in its public `ambyte-iot` repository. You cannot open it. Ask the researcher to paste the file.

| Pattern                         | What it does                                                                                                                                                           | Keep when adapting it                                                                                                                                                                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default, several heads          | A 45-pulse steady-state trace every minute, spectra every five minutes by day, saturating flashes every ten minutes by day, and extra traces around sunrise and sunset | The spare time in each minute. A longer trace makes jobs overlap.                                                                                                                                                                                                            |
| Fast light, one head            | A spectrum every second around daylight, and every ten minutes outside it                                                                                              | The separate fast and slow windows. Count their coverage separately. It uses the older spectrum, whose light value can read about 4.3 times too high. The main guide says when.                                                                                              |
| Energy-dependent quenching (qE) | The default pattern, plus induction and relaxation at 10:00 and 16:00 local time. One light reading comes before that whole sequence, not before each flash in it.     | The order of flashes and of light and dark parts. The last step, which switches the light off. `continue-on-error` on the earlier steps, so that a failed step alone does not skip the last one. The sequence takes several minutes, so some steady-state slots are skipped. |

## Example

One raw spectrum on channel 0 every five minutes:

```yaml schedule
schema: jii.ambyte-schedule/v1-draft
jobs:
  plot_spectrum:
    schedule:
      cron: "*/5 * * * *"
    steps:
      - uses: ambit/spectrum
        with:
          channels:
            - 0
          raw: true
```

- `raw: true` needs gateway firmware 2.6.0 or later. A head known to have firmware below 1.2.0 falls back to the older spectrum on its own channel, so one gateway can send both.
- A `cron` line has five fields. With six fields, the first one is seconds.
- Write plain indented YAML. The gateway does not accept `{ }` or `[ ]` lists.

## Check a plan

1. **Does it fit?** Add up how long the jobs take. The gateway runs one job at a time.
2. **What happens on overlap?** Decide if a late job is skipped or runs once afterwards.
3. **What if sunrise is unknown?** Solar times need the gateway's location. Decide what happens without it.
4. **What if a head does not answer?** Its rows are missing, not zero.

You cannot test a schedule. JII has a checker that compiles a schedule and simulates it for a date and place. Say that the draft still needs that check, and that passing it proves only that the file is valid for that firmware.
