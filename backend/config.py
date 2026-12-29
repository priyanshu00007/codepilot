import os
from pathlib import Path

ENV_PATH = Path(__file__).resolve().parent / ".env"

AI_PROVIDER = "ollama"
OLLAMA_MODEL = "qwen2.5:3b"
OLLAMA_HOST = "http://localhost:11434"
OLLAMA_NUM_CTX = 4096
CLOUD_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
CLOUD_API_KEY = ""
CLOUD_MODEL = "gemini-2.5-flash"

def reload_config():
    global AI_PROVIDER, OLLAMA_MODEL, OLLAMA_HOST, OLLAMA_NUM_CTX
    global CLOUD_BASE_URL, CLOUD_API_KEY, CLOUD_MODEL
    vals = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            vals[k.strip()] = v.strip().strip('"').strip("'")

    AI_PROVIDER = vals.get("AI_PROVIDER", "ollama").lower()
    OLLAMA_MODEL = vals.get("OLLAMA_MODEL", "qwen2.5:3b")
    OLLAMA_HOST = vals.get("OLLAMA_HOST", "http://localhost:11434")
    OLLAMA_NUM_CTX = int(vals.get("OLLAMA_NUM_CTX", "4096"))
    CLOUD_BASE_URL = vals.get("CLOUD_BASE_URL", "https://generativelanguage.googleapis.com/v1beta/openai/")
    CLOUD_API_KEY = vals.get("CLOUD_API_KEY", "")
    CLOUD_MODEL = vals.get("CLOUD_MODEL", "gemini-2.5-flash")

def save_settings(updates: dict):
    cur = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                cur[k.strip()] = v.strip()
    for k, v in updates.items():
        if v is not None:
            cur[k] = str(v)
    ENV_PATH.write_text("\n".join(f"{k}={v}" for k, v in cur.items()) + "\n", encoding="utf-8")
    reload_config()

def get_settings() -> dict:
    reload_config()
    return {
        "ai_provider": AI_PROVIDER,
        "ollama_model": OLLAMA_MODEL,
        "ollama_host": OLLAMA_HOST,
        "ollama_num_ctx": OLLAMA_NUM_CTX,
        "cloud_base_url": CLOUD_BASE_URL,
        "cloud_api_key": CLOUD_API_KEY,
        "cloud_model": CLOUD_MODEL,
    }

reload_config()