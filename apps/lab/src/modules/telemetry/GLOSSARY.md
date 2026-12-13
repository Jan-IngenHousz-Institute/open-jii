# Telemetry

What openJII's data platform reports about instruments in the field: which units are sending measurements, their health, and devices nobody has registered yet. Telemetry observes; it never decides custody, unit status or kit membership.

## Language

**Fleet**:
The data platform's shared, deduplicated view of every instrument that has reported to openJII.
_Avoid_: Devices table, warehouse (for the data itself)

**Measurement**:
One acquisition an instrument sent to openJII, counted per unit per day.
_Avoid_: Sample, reading, observation (an observation belongs to Seeds)

**Activity**:
When a unit last sent a measurement, derived from telemetry and never saved as unit status.
_Avoid_: Status, online

**Health signal**:
A device-reported value such as battery voltage or firmware, each with its own observed time.

**Discovery**:
A device seen in the fleet whose serial matches no registered unit, waiting to be registered or dismissed.
_Avoid_: Unregistered device (in prose), candidate, orphan

**Observed kit**:
The kit membership the fleet reports for a Gateway unit, which a member may accept as attach and detach changes.
_Avoid_: Kit sync, auto-kit

**Kit drift**:
A difference between the observed kit and the recorded kit.

**Sync**:
One attempt to read the fleet and reconcile it with the register, recorded as a sync run.
_Avoid_: Import, refresh (a refresh is the platform's)

**Source refresh**:
The data platform's own publication of a complete fleet generation, with the time it was produced and when it becomes stale.
_Avoid_: Sync, update

**Stale**:
A source refresh older than its freshness limit. A stale fleet never clears recorded activity or faults.

**Window**:
How many days of measurements a sync reads: 90 for the first sync, 2 afterwards.
_Avoid_: Range, lookback
