import difflib
import json
import re
import uuid
from typing import Callable

from pydantic import BaseModel, Field

import config
from agent_tools import can_auto_run, execute_action, new_action_id, risk_for_action
from db import get_memory, get_thread_turns, save_task
from llm_client import ask_llm, extract_code
from repo_engine import (
    apply_safe_patch,
    build_repo_context,
    build_repo_outline,
    check_syntax,
    classify_command_risk,
    detect_stack,
    list_repo_files,
    normalize_rel_path,
    read_safe_file,
    run_staged_checks,
    scan_secrets,
    sha256_text,
    validate_git_command,
)
from schemas import ImplementationPlan, ReviewReport, SecurityReport
from skills_engine import build_skill_context, load_repo_rules, planning_digest
from tokens import estimate_tokens, token_breakdown


class PostTaskInsights(BaseModel):
    explain_why: str = Field(description="Brief reason why these changes solve the request")
    what_changed: list[str] = Field(description="2-4 concise bullet points of exact changes made")
    next_suggestions: list[str] = Field(description="3 practical next follow-up tasks the developer can click")


def detect_intent(prompt: str, mode: str) -> str:
    """Determines whether user wants a direct Q&A explanation or code edits."""
    if mode == "ask":
        return "qa"
    if mode == "read_only":
        return "plan_only"
    if mode == "proposed_edit":
        return "edit"

    # mode == "auto" -> Smart intent detection
    p = prompt.lower().strip()
    edit_verbs = (
        "fix", "add", "create", "implement", "write", "modify", "update", "refactor",
        "remove", "delete", "rename", "build", "change", "replace", "make a ", "make an ", "convert",
        "move", "commit", "stage", "push", "pull", "run ", "install", "scaffold", "mkdir",
    )
    qa_phrases = (
        "what is", "what are", "what's", "explain", "share", "describe", "tell me",
        "show me", "summarize", "summary", "how does", "how do", "why does", "why is",
        "compare", "list ", "both files", "understand", "walk me through", "review ",
        "check what", "find bug", "analyze",
    )
    if any(p.startswith(q) or q in p for q in qa_phrases) and not any(p.startswith(e) for e in edit_verbs):
        return "qa"
    if p.endswith("?") and not any(p.startswith(e) for e in edit_verbs):
        return "qa"
    return "edit"


def select_files_for_qa(
    prompt: str,
    files: list[str],
    active_file: str | None,
    workspace_root: str | None = None,
) -> list[str]:
    p_low = prompt.lower()
    chosen: list[str] = []

    for f in files:
        base = f.split("/")[-1].lower()
        if f.lower() in p_low or (len(base) > 3 and base in p_low):
            chosen.append(f)

    if active_file:
        norm = normalize_rel_path(active_file)
        if norm in files and norm not in chosen:
            chosen.append(norm)

    # Use keyword + import search so Q&A finds the right files on larger repos.
    if workspace_root and len(chosen) < 4:
        ctx = build_repo_context(workspace_root, prompt, files, max_hits=8)
        for line in ctx.splitlines():
            if line.startswith("- "):
                cand = line[2:].split(":")[0].strip()
                if cand in files and cand not in chosen:
                    chosen.append(cand)
            if len(chosen) >= 4:
                break

    broad_words = ("both", "all ", "files", "codebase", "repo", "project", "everything", "overview", "architecture")
    if len(chosen) < 4 and (not chosen or any(w in p_low for w in broad_words)):
        for f in files:
            if f not in chosen:
                chosen.append(f)
            if len(chosen) >= 4:
                break

    return chosen[:4]


def make_unified_diff(rel_path: str, old_text: str, new_text: str) -> tuple[str, int, int]:
    diff_lines = list(difflib.unified_diff(
        old_text.splitlines(keepends=True),
        new_text.splitlines(keepends=True),
        fromfile=f"a/{rel_path}",
        tofile=f"b/{rel_path}",
    ))
    added = sum(1 for l in diff_lines if l.startswith("+") and not l.startswith("+++"))
    removed = sum(1 for l in diff_lines if l.startswith("-") and not l.startswith("---"))
    return "".join(diff_lines), added, removed


# --- SEARCH / REPLACE HUNK EDITING ---
def parse_search_replace(text: str) -> list[dict]:
    cleaned = text.replace("\r\n", "\n")
    pattern = re.compile(
        r"<<<<<<<\s*SEARCH\s*\n(.*?)\n?=======\s*\n(.*?)\n?>>>>>>>\s*REPLACE",
        re.S,
    )
    blocks = []
    for m in pattern.finditer(cleaned):
        blocks.append({"search": m.group(1), "replace": m.group(2)})
    return blocks


def _replace_by_trimmed_lines(cur: str, search: str, replace: str) -> str | None:
    lines = cur.split("\n")
    search_lines = [l.rstrip() for l in search.split("\n")]
    if not search_lines or not any(l.strip() for l in search_lines):
        return None
    matches = []
    for i in range(0, len(lines) - len(search_lines) + 1):
        if [l.rstrip() for l in lines[i:i + len(search_lines)]] == search_lines:
            matches.append(i)
    if len(matches) != 1:
        return None
    idx = matches[0]
    repl_lines = replace.split("\n")
    return "\n".join(lines[:idx] + repl_lines + lines[idx + len(search_lines):])


def apply_search_replace(original: str, blocks: list[dict]) -> tuple[str | None, str]:
    cur = original.replace("\r\n", "\n")
    for i, block in enumerate(blocks):
        search = block.get("search", "").replace("\r\n", "\n")
        replace = block.get("replace", "").replace("\r\n", "\n")
        if not search.strip():
            return None, f"SEARCH block {i + 1} is empty."
        count = cur.count(search)
        if count == 1:
            cur = cur.replace(search, replace, 1)
            continue
        if count == 0:
            s2, r2 = search.strip("\n"), replace.strip("\n")
            if s2:
                count2 = cur.count(s2)
                if count2 == 1:
                    cur = cur.replace(s2, r2, 1)
                    continue
            trimmed = _replace_by_trimmed_lines(cur, search, replace)
            if trimmed is not None:
                cur = trimmed
                continue
            return None, f"SEARCH block {i + 1} was not found in the file."
        return None, f"SEARCH block {i + 1} matched {count} places; it must be unique."
    return cur, ""


def _excerpt_for_hunks(original: str, limit: int = 6800) -> str:
    if len(original) <= limit:
        return original
    head = original[: int(limit * 0.7)]
    tail = original[-int(limit * 0.3):]
    return head + "\n... (middle omitted — use only lines visible here) ...\n" + tail


async def _ask_hunks(rel: str, base_text: str, instructions: str, local_only: bool, error_note: str = "", max_tokens: int = 1100) -> tuple[str | None, str]:
    raw: str = await ask_llm(
        system_prompt=(
            "You are the Developer Agent. Edit the existing file using SEARCH/REPLACE blocks only. "
            "Output ONLY blocks in this exact format, with no markdown fences or commentary:\n"
            "<<<<<<< SEARCH\n<exact existing lines>\n=======\n<replacement lines>\n>>>>>>> REPLACE\n"
            "The SEARCH text must match the Current File excerpt EXACTLY, including indentation, and be unique. "
            "Use 1-3 small focused blocks. Do not rewrite unrelated code."
        ),
        user_prompt=(
            f"File: {rel}\nRequested change: {instructions}\n{error_note}\n"
            f"Current File ({len(base_text)} chars):\n{_excerpt_for_hunks(base_text)}"
        ),
        schema=None,
        max_tokens=max_tokens,
        local_only=local_only,
    )
    blocks = parse_search_replace(raw)
    if not blocks:
        return None, "No SEARCH/REPLACE blocks found in the response."
    return apply_search_replace(base_text, blocks)


async def _ask_full_file(rel: str, original: str, instructions: str, local_only: bool, error_note: str = "", max_tokens: int = 2200) -> str:
    raw: str = await ask_llm(
        system_prompt=(
            "You are the Developer Agent. Output ONLY the COMPLETE updated file code inside ONE fenced code block. "
            "No explanations outside the code block. Preserve all existing functionality."
        ),
        user_prompt=(
            f"Task: {instructions}\nFile: {rel}\n{error_note}\n\n"
            f"Current Content:\n{original[:9000] if original else '(new file)'}"
        ),
        schema=None,
        max_tokens=max_tokens,
        local_only=local_only,
    )
    return extract_code(raw)


async def _generate_edit(rel: str, original: str, instructions: str, is_create: bool, local_only: bool) -> tuple[str | None, str, str]:
    """Returns (proposed_content, edit_mode, warning)."""
    if is_create or not original.strip():
        proposed = await _ask_full_file(rel, "", instructions, local_only)
        return proposed, "full", ""

    proposed, err = await _ask_hunks(rel, original, instructions, local_only)
    if proposed is not None:
        return proposed, "hunk", ""
    proposed, err2 = await _ask_hunks(
        rel, original, instructions, local_only,
        error_note=f"Previous attempt failed: {err}. Output at least one valid SEARCH/REPLACE block now.",
        max_tokens=1250,
    )
    if proposed is not None:
        return proposed, "hunk", ""
    if len(original) <= 14000:
        proposed = await _ask_full_file(
            rel, original, instructions, local_only,
            error_note=f"SEARCH/REPLACE failed ({err2}); return the full updated file.",
        )
        return proposed, "full", f"Hunk edit failed ({err2}); used full-file fallback."
    return None, "hunk", f"Hunk edit failed on a large file ({err2}); skipped to avoid truncation."


async def _fix_edit(rel: str, base_text: str, error: str, local_only: bool) -> str | None:
    instructions = f"Fix this error from the tester:\n{error[:2600]}"
    proposed, err = await _ask_hunks(rel, base_text, instructions, local_only,
                                     error_note="The current file has the error below. Return a SEARCH/REPLACE block that fixes it.")
    if proposed is not None:
        return proposed
    proposed, _ = await _ask_hunks(
        rel, base_text, instructions, local_only,
        error_note=f"Previous attempt failed: {err}. Return a valid SEARCH/REPLACE block that fixes the error.",
        max_tokens=1300,
    )
    if proposed is not None:
        return proposed
    if len(base_text) <= 14000:
        return await _ask_full_file(rel, base_text, "Fix ONLY the reported error and keep everything else unchanged.",
                                    local_only, error_note=f"Error:\n{error[:2000]}", max_tokens=2200)
    return None


def _normalize_git_cmd(command: str) -> str:
    cmd = (command or "").strip()
    if not cmd:
        return ""
    if not re.match(r"^git\s+", cmd, re.I):
        cmd = "git " + cmd
    return cmd


def _format_thread_context(turns: list[dict]) -> str:
    if not turns:
        return "(none)"
    blocks = []
    for t in turns[-2:]:
        outcome = (t.get("answer") or "")[:500]
        if not outcome and t.get("insights"):
            outcome = str(t["insights"].get("explain_why", ""))[:500]
        files = [f"{p.get('relative_path')} ({p.get('status', 'pending')})" for p in (t.get("patches") or [])]
        actions = [a.get("command") or f"{a.get('kind')} {a.get('path', '')}" for a in (t.get("actions") or [])]
        block = f"User: {t.get('prompt', '')[:350]}\nOutcome: {outcome or '(no text summary)'}"
        if files:
            block += f"\nFiles: {', '.join(files[:6])}"
        if actions:
            block += f"\nActions: {'; '.join(actions[:4])}"
        blocks.append(block)
    return "\n---\n".join(blocks)[:1800]


def _normalize_plan(plan: ImplementationPlan, files: list[str], active_file: str | None) -> tuple[list[dict], list[str]]:
    file_set = set(files)
    steps: list[dict] = []
    warnings: list[str] = []
    seen_file: set[str] = set()
    seen_action: set[str] = set()

    for raw in plan.steps[:7]:
        tool = raw.tool
        if tool in ("create_file", "modify_file"):
            norm = normalize_rel_path(raw.path)
            if not norm or norm in seen_file:
                continue
            seen_file.add(norm)
            real_tool = "modify_file" if norm in file_set else "create_file"
            steps.append({
                "tool": real_tool,
                "path": norm,
                "new_path": "",
                "command": "",
                "instructions": (raw.instructions or "Apply the requested change.").strip(),
            })
        elif tool in ("delete_path", "create_folder"):
            norm = normalize_rel_path(raw.path)
            key = f"{tool}:{norm}"
            if not norm or key in seen_action:
                continue
            seen_action.add(key)
            steps.append({
                "tool": tool, "path": norm, "new_path": "", "command": "",
                "instructions": (raw.instructions or f"{tool} {norm}").strip(),
            })
        elif tool == "rename_path":
            src = normalize_rel_path(raw.path)
            dst = normalize_rel_path(raw.new_path or raw.command)
            key = f"rename:{src}->{dst}"
            if not src or not dst or src == dst or key in seen_action:
                continue
            seen_action.add(key)
            steps.append({
                "tool": tool, "path": src, "new_path": dst, "command": "",
                "instructions": (raw.instructions or f"Rename {src} to {dst}").strip(),
            })
        elif tool == "git_command":
            cmd = _normalize_git_cmd(raw.command or raw.instructions)
            key = f"git:{cmd}"
            if not cmd or key in seen_action:
                continue
            ok, err = validate_git_command(cmd)
            if not ok:
                warnings.append(f"Skipped invalid git command '{cmd}': {err}")
                continue
            seen_action.add(key)
            steps.append({
                "tool": tool, "path": "", "new_path": "", "command": cmd,
                "instructions": (raw.instructions or "Run git command").strip(),
            })
        elif tool == "run_command":
            cmd = (raw.command or "").strip()
            key = f"run:{cmd}"
            if not cmd or key in seen_action:
                continue
            risk = classify_command_risk(cmd)
            if risk["level"] == "blocked":
                warnings.append(f"Skipped blocked command '{cmd}': {risk['reason']}")
                continue
            seen_action.add(key)
            steps.append({
                "tool": tool, "path": "", "new_path": "", "command": cmd,
                "instructions": (raw.instructions or "Run command").strip(),
            })
        if len(steps) >= 6:
            break

    # Small-model fallback: if the plan is empty but a file is open and the user asked for an edit.
    if not steps and active_file:
        norm = normalize_rel_path(active_file)
        if norm in file_set or norm:
            steps.append({
                "tool": "modify_file" if norm in file_set else "create_file",
                "path": norm, "new_path": "", "command": "",
                "instructions": plan.summary or "Apply the requested change.",
            })
            warnings.append("Plan was empty; used the open editor file as the target.")
    return steps, warnings


def _error_hint(exc: Exception) -> str:
    s = str(exc).lower()
    if any(k in s for k in ("connection", "refused", "connect", "failed to establish", "10061")):
        return "Ollama may not be running. Start Ollama, then click Retry."
    if "timeout" in s or "timed out" in s:
        return "The model timed out. Try a smaller task or switch to a cloud model for this run."
    if "not found" in s and ("model" in s or "pull" in s):
        return "The selected model is not installed. Open Settings and pull it, or choose another model."
    if any(k in s for k in ("json", "validation", "schema", "parse")):
        return "The model returned an unreadable plan. Click Retry, or switch to a cloud model for complex tasks."
    return "The task stopped unexpectedly. Click Retry; if it repeats, switch models or reduce the scope."


def _should_think(prompt: str, intent: str, reasoning: str) -> bool:
    """Decide whether this request benefits from explicit reasoning/thinking."""
    r = (reasoning or "auto").strip().lower()
    if r in ("think", "deep", "reason", "reasoning", "on"):
        return True
    if r in ("direct", "fast", "off", "no"):
        return False
    p = (prompt or "").lower().strip()
    if intent == "qa" and len(p) < 40:
        return False
    deep_markers = (
        "why", "how does", "how do", "architecture", "design", "debug", "error",
        "traceback", "refactor", "security", "optimize", "performance", "compare",
        "trade-off", "root cause", "step by step", "in detail", "explain",
        "fix", "implement", "build", "create", "update", "change", "install",
    )
    if any(m in p for m in deep_markers):
        return True
    return intent != "qa"


def _step_action_key(step: dict) -> str:
    return f"{step['tool']}|{step.get('path', '')}|{step.get('new_path', '')}|{step.get('command', '')}"


async def run_codepilot_task(
    task_id: str,
    workspace_root: str,
    prompt: str,
    mode: str = "auto",
    local_only: bool = True,
    active_file: str | None = None,
    cancel_check: Callable[[], bool] = lambda: False,
    thread_id: str | None = None,
    autonomy: str = "propose",
    reasoning: str = "auto",
    auto_approve: bool = True,
):
    config.reload_config()
    autonomy = "agent" if str(autonomy).lower() in ("agent", "autopilot", "yolo") else "propose"
    auto_approve = bool(auto_approve)
    model_label = (
        config.CLOUD_MODEL
        if (not local_only and config.AI_PROVIDER == "cloud" and config.CLOUD_API_KEY)
        else config.OLLAMA_MODEL
    )
    num_ctx = config.OLLAMA_NUM_CTX

    logs: list[str] = []
    plan_dict: dict | None = None
    staged_patches: list[dict] = []
    patch_by_path: dict[str, dict] = {}
    actions: list[dict] = []
    attempted_action_keys: set[str] = set()
    loop_history: list[dict] = []
    tool_results: list[str] = []
    review_dict: dict | None = None
    sec_dict: dict | None = None
    insights_dict: dict | None = None
    answer_text: str | None = None
    tokens_dict: dict | None = None
    thinking_payload: dict | None = None
    context_meta: list[dict] = []
    status = "completed"

    def log_ev(ev_type: str, agent: str, message: str, extra: dict | None = None):
        logs.append(message)
        payload = {"type": ev_type, "task_id": task_id, "agent": agent, "message": message}
        if extra:
            payload.update(extra)
        if ev_type == "done":
            # Persist BEFORE the done frame reaches the client so history and
            # Revert (which reads the patch blobs) work immediately.
            try:
                save_task(
                    task_id, workspace_root, prompt, mode, model_label, status,
                    plan_dict, staged_patches, review_dict, sec_dict, logs,
                    answer_text=answer_text, insights=insights_dict,
                    thread_id=thread_id, actions=actions,
                )
            except Exception:
                pass
        return payload

    try:
        intent = detect_intent(prompt, mode)
        think = _should_think(prompt, intent, reasoning)
        thinking_payload = {
            "mode": "think" if think else "direct",
            "auto": (reasoning or "auto").strip().lower() == "auto",
            "summary": "Reasoning enabled: reads broader context and verifies evidence before answering."
            if think else "Direct answer: fast, concise response from focused context.",
            "steps": [],
        }
        yield log_ev(
            "started", "supervisor",
            f"[Supervisor] Task {task_id} | Intent: {intent.upper()} | Thinking: {thinking_payload['mode'].upper()} | Mode: {autonomy} | Model: {model_label}",
            {"reasoning": thinking_payload["mode"], "auto_approve": auto_approve},
        )

        files = list_repo_files(workspace_root, max_files=300)
        file_set = set(files)
        stack = detect_stack(workspace_root, files)
        yield log_ev("log", "architect", f"[Architect] Indexed {stack['file_count']} files | Stack: {stack['frameworks']}")

        thread_turns = get_thread_turns(workspace_root, thread_id, limit=2) if thread_id else []
        thread_ctx = _format_thread_context(thread_turns)
        if thread_turns:
            yield log_ev("log", "supervisor", f"[Supervisor] Loaded {len(thread_turns)} previous turn(s) from this thread.")

        # --- ROUTE 1: DIRECT Q&A / THINKING Q&A (reads ACTUAL file contents) ---
        if intent == "qa":
            target_files = select_files_for_qa(prompt, files, active_file, workspace_root=workspace_root)
            yield log_ev("agent", "architect", f"[Architect] Reading {len(target_files)} file(s): {', '.join(target_files) or '(none)'}")

            context_blocks = []
            context_meta = []
            budget = 9000 if think else 2400
            per_file = 3500 if think else 1600
            max_files_read = 6 if think else 2
            used = 0
            for rel in target_files[:max_files_read]:
                try:
                    fobj = read_safe_file(workspace_root, rel, max_chars=per_file)
                    chunk = f"=== FILE: {rel} ===\n{fobj['content']}\n"
                    if used + len(chunk) > budget and context_blocks:
                        yield log_ev("log", "architect", f"[Architect] Skipped {rel}: Q&A context budget reached.")
                        context_meta.append({"path": rel, "read": False, "truncated": False, "chars": 0, "total_chars": fobj.get("total_chars", 0)})
                        continue
                    context_blocks.append(chunk)
                    used += len(chunk)
                    truncated = bool(fobj.get("truncated"))
                    context_meta.append({
                        "path": rel, "read": True, "truncated": truncated,
                        "chars": len(fobj["content"]), "total_chars": fobj.get("total_chars", len(fobj["content"])),
                    })
                    if truncated:
                        yield log_ev(
                            "log", "architect",
                            f"[Architect] {rel}: truncated to {len(fobj['content'])} of {fobj.get('total_chars', len(fobj['content']))} chars — answer may miss later lines.",
                        )
                    else:
                        yield log_ev("log", "architect", f"[Architect] {rel}: read {len(fobj['content'])} chars (complete).")
                except Exception:
                    continue

            skipped_count = max(0, len(target_files) - len([m for m in context_meta if m.get("read")]))
            thinking_steps = [
                f"Mode: {'Thinking' if think else 'Direct'} ({'auto-detected' if thinking_payload['auto'] else 'user selected'}).",
                f"Selected {len(target_files)} candidate file(s); read {len([m for m in context_meta if m.get('read')])} within a {budget}-char budget.",
                f"Context size ≈ {estimate_tokens(''.join(context_blocks))} tokens; previous turns: {len(thread_turns)}.",
            ]
            if skipped_count:
                thinking_steps.append(f"{skipped_count} selected file(s) were not included due to the context budget.")
            if think:
                thinking_steps.append("Verifying claims against file contents, noting functions/classes, edge cases, and any bugs or TODOs before answering.")
                thinking_payload["steps"] = thinking_steps
                yield log_ev("thinking", "architect", "[Thinking] Weighing file evidence and structuring a reasoned answer...", {"thinking": thinking_payload})
            else:
                thinking_payload["steps"] = thinking_steps
                yield log_ev("thinking", "supervisor", "[Direct] Answering concisely from the selected files...", {"thinking": thinking_payload})

            file_ctx = "\n".join(context_blocks) or "(No readable files found)"
            yield log_ev("agent", "supervisor", "[Supervisor] Answering your question directly from the real code...")
            system_prompt = (
                "You are CodePilot, a clear senior software engineer. "
                "Answer the user's question using ONLY the actual file contents provided. "
                "If a file was truncated, say you only saw the shown portion. "
                + (
                    "Think through the evidence step by step: identify the relevant definitions and call paths, "
                    "check edge cases and potential bugs/TODOs, cite `path:line` where possible, then give a "
                    "clear conclusion with concise headings and bullet points. Include a short 'Reasoning' section."
                    if think else
                    "Be concise and direct: short headings and bullet points, no lengthy reasoning or fake change plans."
                )
                + " Do NOT claim you modified any files."
            )
            answer_text = await ask_llm(
                system_prompt=system_prompt,
                user_prompt=(
                    f"User Question: {prompt}\n"
                    f"Previous conversation:\n{thread_ctx}\n"
                    f"All files in workspace: {', '.join(files[:50])}\n\n"
                    f"{file_ctx}"
                ),
                schema=None,
                max_tokens=950 if think else 420,
                local_only=local_only,
            )
            tokens_dict = token_breakdown(prompt, file_ctx, thread_ctx, answer_text, model=model_label, num_ctx=num_ctx)
            insights_dict = {
                "explain_why": "Reasoned from real workspace files with broader context." if think else "Answered directly from your workspace files (no code was edited).",
                "what_changed": [],
                "next_suggestions": [
                    "Fix any bugs or TODOs found in these files",
                    "Add missing input validation and unit tests",
                    "Review these files for security issues",
                ],
            }
            yield log_ev(
                "done", "supervisor", "[Supervisor] Answer ready.",
                {
                    "answer": answer_text, "insights": insights_dict, "context": context_meta,
                    "tokens": tokens_dict, "thinking": thinking_payload,
                },
            )
            return

        # --- ROUTE 2: ITERATIVE ARCHITECT / AGENT LOOP ---
        outline = build_repo_outline(workspace_root, files, max_items=35)
        memory_notes = get_memory(workspace_root)
        repo_rules = load_repo_rules(workspace_root)
        repo_ctx = build_repo_context(workspace_root, prompt, files, max_hits=8)

        if cancel_check():
            status = "cancelled"
            yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
            return

        ctx_hint = f"\nCurrently open file in editor: {normalize_rel_path(active_file)}" if active_file else ""
        yield log_ev("agent", "architect", "[Architect] Designing minimal tool plan...")
        plan: ImplementationPlan = await ask_llm(
            system_prompt=(
                "You are the Architect Agent for an agentic coding IDE. Plan the smallest, safest set of tool steps. "
                "Use file tools (modify_file, create_file, create_folder, rename_path, delete_path) for file operations. "
                "Use git_command for git requests and run_command for tests/installs/builds. "
                "Never use the same file twice. Paths are relative, no leading './'. Max 5 steps.\n\n"
                + planning_digest(prompt)
            ),
            user_prompt=(
                f"Task: {prompt}{ctx_hint}\nStack: {stack['frameworks']}\n"
                f"Previous conversation:\n{thread_ctx}\n"
                f"Repository rules:\n{repo_rules[:900] or '(none)'}\n"
                f"Memory Notes:\n{memory_notes[:400] or '(none)'}\n\n"
                f"Relevant Files (keyword + import search):\n{repo_ctx[:1600]}\n\n"
                f"Existing Files:\n" + "\n".join(files[:80]) + "\n\n"
                f"Symbol Outline:\n{outline[:1200]}"
            ),
            schema=ImplementationPlan,
            max_tokens=700,
            local_only=local_only,
        )

        steps, plan_warnings = _normalize_plan(plan, files, active_file)
        for w in plan_warnings:
            yield log_ev("log", "architect", f"[Architect] {w}")

        plan_dict = {
            "summary": plan.summary,
            "steps": steps,
            "test_strategy": plan.test_strategy,
        }
        yield log_ev("plan", "architect", f"[Architect] Plan: {plan.summary} ({len(steps)} step(s))", {"plan": plan_dict})

        if intent == "plan_only":
            lines = []
            for t in steps:
                target = t["path"] or t["command"]
                if t["tool"] == "rename_path":
                    target = f"{t['path']} -> {t['new_path']}"
                lines.append(f"- **[{t['tool']}]** `{target}`: {t['instructions']}")
            answer_text = f"### Implementation Plan\n{plan.summary}\n\n" + "\n".join(lines)
            if plan.test_strategy:
                answer_text += f"\n\n**Test Strategy:** {plan.test_strategy}"
            insights_dict = {
                "explain_why": plan.summary,
                "what_changed": ["Plan only — no files modified."],
                "next_suggestions": [
                    f"Implement this plan: {prompt}",
                    "Explain what is currently in these files",
                    "Add unit tests for the planned changes",
                ],
            }
            tokens_dict = token_breakdown(prompt, repo_ctx + outline, "", answer_text, model=model_label, num_ctx=num_ctx)
            yield log_ev("done", "supervisor", "[Supervisor] Plan complete.", {"answer": answer_text, "insights": insights_dict, "tokens": tokens_dict})
            return

        def register_actions(step_list: list[dict]) -> dict[int, dict]:
            by_index: dict[int, dict] = {}
            for i, step in enumerate(step_list):
                if step["tool"] not in ("delete_path", "create_folder", "rename_path", "git_command", "run_command"):
                    continue
                key = _step_action_key(step)
                if key in attempted_action_keys:
                    continue
                attempted_action_keys.add(key)
                action = {
                    "action_id": new_action_id(),
                    "kind": step["tool"],
                    "path": step.get("path", ""),
                    "new_path": step.get("new_path", ""),
                    "command": step.get("command", ""),
                    "reason": step.get("instructions", ""),
                    "status": "pending",
                    "output": "",
                    "step_index": i,
                }
                action["risk"] = risk_for_action(action)
                actions.append(action)
                by_index[i] = action
            return by_index

        action_by_index = register_actions(steps)
        if actions:
            yield log_ev(
                "actions", "supervisor",
                f"[Supervisor] Proposed {len(actions)} workspace action(s).",
                {"actions": actions},
            )

        skill_ctx = build_skill_context(workspace_root, prompt, [s["tool"] for s in steps])

        def upsert_patch(rel: str, op: str, new_content: str, orig_text: str, orig_sha: str | None,
                         edit_mode: str, warn: str, ok: bool, test_msg: str):
            udiff, added, removed = make_unified_diff(rel, orig_text, new_content)
            existing = patch_by_path.get(rel)
            if existing:
                if existing["proposed_content"] == new_content:
                    return existing
                existing["proposed_content"] = new_content
                existing["proposed_sha256"] = sha256_text(new_content)
                existing["unified_diff"] = udiff
                existing["added"] = added
                existing["removed"] = removed
                existing["syntax_ok"] = ok
                existing["test_message"] = test_msg
                existing["edit_mode"] = edit_mode
                return existing
            patch = {
                "patch_id": str(uuid.uuid4())[:8],
                "relative_path": rel,
                "operation": op,
                "status": "pending",
                "original_sha256": orig_sha,
                "proposed_sha256": sha256_text(new_content),
                "original_content": orig_text,
                "proposed_content": new_content,
                "unified_diff": udiff,
                "added": added,
                "removed": removed,
                "rationale": "",
                "syntax_ok": ok,
                "test_message": test_msg,
                "edit_mode": edit_mode,
            }
            staged_patches.append(patch)
            patch_by_path[rel] = patch
            return patch

        async def stage_file_step(step: dict) -> bool:
            rel, op = step["path"], ("create" if step["tool"] == "create_file" else "modify")
            existing = patch_by_path.get(rel)
            orig_text, orig_sha = "", None
            if existing:
                orig_text, orig_sha = existing["original_content"], existing["original_sha256"]
            elif op == "modify":
                try:
                    fobj = read_safe_file(workspace_root, rel, max_chars=500000)
                    orig_text, orig_sha = fobj["content"], fobj["sha256"]
                except FileNotFoundError:
                    op = "create"
                except PermissionError as e:
                    yield log_ev("log", "developer", f"[Developer] Blocked sensitive file {rel}: {e}")
                    return
                except Exception as e:
                    yield log_ev("log", "developer", f"[Developer] Could not read {rel}: {e}")
                    return
            elif rel in file_set:
                op = "modify"
                try:
                    fobj = read_safe_file(workspace_root, rel, max_chars=500000)
                    orig_text, orig_sha = fobj["content"], fobj["sha256"]
                except Exception:
                    op = "create"

            base_text = existing["proposed_content"] if existing else orig_text
            yield log_ev("agent", "developer", f"[Developer] Staging {op} -> {rel}...")
            proposed, edit_mode, warn = await _generate_edit(
                rel, base_text, step["instructions"], is_create=(op == "create" and not existing), local_only=local_only,
            )
            if proposed is None:
                yield log_ev("log", "developer", f"[Developer] Could not stage {rel}: {warn}")
                return
            if base_text and proposed == base_text:
                yield log_ev("log", "developer", f"[Developer] No change produced for {rel}; skipping.")
                return
            if warn:
                yield log_ev("log", "developer", f"[Developer] {rel}: {warn}")

            yield log_ev("agent", "tester", f"[Tester] Checking syntax on {rel} ({edit_mode} edit)...")
            ok, test_msg = check_syntax(rel, proposed)
            fix_attempts = 0
            while not ok and fix_attempts < 2:
                fix_attempts += 1
                yield log_ev("agent", "debugger", f"[Debugger] {test_msg} -> fix attempt {fix_attempts}...")
                fixed = await _fix_edit(rel, proposed, test_msg, local_only)
                if not fixed:
                    yield log_ev("log", "debugger", "[Debugger] Could not produce a fix; keeping the latest version.")
                    break
                proposed = fixed
                ok, test_msg = check_syntax(rel, proposed)
                yield log_ev("log", "tester", f"[Tester] Re-check {rel} (attempt {fix_attempts}): {test_msg}")
            if ok:
                yield log_ev("log", "tester", f"[Tester] {rel}: {test_msg}")
            else:
                yield log_ev("log", "tester", f"[Tester] {rel}: still failing — {test_msg}")
            if warn:
                test_msg = f"{test_msg} | {warn}"

            patch = upsert_patch(rel, op, proposed, orig_text, orig_sha, edit_mode, warn, ok, test_msg)
            patch["rationale"] = step["instructions"]
            yield log_ev("patch", "developer", f"[Developer] Staged {rel} (+{patch['added']} -{patch['removed']}, {edit_mode} edit)", {"patches": staged_patches})

        def run_action_step(action: dict):
            target = action.get("command") or (f"{action.get('path')} -> {action.get('new_path')}" if action.get("new_path") else action.get("path"))
            may_auto = autonomy == "agent" and (auto_approve or can_auto_run(action))
            if may_auto:
                yield log_ev("agent", "supervisor", f"[Agent] Running {action['kind']}: {target}")
                res = execute_action(workspace_root, action, confirmed=auto_approve)
                action["status"] = "done" if res.get("ok") else "failed"
                action["output"] = (res.get("output") or "")[:4000]
                yield log_ev(
                    "action", "supervisor",
                    f"[Agent] {action['status'].upper()}: {target}",
                    {"actions": actions},
                )
            else:
                yield log_ev("log", "supervisor", f"[Supervisor] Waiting for approval: {action['kind']} {target}")
                yield log_ev("action", "supervisor", f"[Supervisor] Action staged: {action['kind']} {target}", {"actions": actions})
            return action

        MAX_LOOPS = 3 if (autonomy == "agent" and auto_approve) else 2
        current_steps = steps
        current_actions = action_by_index
        check_res: dict = {"ran": False, "passed": True, "check": None, "output": "No staged patches."}
        final_check = check_res

        # CONTEXT -> MODEL -> WORK COMPLETE? -> EXECUTE TOOL -> APPEND RESULT -> REPEAT
        for iteration in range(1, MAX_LOOPS + 1):
            if cancel_check():
                status = "cancelled"
                yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
                return

            yield log_ev(
                "loop", "supervisor",
                f"[Loop {iteration}/{MAX_LOOPS}] Context + model -> {len(current_steps)} tool step(s)...",
                {"loop": {"iteration": iteration, "max": MAX_LOOPS, "phase": "execute", "steps": len(current_steps)}, "loops": loop_history},
            )

            for i, step in enumerate(current_steps):
                if cancel_check():
                    status = "cancelled"
                    yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
                    return
                tool = step["tool"]
                if tool in ("create_file", "modify_file"):
                    async for ev in stage_file_step(step):
                        yield ev
                    tool_results.append(f"FILE {tool} {step['path']}: {step['instructions'][:220]}")
                    continue
                action = current_actions.get(i)
                if action:
                    for ev in run_action_step(action):
                        yield ev
                    tool_results.append(
                        f"TOOL {action['kind']} {action.get('command') or action.get('path')} -> {action['status']}: "
                        f"{(action.get('output') or '')[:700]}"
                    )

            if cancel_check():
                status = "cancelled"
                yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
                return

            # REAL PROJECT CHECKS ON STAGED PATCHES (temp copy)
            if staged_patches:
                yield log_ev("agent", "tester", "[Tester] Running project checks on a temp copy of staged changes...")
                check_res = run_staged_checks(workspace_root, staged_patches)
                if check_res.get("ran"):
                    state = "PASSED" if check_res.get("passed") else "FAILED"
                    yield log_ev(
                        "check", "tester",
                        f"[Tester] {check_res.get('check')} {state} (exit {check_res.get('exit_code')})",
                        {"check": check_res},
                    )
                    attempts = 0
                    while not check_res.get("passed") and attempts < 2:
                        attempts += 1
                        output = check_res.get("output", "")
                        target_patch = None
                        for p in staged_patches:
                            rel = p["relative_path"]
                            if rel in output or rel.replace("/", "\\") in output or rel.split("/")[-1] in output:
                                target_patch = p
                                break
                        if not target_patch:
                            yield log_ev("log", "debugger", "[Debugger] Check failed, but no staged file was named in the output; stopping auto-fix.")
                            break
                        yield log_ev(
                            "agent", "debugger",
                            f"[Debugger] Trying to fix {target_patch['relative_path']} from {check_res.get('check')} output (attempt {attempts})...",
                        )
                        fixed = await _fix_edit(
                            target_patch["relative_path"], target_patch["proposed_content"],
                            f"{check_res.get('check')} failed:\n{output[:2800]}", local_only,
                        )
                        if not fixed or fixed == target_patch["proposed_content"]:
                            yield log_ev("log", "debugger", "[Debugger] No usable fix produced; leaving patch for manual review.")
                            break
                        ok, tmsg = check_syntax(target_patch["relative_path"], fixed)
                        upsert_patch(
                            target_patch["relative_path"], target_patch["operation"], fixed,
                            target_patch["original_content"], target_patch["original_sha256"],
                            target_patch.get("edit_mode", "full"), "", ok,
                            f"{tmsg} | fixed after {check_res.get('check')} failure",
                        )
                        yield log_ev("patch", "debugger", f"[Debugger] Updated {target_patch['relative_path']} (+{target_patch['added']} -{target_patch['removed']})", {"patches": staged_patches})
                        check_res = run_staged_checks(workspace_root, staged_patches)
                        state = "PASSED" if check_res.get("passed") else "FAILED"
                        yield log_ev(
                            "check", "tester",
                            f"[Tester] {check_res.get('check')} {state} after fix attempt {attempts}",
                            {"check": check_res},
                        )
                else:
                    yield log_ev("log", "tester", f"[Tester] {check_res.get('output', 'No runnable project check.')}")
            else:
                check_res = {"ran": False, "passed": True, "check": None, "output": "No staged file patches."}
            final_check = check_res
            tool_results.append(
                f"CHECK {check_res.get('check') or 'none'}: "
                f"{'PASS' if check_res.get('passed') else 'FAIL'} | {(check_res.get('output') or '')[:1200]}"
            )

            # INDEPENDENT REVIEW + SECURITY AUDIT
            diff_summary = "\n\n".join(
                f"FILE: {p['relative_path']} ({p['operation']}, +{p['added']} -{p['removed']}) | {p['test_message']}\n{p['unified_diff'][:1400]}"
                for p in staged_patches
            )
            action_summary = "\n".join(
                f"ACTION: {a['kind']} {a.get('command') or a.get('path', '')} {a.get('new_path', '')} | risk={a.get('risk', {}).get('level')} status={a.get('status')}"
                for a in actions
            )
            combined = (diff_summary + ("\n\n" + action_summary if action_summary else ""))[:5200]

            if staged_patches:
                yield log_ev("agent", "reviewer", "[Reviewer] Running independent diff review...")
                review: ReviewReport = await ask_llm(
                    system_prompt=(
                        "You are an independent Code Reviewer. Check staged diffs for bugs, missing validation, or regressions. "
                        "Follow repository rules and skills below.\n\n" + skill_ctx[:2600]
                    ),
                    user_prompt=f"Goal: {prompt}\n\nDiffs:\n{diff_summary[:4200]}",
                    schema=ReviewReport,
                    max_tokens=380,
                    local_only=local_only,
                )
                review_dict = review.model_dump()
                yield log_ev("review", "reviewer", f"[Reviewer] {review.verdict.upper()} — {review.summary}", {"review": review_dict})
                tool_results.append(f"REVIEW {review_dict['verdict']}: {review_dict['summary']} | issues: {review_dict['issues'][:4]}")

                yield log_ev("agent", "security_auditor", "[Security Auditor] Auditing secrets & vulnerabilities...")
                det_findings = []
                for p in staged_patches:
                    det_findings.extend(scan_secrets(p["relative_path"], p["proposed_content"]))
                for a in actions:
                    if a.get("risk", {}).get("level") == "high":
                        det_findings.append({
                            "severity": "high", "file": a.get("path") or "workspace",
                            "issue": f"High-risk action proposed: {a['kind']}",
                            "remediation": "Review and approve explicitly before running.",
                        })
                sec: SecurityReport = await ask_llm(
                    system_prompt=(
                        "You are a Security Auditor. Inspect diffs and actions for injection, broken auth, unsafe commands, or secret exposure."
                    ),
                    user_prompt=f"Diffs and actions:\n{combined[:4200]}",
                    schema=SecurityReport,
                    max_tokens=380,
                    local_only=local_only,
                )
                sec_dict = sec.model_dump()
                sec_dict["findings"] = det_findings + sec_dict["findings"]
                if det_findings and sec_dict["risk_level"] == "low":
                    sec_dict["risk_level"] = "high"
                yield log_ev("security", "security_auditor", f"[Security Auditor] Risk: {sec_dict['risk_level'].upper()} ({len(sec_dict['findings'])} finding(s))", {"security": sec_dict})
            else:
                review_dict = None
                sec_dict = None

            work_done = (
                (not check_res.get("ran") or bool(check_res.get("passed")))
                and (not review_dict or review_dict.get("verdict") != "block")
                and (bool(staged_patches) or any(a.get("status") in ("done", "pending") for a in actions))
            )
            loop_entry = {
                "iteration": iteration,
                "max": MAX_LOOPS,
                "complete": work_done,
                "check": check_res.get("check"),
                "check_passed": bool(check_res.get("passed")) if check_res.get("ran") else None,
                "review": review_dict.get("verdict") if review_dict else None,
                "patches": len(staged_patches),
                "actions_run": len([a for a in actions if a.get("status") == "done"]),
            }
            loop_history.append(loop_entry)
            yield log_ev(
                "loop", "supervisor",
                f"[Loop {iteration}/{MAX_LOOPS}] {'Work complete' if work_done else 'Not complete — appending tool results and iterating'}.",
                {"loop": loop_entry, "loops": loop_history},
            )
            if work_done or iteration == MAX_LOOPS:
                break

            # APPEND RESULT TO CONTEXT -> RE-PLAN NEXT TOOL STEP
            yield log_ev("agent", "architect", f"[Architect] Loop {iteration + 1}: replanning from appended tool results...")
            try:
                followup: ImplementationPlan = await ask_llm(
                    system_prompt=(
                        "You are continuing an agent loop. The previous work is NOT complete. "
                        "Use the appended tool results, check failure output, and reviewer issues to choose "
                        "the next 1-3 corrective tool steps. Never repeat a failed command verbatim. "
                        "Prefer SEARCH/REPLACE hunks. Max 3 steps.\n\n" + planning_digest(prompt)
                    ),
                    user_prompt=(
                        f"Original goal: {prompt}\n"
                        f"Iteration: {iteration}\n"
                        f"Staged files: {[p['relative_path'] for p in staged_patches]}\n"
                        f"Tool results / appended context:\n" + "\n".join(tool_results[-12:])[:4200] + "\n\n"
                        f"Repository rules:\n{repo_rules[:700] or '(none)'}\n"
                        f"Existing files:\n" + "\n".join(files[:60])
                    ),
                    schema=ImplementationPlan,
                    max_tokens=600,
                    local_only=local_only,
                )
                next_steps, next_warnings = _normalize_plan(followup, files, active_file)
                for w in next_warnings:
                    yield log_ev("log", "architect", f"[Architect] {w}")
                next_steps = [s for s in next_steps if _step_action_key(s) not in attempted_action_keys][:4]
                if not next_steps:
                    yield log_ev("log", "architect", "[Architect] No new corrective steps; stopping loop.")
                    break
                plan_dict = {"summary": followup.summary, "steps": next_steps, "test_strategy": followup.test_strategy}
                yield log_ev("plan", "architect", f"[Architect] Loop {iteration + 1}: {followup.summary}", {"plan": plan_dict})
                current_steps = next_steps
                current_actions = register_actions(next_steps)
            except Exception as e:
                yield log_ev("log", "architect", f"[Architect] Follow-up plan failed: {e}")
                break

        # FINAL INSIGHTS / SUMMARY
        if staged_patches or actions:
            yield log_ev("agent", "supervisor", "[Supervisor] Preparing summary & next suggestions...")
            insights: PostTaskInsights = await ask_llm(
                system_prompt="Summarize the completed code changes clearly and suggest 3 concise, useful next engineering steps.",
                user_prompt=f"Goal: {prompt}\nFiles touched: {[p['relative_path'] for p in staged_patches]}\nActions: {action_summary[:800]}\nDiff summary:\n{diff_summary[:2500]}\nLoop results: {loop_history}",
                schema=PostTaskInsights,
                max_tokens=320,
                local_only=local_only,
            )
            insights_dict = insights.model_dump()
        else:
            yield log_ev("log", "supervisor", "[Supervisor] The plan produced no file changes or actions.")
            answer_text = (
                "No files were changed or actions staged. Try naming a file or folder explicitly, "
                "or switch to Ask mode for an explanation."
            )
            insights_dict = {
                "explain_why": "The plan contained no executable steps.",
                "what_changed": [],
                "next_suggestions": [
                    "Name the target file, e.g. 'update app.py to ...'",
                    "Explain the current code instead",
                ],
            }

        # AGENT MODE: auto-apply staged file patches after checks/review
        if autonomy == "agent" and staged_patches:
            allow_auto = (
                (not final_check.get("ran") or bool(final_check.get("passed")))
                and (not review_dict or review_dict.get("verdict") != "block")
            )
            applied = 0
            for p in staged_patches:
                if p.get("status") != "pending":
                    continue
                if not allow_auto or not p.get("syntax_ok", True):
                    yield log_ev("log", "supervisor", f"[Supervisor] Kept {p['relative_path']} pending for review (check or syntax needs attention).")
                    continue
                try:
                    apply_safe_patch(
                        workspace_root, p["relative_path"], p["operation"],
                        p["proposed_content"], p["original_sha256"],
                    )
                    p["status"] = "applied"
                    applied += 1
                except Exception as e:
                    yield log_ev("log", "supervisor", f"[Supervisor] Auto-apply failed for {p['relative_path']}: {e}")
            if applied:
                yield log_ev("agent", "supervisor", f"[Supervisor] Auto-applied {applied} patch(es). Use Revert to undo.", {"patches": staged_patches})

        tokens_dict = token_breakdown(
            prompt,
            repo_ctx + outline + "\n" + skill_ctx,
            json.dumps(plan_dict) + "\n" + "\n".join(tool_results),
            (answer_text or "") + json.dumps(insights_dict or {}),
            model=model_label,
            num_ctx=num_ctx,
        )
        done_msg = (
            f"[Supervisor] Complete! Review {len(staged_patches)} diff(s) in Monaco."
            if staged_patches else "[Supervisor] Complete!"
        )
        if autonomy == "agent" and staged_patches and all(p.get("status") == "applied" for p in staged_patches):
            done_msg = f"[Supervisor] Complete! Auto-applied {len(staged_patches)} file(s)."
        yield log_ev(
            "done", "supervisor", done_msg,
            {
                "patches": staged_patches, "actions": actions, "insights": insights_dict,
                "answer": answer_text, "plan": plan_dict, "tokens": tokens_dict,
                "thinking": thinking_payload, "loops": loop_history,
            },
        )

    except Exception as e:
        status = "failed"
        hint = _error_hint(e)
        yield log_ev("done", "supervisor", f"[Error] {e}", {"error": True, "hint": hint})

    finally:
        try:
            save_task(
                task_id, workspace_root, prompt, mode, model_label, status,
                plan_dict, staged_patches, review_dict, sec_dict, logs,
                answer_text=answer_text, insights=insights_dict,
                thread_id=thread_id, actions=actions,
            )
        except Exception:
            pass
