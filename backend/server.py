import sys
import asyncio
import json
import uuid

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from fastapi import FastAPI, Request, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from ollama import AsyncClient

import config
from db import list_tasks, update_patch_status, delete_task, get_memory, save_memory
from repo_engine import (
    list_repo_files, detect_stack, build_repo_outline,
    read_safe_file, save_manual_file, apply_safe_patch,
    run_allowlisted_check, get_git_info
)
from agents import run_codepilot_task

app = FastAPI(title="CodePilot Workbench API v2")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001", "http://127.0.0.1:3000"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

ACTIVE_CANCELS: dict[str, bool] = {}

@app.get("/api/v1/health")
async def health():
    config.reload_config()
    ollama_online = False
    try:
        client = AsyncClient(host=config.OLLAMA_HOST)
        await asyncio.wait_for(client.list(), timeout=2.0)
        ollama_online = True
    except Exception:
        ollama_online = False
    return {
        "status": "ok",
        "ollama_online": ollama_online,
        "provider": config.AI_PROVIDER,
        "active_model": config.CLOUD_MODEL if config.AI_PROVIDER == "cloud" else config.OLLAMA_MODEL,
    }

@app.get("/api/v1/repo/files")
def api_repo_files(workspace: str = Query(...)):
    try:
        files = list_repo_files(workspace)
        return {
            "workspace": workspace,
            "stack": detect_stack(workspace, files),
            "files": files,
            "outline": build_repo_outline(workspace, files),
            "memory": get_memory(workspace),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/api/v1/repo/file")
def api_read_file(workspace: str = Query(...), path: str = Query(...)):
    try:
        return read_safe_file(workspace, path)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

class SaveFileRequest(BaseModel):
    workspace_root: str
    relative_path: str
    content: str
    expected_sha256: str | None = None

@app.post("/api/v1/repo/save")
def api_save_file(req: SaveFileRequest):
    try:
        return save_manual_file(req.workspace_root, req.relative_path, req.content, req.expected_sha256)
    except Exception as e:
        raise HTTPException(status_code=409, detail=str(e))

class MemorySaveRequest(BaseModel):
    workspace_root: str
    notes: str

@app.post("/api/v1/repo/memory")
def api_save_memory(req: MemorySaveRequest):
    save_memory(req.workspace_root, req.notes)
    return {"saved": True}

class RunCheckRequest(BaseModel):
    workspace_root: str
    check: str

@app.post("/api/v1/repo/run-check")
def api_run_check(req: RunCheckRequest):
    try:
        return run_allowlisted_check(req.workspace_root, req.check)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/api/v1/repo/git")
def api_git_info(workspace: str = Query(...)):
    return get_git_info(workspace)

class ApplyPatchRequest(BaseModel):
    task_id: str | None = None
    patch_id: str | None = None
    workspace_root: str
    relative_path: str
    operation: str
    proposed_content: str
    original_sha256: str | None = None

@app.post("/api/v1/patches/apply")
def api_apply_patch(req: ApplyPatchRequest):
    try:
        res = apply_safe_patch(
            req.workspace_root, req.relative_path, req.operation, req.proposed_content, req.original_sha256
        )
        if req.task_id and req.patch_id:
            update_patch_status(req.task_id, req.patch_id, "applied")
        return res
    except Exception as e:
        raise HTTPException(status_code=409, detail=str(e))

class RejectPatchRequest(BaseModel):
    task_id: str
    patch_id: str

@app.post("/api/v1/patches/reject")
def api_reject_patch(req: RejectPatchRequest):
    update_patch_status(req.task_id, req.patch_id, "rejected")
    return {"rejected": True}

@app.post("/api/v1/tasks/{task_id}/cancel")
def api_cancel_task(task_id: str):
    ACTIVE_CANCELS[task_id] = True
    return {"cancelling": True}

@app.get("/api/v1/tasks/stream")
async def api_task_stream(
    request: Request,
    workspace: str = Query(...),
    prompt: str = Query(...),
    mode: str = Query("proposed_edit"),
    local_only: bool = Query(True),
):
    task_id = str(uuid.uuid4())[:8]
    ACTIVE_CANCELS[task_id] = False

    async def event_gen():
        try:
            async for event in run_codepilot_task(
                task_id, workspace, prompt, mode, local_only,
                cancel_check=lambda: ACTIVE_CANCELS.get(task_id, False),
            ):
                if await request.is_disconnected():
                    ACTIVE_CANCELS[task_id] = True
                    break
                yield f"data: {json.dumps(event)}\n\n"
        finally:
            ACTIVE_CANCELS.pop(task_id, None)

    return StreamingResponse(event_gen(), media_type="text/event-stream")

@app.get("/api/v1/history")
def api_history(workspace: str | None = Query(default=None)):
    return {"tasks": list_tasks(workspace)}

@app.delete("/api/v1/history/{task_id}")
def api_delete_history(task_id: str):
    delete_task(task_id)
    return {"deleted": True}

class SettingsUpdate(BaseModel):
    ai_provider: str | None = None
    ollama_model: str | None = None
    ollama_num_ctx: int | None = None
    cloud_base_url: str | None = None
    cloud_api_key: str | None = None
    cloud_model: str | None = None

@app.get("/api/v1/settings")
def api_get_settings():
    return config.get_settings()

@app.post("/api/v1/settings")
def api_save_settings(req: SettingsUpdate):
    updates = {}
    if req.ai_provider is not None: updates["AI_PROVIDER"] = req.ai_provider
    if req.ollama_model is not None: updates["OLLAMA_MODEL"] = req.ollama_model
    if req.ollama_num_ctx is not None: updates["OLLAMA_NUM_CTX"] = str(req.ollama_num_ctx)
    if req.cloud_base_url is not None: updates["CLOUD_BASE_URL"] = req.cloud_base_url
    if req.cloud_api_key is not None: updates["CLOUD_API_KEY"] = req.cloud_api_key
    if req.cloud_model is not None: updates["CLOUD_MODEL"] = req.cloud_model
    config.save_settings(updates)
    return config.get_settings()

@app.get("/api/v1/models")
async def api_models():
    try:
        client = AsyncClient(host=config.OLLAMA_HOST)
        res = await client.list()
        raw = getattr(res, "models", None) or (res.get("models", []) if isinstance(res, dict) else [])
        names = [getattr(m, "model", None) or getattr(m, "name", None) for m in raw]
        return {"models": [n for n in names if n]}
    except Exception as e:
        return {"models": [], "error": str(e)}

@app.get("/api/v1/ollama/pull")
async def api_ollama_pull(model: str = Query(...)):
    async def pull_gen():
        try:
            client = AsyncClient(host=config.OLLAMA_HOST)
            stream = await client.pull(model=model, stream=True)
            async for chunk in stream:
                status = getattr(chunk, "status", None) or "downloading"
                completed = getattr(chunk, "completed", None) or 0
                total = getattr(chunk, "total", None) or 0
                pct = round((completed / total) * 100, 1) if total else 0
                yield f"data: {json.dumps({'status': status, 'percent': pct})}\n\n"
            yield f"data: {json.dumps({'status': 'complete', 'percent': 100, 'done': True})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e), 'done': True})}\n\n"

    return StreamingResponse(pull_gen(), media_type="text/event-stream")