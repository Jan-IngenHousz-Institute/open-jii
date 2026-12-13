# Analytics

What the Lab learns about how its screens are used, only from people who agreed to it.

## Language

**Consent**:
A visitor's recorded choice to allow or refuse product analytics. Nothing is collected before an allow.
_Avoid_: Tracking permission, cookie acceptance

**Product event**:
A named, sanitised record of a screen view or action, such as a workflow completed, sent only after consent.
_Avoid_: Telemetry (telemetry is instrument data), log, metric

**Ingest proxy**:
The Lab's own endpoint that forwards product events to the analytics provider, so browsers never contact it directly.
_Avoid_: Tracker, beacon

**Withdrawal**:
Revoking consent, which stops pending events and resets the anonymous identifiers.
_Avoid_: Opt-out (as a noun), unsubscribe
