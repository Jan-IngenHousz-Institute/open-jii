# Light from an Ambyte spectrum

Use the light value in an `ambit.spectrum/2` result: `observations.par.v`, with its unit in `observations.par.u`. The spectral channels and the fluorescence signal are different quantities. Do not turn them into light yourself.

## How far to trust the value

Check in this order:

1. **Every flag is known.** `fault`, `saturated`, `analog_saturated`, `clipped`, `tier3_stored` and `par_weight_fit` in `quality` must each be true or false. If one is missing or something else, refuse the value. This means unknown, not uncalibrated.
2. **No optical problem.** Refuse the value if one of `fault`, `saturated`, `analog_saturated` or `clipped` is true.
3. **The unit** is `umol.m-2.s-1`. If not, refuse the value.
4. **The calibration:**

| `tier3_stored` | `par_weight_fit` | What to do                                                                                                     |
| -------------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| false          | true or false    | Refuse the value. This Ambit has no stored calibration for it and needs one.                                   |
| true           | false            | Use it as **provisional**, and say so next to every number. The channel weights are not yet fitted for Ambits. |
| true           | true             | Use it.                                                                                                        |

**Provisional is the normal state today, not a fault.** `par_weight_fit` stays false on every Ambit until JII has fitted the weights. Do not tell a researcher that their sensors are broken because of it, and do not ask them to recalibrate for it.

**Night and zero.** In the dark a channel can fall below its dark offset, which sets `clipped`. So a night reading can be refused. Do not replace it with `0`. A reported `0` does not prove darkness or a good reading either. If the light is `0` again and again, compare it with the spectral channels before using it.

These checks are strict. Keep the original results, so another rule can be applied later.

## Macro

Python. It always returns the same three names. The provisional value has its own column, so the warning stays with the number in a chart or an export:

```python macro
def read_par(event):
    def result(qc, value=None, provisional=None):
        return {
            "ppfd_umol_m2_s": value,
            "ppfd_provisional_umol_m2_s": provisional,
            "qc": qc,
        }

    if not isinstance(event, dict) or event.get("schema") != "ambit.spectrum/2":
        return result("other_schema")
    quality = event.get("quality")
    if not isinstance(quality, dict):
        return result("missing_quality")

    problems = ("fault", "saturated", "analog_saturated", "clipped")
    for flag in problems + ("tier3_stored", "par_weight_fit"):
        if quality.get(flag) is not True and quality.get(flag) is not False:
            return result("unknown_quality")
    if any(quality[flag] for flag in problems):
        return result("optical_quality")
    if not quality["tier3_stored"]:
        return result("not_calibrated")

    observations = event.get("observations")
    par = observations.get("par") if isinstance(observations, dict) else None
    if not isinstance(par, dict) or par.get("u") != "umol.m-2.s-1":
        return result("invalid_par")
    value = par.get("v")
    if value is True or value is False or not isinstance(value, (int, float)):
        return result("invalid_par")
    if not 0 <= value < float("inf"):
        return result("invalid_par")
    if not quality["par_weight_fit"]:
        return result("provisional", provisional=value)
    return result("ok", value=value)


return read_par(json)
```

- For now, expect `ppfd_provisional_umol_m2_s` to be filled and `ppfd_umol_m2_s` to be empty.
- Do not merge the two columns, and do not average across them.
- The macro can also run on traces and other results from the same gateway. Those rows get `other_schema`, so leave them out before counting or averaging.
