import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "codepilot.db"


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, col_type: str):
    cols = [r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()]
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                workspace TEXT NOT NULL,
                prompt TEXT NOT NULL,
                mode TEXT NOT NULL,
                model TEXT NOT NULL,
                status TEXT NOT NULL,
                plan_json TEXT,
                patches_json TEXT NOT NULL,
                review_json TEXT,
                security_json TEXT,
                logs_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
        """)
        _ensure_column(conn, "tasks", "answer_text", "TEXT")
        _ensure_column(conn, "tasks", "insights_json", "TEXT")
        _ensure_column(conn, "tasks", "thread_id", "TEXT")
        _ensure_column(conn, "tasks", "actions_json", "TEXT")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS memory (
                workspace TEXT PRIMARY KEY,
                notes TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)


def save_task(
    task_id: str,
    workspace: str,
    prompt: str,
    mode: str,
    model: str,
    status: str,
    plan: dict | None,
    patches: list[dict],
    review: dict | None,
    security: dict | None,
    logs: list[str],
    answer_text: str | None = None,
    insights: dict | None = None,
    thread_id: str | None = None,
    actions: list[dict] | None = None,
):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """INSERT OR REPLACE INTO tasks
               (id, workspace, prompt, mode, model, status, plan_json, patches_json, review_json,
                security_json, logs_json, created_at, answer_text, insights_json, thread_id, actions_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                task_id,
                workspace,
                prompt,
                mode,
                model,
                status,
                json.dumps(plan) if plan else None,
                json.dumps(patches),
                json.dumps(review) if review else None,
                json.dumps(security) if security else None,
                json.dumps(logs[-200:]),
                datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                answer_text,
                json.dumps(insights) if insights else None,
                thread_id,
                json.dumps(actions) if actions else None,
            ),
        )


def _row_to_task(r: sqlite3.Row) -> dict:
    keys = r.keys()
    return {
        "id": r["id"],
        "workspace": r["workspace"],
        "prompt": r["prompt"],
        "mode": r["mode"],
        "model": r["model"],
        "status": r["status"],
        "plan": json.loads(r["plan_json"]) if r["plan_json"] else None,
        "patches": json.loads(r["patches_json"]),
        "review": json.loads(r["review_json"]) if r["review_json"] else None,
        "security": json.loads(r["security_json"]) if r["security_json"] else None,
        "logs": json.loads(r["logs_json"]),
        "answer": r["answer_text"] if "answer_text" in keys else None,
        "insights": json.loads(r["insights_json"]) if ("insights_json" in keys and r["insights_json"]) else None,
        "thread_id": r["thread_id"] if "thread_id" in keys else None,
        "actions": json.loads(r["actions_json"]) if ("actions_json" in keys and r["actions_json"]) else [],
        "created_at": r["created_at"],
    }


def list_tasks(workspace: str | None = None, limit: int = 30) -> list[dict]:
    with _connect() as conn:
        if workspace:
            rows = conn.execute(
                "SELECT * FROM tasks WHERE workspace = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (workspace, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [_row_to_task(r) for r in rows]


def get_thread_turns(workspace: str, thread_id: str, limit: int = 2) -> list[dict]:
    """Most recent completed turns in a conversation thread, oldest first."""
    if not workspace or not thread_id:
        return []
    with _connect() as conn:
        rows = conn.execute(
            """SELECT * FROM tasks
               WHERE workspace = ? AND thread_id = ?
               ORDER BY created_at DESC, rowid DESC LIMIT ?""",
            (workspace, thread_id, limit),
        ).fetchall()
        return [_row_to_task(r) for r in reversed(rows)]


def update_patch_status(task_id: str, patch_id: str, new_status: str):
    with _connect() as conn:
        row = conn.execute("SELECT patches_json FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            return
        patches = json.loads(row["patches_json"])
        for p in patches:
            if p.get("patch_id") == patch_id:
                p["status"] = new_status
        conn.execute("UPDATE tasks SET patches_json = ? WHERE id = ?", (json.dumps(patches), task_id))


def get_patch(task_id: str, patch_id: str) -> dict | None:
    with _connect() as conn:
        row = conn.execute("SELECT patches_json FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            return None
        for p in json.loads(row["patches_json"]):
            if p.get("patch_id") == patch_id:
                return p
    return None


def delete_task(task_id: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))


def get_memory(workspace: str) -> str:
    with sqlite3.connect(DB_PATH) as conn:
        row = conn.execute("SELECT notes FROM memory WHERE workspace = ?", (workspace,)).fetchone()
        return row[0] if row else ""


def save_memory(workspace: str, notes: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO memory (workspace, notes, updated_at) VALUES (?, ?, ?)",
            (workspace, notes, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
        )


def prune_patch_blobs(days: int = 30) -> int:
    """Drop large original/proposed blobs on old finished patches, keeping diffs + metadata."""
    cutoff = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    pruned = 0
    with _connect() as conn:
        rows = conn.execute(
            "SELECT id, patches_json FROM tasks WHERE created_at < ?", (cutoff,)
        ).fetchall()
        for row in rows:
            patches = json.loads(row["patches_json"] or "[]")
            changed = False
            for p in patches:
                if p.get("status") in ("applied", "rejected", "reverted"):
                    if p.get("original_content") or p.get("proposed_content"):
                        p["original_content"] = ""
                        p["proposed_content"] = ""
                        p["blobs_pruned"] = True
                        changed = True
                        pruned += 1
            if changed:
                conn.execute(
                    "UPDATE tasks SET patches_json = ? WHERE id = ?",
                    (json.dumps(patches), row["id"]),
                )
    return pruned


init_db()
try:
    prune_patch_blobs(30)
except Exception:
    pass
