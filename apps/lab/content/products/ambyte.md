---
name: Ambyte
description: A field gateway. It schedules measurements on up to four Ambit leaf sensors and sends their observations to openJII.
---

## What it does

Ambyte is a field gateway. It drives external Ambit sensors, schedules measurements and sends their observations to openJII over MQTT. Ambits take the leaf measurements.

## When to choose it

Use Ambyte for unattended observations over time. Its firmware supports up to four Ambits over a shared connection, with solar and battery power management.

## Plan the deployment

In a proposal, choose continuous measurements and give the number of continuously measured plots at each site. By default, the suggested kit starts from one Ambit for each of those plots and one Ambyte for up to four Ambits.

Site conditions add power, connectivity and mounting items. Each one comes with its reason, and you can change any quantity.

What goes into a deployment is agreed in the proposal.

## Repositories and documentation

- [Ambyte IoT firmware](https://github.com/Jan-IngenHousz-Institute/ambyte-iot)
- [Ambyte battery charger designs](https://github.com/Jan-IngenHousz-Institute/ambyte-battery-charger)
- [Ambyte and continuous sensors in openJII](https://docs.openjii.org/guide/devices-protocols/continuous-sensors)
