import asyncio
from dataclasses import dataclass, field
from uuid import UUID

from databricks_agentkit import InvocationContext
from pydantic import BaseModel, ConfigDict, Field

from agent.agent import run


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=16000)
    researcher_id: UUID
    organization_id: UUID


@dataclass
class Call:
    token: str = field(repr=False)
    task: asyncio.Task | None = None

    def stop(self):
        if self.task and not self.task.done():
            self.task.cancel()


calls: dict[str, Call] = {}


async def invoke(payload, context: InvocationContext):
    key = context.invocation_id
    call = calls.get(key)
    if not call:
        return {"status": "stopped"}
    try:
        turn = Turn.model_validate(payload)
        tags = turn.model_dump(exclude={"message"}, mode="json")
        tags["turn_id"] = key
        call.task = asyncio.create_task(
            run(turn.message, tags, call.token, context.emit)
        )
        await call.task
        return {"status": "completed"}
    except asyncio.CancelledError:
        return {"status": "stopped"}
    except Exception:  # noqa: BLE001 - never return exception details to the runtime store
        await context.emit({"type": "error", "errorText": "Assistant turn failed"})
        return {"status": "failed"}
