# Bring a PhotosynQ method to openJII

Port the protocol, its own macro and an example measurement together. If one is missing, ask the researcher for it. You cannot read PhotosynQ projects or files on their computer.

## Steps

1. **Look in openJII first.** Search for the method by name. A workbook may already exist.
2. **Identify the pair.** Note the PhotosynQ protocol ID, the ID of the macro linked to it, and any revision or date. Matching names or IDs say nothing about how the trace is laid out. When links conflict, treat the pair as unresolved until a measurement confirms it.
3. **Keep the protocol as it is.** Use family `multispeq` and a JSON array.
4. **Read the old macro for its rules.** List its labels, conditions, slice positions, baselines, units, rounding and quality flags. They belong to that protocol version only.
5. **Check the input shape.** A PhotosynQ example can be nested deeper than an openJII measurement. In openJII, `json` is normally one measurement, and the steps of a `_protocol_set_` are under `json["set"]`. Check this in an actual result. Do not copy `json.sample[0]` into the new macro.
6. **Choose the language.** JavaScript works on the phone without a connection. In Python, the phone has only the standard library. ([Runtimes and available libraries](https://docs.openjii.org/guide/devices-protocols/writing-macros#runtimes-and-available-libraries))
7. **Compare on the same measurement.** Run the old and the new macro on it. Compare the steps in between before rounding, then the outputs. Write down the tolerance and every difference.

openJII's web runtimes have helpers with the PhotosynQ names, such as `MathMEAN`, `ArrayNth` and `GetProtocolByLabel`. The phone's Python does not. ([Helper utilities](https://docs.openjii.org/guide/devices-protocols/writing-macros#helper-utilities))

## Common mistakes

- **Taking the first step with a label.** A repeated step can use its label again. Look at every match.
- **Reusing slice positions.** Work them out again for the actual protocol, as `pulse-traces.md` in this guide shows.
- **Changing the calculation while porting.** Carry over what can be reproduced. Name each deliberate change, because it breaks comparison with older results.
- **Rounding in another place.** Keep the old order of rounding when comparing.

If the results differ and nobody can explain why, say so and do not present the port as equivalent.
