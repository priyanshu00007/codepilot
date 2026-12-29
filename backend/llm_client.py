import json
import re
import httpx
from ollama import AsyncClient
from pydantic import BaseModel
import config
from repo_engine import redact_secrets

def _strip_fences(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z0-9_-]*\n?", "", t)
        t = re.sub(r"\n?```$", "", t)
    return t.strip()

def extract_code(text: str) -> str:
    """Extracts the largest fenced code block if present, otherwise returns cleaned text."""
    blocks = re.findall(r"```[a-zA-Z0-9_-]*\n(.*?)```", text, re.S)
    if blocks:
        return max(blocks, key=len).strip() + "\n"
    return _strip_fences(text) + "\n"

def _parse_schema(raw: str, schema: type[BaseModel]) -> BaseModel:
    cleaned = _strip_fences(raw)
    try:
        return schema.model_validate_json(cleaned)
    except Exception:
        m = re.search(r"\{.*\}", cleaned, re.S)
        if m:
            return schema.model_validate_json(m.group(0))
        raise

async def _call_once(
    system_prompt: str,
    user_prompt: str,
    schema: type[BaseModel] | None,
    max_tokens: int,
    local_only: bool,
    temperature: float = 0.15,
    repeat_penalty: float = 1.15,
) -> str:
    config.reload_config()
    safe_user = redact_secrets(user_prompt)

    use_cloud = (not local_only) and config.AI_PROVIDER == "cloud" and bool(config.CLOUD_API_KEY)
    if use_cloud:
        url = config.CLOUD_BASE_URL.rstrip("/") + "/chat/completions"
        sys_msg = system_prompt
        if schema is not None:
            sys_msg += f"\nReturn ONLY valid JSON matching:\n{json.dumps(schema.model_json_schema())}"
        payload = {
            "model": config.CLOUD_MODEL,
            "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": safe_user}],
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        headers = {"Authorization": f"Bearer {config.CLOUD_API_KEY}", "Content-Type": "application/json"}
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            return resp.json()["choices"][0]["message"]["content"]

    client = AsyncClient(host=config.OLLAMA_HOST)
    kwargs = {
        "model": config.OLLAMA_MODEL,
        "messages": [{"role": "system", "content": system_prompt}, {"role": "user", "content": safe_user}],
        "options": {
            "temperature": temperature,
            "repeat_penalty": repeat_penalty,
            "repeat_last_n": 128,
            "num_ctx": config.OLLAMA_NUM_CTX,
            "num_predict": max_tokens,
        },
    }
    if schema is not None:
        kwargs["format"] = schema.model_json_schema()
    resp = await client.chat(**kwargs)
    return resp.message.content

async def ask_llm(
    system_prompt: str,
    user_prompt: str,
    schema: type[BaseModel] | None = None,
    max_tokens: int = 900,
    local_only: bool = False,
) -> str | BaseModel:
    try:
        raw = await _call_once(
            system_prompt, user_prompt, schema, max_tokens, local_only,
            temperature=0.2 if schema is None else 0.1,
            repeat_penalty=1.15,
        )
    except Exception as e:
        if "repeat" in str(e).lower():
            # Automatic anti-loop retry with slightly higher temp & penalty
            raw = await _call_once(
                system_prompt, user_prompt, schema, max_tokens, local_only,
                temperature=0.35,
                repeat_penalty=1.22,
            )
        else:
            raise

    if schema is None:
        return raw
    try:
        return _parse_schema(raw, schema)
    except Exception as first_err:
        repair_raw = await _call_once(
            "Fix this invalid JSON to match the exact schema. Return ONLY valid JSON.",
            f"Error: {first_err}\nInvalid output:\n{raw[:3000]}",
            schema,
            max_tokens,
            local_only,
        )
        return _parse_schema(repair_raw, schema)