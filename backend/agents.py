import difflib
import uuid
from typing import Callable

import config
from db import save_task, get_memory
from llm_client import ask_llm, extract_code
from schemas import ImplementationPlan, ReviewReport, SecurityReport
from repo_engine import (
    list_repo_files, detect_stack, build_repo_outline,
    read_safe_file, check_syntax, scan_secrets
)

def make_unified_diff(rel_path: str, old_text: str, new_text: str) -> str:
    return "".join(difflib.unified_diff(
        old_text.splitlines(keepends=True),
        new_text.splitlines(keepends=True),
        fromfile=f"a/{rel_path}",
        tofile=f"b/{rel_path}",
    ))

async def run_codepilot_task(
    task_id: str,
    workspace_root: str,
    prompt: str,
    mode: str = "proposed_edit",
    local_only: bool = True,
    cancel_check: Callable[[], bool] = lambda: False,
):
    config.reload_config()
    model_label = (
        config.CLOUD_MODEL
        if (not local_only and config.AI_PROVIDER == "cloud" and config.CLOUD_API_KEY)
        else config.OLLAMA_MODEL
    )

    logs: list[str] = []
    plan_dict: dict | None = None
    staged_patches: list[dict] = []
    review_dict: dict | None = None
    sec_dict: dict | None = None
    status = "completed"

    def log_ev(ev_type: str, agent: str, message: str, extra: dict | None = None):
        logs.append(message)
        payload = {"type": ev_type, "task_id": task_id, "agent": agent, "message": message}
        if extra:
            payload.update(extra)
        return payload

    try:
        yield log_ev("started", "supervisor", f"[Supervisor] Task {task_id} | Mode: {mode} | Model: {model_label}")

        files = list_repo_files(workspace_root, max_files=200)
        stack = detect_stack(workspace_root, files)
        outline = build_repo_outline(workspace_root, files, max_items=30)
        memory_notes = get_memory(workspace_root)
        yield log_ev("log", "architect", f"[Architect] Indexed {stack['file_count']} files | Stack: {stack['frameworks']}")

        if cancel_check():
            status = "cancelled"
            yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
            return

        # ARCHITECT (JSON Schema — small output)
        yield log_ev("agent", "architect", "[Architect] Planning minimal implementation from symbol outline...")
        plan: ImplementationPlan = await ask_llm(
            system_prompt=(
                "You are the Architect Agent. Plan the smallest, safest change matching the repo conventions. "
                "Use exact relative paths when modifying, or clean new paths when creating. Max 3 files."
            ),
            user_prompt=(
                f"Task: {prompt}\nStack: {stack['frameworks']}\n"
                f"Memory Notes:\n{memory_notes[:400] or '(none)'}\n\n"
                f"Files:\n" + "\n".join(files[:60]) + "\n\n"
                f"Symbol Outline:\n{outline[:1600]}"
            ),
            schema=ImplementationPlan,
            max_tokens=450,
            local_only=local_only,
        )
        plan_dict = plan.model_dump()
        yield log_ev("plan", "architect", f"[Architect] Plan: {plan.summary} ({len(plan.targets)} file(s))", {"plan": plan_dict})

        if mode == "read_only":
            yield log_ev("done", "supervisor", "[Supervisor] Read-Only plan complete (no files staged).")
            return

        # DEVELOPER + TESTER + DEBUGGER (Plain code output — NO JSON escaping!)
        for target in plan.targets[:3]:
            if cancel_check():
                status = "cancelled"
                yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
                return

            rel = target.relative_path.replace("\\", "/").lstrip("/")
            orig_text, orig_sha, op = "", None, target.operation

            if op == "modify":
                try:
                    fobj = read_safe_file(workspace_root, rel, max_chars=8000)
                    orig_text, orig_sha = fobj["content"], fobj["sha256"]
                except FileNotFoundError:
                    op = "create"
                except PermissionError as e:
                    yield log_ev("log", "developer", f"[Developer] Blocked sensitive file {rel}: {e}")
                    continue

            yield log_ev("agent", "developer", f"[Developer] Staging {op} -> {rel}...")
            raw_dev: str = await ask_llm(
                system_prompt=(
                    "You are the Developer Agent. Output the COMPLETE updated file code inside a single fenced code block. "
                    "Do not omit existing working functions. No explanations outside the code block."
                ),
                user_prompt=(
                    f"Task: {prompt}\nFile: {rel} ({op})\nInstructions: {target.instructions}\n\n"
                    f"Current Content:\n{orig_text[:5000] if orig_text else '(new file)'}"
                ),
                schema=None,
                max_tokens=1000,
                local_only=local_only,
            )

            proposed = extract_code(raw_dev)
            yield log_ev("agent", "tester", f"[Tester] Checking syntax on {rel}...")
            ok, test_msg = check_syntax(rel, proposed)

            if not ok:
                yield log_ev("agent", "debugger", f"[Debugger] {test_msg} -> targeted retry...")
                raw_fix: str = await ask_llm(
                    system_prompt="You are the Debugger Agent. Fix ONLY the syntax error and output the complete valid file inside a single code block.",
                    user_prompt=f"File: {rel}\nError: {test_msg}\n\nBroken Content:\n{proposed[:5000]}",
                    schema=None,
                    max_tokens=1000,
                    local_only=local_only,
                )
                proposed = extract_code(raw_fix)
                ok, test_msg = check_syntax(rel, proposed)
                yield log_ev("log", "tester", f"[Tester] Re-check {rel}: {test_msg}")
            else:
                yield log_ev("log", "tester", f"[Tester] {rel}: {test_msg}")

            staged_patches.append({
                "patch_id": str(uuid.uuid4())[:8],
                "relative_path": rel,
                "operation": op,
                "status": "pending",
                "original_sha256": orig_sha,
                "original_content": orig_text,
                "proposed_content": proposed,
                "unified_diff": make_unified_diff(rel, orig_text, proposed),
                "rationale": target.instructions,
                "syntax_ok": ok,
                "test_message": test_msg,
            })
            yield log_ev("patch", "developer", f"[Developer] Staged {rel}", {"patches": staged_patches})

        if cancel_check():
            status = "cancelled"
            yield log_ev("done", "supervisor", "[Supervisor] Task cancelled.")
            return

        # REVIEWER (JSON Schema — small output)
        diff_summary = "\n\n".join(
            f"FILE: {p['relative_path']} ({p['operation']}) | {p['test_message']}\n{p['unified_diff'][:1500]}"
            for p in staged_patches
        )
        yield log_ev("agent", "reviewer", "[Reviewer] Running independent zero-history diff review...")
        review: ReviewReport = await ask_llm(
            system_prompt="You are an independent Code Reviewer. Check ONLY the staged diffs for bugs, missing validation, or regressions.",
            user_prompt=f"Goal: {prompt}\n\nDiffs:\n{diff_summary[:4500]}",
            schema=ReviewReport,
            max_tokens=400,
            local_only=local_only,
        )
        review_dict = review.model_dump()
        yield log_ev("review", "reviewer", f"[Reviewer] Verdict: {review.verdict.upper()} — {review.summary}", {"review": review_dict})

        # SECURITY AUDITOR (Deterministic Secret Scan + JSON Schema Audit)
        yield log_ev("agent", "security_auditor", "[Security Auditor] Auditing staged diffs & secrets...")
        det_findings = []
        for p in staged_patches:
            det_findings.extend(scan_secrets(p["relative_path"], p["proposed_content"]))

        sec: SecurityReport = await ask_llm(
            system_prompt="You are a Security Auditor. Inspect diffs for injection, broken auth, unsafe shell commands, or leaked secrets.",
            user_prompt=f"Diffs:\n{diff_summary[:4000]}",
            schema=SecurityReport,
            max_tokens=400,
            local_only=local_only,
        )
        sec_dict = sec.model_dump()
        sec_dict["findings"] = det_findings + sec_dict["findings"]
        if det_findings and sec_dict["risk_level"] == "low":
            sec_dict["risk_level"] = "high"

        yield log_ev("security", "security_auditor", f"[Security Auditor] Risk: {sec_dict['risk_level'].upper()} ({len(sec_dict['findings'])} finding(s))", {"security": sec_dict})
        yield log_ev("done", "supervisor", f"[Supervisor] Done! Review {len(staged_patches)} staged diff(s) in Monaco.", {"patches": staged_patches})

    except Exception as e:
        status = "failed"
        yield log_ev("done", "supervisor", f"[Error] {e}")

    finally:
        save_task(task_id, workspace_root, prompt, mode, model_label, status, plan_dict, staged_patches, review_dict, sec_dict, logs)