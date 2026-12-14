import json
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest

from agent import agent
from agent.ledger import SOL, TERRA, ledger, reserve, settle


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setenv("ASSISTANT_LEDGER", str(tmp_path / "ledger.db"))
    monkeypatch.setenv("ASSISTANT_GATEWAY_URL", "http://127.0.0.1:8801/v1")
    monkeypatch.delenv("ASSISTANT_TERRA_FALLBACK", raising=False)
    monkeypatch.setattr(agent, "DEPLOYED", False)

    @contextmanager
    def noop(*args, **kwargs):
        yield Mock()

    monkeypatch.setattr(agent, "span", noop)


def test_cost_cap_and_once_only_settlement():
    row = reserve("turn", SOL, 100)
    settle(row, SOL, 10, 5)
    with pytest.raises(ValueError):
        settle(row, SOL, 10, 5)
    with pytest.raises(ValueError, match="budget"):
        for _ in range(20):
            reserve("cancelled", SOL, 262144)
    with ledger() as db:
        total = db.execute("select sum(usd) from calls").fetchone()[0]
        assert 8 < total <= 9


async def test_fallback_only_before_output(monkeypatch):
    monkeypatch.setenv("ASSISTANT_TERRA_FALLBACK", "1")
    tags = {"turn_id": "test", "researcher_id": "user", "organization_id": "org"}
    models = []

    def handler(req):
        assert json.loads(req.headers["Databricks-Ai-Gateway-Request-Tags"]) == tags
        assert "authorization" not in req.headers
        body = json.loads(req.content)
        assert body["reasoning"] == {"effort": "medium"}
        assert body["parallel_tool_calls"] is False
        assert body["max_output_tokens"] == 1024
        models.append(body["model"])
        if len(models) == 1:
            return httpx.Response(429)
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text='data: {"type":"response.output_text.delta","item_id":"a","delta":"Hi"}\n\ndata: {"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":5},"output":[]}}\n\n',
        )

    emit = AsyncMock()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        assert await agent.infer(client, [], [], tags, emit, None) == ([], 10, 5, True)
    assert models == [SOL, TERRA]
    assert [call.args[0]["type"] for call in emit.await_args_list] == [
        "text-start",
        "text-delta",
        "text-end",
    ]
    with ledger() as db:
        assert db.execute("select inputs from calls order by rowid").fetchall() == [
            (None,),
            (10,),
        ]


@pytest.mark.parametrize("names", [["write"], ["fetch", "search"]])
async def test_refuse_batch_and_unlisted_tools(monkeypatch, names):
    session = AsyncMock()
    session.list_tools.return_value = SimpleNamespace(
        tools=[
            SimpleNamespace(
                name=n,
                description="Read",
                inputSchema={},
                annotations=SimpleNamespace(readOnlyHint=True),
            )
            for n in agent.READS
        ]
    )
    output = [{"type": "function_call", "name": name} for name in names]
    monkeypatch.setattr(agent, "infer", AsyncMock(return_value=(output, 1, 1, False)))
    with pytest.raises(RuntimeError, match="Unexpected tool step"):
        await agent.converse("test", {}, session, AsyncMock(), None)
    session.call_tool.assert_not_awaited()
