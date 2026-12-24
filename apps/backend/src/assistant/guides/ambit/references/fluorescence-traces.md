# Ambit fluorescence traces

## What an openJII chart shows

For an `ambit.trace/3` result, the Timeseries tab shows **Fluorescence / reference**: the 630 nm signal divided by its reference at the same time. This is a signal ratio, not Fv/Fm and not Phi2. Where a reference reading is zero, the chart uses the mean of the references above zero and says so. It shows a ratio only if signal and reference have the same times, at least one reference is above zero and none is negative. ([Ambit traces](https://docs.openjii.org/guide/experiments/workbooks#ambit-traces))

## Two result layouts

| Layout                               | Signal                     | Reference               |
| ------------------------------------ | -------------------------- | ----------------------- |
| Current, `schema` is `ambit.trace/3` | `series.fluo_630_signal.v` | `series.fluo_630_ref.v` |
| Earlier, no `schema`                 | `s_630`                    | `r_630`                 |

In the current layout, a series has its own times in `t`, or a start `t0` and a step `dt`, in seconds. Use these times, not the nominal frequency of the protocol. Check `schema` before reading any field, and do not mix the two layouts in one calculation.

## Calculate the ratio

1. Take the trace from the entry in `json["set"]` that has the expected `schema`.
2. Check that signal and reference have the same length and the same times.
3. Leave out every pair where signal or reference is 65535. Counts are capped there, so the ratio can be wrong. Report how many. The chart does not leave them out.
4. Choose a rule for a zero reference, and say which one you used. Leaving those pairs out can give other values than the chart.
5. Divide, and keep the original counts.

## From ratio to a yield

A yield such as Phi2 needs two known windows: the steady state, and the saturating flash. Find both from the pulse schedule that was actually sent, not from the shape of the curve.

`arrun` takes the number of segments, a persist flag, and eight bytes for each of 1 to 16 segments. They set the pulse count, frequency, actinic light and subsampling of each segment. If you cannot decode the segments, you cannot name the windows. Ask for the method description.

Without both windows, report the ratio over time and say that this kind of yield cannot be calculated.

## Not covered here

openJII's docs describe no reviewed macro for Phi2, Fv/Fm or NPQ from an Ambit trace, and this guide has no window definitions or quality limits for one. Do not make them up. Suggest asking a JII scientist.
