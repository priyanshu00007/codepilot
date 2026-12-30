import uuid

from repo_engine import (
    classify_command_risk,
    create_path,
    delete_path,
    rename_path,
    run_terminal_command,
    validate_git_command,
)

ACTION_KINDS = {
    "create_folder", "delete_path", "rename_path", "git_command", "run_command",
}


def new_action_id() -> str:
    return "act-" + str(uuid.uuid4())[:8]


def risk_for_action(action: dict) -> dict:
    kind = action.get("kind") or action.get("tool") or ""
    if kind == "create_folder":
        return {"level": "low", "reason": "Creates an empty folder"}
    if kind == "delete_path":
        return {"level": "high", "reason": "Deletes a file or folder"}
    if kind == "rename_path":
        return {"level": "medium", "reason": "Moves or renames a path"}
    if kind == "git_command":
        cmd = (action.get("command") or "").strip()
        ok, err = validate_git_command(cmd)
        if not ok:
            return {"level": "blocked", "reason": err}
        return classify_command_risk(cmd)
    if kind == "run_command":
        return classify_command_risk(action.get("command") or "")
    return {"level": "blocked", "reason": f"Unsupported action: {kind}"}


def can_auto_run(action: dict) -> bool:
    kind = action.get("kind", "")
    if kind not in ("create_folder", "git_command", "run_command"):
        return False
    return risk_for_action(action).get("level") == "low"


def execute_action(workspace_root: str, action: dict, confirmed: bool = False) -> dict:
    """Execute a staged agent action. Risky actions return needs_confirmation unless confirmed."""
    kind = action.get("kind") or action.get("tool") or ""
    risk = risk_for_action(action)
    if risk["level"] == "blocked":
        return {"ok": False, "output": f"[Blocked] {risk['reason']}", "risk": risk}

    if kind == "create_folder":
        try:
            res = create_path(workspace_root, action.get("path", ""), "folder")
            return {"ok": True, "output": f"Created folder {res['relative_path']}", "risk": risk}
        except Exception as e:
            return {"ok": False, "output": str(e), "risk": risk}

    if kind == "delete_path":
        if not confirmed:
            return {"ok": False, "needs_confirmation": True, "risk": risk, "reason": risk["reason"]}
        try:
            res = delete_path(workspace_root, action.get("path", ""))
            return {"ok": True, "output": f"Deleted {res['kind']} {res['relative_path']}", "risk": risk}
        except Exception as e:
            return {"ok": False, "output": str(e), "risk": risk}

    if kind == "rename_path":
        if not confirmed:
            return {"ok": False, "needs_confirmation": True, "risk": risk, "reason": risk["reason"]}
        try:
            res = rename_path(workspace_root, action.get("path", ""), action.get("new_path", ""))
            return {"ok": True, "output": f"Renamed {res['from']} -> {res['to']}", "risk": risk}
        except Exception as e:
            return {"ok": False, "output": str(e), "risk": risk}

    if kind == "git_command":
        cmd = (action.get("command") or "").strip()
        ok, err = validate_git_command(cmd)
        if not ok:
            return {"ok": False, "output": f"[Blocked] {err}", "risk": risk}
        res = run_terminal_command(workspace_root, cmd, confirmed=confirmed)
        if res.get("needs_confirmation"):
            return {**res, "ok": False, "risk": risk, "reason": risk["reason"]}
        return {
            "ok": res.get("exit_code") == 0,
            "output": res.get("output", ""),
            "exit_code": res.get("exit_code", -1),
            "risk": risk,
        }

    if kind == "run_command":
        cmd = (action.get("command") or "").strip()
        if not cmd:
            return {"ok": False, "output": "Empty command.", "risk": risk}
        if risk["level"] != "low" and not confirmed:
            return {"ok": False, "needs_confirmation": True, "risk": risk, "reason": risk["reason"]}
        res = run_terminal_command(workspace_root, cmd, confirmed=confirmed)
        if res.get("needs_confirmation"):
            return {**res, "ok": False, "risk": risk, "reason": risk["reason"]}
        return {
            "ok": res.get("exit_code") == 0,
            "output": res.get("output", ""),
            "exit_code": res.get("exit_code", -1),
            "risk": risk,
        }

    return {"ok": False, "output": f"Unsupported action kind: {kind}", "risk": risk}
