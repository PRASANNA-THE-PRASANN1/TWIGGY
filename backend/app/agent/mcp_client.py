"""Genie reaches commerce only through the public MCP endpoint, as the signed-in user."""
from contextlib import asynccontextmanager

import httpx2
from mcp.client import Client
from mcp.client.streamable_http import streamable_http_client


def _clean(schema):
    """Drop JSON Schema keys that function declarations do not need."""
    if isinstance(schema, dict):
        return {k: _clean(v) for k, v in schema.items() if k not in ("title",
                                                                     "additionalProperties")}
    return [_clean(v) for v in schema] if isinstance(schema, list) else schema


class Tools:
    def __init__(self, client: Client):
        self._client = client

    async def declarations(self, exclude: frozenset[str]) -> list[dict]:
        listed = await self._client.list_tools()
        return [{"name": t.name, "description": t.description,
                 "parametersJsonSchema": _clean(t.input_schema)}
                for t in listed.tools if t.name not in exclude]

    async def call(self, name: str, arguments: dict) -> dict:
        """Return the tool's envelope: {"ok": ..., "data" | "error": ...}."""
        result = await self._client.call_tool(name, arguments)
        return result.structured_content


@asynccontextmanager
async def mcp_session(url: str, token: str):
    headers = {"Authorization": f"Bearer {token}"}
    # trust_env=False: never send the user's token through an environment proxy.
    async with httpx2.AsyncClient(headers=headers, timeout=30, trust_env=False) as http:
        async with Client(streamable_http_client(url, http_client=http), mode="legacy") as client:
            yield Tools(client)
