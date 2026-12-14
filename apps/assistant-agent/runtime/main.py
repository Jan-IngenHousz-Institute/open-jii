import logging
import os
from uuid import UUID

import mlflow
import uvicorn
from databricks_agentkit import DurableAgentServer
from fastapi import Request, Response

from runtime.adapter import Call, calls, invoke

logging.getLogger("mcp").disabled = True
logging.getLogger("mcp.client.streamable_http").setLevel(logging.CRITICAL)
app = DurableAgentServer()
app.invoke(invoke)
admitted: set[str] = set()


@app.middleware("http")
async def foreground(request: Request, call_next):
    # A Runtime Store can replay events after disconnect. Only a live POST may own a grant.
    if request.url.path != "/api/invocations" or request.method != "POST":
        return Response(status_code=404)
    token = request.headers.get("x-openjii-mcp-token")
    if not token:
        return Response(status_code=401)
    try:
        body = await request.json()
        key = str(UUID(body["id"]))
        if body.get("stream") is not True or body.get("background"):
            return Response(status_code=400)
    except (ValueError, TypeError, KeyError, AttributeError):
        return Response(status_code=400)
    if key in admitted:
        return Response(status_code=409)
    admitted.add(key)
    call = calls[key] = Call(token)
    try:
        response = await call_next(request)
    except BaseException:
        calls.pop(key).stop()
        raise
    source = response.body_iterator

    async def stream():
        try:
            async for chunk in source:
                yield chunk
        finally:
            calls.pop(key, None)
            call.stop()

    response.body_iterator = stream()
    return response


def main():
    os.environ["MLFLOW_ENABLE_ASYNC_TRACE_LOGGING"] = "false"
    mlflow.set_experiment("openjii-ojd2085")
    uvicorn.run(
        app,
        host="0.0.0.0" if os.getenv("DATABRICKS_APP_NAME") else "127.0.0.1",
        port=int(os.getenv("DATABRICKS_APP_PORT", os.getenv("PORT", "8000"))),
        access_log=False,
    )
