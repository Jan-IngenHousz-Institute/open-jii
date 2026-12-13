---
name: miniPAR
description: A light meter that reports PAR in µmol/m²/s, with spectral channel readings.
---

## What it measures

miniPAR reports PAR in µmol/m²/s. It also returns spectral channel readings and a PAR value calculated from the same reading.

## Using miniPAR

miniPAR is normally operated locally. Connect it over USB serial to the openJII web workbook host, or by USB cable to the Android app. Protocol cells return measurements over the direct connection; command cells support spot readings.

## Plan the deployment

miniPAR is not yet a catalogue type in the register. For a member who is signed in and has accepted the terms, the Propose a deployment button starts a proposal with miniPAR entered as an additional measurement request, which the equipment team reads. Otherwise, start a new proposal and choose Something else.

What goes into a deployment is agreed in the proposal.

## Repository and documentation

- [miniPAR hardware and firmware](https://github.com/Jan-IngenHousz-Institute/miniPar)
- [Connecting miniPAR locally in openJII](https://docs.openjii.org/guide/devices-protocols/continuous-sensors#connect-ambit-or-minipar-locally)
