import ast
import hashlib
import importlib.util
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

IGNORED_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", ".pytest_cache"
}
BLOCKED_NAMES = {".env", "id_rsa", "id_ed25519"}
BLOCKED_EXTS = {
    ".pem", ".key", ".pfx", ".pyc", ".db", ".sqlite", ".png", ".jpg",
    ".jpeg", ".gif", ".ico", ".zip", ".exe", ".dll", ".woff", ".woff2"
}
TEXT_EXTS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".scss",
    ".html", ".md", ".txt", ".yml", ".yaml", ".toml", ".ini", ".sql", ".sh", ".ps1", ".vue", ".svelte",
}

SECRET_PATTERNS = [
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"), "OpenAI-style API key"),
    (re.compile(r"\bfc-[A-Za-z0-9_-]{16,}\b"), "Firecrawl API key"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"), "Google API key"),
    (re.compile(r"\bghp_[A-Za-z0-9]{20,}\b"), "GitHub token"),
    (re.compile(r"(?i)(password|secret|api_key)\s*=\s*['\"][^'\"]{6,}['\"]"), "Hardcoded credential"),
]

DANGEROUS_CMD_PATTERNS = (
    r"rm\s+-rf\s+/\s*$",
    r"rm\s+-rf\s+/\*",
    r"format\s+[a-z]:",
    r"\bdiskpart\b",
    r"rd\s+/s\s+/q\s+c:\\",
    r"del\s+/[fsq\s]+c:\\",
    r"\bshutdown\b",
    r"curl\s+.*\|\s*(sh|bash)",
    r"\bgit\s+push\b.*--force",
    r"\bgit\s+reset\s+--hard\b",
)

CONFIRM_CMD_PATTERNS = [
    (r"\b(npm|pnpm|yarn)\s+(install|i|add|uninstall|remove)\b", "high", "Package installation or removal"),
    (r"\b(pip|pip3|python\s+-m\s+pip)\s+(install|uninstall)\b", "high", "Python package installation or removal"),
    (r"\b(git\s+push|git\s+pull)\b", "high", "Modifies or publishes remote repository state"),
    (r"\bgit\s+(commit|add|checkout|switch|merge|rebase|stash|reset|clean|restore|rm|mv|tag|init)\b", "medium", "Changes Git repository state"),
    (r"\bgit\s+remote\s+(add|remove|set-url|rename)\b", "medium", "Changes Git remotes"),
    (r"\b(rm|rmdir|del|erase|remove-item|shred)\b", "high", "Deletes files or folders"),
    (r"\b(mv|move|move-item|ren|rename-item)\b", "medium", "Moves or renames files"),
    (r"\b(curl|wget|invoke-webrequest|iwr)\b.*(\||>|out-file)", "high", "Downloads and executes or writes files"),
    (r"\b(chmod|chown|icacls|takeown)\b", "medium", "Changes file permissions/ownership"),
    (r"\b(npx\s+--yes|npm\s+exec)\b", "medium", "Runs a downloaded package binary"),
]

STOPWORDS = {
    "the", "and", "for", "with", "this", "that", "from", "into", "your", "please", "make", "sure",
    "file", "files", "code", "add", "fix", "update", "create", "change", "should", "would", "could",
    "what", "does", "how", "why", "where", "which", "when", "then", "than", "them", "they", "have",
    "has", "are", "was", "were", "will", "can", "you", "our", "its", "use", "using", "need",
}


def normalize_rel_path(rel_path: str) -> str:
    p = rel_path.strip().replace("\\", "/")
    while p.startswith("./"):
        p = p[2:]
    return p.lstrip("/")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def is_blocked_file(path: Path) -> bool:
    name = path.name.lower()
    if name in BLOCKED_NAMES or name.startswith(".env."):
        return True
    return path.suffix.lower() in BLOCKED_EXTS


def resolve_safe_path(workspace_root: str, relative_path: str) -> Path:
    clean = normalize_rel_path(relative_path)
    root = Path(workspace_root).resolve()
    target = (root / clean).resolve()
    target.relative_to(root)
    if is_blocked_file(target):
        raise PermissionError(f"Blocked sensitive/binary file: {clean}")
    return target


def _resolve_mutable_path(workspace_root: str, relative_path: str, allow_root: bool = False) -> tuple[Path, Path, str]:
    clean = normalize_rel_path(relative_path)
    root = Path(workspace_root).resolve()
    if not clean and not allow_root:
        raise ValueError("A relative path is required.")
    target = (root / clean).resolve() if clean else root
    target.relative_to(root)
    if target == root and not allow_root:
        raise ValueError("Refusing to modify the workspace root.")
    rel = str(target.relative_to(root)).replace("\\", "/")
    if any(part in IGNORED_DIRS for part in Path(rel).parts):
        raise PermissionError(f"Refusing to modify protected folder: {rel}")
    if is_blocked_file(target):
        raise PermissionError(f"Blocked sensitive/binary file: {rel}")
    return root, target, rel


def redact_secrets(text: str) -> str:
    out = text
    for pat, _ in SECRET_PATTERNS:
        out = pat.sub("[REDACTED_SECRET]", out)
    return out


def scan_secrets(relative_path: str, content: str) -> list[dict]:
    findings = []
    for pat, label in SECRET_PATTERNS:
        if pat.search(content):
            findings.append({
                "severity": "high",
                "file": relative_path,
                "issue": f"Potential {label} detected",
                "remediation": "Move secrets into environment variables (.env).",
            })
    return findings


def pick_folder_native(initial_dir: str | None = None) -> str | None:
    """Opens the native Windows/OS folder picker dialog on top of all windows."""
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        start = initial_dir if (initial_dir and Path(initial_dir).exists()) else None
        selected = filedialog.askdirectory(title="Select CodePilot Workspace Folder", initialdir=start)
        return selected.replace("/", "\\") if selected and Path("\\").as_posix() == "/" else (selected or None)
    finally:
        root.destroy()


def list_repo_files(workspace_root: str, max_files: int = 300) -> list[str]:
    root = Path(workspace_root).resolve()
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Workspace not found: {workspace_root}")
    files = []
    for p in sorted(root.rglob("*")):
        if len(files) >= max_files:
            break
        try:
            rel = p.relative_to(root)
        except ValueError:
            continue
        if any(part in IGNORED_DIRS for part in rel.parts):
            continue
        if p.is_file() and not is_blocked_file(p):
            files.append(str(rel).replace("\\", "/"))
    return files


def list_repo_dirs(workspace_root: str, max_dirs: int = 300) -> list[str]:
    root = Path(workspace_root).resolve()
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Workspace not found: {workspace_root}")
    dirs = []
    for current, subdirs, _ in os.walk(root):
        subdirs[:] = sorted(d for d in subdirs if d not in IGNORED_DIRS)
        rel_current = Path(current).relative_to(root)
        for d in subdirs:
            if len(dirs) >= max_dirs:
                return dirs
            dirs.append(str(rel_current / d).replace("\\", "/"))
    return sorted(dirs)


def search_repo_content(
    workspace_root: str,
    query: str,
    case_sensitive: bool = False,
    regex: bool = False,
    max_files: int = 300,
    max_matches: int = 80,
) -> dict:
    """Fast content search across safe text files; returns line-numbered snippets."""
    q = (query or "").strip()
    if not q:
        return {"query": "", "matches": [], "files_scanned": 0, "truncated": False}
    try:
        pattern = re.compile(q if regex else re.escape(q), 0 if case_sensitive else re.I)
    except re.error as e:
        raise ValueError(f"Invalid regex: {e}")

    files = list_repo_files(workspace_root, max_files=max_files)
    matches: list[dict] = []
    truncated = False
    for rel in files:
        try:
            fobj = read_safe_file(workspace_root, rel, max_chars=400000)
        except Exception:
            continue
        for lineno, line in enumerate(fobj["content"].splitlines(), 1):
            if pattern.search(line):
                matches.append({
                    "path": rel,
                    "line": lineno,
                    "text": line.strip()[:260],
                })
                if len(matches) >= max_matches:
                    truncated = True
                    break
        if truncated:
            break
    return {
        "query": q,
        "matches": matches,
        "files_scanned": len(files),
        "truncated": truncated,
    }


def detect_stack(workspace_root: str, files: list[str]) -> dict:
    root = Path(workspace_root).resolve()
    stack, checks = [], []
    if "package.json" in files:
        stack.append("Node.js")
        try:
            pkg = json.loads((root / "package.json").read_text(encoding="utf-8"))
            deps = {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}
            scripts = pkg.get("scripts", {})
            for fw in ("next", "react", "fastify", "express", "prisma", "typescript", "vitest", "jest"):
                if fw in deps:
                    stack.append(fw)
            if "test" in scripts:
                checks.append("npm_test")
            if "typescript" in deps or "tsconfig.json" in files:
                checks.append("tsc")
        except Exception:
            pass
    if any(f.endswith(".py") for f in files):
        stack.append("Python")
        if _pytest_command(root):
            checks.append("pytest")
        if shutil.which("ruff"):
            checks.append("ruff")
    return {"frameworks": list(dict.fromkeys(stack)), "file_count": len(files), "available_checks": checks}


def build_repo_outline(workspace_root: str, files: list[str], max_items: int = 35) -> str:
    root = Path(workspace_root).resolve()
    lines = []
    ts_pat = re.compile(r"^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type)\s+(\w+)|@(?:app|router)\.(get|post|put|delete)\(['\"]([^'\"]+)", re.M)
    for rel in files:
        if len(lines) >= max_items:
            break
        ext = Path(rel).suffix.lower()
        if ext not in (".py", ".ts", ".tsx", ".js", ".jsx"):
            continue
        try:
            src = (root / rel).read_text(encoding="utf-8", errors="replace")[:15000]
            syms = []
            if ext == ".py":
                tree = ast.parse(src)
                for node in tree.body:
                    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        syms.append(f"def {node.name}()")
                    elif isinstance(node, ast.ClassDef):
                        syms.append(f"class {node.name}")
            else:
                for m in ts_pat.finditer(src):
                    if m.group(1):
                        syms.append(m.group(1))
                    elif m.group(2) and m.group(3):
                        syms.append(f"{m.group(2).upper()} {m.group(3)}")
            if syms:
                lines.append(f"- {rel}: {', '.join(syms[:6])}")
        except Exception:
            continue
    return "\n".join(lines) if lines else "(No symbols indexed)"


def extract_keywords(text: str, max_keywords: int = 8) -> list[str]:
    words = re.findall(r"[A-Za-z_][A-Za-z0-9_./-]{2,}", text.lower())
    out: list[str] = []
    for w in words:
        w = w.strip("./-")
        if not w or w in STOPWORDS or len(w) < 3:
            continue
        if w not in out:
            out.append(w)
        if len(out) >= max_keywords:
            break
    return out


def _related_imports(workspace_root: str, rel: str, file_set: set[str]) -> list[str]:
    root = Path(workspace_root).resolve()
    ext = Path(rel).suffix.lower()
    related: list[str] = []
    try:
        src = (root / rel).read_text(encoding="utf-8", errors="replace")[:30000]
    except Exception:
        return related

    candidates: list[str] = []
    if ext == ".py":
        for m in re.finditer(r"^\s*from\s+([A-Za-z_][\w.]*)\s+import\s+", src, re.M):
            candidates.append(m.group(1))
        for m in re.finditer(r"^\s*import\s+([A-Za-z_][\w.]*)", src, re.M):
            candidates.append(m.group(1))
        for mod in candidates:
            base = mod.replace(".", "/")
            for cand in (f"{base}.py", f"{base}/__init__.py"):
                if cand in file_set and cand != rel and cand not in related:
                    related.append(cand)
    elif ext in (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"):
        for m in re.finditer(r"""(?:from\s+|require\(\s*|import\s+)['"]([^'"]+)['"]""", src):
            mod = m.group(1)
            if not mod.startswith("."):
                continue
            base = posixpath.normpath(posixpath.join(posixpath.dirname(rel), mod))
            for cand in (base, *[base + e for e in (".ts", ".tsx", ".js", ".jsx", ".json")],
                         *[base + "/index" + e for e in (".ts", ".tsx", ".js", ".jsx")]):
                if cand in file_set and cand != rel and cand not in related:
                    related.append(cand)
    return related[:8]


def build_repo_context(workspace_root: str, prompt: str, files: list[str], max_hits: int = 8) -> str:
    """Fast keyword + import-neighbour lookup so Architect sees the right files first."""
    root = Path(workspace_root).resolve()
    keywords = extract_keywords(prompt)
    file_set = set(files)
    scores: dict[str, int] = {}
    lines_by_file: dict[str, list[str]] = {}

    for rel in files[:220]:
        low_rel = rel.lower()
        score = 0
        for kw in keywords:
            if kw in low_rel:
                score += 4
        if score == 0 and not keywords:
            continue
        if Path(rel).suffix.lower() not in TEXT_EXTS:
            scores[rel] = score
            continue
        if score == 0:
            # Only scan content when the filename didn't already match but keywords exist.
            pass
        try:
            text = (root / rel).read_text(encoding="utf-8", errors="replace")[:80000]
        except Exception:
            continue
        low_text = text.lower()
        matched_lines: list[str] = []
        for kw in keywords:
            count = low_text.count(kw)
            if count:
                score += min(6, count)
                if len(matched_lines) < 3:
                    for line in text.splitlines():
                        if kw in line.lower():
                            matched_lines.append(line.strip()[:140])
                            break
        if score:
            scores[rel] = score
            lines_by_file[rel] = matched_lines[:3]

    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))[:max_hits]
    top_paths = [rel for rel, _ in ranked]
    neighbour_paths: list[str] = []
    for rel in top_paths[:3]:
        for n in _related_imports(workspace_root, rel, file_set):
            if n not in top_paths and n not in neighbour_paths:
                neighbour_paths.append(n)

    blocks = []
    for rel in top_paths:
        hit_lines = lines_by_file.get(rel, [])
        if hit_lines:
            blocks.append(f"- {rel}:\n  " + "\n  ".join(hit_lines))
        else:
            blocks.append(f"- {rel}")
    if neighbour_paths:
        blocks.append("Import neighbours: " + ", ".join(neighbour_paths[:8]))
    return "\n".join(blocks) if blocks else "(No keyword matches; rely on the outline and file list.)"


def read_safe_file(workspace_root: str, relative_path: str, max_chars: int = 30000) -> dict:
    clean = normalize_rel_path(relative_path)
    path = resolve_safe_path(workspace_root, clean)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {clean}")
    text = path.read_text(encoding="utf-8", errors="replace")
    return {
        "relative_path": clean,
        "content": text[:max_chars],
        "sha256": sha256_text(text),
        "truncated": len(text) > max_chars,
        "total_chars": len(text),
    }


def check_syntax(relative_path: str, content: str) -> tuple[bool, str]:
    ext = Path(relative_path).suffix.lower()
    if ext == ".py":
        try:
            ast.parse(content)
            return True, "Python AST OK"
        except SyntaxError as e:
            return False, f"SyntaxError line {e.lineno}: {e.msg}"
    if ext == ".json":
        try:
            json.loads(content)
            return True, "JSON OK"
        except json.JSONDecodeError as e:
            return False, f"JSON error line {e.lineno}: {e.msg}"
    if ext in (".ts", ".tsx", ".js", ".jsx"):
        # Crude balance check; real tsc runs later when available.
        stripped = re.sub(r"//.*|/\*.*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`", "", content, flags=re.S)
        if stripped.count("{") != stripped.count("}"):
            return False, "Unbalanced { }"
        if stripped.count("(") != stripped.count(")"):
            return False, "Unbalanced ( )"
        return True, "JS/TS basic check OK"
    return True, f"Checked ({ext or 'text'})"


def save_manual_file(workspace_root: str, relative_path: str, content: str, expected_sha256: str | None) -> dict:
    clean = normalize_rel_path(relative_path)
    target = resolve_safe_path(workspace_root, clean)
    if expected_sha256 and target.exists():
        cur = target.read_text(encoding="utf-8", errors="replace")
        if sha256_text(cur) != expected_sha256:
            raise ValueError("File changed on disk. Reload before saving.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return {"saved": True, "relative_path": clean, "sha256": sha256_text(content)}


def apply_safe_patch(workspace_root: str, relative_path: str, operation: str, proposed_content: str, original_sha256: str | None) -> dict:
    clean = normalize_rel_path(relative_path)
    target = resolve_safe_path(workspace_root, clean)
    if operation == "modify" and target.exists():
        cur = target.read_text(encoding="utf-8", errors="replace")
        if original_sha256 and sha256_text(cur) != original_sha256:
            raise ValueError("File changed on disk since patch was staged! Refusing stale overwrite.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(proposed_content, encoding="utf-8")
    return {"applied": True, "relative_path": clean, "new_sha256": sha256_text(proposed_content)}


def revert_safe_patch(
    workspace_root: str,
    relative_path: str,
    operation: str,
    original_content: str,
    proposed_content: str,
) -> dict:
    """Restore the pre-patch state only if the file still matches what the patch wrote."""
    clean = normalize_rel_path(relative_path)
    target = resolve_safe_path(workspace_root, clean)
    expected_current = sha256_text(proposed_content)
    if operation == "create":
        if not target.exists():
            return {"reverted": True, "relative_path": clean, "new_sha256": None, "note": "Already absent"}
        cur = target.read_text(encoding="utf-8", errors="replace")
        if sha256_text(cur) != expected_current:
            raise ValueError("File changed on disk after the patch was applied. Refusing to delete newer edits.")
        target.unlink()
        return {"reverted": True, "relative_path": clean, "new_sha256": None}

    if not target.exists():
        raise ValueError("File no longer exists on disk.")
    cur = target.read_text(encoding="utf-8", errors="replace")
    if sha256_text(cur) != expected_current:
        raise ValueError("File changed on disk after the patch was applied. Refusing stale revert.")
    target.write_text(original_content, encoding="utf-8")
    return {"reverted": True, "relative_path": clean, "new_sha256": sha256_text(original_content)}


# --- WORKSPACE FILE MANAGEMENT ---
def create_path(workspace_root: str, relative_path: str, kind: str = "file") -> dict:
    root, target, rel = _resolve_mutable_path(workspace_root, relative_path)
    if target.exists():
        raise ValueError(f"Already exists: {rel}")
    if kind == "folder":
        target.mkdir(parents=True, exist_ok=True)
    elif kind == "file":
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("", encoding="utf-8")
    else:
        raise ValueError(f"Unknown kind: {kind}")
    return {"created": True, "kind": kind, "relative_path": rel}


def rename_path(workspace_root: str, relative_path: str, new_relative_path: str) -> dict:
    root, source, src_rel = _resolve_mutable_path(workspace_root, relative_path)
    _, dest, dst_rel = _resolve_mutable_path(workspace_root, new_relative_path)
    if not source.exists():
        raise FileNotFoundError(f"Path not found: {src_rel}")
    if dest.exists():
        raise ValueError(f"Destination already exists: {dst_rel}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(dest))
    return {"renamed": True, "from": src_rel, "to": dst_rel}


def delete_path(workspace_root: str, relative_path: str) -> dict:
    root, target, rel = _resolve_mutable_path(workspace_root, relative_path)
    if not target.exists():
        raise FileNotFoundError(f"Path not found: {rel}")
    if target.is_dir():
        shutil.rmtree(target)
        kind = "folder"
    else:
        target.unlink()
        kind = "file"
    return {"deleted": True, "kind": kind, "relative_path": rel}


# --- SMART CROSS-SHELL TERMINAL RUNNER (Windows + Unix Friendly!) ---
def classify_command_risk(command: str) -> dict:
    cmd = command.strip()
    for pat in DANGEROUS_CMD_PATTERNS:
        if re.search(pat, cmd, re.I):
            return {"level": "blocked", "reason": "Destructive command pattern rejected"}
    for pat, level, reason in CONFIRM_CMD_PATTERNS:
        if re.search(pat, cmd, re.I):
            return {"level": level, "reason": reason}
    return {"level": "low", "reason": "Read-only or routine command"}


def run_terminal_command(workspace_root: str, command: str, cwd: str | None = None, confirmed: bool = False) -> dict:
    root = Path(workspace_root).resolve()
    cur_cwd = Path(cwd).resolve() if cwd else root
    try:
        cur_cwd.relative_to(root)
    except ValueError:
        cur_cwd = root

    cmd = command.strip()
    if not cmd:
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": ""}

    risk = classify_command_risk(cmd)
    if risk["level"] == "blocked":
        return {"cwd": str(cur_cwd), "exit_code": -1, "output": f"[Blocked] {risk['reason']}: {cmd}"}
    if risk["level"] != "low" and not confirmed:
        return {
            "cwd": str(cur_cwd),
            "exit_code": -1,
            "output": "",
            "needs_confirmation": True,
            "risk": risk["level"],
            "reason": risk["reason"],
            "command": cmd,
        }

    parts = cmd.split(maxsplit=1)
    verb = parts[0].lower()
    arg = parts[1].strip().strip('"').strip("'") if len(parts) > 1 else ""

    # Native built-ins (work identically on Windows & Linux!)
    if verb in ("clear", "cls"):
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": "__CLEAR__"}

    if verb == "pwd":
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": str(cur_cwd)}

    if verb == "cd":
        nxt = root if not arg else (cur_cwd / arg).resolve()
        try:
            nxt.relative_to(root)
            if nxt.exists() and nxt.is_dir():
                return {"cwd": str(nxt), "exit_code": 0, "output": f"cwd -> {nxt}"}
            return {"cwd": str(cur_cwd), "exit_code": 1, "output": f"Directory not found: {arg}"}
        except ValueError:
            return {"cwd": str(cur_cwd), "exit_code": 1, "output": "Blocked: cannot cd outside workspace root."}

    if verb in ("mkdir", "md") and arg:
        created = []
        for raw_name in arg.split():
            folder_name = raw_name.strip().strip('"').strip("'")
            if folder_name.startswith("-"):
                continue
            target = (cur_cwd / folder_name).resolve()
            try:
                target.relative_to(root)
                target.mkdir(parents=True, exist_ok=True)
                created.append(str(target.relative_to(root)))
            except ValueError:
                return {"cwd": str(cur_cwd), "exit_code": 1, "output": f"Blocked path outside workspace: {folder_name}"}
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": f"Created folder(s): {', '.join(created)}"}

    if verb == "touch" and arg:
        created = []
        for raw_name in arg.split():
            fname = raw_name.strip().strip('"').strip("'")
            target = (cur_cwd / fname).resolve()
            try:
                target.relative_to(root)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.touch(exist_ok=True)
                created.append(str(target.relative_to(root)))
            except ValueError:
                return {"cwd": str(cur_cwd), "exit_code": 1, "output": f"Blocked path outside workspace: {fname}"}
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": f"Created file(s): {', '.join(created)}"}

    if verb in ("ls", "dir") and not arg:
        items = sorted(cur_cwd.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        lines = [f"{'[DIR] ' if p.is_dir() else '      '}{p.name}" for p in items]
        return {"cwd": str(cur_cwd), "exit_code": 0, "output": "\n".join(lines) or "(empty directory)"}

    if verb in ("cat", "type") and arg:
        target = (cur_cwd / arg).resolve()
        try:
            target.relative_to(root)
            if is_blocked_file(target):
                return {"cwd": str(cur_cwd), "exit_code": 1, "output": f"Blocked sensitive file: {arg}"}
            if target.exists() and target.is_file():
                text = target.read_text(encoding="utf-8", errors="replace")[:8000]
                return {"cwd": str(cur_cwd), "exit_code": 0, "output": redact_secrets(text)}
            return {"cwd": str(cur_cwd), "exit_code": 1, "output": f"File not found: {arg}"}
        except ValueError:
            return {"cwd": str(cur_cwd), "exit_code": 1, "output": "Blocked: path outside workspace."}

    # Pass all real CLI tools (python, node, npm, npx, pip, git, pytest, etc.) to shell
    try:
        proc = subprocess.run(cmd, cwd=str(cur_cwd), capture_output=True, text=True, timeout=120, shell=True)
        out = redact_secrets((proc.stdout + proc.stderr).strip())[:12000]
        return {"cwd": str(cur_cwd), "exit_code": proc.returncode, "output": out or "(done)"}
    except subprocess.TimeoutExpired:
        return {"cwd": str(cur_cwd), "exit_code": -1, "output": "[Timeout] Command exceeded 120 seconds."}
    except Exception as e:
        return {"cwd": str(cur_cwd), "exit_code": -1, "output": f"[Error] {e}"}


def _project_python(root: Path) -> Path | None:
    for cand in (root / ".venv" / "Scripts" / "python.exe", root / ".venv" / "bin" / "python",
                 root / "venv" / "Scripts" / "python.exe", root / "venv" / "bin" / "python"):
        if cand.exists():
            return cand
    return None


def _local_tsc_args(root: Path) -> list[str] | None:
    ts_bin = root / "node_modules" / "typescript" / "bin" / "tsc"
    node = shutil.which("node")
    if ts_bin.exists() and node:
        return [node, str(ts_bin)]
    return None


def _pytest_command(root: Path) -> list[str] | None:
    venv_py = _project_python(root)
    if venv_py:
        return [str(venv_py), "-m", "pytest", "-q", "--maxfail=5"]
    pytest_bin = shutil.which("pytest")
    if pytest_bin:
        return [pytest_bin, "-q", "--maxfail=5"]
    if importlib.util.find_spec("pytest"):
        return [sys.executable, "-m", "pytest", "-q", "--maxfail=5"]
    return None


def _run_tool(args: list[str], cwd: Path, timeout: int) -> subprocess.CompletedProcess:
    if os.name == "nt" and args and str(args[0]).lower().endswith((".cmd", ".bat")):
        args = ["cmd", "/c", *args]
    return subprocess.run(args, cwd=str(cwd), capture_output=True, text=True, timeout=timeout, shell=False)


def run_allowlisted_check(workspace_root: str, check_name: str) -> dict:
    root = Path(workspace_root).resolve()
    timeout = 60
    args: list[str] | None
    if check_name == "pytest":
        args = _pytest_command(root)
        if not args:
            return {"check": check_name, "passed": False, "exit_code": -1, "output": "pytest is not installed for this workspace."}
    elif check_name == "ruff":
        ruff = shutil.which("ruff")
        if not ruff:
            return {"check": check_name, "passed": False, "exit_code": -1, "output": "Tool 'ruff' not installed."}
        args = [ruff, "check", "."]
    elif check_name == "tsc":
        local_tsc = _local_tsc_args(root)
        if local_tsc:
            args = local_tsc + ["--noEmit"]
        else:
            npx = shutil.which("npx") or shutil.which("npx.cmd")
            if not npx:
                return {"check": check_name, "passed": False, "exit_code": -1, "output": "npx is not installed."}
            args = [npx, "tsc", "--noEmit"]
    elif check_name == "npm_test":
        npm = shutil.which("npm") or shutil.which("npm.cmd")
        if not npm:
            return {"check": check_name, "passed": False, "exit_code": -1, "output": "npm is not installed."}
        args = [npm, "test", "--", "--watchAll=false"]
    else:
        raise ValueError(f"Check '{check_name}' is not allowlisted.")
    try:
        proc = _run_tool(args, root, timeout)
        out = redact_secrets((proc.stdout + "\n" + proc.stderr).strip())[:5000]
        return {"check": check_name, "passed": proc.returncode == 0, "exit_code": proc.returncode, "output": out or "(no output)"}
    except FileNotFoundError:
        return {"check": check_name, "passed": False, "exit_code": -1, "output": f"Tool '{check_name}' not installed."}
    except subprocess.TimeoutExpired:
        return {"check": check_name, "passed": False, "exit_code": -1, "output": f"Timed out after {timeout}s."}


def _link_node_modules(root: Path, repo: Path):
    src = root / "node_modules"
    dst = repo / "node_modules"
    if not src.exists() or dst.exists():
        return
    try:
        if os.name == "nt":
            subprocess.run(["cmd", "/c", "mklink", "/J", str(dst), str(src)],
                           capture_output=True, timeout=15, shell=False)
        else:
            os.symlink(src, dst, target_is_directory=True)
    except Exception:
        pass


def run_staged_checks(workspace_root: str, patches: list[dict], timeout: int = 60) -> dict:
    """Run the repo's real pytest / tsc check against staged patches in a temp copy."""
    root = Path(workspace_root).resolve()
    if not patches:
        return {"ran": False, "passed": True, "output": "No staged patches.", "check": None}
    files = list_repo_files(root)
    stack = detect_stack(root, files)
    checks = stack.get("available_checks", [])
    changed = [p.get("relative_path", "") for p in patches]
    wants_py = any(str(p).endswith(".py") for p in changed)
    wants_ts = any(str(p).endswith((".ts", ".tsx", ".js", ".jsx")) for p in changed)

    chosen = None
    if wants_py and "pytest" in checks:
        chosen = "pytest"
    elif wants_ts and "tsc" in checks:
        chosen = "tsc"
    elif "pytest" in checks and any(str(f).endswith(".py") for f in files):
        chosen = "pytest"
    if not chosen:
        return {"ran": False, "passed": True, "check": None,
                "output": "No runnable pytest/tsc check detected; syntax checks passed."}

    tmp = Path(tempfile.mkdtemp(prefix="codepilot_check_"))
    repo = tmp / "repo"
    try:
        def _ignore(directory, names):
            ignored = set()
            for n in names:
                if n in IGNORED_DIRS or n in BLOCKED_NAMES or n == ".env" or Path(n).suffix.lower() in BLOCKED_EXTS:
                    ignored.add(n)
            return ignored

        shutil.copytree(root, repo, ignore=_ignore, symlinks=False)
        _link_node_modules(root, repo)

        for p in patches:
            rel = normalize_rel_path(str(p.get("relative_path", "")))
            if not rel:
                continue
            target = (repo / rel).resolve()
            target.relative_to(repo)
            if p.get("operation") == "delete":
                if target.exists():
                    target.unlink()
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(str(p.get("proposed_content", "")), encoding="utf-8")

        if chosen == "pytest":
            args = _pytest_command(repo)
            if not args:
                return {"ran": False, "passed": True, "check": chosen, "output": "pytest unavailable."}
            args = [*(args[:-2]), "-q", "--maxfail=1"]
        else:
            ts_bin = repo / "node_modules" / "typescript" / "bin" / "tsc"
            node = shutil.which("node")
            if node and ts_bin.exists():
                args = [node, str(ts_bin), "--noEmit"]
            else:
                return {"ran": False, "passed": True, "check": chosen, "output": "tsc unavailable in temp copy."}

        try:
            proc = _run_tool(args, repo, timeout)
            out = redact_secrets((proc.stdout + "\n" + proc.stderr).strip())[:5000]
            return {"ran": True, "check": chosen, "passed": proc.returncode == 0,
                    "exit_code": proc.returncode, "output": out or "(no output)"}
        except subprocess.TimeoutExpired:
            return {"ran": True, "check": chosen, "passed": False, "exit_code": -1,
                    "output": f"{chosen} timed out after {timeout}s."}
        except FileNotFoundError as e:
            return {"ran": False, "passed": True, "check": chosen, "output": f"Check tool missing: {e}"}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --- FULL GIT & SOURCE CONTROL ENGINE ---
def _git(root: Path, args: list[str], timeout: int = 25) -> subprocess.CompletedProcess:
    git_bin = shutil.which("git")
    if not git_bin:
        raise RuntimeError("Git is not installed or not in PATH.")
    return subprocess.run([git_bin] + args, cwd=str(root), capture_output=True, text=True, timeout=timeout, shell=False)


def validate_git_command(command: str) -> tuple[bool, str]:
    """Allowlist-only git commands for the agent. No shell chaining, no destructive flags."""
    cmd = command.strip()
    if not re.match(r"^git\s+", cmd, re.I):
        return False, "Command must start with 'git'."
    if re.search(r"[;&|`$<>\n\r]", cmd):
        return False, "Shell chaining/redirection is not allowed in git_command."
    parts = cmd.split()
    sub = parts[1].lower() if len(parts) > 1 else ""
    allowed = {
        "status", "diff", "log", "branch", "show", "rev-parse", "ls-files",
        "add", "commit", "checkout", "switch", "push", "pull", "fetch", "init",
        "remote", "stash",
    }
    if sub not in allowed:
        return False, f"git subcommand '{sub or '?'}' is not allowed for the agent."
    low = cmd.lower()
    if "--force" in low or re.search(r"\s-f(\s|$)", low) or "--hard" in low or "--no-verify" in low:
        return False, "Force/destructive git flags are not allowed."
    if sub == "checkout" and re.search(r"\s--(\s|$)", low):
        return False, "git checkout -- (discard changes) is not allowed."
    if sub == "remote" and len(parts) > 2 and parts[2].lower() not in ("-v", "show", "get-url"):
        return False, "Agent may only inspect git remotes; change remotes from Source Control."
    if sub == "branch" and any(x in low for x in (" -d", " -D".lower(), " --delete", " -m", " -M")):
        return False, "Deleting/renaming branches is not allowed for the agent."
    return True, ""


def get_git_status_full(workspace_root: str) -> dict:
    root = Path(workspace_root).resolve()
    if not shutil.which("git") or not (root / ".git").exists():
        return {"is_repo": False, "branch": None, "branches": [], "staged": [], "unstaged": [], "untracked": [], "remotes": []}
    try:
        branch = _git(root, ["branch", "--show-current"]).stdout.strip() or "HEAD"
        br_out = _git(root, ["branch", "--format=%(refname:short)"]).stdout.splitlines()
        branches = [b.strip() for b in br_out if b.strip()]
        remotes_out = _git(root, ["remote"]).stdout.splitlines()
        remotes = [r.strip() for r in remotes_out if r.strip()]

        porcelain = _git(root, ["status", "--porcelain"]).stdout.splitlines()
        staged, unstaged, untracked = [], [], []
        for line in porcelain:
            if len(line) < 4:
                continue
            x, y, path = line[0], line[1], line[3:].strip().strip('"')
            if x == "?" and y == "?":
                untracked.append({"code": "U", "path": path})
            else:
                if x != " ":
                    staged.append({"code": x, "path": path})
                if y != " ":
                    unstaged.append({"code": y, "path": path})
        return {
            "is_repo": True, "branch": branch, "branches": branches, "remotes": remotes,
            "staged": staged, "unstaged": unstaged, "untracked": untracked,
        }
    except Exception as e:
        return {"is_repo": False, "error": str(e), "branches": [], "staged": [], "unstaged": [], "untracked": [], "remotes": []}


def get_git_file_diff(workspace_root: str, relative_path: str) -> dict:
    root = Path(workspace_root).resolve()
    clean = normalize_rel_path(relative_path)
    target = (root / clean).resolve()
    target.relative_to(root)

    old_res = _git(root, ["show", f"HEAD:{clean}"])
    original = old_res.stdout if old_res.returncode == 0 else ""
    modified = target.read_text(encoding="utf-8", errors="replace") if target.exists() else ""
    diff_text = _git(root, ["diff", "--", clean]).stdout
    if not diff_text and old_res.returncode != 0 and target.exists():
        # Untracked file: synthesize a useful diff against an empty original.
        import difflib
        diff_text = "".join(difflib.unified_diff([], modified.splitlines(keepends=True), fromfile=f"a/{clean}", tofile=f"b/{clean}"))
    return {
        "relative_path": clean,
        "original": redact_secrets(original[:30000]),
        "modified": redact_secrets(modified[:30000]),
        "diff": redact_secrets(diff_text[:10000]),
    }


def get_git_log(workspace_root: str, limit: int = 25) -> list[dict]:
    root = Path(workspace_root).resolve()
    if not (root / ".git").exists():
        return []
    fmt = "%H%x1f%h%x1f%s%x1f%an%x1f%ar%x1f%D"
    res = _git(root, ["log", f"-n{limit}", f"--pretty=format:{fmt}"])
    if res.returncode != 0:
        return []
    commits = []
    for line in res.stdout.splitlines():
        parts = line.split("\x1f")
        if len(parts) == 6:
            commits.append({"hash": parts[0], "short_hash": parts[1], "message": parts[2], "author": parts[3], "date": parts[4], "refs": parts[5]})
    return commits


def get_git_commit_diff(workspace_root: str, commit: str) -> dict:
    root = Path(workspace_root).resolve()
    if not re.match(r"^(?:[0-9a-fA-F]{4,40}|HEAD(?:[~^]\d+)?)$", commit.strip()):
        raise ValueError("Invalid commit hash.")
    meta_res = _git(root, ["show", "-s", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%ar", commit])
    if meta_res.returncode != 0:
        raise ValueError((meta_res.stdout + meta_res.stderr).strip() or "Commit not found.")
    parts = meta_res.stdout.strip().split("\x1f")
    if len(parts) < 5:
        raise ValueError("Could not read commit metadata.")
    files_res = _git(root, ["show", "--name-status", "--pretty=format:", commit])
    files = []
    for line in files_res.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        chunks = line.split("\t")
        if len(chunks) >= 2:
            files.append({"status": chunks[0], "path": chunks[-1]})
    patch_res = _git(root, ["show", "--format=", "--patch", "--no-color", commit], timeout=30)
    return {
        "commit": parts[0], "short_hash": parts[1], "message": parts[2],
        "author": parts[3], "date": parts[4], "files": files,
        "patch": redact_secrets(patch_res.stdout)[:40000],
    }


def git_action(workspace_root: str, action: str, path: str | None = None, message: str | None = None, branch: str | None = None, create: bool = False, remote_url: str | None = None) -> dict:
    root = Path(workspace_root).resolve()
    if action == "init":
        r = _git(root, ["init"])
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip()}
    if action == "stage":
        args = ["add", "-A"] if (not path or path == "__all__") else ["add", "--", normalize_rel_path(path)]
        r = _git(root, args)
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip() or "Staged"}
    if action == "unstage":
        args = ["reset", "HEAD"] if (not path or path == "__all__") else ["reset", "HEAD", "--", normalize_rel_path(path)]
        r = _git(root, args)
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip() or "Unstaged"}
    if action == "commit":
        if not message or not message.strip():
            return {"ok": False, "output": "Commit message is required."}
        r = _git(root, ["commit", "-m", message.strip()])
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip()}
    if action == "push":
        args = ["push", "-u", "origin", branch] if branch else ["push"]
        r = _git(root, args, timeout=45)
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip() or "Pushed"}
    if action == "pull":
        r = _git(root, ["pull"], timeout=45)
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip() or "Up to date"}
    if action == "checkout":
        if not branch or not branch.strip():
            return {"ok": False, "output": "Branch name required."}
        args = ["checkout", "-b", branch.strip()] if create else ["checkout", branch.strip()]
        r = _git(root, args)
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip()}
    if action == "add_remote":
        if not remote_url or not remote_url.startswith("http"):
            return {"ok": False, "output": "Valid GitHub HTTPS URL required."}
        _git(root, ["remote", "remove", "origin"])
        r = _git(root, ["remote", "add", "origin", remote_url.strip()])
        return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip() or f"Remote origin set to {remote_url}"}
    return {"ok": False, "output": f"Unknown git action: {action}"}
