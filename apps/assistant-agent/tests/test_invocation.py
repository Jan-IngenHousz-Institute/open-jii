from uuid import uuid4

from fastapi.testclient import TestClient

from runtime import adapter
from runtime.main import app


def test_foreground_grant_lifetime(monkeypatch):
    identifier = str(uuid4())
    data = {
        "id": identifier,
        "stream": True,
        "input": {
            "message": "Question",
            "researcher_id": str(uuid4()),
            "organization_id": str(uuid4()),
        },
    }

    async def turn(message, tags, token, emit):
        assert token == identifier
        assert set(tags) == {"researcher_id", "organization_id", "turn_id"}
        assert message == "Question"
        await emit({"type": "finish"})

    monkeypatch.setattr(adapter, "run", turn)
    with TestClient(app) as client:
        path = "/api/invocations"
        assert client.post(path, json=data).status_code == 401
        headers = {"X-OpenJII-MCP-Token": identifier}
        assert (
            client.post(
                path, json={**data, "background": True}, headers=headers
            ).status_code
            == 400
        )
        result = client.post(path, json=data, headers=headers)
        assert result.status_code == 200
        assert "event: finish" in result.text
        assert identifier not in adapter.calls
        assert client.post(path, json=data, headers=headers).status_code == 409
        assert client.get(path + "/" + identifier + "/events").status_code == 404
