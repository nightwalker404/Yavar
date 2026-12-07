import json
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from app.config import get_settings

PROMPT_PATH = Path(__file__).resolve().parents[1] / "prompts" / "yavar_friend_advisor.md"


class AiProviderError(Exception):
    """Raised when communicating with or parsing an OpenAI-compatible AI endpoint fails."""


@lru_cache
def load_advisor_skill_prompt() -> str:
    """Load the advisor system prompt skill markdown file."""
    return PROMPT_PATH.read_text(encoding="utf-8").strip()


def normalize_ai_base_url(raw_url: str | None) -> str | None:
    """Validate and normalize an OpenAI-compatible HTTP(S) base URL."""
    if raw_url is None:
        return None
    clean = raw_url.strip().rstrip("/")
    if not clean:
        return None
    parsed = urlparse(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Base URL must be a valid http:// or https:// URL")
    return clean


def mask_api_key(api_key: str | None) -> str | None:
    """Return a safe masked preview of the stored API key."""
    if not api_key:
        return None
    stripped = api_key.strip()
    if len(stripped) <= 8:
        return "••••"
    return f"{stripped[:3]}••••{stripped[-4:]}"


def _default_ai_client_factory() -> httpx.AsyncClient:
    timeout = get_settings().ai_http_timeout_seconds
    return httpx.AsyncClient(timeout=timeout, follow_redirects=True)


def build_advisor_user_message(context: dict[str, Any]) -> str:
    """Format the AI-enjoyable report context into the user message passed to the model."""
    pretty_json = json.dumps(context, ensure_ascii=False, indent=2)
    return (
        "این گزارش کامل و دقیق وضعیت مالی من بر اساس داده‌های امروز، هفته اخیر، ماه جاری، "
        "بدهی‌ها و تحلیل‌های سیستم است. بر اساس همین داده‌ها مثل یک دوست صمیمی، دلگرم‌کننده "
        "و دقیق با من صحبت کن و راهنمایی‌ام بده:\n\n"
        f"```json\n{pretty_json}\n```"
    )


def _extract_message_text(data: Any) -> str:
    if not isinstance(data, dict):
        raise AiProviderError("Unexpected JSON response from AI endpoint")
    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        raise AiProviderError("AI endpoint returned no choices")
    first = choices[0]
    if not isinstance(first, dict):
        raise AiProviderError("Malformed AI choice object")
    message = first.get("message")
    if not isinstance(message, dict):
        raise AiProviderError("AI response missing message object")

    content = message.get("content")
    if isinstance(content, str):
        text = content.strip()
        if text:
            return text
    elif isinstance(content, list):
        parts = [
            str(part.get("text", "")).strip()
            for part in content
            if isinstance(part, dict) and part.get("type") in {"text", "output_text"}
        ]
        joined = "\n".join(p for p in parts if p).strip()
        if joined:
            return joined

    raise AiProviderError("AI endpoint returned empty advice content")


async def fetch_available_models(
    base_url: str,
    api_key: str,
    *,
    client_factory: Callable[[], httpx.AsyncClient] = _default_ai_client_factory,
) -> list[str]:
    """Query {base_url}/models on an OpenAI-compatible provider."""
    url = f"{base_url.rstrip('/')}/models"
    headers = {"Authorization": f"Bearer {api_key}"}
    try:
        async with client_factory() as client:
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            payload = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise AiProviderError(f"Failed to list models from {url}: {exc}") from exc

    raw_data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(raw_data, list):
        return []
    models = [
        str(item["id"]).strip() for item in raw_data if isinstance(item, dict) and item.get("id")
    ]
    return sorted(set(models))


async def generate_friend_advice(
    *,
    base_url: str,
    api_key: str,
    model: str | None,
    context: dict[str, Any],
    client_factory: Callable[[], httpx.AsyncClient] = _default_ai_client_factory,
) -> tuple[str, str]:
    """Send the AI-ready report context to the configured OpenAI-compatible endpoint."""
    settings = get_settings()
    chosen_model = (model or "").strip() or settings.ai_default_model
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    body = {
        "model": chosen_model,
        "messages": [
            {"role": "system", "content": load_advisor_skill_prompt()},
            {"role": "user", "content": build_advisor_user_message(context)},
        ],
        "temperature": 0.7,
    }

    try:
        async with client_factory() as client:
            resp = await client.post(url, headers=headers, json=body)
            if resp.status_code >= 400:
                detail = resp.text.strip()[:300]
                raise AiProviderError(
                    f"AI endpoint returned HTTP {resp.status_code}: {detail or resp.reason_phrase}"
                )
            payload = resp.json()
    except AiProviderError:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise AiProviderError(f"Failed calling AI endpoint {url}: {exc}") from exc

    advice_text = _extract_message_text(payload)
    returned_model = str(payload.get("model") or chosen_model).strip() or chosen_model
    return advice_text, returned_model
