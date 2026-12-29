import ast
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

IGNORED_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", ".pytest_cache"
}
BLOCKED_NAMES = {".env", "id_rsa", "id_ed25519"}
BLOCKED_EXTS = {
    ".pem", ".key", ".pfx", ".pyc", ".db", ".sqlite", ".png", ".jpg",
    ".jpeg", ".gif", ".ico", ".zip", ".exe", ".dll", ".woff", ".woff2"
}

SECRET_PATTERNS = [
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"), "OpenAI-style API key"),
    (re.compile(r"\bfc-[A-Za-z0-9_-]{16,}\b"), "Firecrawl API key"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"), "Google API key"),
    (re.compile(r"\bghp_[A-Za-z0-9]{20,}\b"), "GitHub token"),
    (re.compile(r"(?i)(password|secret|api_key)\s*=\s*['\"][^'\"]{6,}['\"]"), "Hardcoded credential"),
]

def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def is_blocked_file(path: Path) -> bool:
    name = path.name.lower()
    if name in BLOCKED_NAMES or name.startswith(".env."):
        return True
    return path.suffix.lower() in BLOCKED_EXTS

def resolve_safe_path(workspace_root: str, relative_path: str) -> Path:
    root = Path(workspace_root).resolve()
    target = (root / relative_path).resolve()
    target.relative_to(root)
    if is_blocked_file(target):
        raise PermissionError(f"Blocked sensitive/binary file: {relative_path}")
    return target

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

def list_repo_files(workspace_root: str, max_files: int = 300) -> list[str]:
    root = Path(workspace_root).resolve()
    if not root.exists() or not root.is_dir():
        raise FileNotFoundError(f"Workspace not found: {workspace_root}")
    files = []
    for p in sorted(root.rglob("*")):
        if len(files) >= max_files:
            break
        if any(part in IGNORED_DIRS for part in p.parts):
            continue
        if p.is_file() and not is_blocked_file(p):
            files.append(str(p.relative_to(root)).replace("\\", "/"))
    return files

def detect_stack(workspace_root: str, files: list[str]) -> dict:
    root = Path(workspace_root).resolve()
    stack = []
    checks = []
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
        if shutil.which("pytest"):
            checks.append("pytest")
        if shutil.which("ruff"):
            checks.append("ruff")
    return {
        "frameworks": list(dict.fromkeys(stack)),
        "file_count": len(files),
        "available_checks": checks,
    }

def build_repo_outline(workspace_root: str, files: list[str], max_items: int = 35) -> str:
    """Lightweight 0-token symbol outline (Python AST + TS/JS regex exports & routes)."""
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

def read_safe_file(workspace_root: str, relative_path: str, max_chars: int = 30000) -> dict:
    path = resolve_safe_path(workspace_root, relative_path)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {relative_path}")
    text = path.read_text(encoding="utf-8", errors="replace")
    return {
        "relative_path": relative_path.replace("\\", "/"),
        "content": text[:max_chars],
        "sha256": sha256_text(text),
        "truncated": len(text) > max_chars,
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
        # Fast deterministic bracket balance check
        if content.count("{") != content.count("}"):
            return False, "Unbalanced curly braces { }"
        if content.count("(") != content.count(")"):
            return False, "Unbalanced parentheses ( )"
        return True, "JS/TS basic check OK"
    return True, f"Checked ({ext or 'text'})"

def save_manual_file(workspace_root: str, relative_path: str, content: str, expected_sha256: str | None) -> dict:
    target = resolve_safe_path(workspace_root, relative_path)
    if expected_sha256 and target.exists():
        cur = target.read_text(encoding="utf-8", errors="replace")
        if sha256_text(cur) != expected_sha256:
            raise ValueError("File changed on disk. Reload before saving.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return {"saved": True, "relative_path": relative_path, "sha256": sha256_text(content)}

def apply_safe_patch(
    workspace_root: str,
    relative_path: str,
    operation: str,
    proposed_content: str,
    original_sha256: str | None,
) -> dict:
    target = resolve_safe_path(workspace_root, relative_path)
    if operation == "modify":
        if not target.exists():
            raise FileNotFoundError(f"File missing on disk: {relative_path}")
        cur = target.read_text(encoding="utf-8", errors="replace")
        if original_sha256 and sha256_text(cur) != original_sha256:
            raise ValueError("File changed on disk since patch was staged! Refusing stale overwrite.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(proposed_content, encoding="utf-8")
    return {"applied": True, "relative_path": relative_path, "new_sha256": sha256_text(proposed_content)}

def run_allowlisted_check(workspace_root: str, check_name: str) -> dict:
    """Strictly allowlisted verification runner (shell=False, 45s timeout, secret-redacted output)."""
    root = Path(workspace_root).resolve()
    commands = {
        "pytest": [shutil.which("pytest") or "pytest", "-q", "--maxfail=5"],
        "ruff": [shutil.which("ruff") or "ruff", "check", "."],
        "tsc": [shutil.which("npx") or "npx.cmd", "tsc", "--noEmit"],
        "npm_test": [shutil.which("npm") or "npm.cmd", "test", "--", "--watchAll=false"],
    }
    if check_name not in commands:
        raise ValueError(f"Check '{check_name}' is not allowlisted.")
    cmd = commands[check_name]
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(root),
            capture_output=True,
            text=True,
            timeout=45,
            shell=False,
        )
        out = redact_secrets((proc.stdout + "\n" + proc.stderr).strip())[:5000]
        return {
            "check": check_name,
            "passed": proc.returncode == 0,
            "exit_code": proc.returncode,
            "output": out or "(no output)",
        }
    except FileNotFoundError:
        return {"check": check_name, "passed": False, "exit_code": -1, "output": f"Tool '{check_name}' is not installed."}
    except subprocess.TimeoutExpired:
        return {"check": check_name, "passed": False, "exit_code": -1, "output": "Timed out after 45 seconds."}

def get_git_info(workspace_root: str) -> dict:
    """Read-only Git branch, status, and short diff."""
    root = Path(workspace_root).resolve()
    git_bin = shutil.which("git")
    if not git_bin or not (root / ".git").exists():
        return {"is_repo": False, "branch": None, "changes": [], "diff": ""}
    try:
        branch = subprocess.run([git_bin, "branch", "--show-current"], cwd=str(root), capture_output=True, text=True, timeout=5).stdout.strip()
        status_raw = subprocess.run([git_bin, "status", "--short"], cwd=str(root), capture_output=True, text=True, timeout=5).stdout.strip()
        diff_raw = subprocess.run([git_bin, "diff", "--stat"], cwd=str(root), capture_output=True, text=True, timeout=5).stdout.strip()
        changes = []
        for line in status_raw.splitlines():
            if len(line) >= 4:
                changes.append({"code": line[:2].strip(), "path": line[3:].strip()})
        return {"is_repo": True, "branch": branch or "HEAD", "changes": changes[:40], "diff": redact_secrets(diff_raw)[:3000]}
    except Exception as e:
        return {"is_repo": False, "branch": None, "changes": [], "diff": str(e)}