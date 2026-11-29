"""Tests for reading one sensor parameter out of a device payload."""

from __future__ import annotations

import pytest
from openjii.metrics.sensor_readings import sensor_readings


@pytest.mark.spark
def test_readings_come_from_both_payload_shapes_and_skip_what_is_not_a_number(spark):
    source = spark.createDataFrame(
        [
            ("ambit", '[{"data": {"temperature": 21.5}}, {"data": {"temperature": 22}}]'),
            ("multispeq", '[{"set": [{"temperature": 19.25}, {"temperature": 19.5}]}]'),
            ("both", '[{"data": {"temperature": 20}, "set": [{"temperature": 20.5}]}]'),
            ("not_numbers", '[{"data": {"temperature": "n/a"}}, {"set": [{"humidity": 61}]}]'),
            ("not_json", "not json"),
            ("missing", None),
        ],
        "id string, sample string",
    )

    readings = source.withColumn("temperature", sensor_readings("sample", "temperature"))
    rows = {row.id: row.temperature for row in readings.collect()}

    assert rows == {
        "ambit": [21.5, 22.0],
        "multispeq": [19.25, 19.5],
        "both": [20.0, 20.5],
        "not_numbers": [],
        "not_json": None,
        "missing": None,
    }


@pytest.mark.spark
def test_odd_payloads_give_the_readings_their_text_holds(spark):
    source = spark.createDataFrame(
        [
            ("repeated_key", '[{"data": {"par": null, "par": 3}}]'),
            ("single_quotes", "[{'data': {'par': 1}}]"),
            ("sample_as_text", '["{\\"data\\": {\\"par\\": 3}}"]'),
            ("set_as_text", '[{"set": "[{\\"par\\": 5}]"}]'),
            ("data_as_text", '[{"data": "{\\"par\\": 1}"}]'),
            ("number_as_text", '[{"data": {"par": "12.5"}}, {"data": {"par": true}}]'),
        ],
        "id string, sample string",
    )

    readings = source.withColumn("par", sensor_readings("sample", "par"))
    rows = {row.id: row.par for row in readings.collect()}

    assert rows == {
        "repeated_key": [3.0],
        "single_quotes": [1.0],
        "sample_as_text": [3.0],
        "set_as_text": [5.0],
        "data_as_text": [],
        "number_as_text": [12.5],
    }
