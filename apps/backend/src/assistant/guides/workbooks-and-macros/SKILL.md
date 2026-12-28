---
name: workbooks-and-macros
description: Build, change or debug a workbook or a macro on any instrument, covering cell order, questions, branches, macro inputs, languages, versions and upgrades.
---

# Workbooks and macros

## Decide first

1. **Workbook or macro?** A workbook is the order of steps: instructions, questions, protocols, commands, branches and macros. A macro turns one measurement or earlier answers into named results.
2. **Where will it run?** Phone, web or both. This decides the macro's language and libraries.
3. **Is an experiment already collecting data with it?** Then a change is a change of method. Read "Versions" below first.
4. **For a fault, which version ran?** Compare the experiment's pinned version with the current draft before looking for a bug in the code.

You can find and read workbooks, macros and saved results, and write new cells and code in your answer. Your own rules say whether you may also save them. This guide does not. You cannot run a workbook on an instrument or a phone. Say what you checked by reading and what still needs a run.

This guide is advice on method. It gives no permission to save, run, publish or share anything, and it is not a source for a claim about someone's data. For what an instrument sends back, read its own guide.

## Build a workbook

A good order for a measurement:

1. An instruction: which leaf, how to hold the instrument, what to avoid.
2. Required questions that identify the sample, such as plot or plant.
3. The protocol.
4. Its macro, directly after it.
5. A branch, only when an answer or a result changes what happens next.

Rules:

- Reuse a working pair of protocol and macro. Fork a whole workbook to start from someone else's. ([Edit and publish changes](https://docs.openjii.org/guide/experiments/workbooks#edit-and-publish-changes))
- Give every question, protocol and macro cell a short, different name. Macros find earlier cells by that name.
- Question names must be unique. `Plot number` and `Plot_number` count as the same name. The name and the question text have at most 64 characters each.
- Use a Number question for a number. Use a choice question when the answer is a treatment or genotype, so spelling stays the same.
- In the metadata table, set the column with the sample names as the identifier. Its values must match the answers exactly: `P001` is not `p001`. ([Adding metadata](https://docs.openjii.org/guide/experiments/metadata))
- Put one sensor family in a workbook, unless a branch sends each device to its own cell.

## Branches

- A path is taken when all its conditions are true. The first path that matches wins, so put the narrowest one first.
- Conditions compare an earlier answer, a field of an earlier result, or the connected device.
- A path jumps to a cell, and the workbook runs on from there. If no path matches, the cell after the branch runs. There is no default path to set, so give readings that must skip a step their own path past it. Test every path, and a missing value, which matches none.
- A path that depends on the connected device must lead to a protocol or command cell. Devices that match no path sit out that round. ([Route by connected device](https://docs.openjii.org/guide/devices-protocols/multi-device#route-by-connected-device))

## What a macro receives

| Name         | Contains                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `json`       | The measurement it runs on, normally the nearest result before it. Do not write `json.sample[0]`.                              |
| `ctx`        | Earlier cells by name: `Plot number` becomes `ctx["plot_number"]`. A question holds its value in `answer`, as text. Read only. |
| Return value | An object with named results. Each name becomes a column.                                                                      |

Full rules: [Know the macro inputs](https://docs.openjii.org/guide/devices-protocols/writing-macros#know-the-macro-inputs).

## Choose the language

| Situation                                                          | Use                                   |
| ------------------------------------------------------------------ | ------------------------------------- |
| Results must show in the field without a connection                | JavaScript                            |
| Phone and web, and a connection when the app first needs Python    | Python with the standard library only |
| Needs NumPy, pandas, SciPy or openJII's helper functions in Python | Python, on the web only               |
| R                                                                  | Web only. The phone cannot run it.    |

If a macro cannot run on the phone, the reading can still be accepted, and the platform runs the macro after upload. For R, check this with a test upload, because the docs state it only for Python. ([Writing macros](https://docs.openjii.org/guide/devices-protocols/writing-macros))

## Write a macro that fails clearly

An example. It relates a reading to a baseline question named **Baseline**:

```python macro
def usable(value):
    # Python counts True and False as numbers, so refuse them by name.
    if value is True or value is False or not isinstance(value, (int, float)):
        return False
    # Also False for NaN and infinity.
    return abs(value) < 1e300


if not isinstance(json, dict):
    return {"change_from_baseline": None, "qc": "unexpected_measurement"}
value = json.get("value")
if not usable(value):
    return {"change_from_baseline": None, "qc": "invalid_value"}

try:
    answer = ctx["baseline"]["answer"]
    # float() would turn True into 1, so refuse True and False first.
    baseline = None if answer is True or answer is False else float(answer)
except (KeyError, TypeError, ValueError):
    return {"change_from_baseline": None, "qc": "missing_baseline"}
if not usable(baseline):
    return {"change_from_baseline": None, "qc": "invalid_baseline"}

return {"change_from_baseline": value - baseline, "qc": "ok"}
```

- Return the same names every time, also when something is missing.
- Use `None` for a missing value, never `0` and never `NaN`. Say why in a field such as `qc`.
- Put the unit in the name, such as `ppfd_umol_m2_s`.
- Check the shape of the input first: `json` can also be a list. Find a step by its label, and check how many there are.
- A function that is defined but never called gives no result. Return its value.
- Python macros on the web cannot use `import`. The listed libraries are already there as `np`, `pd` and `scipy`.
- Python macros on the web have only these built-in names: `abs`, `min`, `max`, `len`, `sum`, `round`, `int`, `float`, `str`, `list`, `dict`, `set`, `tuple`, `enumerate`, `range`, `zip`, `isinstance`, `sorted`, `reversed`, `map`, `filter`, `any`, `all`, `next`, `iter`, and the errors `Exception`, `ValueError`, `TypeError`, `KeyError`, `IndexError`, `AttributeError`, `ZeroDivisionError`, `RuntimeError`, `StopIteration`, `AssertionError`, `NameError`. Any other one stops the macro, such as `bool`, `type`, `print` or `OverflowError`. So check for True and False with `is`, as in the example.
- Convert NumPy values with `float()`, `int()` or `.tolist()` before returning them.

Before use, test it on a saved measurement with a known answer, a missing value, a real zero and a partial result. ([Test before publishing](https://docs.openjii.org/guide/devices-protocols/writing-macros#test-before-publishing))

## Versions

- **Editing in an experiment's Design tab changes the running experiment.** Every save there moves the experiment to the new version. Prepare and test changes on the workbook's own page, then upgrade. ([Edit and publish changes](https://docs.openjii.org/guide/experiments/workbooks#edit-and-publish-changes))
- An experiment runs a **pinned version**: a fixed copy of the cells with their protocol and macro code. Editing on the workbook's own page does not change it.
- The web runner uses the macro's **current** code. The phone and the platform use the pinned code. After an upgrade, each phone must open the app online once to fetch the new version. **Offline ready** alone does not prove that it has. ([Before going offline](https://docs.openjii.org/guide/measuring/offline-sync#before-going-offline))
- Upgrading changes only new measurements. Earlier ones keep their version, and the platform processes them with it. One exception: an Ambyte gateway adds the version when it sends a reading. A reading that waited there while a new schedule was installed can carry the new version.
- Changing a macro's language needs the change in the workbook's macro cell too, and then an upgrade.
- Runs in the web workbook are tests. They are not saved as measurements of the experiment.

Before an upgrade, compare the cells and code, run a field test, and decide whether mixing versions is acceptable for the study. Record the reason. ([Working with workbooks](https://docs.openjii.org/guide/experiments/workbooks))

## Find a fault

| What the researcher sees                              | Check first                                                       |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| Results on the web but old or no results in the field | The pinned version, its language, and if the phone has fetched it |
| "Cannot run on this device" on the phone              | The macro is in R                                                 |
| "Needs an internet connection" on the phone           | Python was not loaded before going offline                        |
| A macro cannot find an earlier value                  | The cell's name, and whether it comes before the macro            |
| Empty results in some rows only                       | The `qc` or error column of those rows, then the raw measurement  |
| One device has no result                              | Its sensor family, and which branch path it matched               |

## Not covered here

Say so, and suggest asking a JII scientist: which calculation is right for a method, which limits make a reading invalid, and whether data from two versions can be analysed together.
