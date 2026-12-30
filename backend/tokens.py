"""Lightweight, dependency-free token estimation for local and cloud models.

Approximates BPE token counts closely enough for context budgeting and UI display
without shipping a tokenizer for every possible Ollama/cloud model.
"""
import re

WORD_RE = re.compile(r"[A-Za-z0-9_]+|[^\sA-Za-z0-9_]", re.UNICODE)
CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]")


def estimate_tokens(text: str | None) -> int:
    if not text:
        return 0
    cjk = len(CJK_RE.findall(text))
    rest = CJK_RE.sub("", text)
    # Code and punctuation tokenize denser than prose; ~3.6 chars/token is a
    # practical middle ground for Qwen/Llama/Claude/Gemini-style BPE tokenizers.
    ascii_like = sum(len(tok) for tok in WORD_RE.findall(rest))
    words = len(WORD_RE.findall(rest))
    estimates = [
        len(rest) / 3.6,
        (ascii_like / 3.2) + (words * 0.35),
        len(rest.split()) * 1.4,
    ]
    return max(1, int(round((sum(estimates) / len(estimates)) + cjk)))


def token_breakdown(
    prompt: str,
    context: str = "",
    extra: str = "",
    output: str = "",
    model: str = "",
    num_ctx: int = 4096,
) -> dict:
    prompt_tokens = estimate_tokens(prompt)
    context_tokens = estimate_tokens(context)
    extra_tokens = estimate_tokens(extra)
    input_tokens = prompt_tokens + context_tokens + extra_tokens
    output_tokens = estimate_tokens(output)
    return {
        "prompt": prompt_tokens,
        "context": context_tokens,
        "extra": extra_tokens,
        "input": input_tokens,
        "output": output_tokens,
        "total": input_tokens + output_tokens,
        "num_ctx": num_ctx,
        "usage_pct": round((input_tokens / max(1, num_ctx)) * 100, 1),
        "model": model,
        "method": "estimated",
    }
