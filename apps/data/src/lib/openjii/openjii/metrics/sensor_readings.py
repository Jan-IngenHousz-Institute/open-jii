"""Sensor readings out of a device payload."""

from __future__ import annotations

from pyspark.sql import Column
from pyspark.sql import functions as F


def sensor_readings(payload: str, name: str) -> Column:
    """Every reading of ``name`` in a payload, whatever its shape, as an array of doubles.

    ``payload`` is a SQL expression for the payload's JSON text. A payload is an array
    of samples. Ambit-family samples carry their scalars in a ``data`` object;
    MultispeQ, MiniPAR and PhotosynQ samples carry them in a nested ``set`` array, one
    entry per reading. Reading only one of those shapes drops the other instrument's
    readings entirely, and reading only the first entry would sample rather than
    aggregate. Readings that are missing or not numbers are left out; a null or
    unparseable payload gives null.
    """
    return F.expr(_readings_in(_samples_of(payload), name))


def sensor_samples(payload: str) -> Column:
    """A payload's samples, each beside its ``set`` entries, for ``readings_in``: what every
    sensor's readings parse the payload into, parsed once for all of them. ``payload`` is as
    ``sensor_readings`` takes it."""
    return F.expr(_samples_of(payload))


def readings_in(samples: str, name: str) -> Column:
    """``sensor_readings`` of ``name``, out of a column of ``sensor_samples``."""
    return F.expr(_readings_in(samples, name))


def _samples_of(payload: str) -> str:
    return f"""
        transform(
          from_json({payload}, 'array<string>'),
          x -> named_struct(
            'json', x,
            'entries', from_json(coalesce(get_json_object(x, '$.set'), '[]'), 'array<string>')
          )
        )
        """


def _readings_in(samples: str, name: str) -> str:
    return f"""
        filter(
          flatten(
            transform(
              {samples},
              x -> concat(
                array(try_cast(get_json_object(x.json, '$.data.{name}') as double)),
                transform(x.entries, s -> try_cast(get_json_object(s, '$.{name}') as double))
              )
            )
          ),
          v -> v is not null
        )
        """
