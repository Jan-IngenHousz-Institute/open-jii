"""One stateless, sequential Responses turn against the openJII read catalogue."""

import asyncio
import json
import os
import re
from contextlib import contextmanager
from functools import cache

import httpx
import mlflow
from databricks.sdk import WorkspaceClient
from httpx_sse import aconnect_sse
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from agent.ledger import OUTPUT_LIMIT, SOL, TERRA, reserve, settle

READS = (
    "who_am_i",
    "search",
    "list_experiments",
    "fetch",
    "find_operation",
    "call_operation",
    "list_experiment_tables",
    "read_experiment_rows",
)
DEPLOYED = bool(os.getenv("DATABRICKS_APP_NAME"))


@contextmanager
def span(name, kind, parent=None, **attributes):
    # Automatic exception capture can include provider bodies and tool arguments.
    handle = mlflow.start_span_no_context(
        name, span_type=kind, parent_span=parent, attributes=attributes
    )
    try:
        yield handle
    except BaseException:
        handle.end(status="ERROR")
        raise
    else:
        handle.end(status="OK")


@cache
def workspace():
    return WorkspaceClient() if DEPLOYED else WorkspaceClient(profile="sandbox")


def gateway():
    if not DEPLOYED and (stub := os.getenv("ASSISTANT_GATEWAY_URL")):
        if not re.fullmatch(r"http://127\.0\.0\.1:\d+/[\w/-]+", stub):
            raise ValueError("Invalid local gateway")
        return stub, {}
    if os.getenv("ASSISTANT_PAID") != "sandbox":
        raise RuntimeError("Sandbox inference is disabled")
    client = workspace()
    return client.config.host + "/ai-gateway/mlflow/v1", client.config.authenticate()


async def infer(client, history, tools, tags, emit, trace):
    models = (SOL, TERRA) if os.getenv("ASSISTANT_TERRA_FALLBACK") == "1" else (SOL,)
    for model in models:
        url, headers = await asyncio.to_thread(gateway)
        headers["Databricks-Ai-Gateway-Request-Tags"] = json.dumps(tags)
        payload = json.dumps(
            {
                "model": model,
                "input": history,
                "tools": tools,
                "stream": True,
                "reasoning": {"effort": "medium"},
                "include": ["reasoning.encrypted_content"],
                "parallel_tool_calls": False,
                "max_output_tokens": OUTPUT_LIMIT,
            },
            separators=(",", ":"),
        ).encode()
        with span("responses", "LLM", trace, model=model) as attempt:
            row = reserve(tags["turn_id"], model, len(payload))
            async with aconnect_sse(
                client,
                "POST",
                url + "/responses",
                content=payload,
                headers={**headers, "Content-Type": "application/json"},
            ) as response:
                status = response.response.status_code
                attempt.set_attribute("status_code", status)
                if (status == 429 or 500 <= status < 600) and model != models[-1]:
                    continue
                response.response.raise_for_status()
                text_id = None
                async for event in response.aiter_sse():
                    if event.data == "[DONE]":
                        break
                    data = event.json()
                    kind = data.get("type")
                    if kind == "response.output_text.delta":
                        if text_id is None:
                            text_id = data["item_id"]
                            await emit({"type": "text-start", "id": text_id})
                        await emit(
                            {
                                "type": "text-delta",
                                "id": text_id,
                                "delta": data["delta"],
                            }
                        )
                    elif kind == "response.completed":
                        result = data["response"]
                        usage = result["usage"]
                        inputs, outputs = usage["input_tokens"], usage["output_tokens"]
                        settle(row, model, inputs, outputs)
                        attempt.set_attribute("input_tokens", inputs)
                        attempt.set_attribute("output_tokens", outputs)
                        if text_id:
                            await emit({"type": "text-end", "id": text_id})
                        return result["output"], inputs, outputs, bool(text_id)
                    elif kind in ("error", "response.failed", "response.incomplete"):
                        raise RuntimeError("Provider failed")
    raise RuntimeError("Incomplete response")


async def converse(message, tags, session, emit, trace):
    listed = (await session.list_tools()).tools
    available = {
        t.name: t for t in listed if t.annotations and t.annotations.readOnlyHint
    }
    tools = [
        {
            "type": "function",
            "name": name,
            "description": available[name].description,
            "parameters": available[name].inputSchema,
            "strict": False,
        }
        for name in READS
    ]
    history = [{"role": "user", "content": message}]
    inputs = outputs = 0
    async with httpx.AsyncClient(timeout=45, trust_env=False) as client:
        for step in range(5):
            output, i, o, answered = await infer(
                client, history, tools, tags, emit, trace
            )
            inputs += i
            outputs += o
            await emit(
                {"type": "step-usage", "inputTokens": inputs, "outputTokens": outputs}
            )
            calls = [item for item in output if item["type"] == "function_call"]
            if not calls and answered:
                await emit(
                    {
                        "type": "data-usage",
                        "transient": True,
                        "data": {"inputTokens": inputs, "outputTokens": outputs},
                    }
                )
                await emit({"type": "finish", "finishReason": "stop"})
                return
            if len(calls) != 1 or calls[0]["name"] not in READS or step == 4:
                raise RuntimeError("Unexpected tool step")
            call = calls[0]
            key, name = call["call_id"], call["name"]
            args = json.loads(call["arguments"])
            await emit(
                {
                    "type": "tool-input-available",
                    "toolName": name,
                    "toolCallId": key,
                    "input": args,
                }
            )
            try:
                with span(name, "TOOL", trace):
                    result = await session.call_tool(name, args)
                    if result.isError:
                        raise RuntimeError("Read refused")
                    value = result.structuredContent
                    if value is None:
                        value = [
                            item.text for item in result.content if item.type == "text"
                        ]
                    serialized = json.dumps(value, separators=(",", ":"))
                    if len(serialized.encode()) > 131072:
                        raise RuntimeError("Result too large")
            except Exception:
                await emit(
                    {
                        "type": "tool-output-error",
                        "toolCallId": key,
                        "errorText": "Read unavailable",
                    }
                )
                raise
            await emit(
                {"type": "tool-output-available", "toolCallId": key, "output": value}
            )
            history.extend(output)
            history.append(
                {"type": "function_call_output", "call_id": key, "output": serialized}
            )


async def run(message, tags, token, emit):
    url = os.environ["ASSISTANT_MCP_URL"]
    if not (
        url == "https://api.dev.openjii.org/mcp"
        if DEPLOYED
        else re.fullmatch(r"http://127\.0\.0\.1:\d+/mcp", url)
    ):
        raise ValueError("Invalid MCP URL")
    with span("openjii.turn", "AGENT", turn_id=tags["turn_id"]) as trace:
        await emit({"type": "start"})
        async with (
            asyncio.timeout(120),
            httpx.AsyncClient(
                headers={"Authorization": "Bearer " + token},
                timeout=20,
                trust_env=False,
            ) as http,
            streamable_http_client(url, http_client=http, terminate_on_close=False) as (
                read,
                write,
                _,
            ),
            ClientSession(read, write) as session,
        ):
            await session.initialize()
            await converse(message, tags, session, emit, trace)
