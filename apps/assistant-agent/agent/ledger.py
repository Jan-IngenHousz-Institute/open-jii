"""One local SQLite ledger per spike. Failed or cancelled requests keep the hold."""

import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

SOL = "system.ai.gpt-6-2-sol"
TERRA = "system.ai.gpt-6-1-terra"
RATES = {SOL: (2.199967, 10.999989), TERRA: (1.100022, 5.500033)}
OUTPUT_LIMIT = 1024


def usd(model, inputs, outputs):
    prompt, completion = RATES[model]
    return (inputs * prompt + outputs * completion) / 1e6


@contextmanager
def ledger():
    path = Path(os.environ["ASSISTANT_LEDGER"])
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS calls(turn TEXT, model TEXT, usd REAL, inputs INTEGER, outputs INTEGER)"
        )
        yield db


def reserve(turn, model, size):
    if size > 262144:
        raise ValueError("Request too large")
    hold = usd(model, size + 16384, OUTPUT_LIMIT)
    with ledger() as db:
        spent = db.execute("SELECT coalesce(sum(usd),0) FROM calls").fetchone()[0]
        limit = 1 if os.getenv("DATABRICKS_APP_NAME") else 9
        if spent + hold > limit:
            raise ValueError("Model budget exhausted")
        return db.execute(
            "INSERT INTO calls VALUES (?,?,?,NULL,NULL)", (turn, model, hold)
        ).lastrowid


def settle(row, model, inputs, outputs):
    if (
        type(inputs) is not int
        or type(outputs) is not int
        or inputs <= 0
        or not 0 <= outputs <= OUTPUT_LIMIT
    ):
        raise ValueError("Invalid usage")
    with ledger() as db:
        cost = usd(model, inputs, outputs)
        if (
            db.execute(
                "UPDATE calls SET inputs=?,outputs=?,usd=? WHERE rowid=? AND usd>=? AND inputs IS NULL",
                (inputs, outputs, cost, row, cost),
            ).rowcount
            != 1
        ):
            raise ValueError("Usage exceeds reservation")
