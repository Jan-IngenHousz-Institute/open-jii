"""Inserts JSON lines into the serving store over HTTP, each chunk once, and never lets a row the
store cannot read fail the rest of its batch."""

from __future__ import annotations

import hashlib
import json
import re
import time
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from decimal import Decimal

import pandas as pd
import requests
from pyspark.sql import DataFrame
from pyspark.sql import functions as F

from openjii.serving_store.tables import FLOAT64_COLUMNS, SENSOR_READINGS, SETTLES, Settle

# One chunk is one insert block, so it lands whole or not at all.
CHUNK_ROWS = 5_000
CHUNK_BYTES = 8_000_000

# Partitions hashed by line and sorted by month, experiment, time, then line: a replay builds the same
# chunks, and so the same dedup tokens, on any cluster size, a chunk's insert writes few monthly parts,
# and its settle looks up one stretch of an experiment rather than a slice of every one.
WRITE_PARTITIONS = 4

# Waits between an executor's attempts at an insert the store answered with an error. After the last,
# or as soon as the store does not answer at all, it hands its rows back rather than hold a task slot
# the pipeline's ingestion needs; the sink then waits on the driver.
EXECUTOR_RETRY_DELAYS = (1, 2, 5, 10, 15)

# A table, or a field of one, that the feed's code sends and the store's migrations have not made.
# Only a migration fixes that, so the executor hands the rows back without retrying. A field comes
# back with the code of many values the store cannot read, so its message tells it apart.
_UNKNOWN_TABLE = 60
_INCORRECT_DATA = 117
_UNKNOWN_FIELD = "Unknown field found"

# Connecting, then waiting for the answer. One chunk's insert takes seconds, so a store that has
# been silent for a minute is not about to answer.
INSERT_TIMEOUT = (5, 60)
CHECK_TIMEOUT = (5, 10)
# The longest the store runs a settle, half of INSERT_TIMEOUT's wait for an answer.
SETTLE_SECONDS = 30
# A reload's delete waits until every part holding the table's older rows is marked.
QUERY_TIMEOUT = (5, 3600)

# The store could not read the body. Anything else (memory, too many parts, a timeout, a wrong
# password) is the store's state or configuration, and waiting it out is right.
BAD_DATA_CODES = frozenset({6, 26, 27, 32, 33, 38, 41, 53, 69, 70, 72, 117, 130, 131, 349})

_LONG_DIGITS = re.compile(r"\d{19,}")
_REJECT_MESSAGE_CHARS = 4_000

# The code of a reject the feed records itself, for a batch whose payload schemas did not go; the
# store's own error codes start at 1.
SCHEMAS_NOT_SENT = 0
# The store refuses a JSON object over ten times min_chunk_bytes_for_parallel_parsing, 100 MiB by
# default, and a reject that raised would stop the pipeline. Escaped, a row this long stays under it.
_REJECT_ROW_CHARS = 16_000_000


# The store's Float64 columns, which each line holds first, then its arrays of them. Written as Spark
# writes them (51.986383, 1.0E-7), the store reads about one value in a hundred onto the neighbouring
# double, in an array too; written as 17 significant digits without an exponent, it reads every one
# exactly. Measured on 25.8 from 1e-13 up, where precise_float_parsing changes nothing for an insert.
# Its JSON columns read numbers exactly, so only the line's leading fields are rewritten, never a
# payload's own. Spark writes NaN and Infinity as strings, which stay as they are.
_NUMBER = re.compile(r"-?\d[\d.eE+-]*")
_LEADING_FLOAT64 = re.compile(rf'"({"|".join(FLOAT64_COLUMNS)})":({_NUMBER.pattern}|"(?:NaN|-?Infinity)"),')
_LEADING_FLOAT64_ARRAY = re.compile(rf'"({"|".join(SENSOR_READINGS)})":\[([^\]]*)\],')


def exact_doubles(line: str) -> str:
    """The line with the Float64 fields it starts with, and the arrays of them that follow, written
    so the store reads them exactly."""
    position = 1
    fields = []
    while match := _LEADING_FLOAT64.match(line, position):
        fields.append(f'"{match[1]}":{_exact_digits(match[2])},')
        position = match.end()
    while match := _LEADING_FLOAT64_ARRAY.match(line, position):
        values = ",".join(_exact_digits(value) for value in match[2].split(",")) if match[2] else ""
        fields.append(f'"{match[1]}":[{values}],')
        position = match.end()
    return "{" + "".join(fields) + line[position:] if fields else line


def _exact_digits(text: str) -> str:
    if not _NUMBER.fullmatch(text):
        return text
    value = float(text)
    if not 1e-13 <= abs(value) < 1e15:
        return text
    return format(Decimal(f"{value:.16e}"), "f")


def storable(line: str) -> str:
    """The line with every integer outside Int64 and UInt64 written as a float.

    One such integer anywhere in a JSON column fails the whole insert, and Spark keeps them verbatim.
    Only a line with a run of 19 digits can hold one, so the rest pass untouched; digits inside
    strings stay as they are.
    """
    if not _LONG_DIGITS.search(line):
        return line
    return json.dumps(json.loads(line, parse_int=_storable_int), separators=(",", ":"), allow_nan=True)


def _storable_int(text: str) -> int | float:
    value = int(text)
    return value if -(2**63) <= value <= 2**64 - 1 else float(value)


class StoreRefusedData(Exception):
    """The store could not read an insert's body."""

    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code


class StoreUnavailable(Exception):
    """The store did not answer, lacks a table or field the rows need, or did not take an insert
    within an executor's attempts."""


@dataclass(frozen=True)
class Written:
    inserted: int = 0
    rejected: int = 0
    # Rows not sent because the store was unavailable; whoever wrote them writes them again.
    unfinished: int = 0

    def __add__(self, other: Written) -> Written:
        return Written(
            self.inserted + other.inserted,
            self.rejected + other.rejected,
            self.unfinished + other.unfinished,
        )


class StoreWriter:
    """Writes JSON lines to one database of the store, from Spark executors or in process, and runs
    the statements a reload needs."""

    def __init__(self, url: str, user: str, key: str, database: str = "store"):
        self.url = url
        self.user = user
        self.key = key
        self.database = database
        self._session: requests.Session | None = None

    def __getstate__(self) -> dict:
        # Each executor opens its own connections.
        return {**self.__dict__, "_session": None}

    @property
    def session(self) -> requests.Session:
        if self._session is None:
            self._session = requests.Session()
        return self._session

    @property
    def _headers(self) -> dict[str, str]:
        return {"X-ClickHouse-User": self.user, "X-ClickHouse-Key": self.key}

    def check(self) -> None:
        """Raises StoreUnavailable unless the store answers a query as this user. The driver checks
        before each attempt at a batch, so a store that cannot take it costs the executors nothing."""
        try:
            response = self.session.get(
                self.url, params={"query": "SELECT 1"}, headers=self._headers, timeout=CHECK_TIMEOUT
            )
        except requests.RequestException as error:
            raise StoreUnavailable(f"the store did not answer: {type(error).__name__}: {error}") from error

        if not response.ok:
            code = response.headers.get("X-ClickHouse-Exception-Code", "0")
            raise StoreUnavailable(
                f"the store answered HTTP {response.status_code}, code {code}: {response.text[:300]}"
            )

    def query(self, statement: str, **parameters: str | int) -> list[dict]:
        """Runs one statement as this user, with each ``{name:Type}`` in it bound to the parameter of
        that name, and returns the rows it answers with."""
        params = {"query": statement, **{f"param_{name}": str(value) for name, value in parameters.items()}}
        response = self._post(params, timeout=QUERY_TIMEOUT)
        return [json.loads(line) for line in response.text.splitlines()]

    def _settle(self, settle: Settle, chunk: list[str]) -> None:
        """Runs ``settle`` over the chunk's lines, sent with it as the table ``chunk``, stamped with
        the store's time read before it, so the stamp never follows the settle's own read."""
        stamp = self._post({"query": "SELECT toUnixTimestamp64Nano(now64(9))"}, timeout=CHECK_TIMEOUT)
        params = {
            "query": settle.statement.format(database=self.database),
            "param_stamp": stamp.text.strip(),
            # The store ends a settle well before the writer stops waiting, so a settle the writer
            # gave up on never lands after its retry, or after a reload that followed it.
            "max_execution_time": str(SETTLE_SECONDS),
            "chunk_structure": settle.structure,
            "chunk_format": "JSONEachRow",
            # The lines hold every column, and the settle reads only its own.
            "input_format_skip_unknown_fields": "1",
            # A settle repeats an earlier one's marks when a copy wins again, and needs them written.
            "insert_deduplicate": "0",
            # As the chunk's own insert: its captures can span any number of months.
            "throw_on_max_partitions_per_insert_block": "0",
        }
        self._post(params, timeout=INSERT_TIMEOUT, files={"chunk": ("chunk", "\n".join(chunk).encode())})

    def _post(
        self,
        params: dict[str, str],
        timeout: tuple[int, int],
        files: dict[str, tuple[str, bytes]] | None = None,
    ) -> requests.Response:
        try:
            response = self.session.post(
                self.url, params=params, files=files, headers=self._headers, timeout=timeout
            )
        except requests.RequestException as error:
            raise StoreUnavailable(f"the store did not answer: {type(error).__name__}: {error}") from error

        if not response.ok:
            code = response.headers.get("X-ClickHouse-Exception-Code", "0")
            raise StoreUnavailable(
                f"the store answered HTTP {response.status_code}, code {code}: {response.text[:300]}"
            )
        return response

    def write(self, lines: DataFrame, table: str) -> Written:
        """Inserts ``lines`` (one JSON line per row in column ``line``, with the time the store
        partitions it by in ``partition_time``) from the executors."""
        writer = self

        def insert_partition(frames: Iterable[pd.DataFrame]) -> Iterator[pd.DataFrame]:
            written = writer.insert(table, (line for frame in frames for line in frame["line"]))
            yield pd.DataFrame(
                {
                    "inserted": [written.inserted],
                    "rejected": [written.rejected],
                    "unfinished": [written.unfinished],
                }
            )

        # Only the lines reach Python: pandas cannot hold the store's earliest and latest times. A sort
        # evaluates an expression it sorts by on every comparison, reading the line again each time,
        # so the month and experiment are columns first.
        partitioned = (
            lines.repartition(WRITE_PARTITIONS, F.xxhash64("line"))
            .withColumns(
                {
                    "_month": F.date_trunc("month", "partition_time"),
                    "_experiment": F.get_json_object("line", "$.experiment_id"),
                }
            )
            .sortWithinPartitions("_month", "_experiment", "partition_time", "line")
            .select("line")
        )
        [(inserted, rejected, unfinished)] = (
            partitioned.mapInPandas(insert_partition, "inserted long, rejected long, unfinished long")
            .agg(F.sum("inserted"), F.sum("rejected"), F.sum("unfinished"))
            .collect()
        )
        return Written(inserted or 0, rejected or 0, unfinished or 0)

    def insert(self, table: str, lines: Iterable[str]) -> Written:
        """Inserts ``lines`` chunk by chunk as they arrive, so a task holds one chunk however large
        its share of the batch. A chunk whose settle did not run is handed back with the rest: sent
        again, its insert is dropped and its settle runs."""
        # Exact digits last: storable rewrites a line's numbers in their shortest form.
        chunks = self._chunks(exact_doubles(storable(line)) for line in lines)
        written = Written()
        for chunk in chunks:
            try:
                written += self._insert_chunk(table, chunk)
            except StoreUnavailable as error:
                unfinished = len(chunk) + sum(len(rest) for rest in chunks)
                print(f"[serving store] Handing {unfinished} rows of {table} back: {error}", flush=True)
                return written + Written(unfinished=unfinished)
        return written

    def _chunks(self, lines: Iterable[str]) -> Iterator[list[str]]:
        chunk: list[str] = []
        size = 0
        for line in lines:
            line_bytes = len(line.encode())
            if chunk and (len(chunk) >= CHUNK_ROWS or size + line_bytes > CHUNK_BYTES):
                yield chunk
                chunk, size = [], 0
            chunk.append(line)
            size += line_bytes + 1
        if chunk:
            yield chunk

    def _insert_chunk(self, table: str, chunk: list[str]) -> Written:
        """Inserts the chunk, and every row of it the store cannot read into ``feed_rejects`` with
        one insert, then runs the table's settle over the rows that landed."""
        rejects: list[tuple[str, StoreRefusedData]] = []
        inserted = self._insert_or_split(table, chunk, rejects)
        if rejects:
            self._insert("feed_rejects", [self._reject_line(table, line, error) for line, error in rejects])
            print(
                f"[serving store] The store refused {len(rejects)} rows of {table}; they are in feed_rejects",
                flush=True,
            )

        settle = SETTLES.get(table)
        if settle is not None and inserted:
            # A refused row could fail the settle's own read of the lines, for good.
            refused = {line for line, _ in rejects}
            self._settle(settle, [line for line in chunk if line not in refused])
        return Written(inserted=inserted, rejected=len(rejects))

    def _insert_or_split(
        self, table: str, chunk: list[str], rejects: list[tuple[str, StoreRefusedData]]
    ) -> int:
        """Inserts the chunk, halving it until each row the store cannot read stands alone in
        ``rejects``; returns how many rows landed."""
        try:
            self._insert(table, chunk)
            return len(chunk)
        except StoreRefusedData as error:
            if len(chunk) == 1:
                rejects.append((chunk[0], error))
                return 0
            middle = len(chunk) // 2
            return self._insert_or_split(table, chunk[:middle], rejects) + self._insert_or_split(
                table, chunk[middle:], rejects
            )

    def _insert(self, table: str, lines: list[str]) -> None:
        """Inserts the body, raising StoreRefusedData when the store cannot read it and
        StoreUnavailable when it does not answer or does not take it within the executor's
        attempts."""
        body = "\n".join(lines).encode()
        params = {
            "query": f"INSERT INTO {self.database}.{table} FORMAT JSONEachRow",
            # A replayed batch sends the same bodies, and the table drops a token it has seen.
            "insert_deduplication_token": hashlib.sha256(body).hexdigest(),
            # Otherwise a materialized view still copies a chunk its source table dropped.
            "deduplicate_blocks_in_dependent_materialized_views": "1",
            # Rows from many months in one insert are normal after an outage.
            "throw_on_max_partitions_per_insert_block": "0",
            # A field the table lacks is refused rather than dropped, and holds the feed back until a
            # migration adds it.
            "input_format_skip_unknown_fields": "0",
        }

        for attempt, delay in enumerate((*EXECUTOR_RETRY_DELAYS, None), start=1):
            try:
                response = self.session.post(
                    self.url, params=params, data=body, headers=self._headers, timeout=INSERT_TIMEOUT
                )
            except requests.RequestException as error:
                raise StoreUnavailable(
                    f"insert into {table} got no answer: {type(error).__name__}: {error}"
                ) from error

            if response.ok:
                return
            # The HTTP status cannot tell bad data from a busy store; the exception code can.
            code = int(response.headers.get("X-ClickHouse-Exception-Code", "0"))
            failure = f"HTTP {response.status_code}, code {code}: {response.text[:300]}"
            needs_migration = code == _UNKNOWN_TABLE or (
                code == _INCORRECT_DATA and _UNKNOWN_FIELD in response.text
            )
            if needs_migration:
                raise StoreUnavailable(f"insert into {table} needs the store's migrations: {failure}")
            if code in BAD_DATA_CODES:
                raise StoreRefusedData(code, response.text)

            if delay is None:
                raise StoreUnavailable(f"insert into {table} failed {attempt} times, last: {failure}")
            # Printed, since pipelines capture stdout and often drop the logging module's output.
            print(
                f"[serving store] Insert into {table} failed on attempt {attempt}, retrying in {delay} s: {failure}",
                flush=True,
            )
            time.sleep(delay)

    def reject_unsent_schemas(self, table: str, message: str) -> None:
        """Records in ``feed_rejects`` that a batch of ``table`` went without its payload schemas, so
        the rejects alert names the table until a reload rebuilds them. Like every insert it is sent
        once however often its batch is written again."""
        line = {
            "source_table": table,
            "commit_version": None,
            "code": SCHEMAS_NOT_SENT,
            "message": message[:_REJECT_MESSAGE_CHARS],
            "row": "",
        }
        self._insert("feed_rejects", [json.dumps(line)])

    def _reject_line(self, table: str, line: str, error: StoreRefusedData) -> str:
        message = str(error)[:_REJECT_MESSAGE_CHARS]
        row = line
        if len(line) > _REJECT_ROW_CHARS:
            row = line[:_REJECT_ROW_CHARS]
            message = f"{message} (row cut to its first {_REJECT_ROW_CHARS} of {len(line)} characters)"
        return json.dumps(
            {
                "source_table": table,
                "commit_version": json.loads(line)["_commit_version"],
                "code": error.code,
                "message": message,
                "row": row,
            }
        )
