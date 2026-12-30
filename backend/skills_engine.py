import re
from pathlib import Path

SKILLS_DIR = Path(__file__).resolve().parent / "skills"
MAX_SKILL_CHARS = 1800


def _parse_skill(path: Path) -> dict:
    raw = path.read_text(encoding="utf-8", errors="replace").strip()
    meta: dict[str, str] = {}
    body = raw
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) >= 3:
            front, body = parts[1], parts[2].strip()
            for line in front.splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    meta[k.strip().lower()] = v.strip()
    return {
        "id": meta.get("name") or path.stem,
        "name": (meta.get("name") or path.stem).replace("-", " ").title(),
        "description": meta.get("description", ""),
        "triggers": [t.strip().lower() for t in meta.get("triggers", "").split(",") if t.strip()],
        "tools": [t.strip() for t in meta.get("tools", "").split(",") if t.strip()],
        "body": body[:MAX_SKILL_CHARS],
        "source": "built-in",
    }


def list_skills() -> list[dict]:
    if not SKILLS_DIR.exists():
        return []
    skills = []
    for path in sorted(SKILLS_DIR.glob("*.md")):
        try:
            skills.append(_parse_skill(path))
        except Exception:
            continue
    return skills


def _workspace_skills(workspace_root: str) -> list[dict]:
    root = Path(workspace_root).resolve()
    out = []
    for folder in (root / ".codepilot" / "skills",):
        if not folder.exists() or not folder.is_dir():
            continue
        for path in sorted(folder.glob("*.md"))[:12]:
            try:
                skill = _parse_skill(path)
                skill["source"] = "workspace"
                out.append(skill)
            except Exception:
                continue
    return out


def load_repo_rules(workspace_root: str, max_chars: int = 2600) -> str:
    root = Path(workspace_root).resolve()
    chunks: list[str] = []
    for rel in ("AGENTS.md", ".codepilot/rules.md", "CODEPILOT.md"):
        path = root / rel
        if path.exists() and path.is_file():
            try:
                text = path.read_text(encoding="utf-8", errors="replace").strip()
                if text:
                    chunks.append(f"### {rel}\n{text[:1200]}")
            except Exception:
                continue
    return "\n\n".join(chunks)[:max_chars]


def select_skills(prompt: str, tools: list[str] | None = None, max_skills: int = 5) -> list[dict]:
    low = prompt.lower()
    tools = tools or []
    chosen: list[dict] = []
    for skill in list_skills():
        trigger_hit = any(t and t in low for t in skill["triggers"])
        tool_hit = any(t in tools for t in skill["tools"])
        if skill["id"] in ("code-editing", "agent-tools") and not trigger_hit and not tools:
            continue
        if trigger_hit or tool_hit:
            chosen.append(skill)
    # Always give editing tasks the core editing/testing playbooks.
    if tools:
        for required in ("code-editing", "agent-tools", "testing-debugging"):
            if required not in [s["id"] for s in chosen]:
                match = next((s for s in list_skills() if s["id"] == required), None)
                if match:
                    chosen.append(match)
    # De-dupe, cap
    seen = set()
    result = []
    for s in chosen:
        if s["id"] in seen:
            continue
        seen.add(s["id"])
        result.append(s)
        if len(result) >= max_skills:
            break
    return result


def planning_digest(prompt: str) -> str:
    """Compact tool/skill digest for the Architect plan prompt."""
    names = ["agent-tools", "agent-loop"]
    low = prompt.lower()
    if any(w in low for w in ("git", "commit", "branch", "push", "pull", "diff", "log", "stage")):
        names.append("git-workflow")
    if any(w in low for w in ("folder", "directory", "rename", "delete", "remove", "move", "scaffold")):
        names.append("file-management")
    skills = {s["id"]: s for s in list_skills()}
    parts = []
    for name in names:
        s = skills.get(name)
        if s:
            parts.append(f"[{s['id']}]\n{s['body']}")
    return "\n\n".join(parts)[:3000]


def build_skill_context(workspace_root: str, prompt: str, tools: list[str] | None = None) -> str:
    skills = select_skills(prompt, tools)
    chunks = [f"### Skill: {s['id']}\n{s['body']}" for s in skills]
    for sk in _workspace_skills(workspace_root):
        if any(t in prompt.lower() for t in sk["triggers"]) or not sk["triggers"]:
            chunks.append(f"### Workspace Skill: {sk['id']}\n{sk['body']}")
    rules = load_repo_rules(workspace_root)
    if rules:
        chunks.append(f"## Repository Rules (must follow)\n{rules}")
    return "\n\n".join(chunks)[:5200]


def all_skills_with_rules(workspace_root: str | None = None) -> dict:
    built_in = list_skills()
    workspace_skills = _workspace_skills(workspace_root) if workspace_root else []
    rules = load_repo_rules(workspace_root) if workspace_root else ""
    rules_path = None
    rules_content = ""
    if workspace_root:
        root = Path(workspace_root).resolve()
        for rel in (".codepilot/rules.md", "AGENTS.md"):
            p = root / rel
            if p.exists() and p.is_file():
                rules_path = rel
                try:
                    rules_content = p.read_text(encoding="utf-8", errors="replace")[:30000]
                except Exception:
                    rules_content = ""
                break
    return {
        "skills": built_in + workspace_skills,
        "repo_rules": rules_content,
        "repo_rules_path": rules_path,
        "repo_rules_preview": rules[:1200],
    }
