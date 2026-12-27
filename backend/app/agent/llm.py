"""Thin LLM interface. Swap providers by implementing `generate`."""
import asyncio
import logging
from typing import Protocol

import httpx2

from app.config import get_settings
from app.errors import AppError

log = logging.getLogger(__name__)
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
RETRY_STATUS = {429, 500, 502, 503, 504}


def unavailable(message: str = "Genie is unavailable right now. Please try again.") -> AppError:
    return AppError("AGENT_UNAVAILABLE", message)


class LLM(Protocol):
    async def generate(self, system: str, contents: list[dict], tools: list[dict]) -> dict:
        """Return the model's content: {"role": "model", "parts": [...]}."""


class GeminiLLM:
    def __init__(self, api_key: str, model: str, timeout: float, transport=None):
        self._key, self._model = api_key, model
        self._timeout, self._transport = timeout, transport

    async def generate(self, system: str, contents: list[dict], tools: list[dict]) -> dict:
        if not self._key:
            raise unavailable("GEMINI_API_KEY is not configured.")
        payload = {"systemInstruction": {"parts": [{"text": system}]}, "contents": contents,
                   "tools": [{"functionDeclarations": tools}]}
        async with httpx2.AsyncClient(timeout=self._timeout,
                                      transport=self._transport) as client:
            for attempt in (1, 2):
                try:
                    response = await client.post(GEMINI_URL.format(model=self._model),
                                                 json=payload,
                                                 headers={"x-goog-api-key": self._key})
                except httpx2.HTTPError as error:
                    log.warning("LLM request failed: %s", type(error).__name__)
                else:
                    if response.status_code == 200:
                        return self._content(response)
                    # Status only: never log the key or the conversation.
                    log.warning("LLM returned HTTP %s", response.status_code)
                    if response.status_code not in RETRY_STATUS:
                        break
                if attempt == 1:
                    await asyncio.sleep(2)
        raise unavailable()

    @staticmethod
    def _content(response: httpx2.Response) -> dict:
        try:
            candidates = response.json().get("candidates") or [{}]
            # Parts are returned verbatim: Gemini needs thoughtSignature sent back.
            return {"role": "model", "parts": candidates[0].get("content", {}).get("parts", [])}
        except (ValueError, AttributeError) as error:
            raise unavailable() from error


def get_llm() -> LLM:
    settings = get_settings()
    if settings.llm_provider != "gemini":
        raise unavailable(f"Unsupported LLM_PROVIDER: {settings.llm_provider}")
    return GeminiLLM(settings.gemini_api_key.get_secret_value(), settings.llm_model,
                     settings.llm_timeout_seconds)
