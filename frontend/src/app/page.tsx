"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import Editor, { DiffEditor } from "@monaco-editor/react";
import {
  Bot, Play, Square, FolderOpen, Folder, FileCode, GitCompare, GitBranch,
  Check, X, Settings, Sun, Moon, Loader2, ShieldCheck, AlertTriangle,
  RefreshCw, ChevronRight, ChevronDown, Search, Save, History, Terminal,
  CheckCircle2, XCircle, Copy, Trash2, Brain
} from "lucide-react";
import SettingsModal from "../components/SettingsModal";
import {
  StagedPatch, ImplementationPlan, ReviewReport, SecurityReport,
  TaskHistory, CheckResult, GitInfo, SettingsState, TreeNode
} from "../lib/types";

const API = "http://127.0.0.1:8765";

const AGENTS = [
  { id: "supervisor", label: "Supervisor" },
  { id: "architect", label: "Architect" },
  { id: "developer", label: "Developer" },
  { id: "tester", label: "Tester" },
  { id: "debugger", label: "Debugger" },
  { id: "reviewer", label: "Reviewer" },
  { id: "security_auditor", label: "Security" },
];

function guessLang(path: string): string {
  const p = path.toLowerCase();
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".ts") || p.endsWith(".tsx")) return "typescript";
  if (p.endsWith(".js") || p.endsWith(".jsx")) return "javascript";
  if (p.endsWith(".json")) return "json";
  if (p.endsWith(".css")) return "css";
  if (p.endsWith(".md")) return "markdown";
  if (p.endsWith(".html")) return "html";
  if (p.endsWith(".sql")) return "sql";
  if (p.endsWith(".yml") || p.endsWith(".yaml")) return "yaml";
  return "plaintext";
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const rel of paths) {
    const parts = rel.split("/");
    let cur = root;
    let accum = "";
    parts.forEach((part, idx) => {
      accum = accum ? `${accum}/${part}` : part;
      const isDir = idx < parts.length - 1;
      let node = cur.find((n) => n.name === part && n.isDir === isDir);
      if (!node) {
        node = { name: part, path: accum, isDir, children: [] };
        cur.push(node);
      }
      cur = node.children;
    });
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    nodes.forEach((n) => sortNodes(n.children));
  };
  sortNodes(root);
  return root;
}

export default function CodePilotWorkbench() {
  const [dark, setDark] = useState(true);
  const [rightTab, setRightTab] = useState<"mission" | "quality" | "git" | "history">("mission");

  const [workspace, setWorkspace] = useState("D:\\Zprojects\\browserpilot\\backend");
  const [files, setFiles] = useState<string[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [stack, setStack] = useState<string[]>([]);
  const [availableChecks, setAvailableChecks] = useState<string[]>([]);

  // Active editor state (now editable with Ctrl+S!)
  const [selectedFile, setSelectedFile] = useState("");
  const [fileContent, setFileContent] = useState("// Open a workspace folder and click any file to view or edit.");
  const [savedContent, setSavedContent] = useState("// Open a workspace folder and click any file to view or edit.");
  const [fileSha, setFileSha] = useState<string | null>(null);
  const isDirty = Boolean(selectedFile) && fileContent !== savedContent;

  // Task / agent state
  const [currentTaskId, setCurrentTaskId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("Add a clean health_summary() helper function in health_utils.py with docstrings and type hints.");
  const [mode, setMode] = useState<"read_only" | "proposed_edit">("proposed_edit");
  const [localOnly, setLocalOnly] = useState(true);
  const [running, setRunning] = useState(false);
  const [activeAgent, setActiveAgent] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [plan, setPlan] = useState<ImplementationPlan | null>(null);
  const [patches, setPatches] = useState<StagedPatch[]>([]);
  const [activePatch, setActivePatch] = useState<StagedPatch | null>(null);
  const [review, setReview] = useState<ReviewReport | null>(null);
  const [security, setSecurity] = useState<SecurityReport | null>(null);

  // Quality / Git / Memory / History
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [runningCheck, setRunningCheck] = useState(false);
  const [gitInfo, setGitInfo] = useState<GitInfo | null>(null);
  const [memoryNotes, setMemoryNotes] = useState("");
  const [historyList, setHistoryList] = useState<TaskHistory[]>([]);

  // Health & Settings
  const [backendOnline, setBackendOnline] = useState(false);
  const [ollamaOnline, setOllamaOnline] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [settings, setSettings] = useState<SettingsState>({
    ai_provider: "ollama",
    ollama_model: "qwen2.5:3b",
    ollama_host: "http://localhost:11434",
    ollama_num_ctx: 4096,
    cloud_base_url: "https://generativelanguage.googleapis.com/v1beta/openai/",
    cloud_api_key: "",
    cloud_model: "gemini-2.5-flash",
  });
  const [toast, setToast] = useState("");
  const esRef = useRef<EventSource | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3200);
  }, []);

  const refreshHealthAndSettings = useCallback(async () => {
    try {
      const [hRes, sRes, mRes] = await Promise.all([
        fetch(`${API}/api/v1/health`),
        fetch(`${API}/api/v1/settings`),
        fetch(`${API}/api/v1/models`),
      ]);
      if (hRes.ok) {
        const h = await hRes.json();
        setBackendOnline(true);
        setOllamaOnline(Boolean(h.ollama_online));
      } else {
        setBackendOnline(false);
      }
      if (sRes.ok) setSettings(await sRes.json());
      if (mRes.ok) setInstalledModels((await mRes.json()).models || []);
    } catch {
      setBackendOnline(false);
      setOllamaOnline(false);
    }
  }, []);

  const refreshHistory = useCallback(async (ws?: string) => {
    try {
      const url = ws ? `${API}/api/v1/history?workspace=${encodeURIComponent(ws)}` : `${API}/api/v1/history`;
      const res = await fetch(url);
      if (res.ok) setHistoryList((await res.json()).tasks || []);
    } catch { /* ignore */ }
  }, []);

  const refreshGit = useCallback(async (ws: string) => {
    try {
      const res = await fetch(`${API}/api/v1/repo/git?workspace=${encodeURIComponent(ws)}`);
      if (res.ok) setGitInfo(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    refreshHealthAndSettings();
    refreshHistory();
  }, [refreshHealthAndSettings, refreshHistory]);

  const loadWorkspace = async () => {
    try {
      const res = await fetch(`${API}/api/v1/repo/files?workspace=${encodeURIComponent(workspace)}`);
      if (!res.ok) return notify((await res.json()).detail || "Failed to load workspace");
      const data = await res.json();
      setFiles(data.files);
      setStack(data.stack?.frameworks || []);
      setAvailableChecks(data.stack?.available_checks || []);
      setMemoryNotes(data.memory || "");
      await Promise.all([refreshGit(workspace), refreshHistory(workspace)]);
      notify(`Loaded ${data.files.length} files`);
    } catch {
      notify("Backend offline (start uvicorn on 127.0.0.1:8765)");
    }
  };

  const openFile = async (rel: string) => {
    const res = await fetch(`${API}/api/v1/repo/file?workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(rel)}`);
    if (!res.ok) return notify("Blocked or unreadable file");
    const data = await res.json();
    setActivePatch(null);
    setSelectedFile(rel);
    setFileContent(data.content);
    setSavedContent(data.content);
    setFileSha(data.sha256);
  };

  const saveActiveFile = useCallback(async () => {
    if (!selectedFile || activePatch || !isDirty) return;
    const res = await fetch(`${API}/api/v1/repo/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspace_root: workspace,
        relative_path: selectedFile,
        content: fileContent,
        expected_sha256: fileSha,
      }),
    });
    if (!res.ok) return notify((await res.json()).detail || "Save failed");
    const d = await res.json();
    setSavedContent(fileContent);
    setFileSha(d.sha256);
    refreshGit(workspace);
    notify(`Saved ${selectedFile}`);
  }, [selectedFile, activePatch, isDirty, workspace, fileContent, fileSha, refreshGit, notify]);

  // Ctrl+S / Cmd+S shortcut to save manual Monaco edits
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (selectedFile && !activePatch) {
          e.preventDefault();
          saveActiveFile();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedFile, activePatch, saveActiveFile]);

  const runTask = () => {
    setLogs([]); setPlan(null); setPatches([]); setActivePatch(null);
    setReview(null); setSecurity(null); setRunning(true);
    setActiveAgent("supervisor"); setRightTab("mission");

    const q = new URLSearchParams({ workspace, prompt, mode, local_only: String(localOnly) });
    const es = new EventSource(`${API}/api/v1/tasks/stream?${q.toString()}`);
    esRef.current = es;

    es.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.task_id) setCurrentTaskId(d.task_id);
      if (d.agent) setActiveAgent(d.agent);
      if (d.message) setLogs((p) => [...p, d.message]);
      if (d.plan) setPlan(d.plan);
      if (d.patches) {
        setPatches(d.patches);
        setActivePatch((cur) => cur ?? (d.patches[0] || null));
      }
      if (d.review) setReview(d.review);
      if (d.security) setSecurity(d.security);
      if (d.type === "done") {
        es.close(); setRunning(false); setActiveAgent("");
        refreshHistory(workspace);
      }
    };
    es.onerror = () => { es.close(); setRunning(false); setActiveAgent(""); };
  };

  const stopTask = async () => {
    if (currentTaskId) {
      await fetch(`${API}/api/v1/tasks/${currentTaskId}/cancel`, { method: "POST" }).catch(() => {});
    }
    esRef.current?.close();
    setRunning(false);
    setActiveAgent("");
  };

  const acceptPatch = async (p: StagedPatch) => {
    const res = await fetch(`${API}/api/v1/patches/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        task_id: currentTaskId,
        patch_id: p.patch_id,
        workspace_root: workspace,
        relative_path: p.relative_path,
        operation: p.operation,
        proposed_content: p.proposed_content,
        original_sha256: p.original_sha256,
      }),
    });
    if (!res.ok) return notify((await res.json()).detail || "Apply failed");
    setPatches((prev) => prev.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "applied" } : x)));
    setActivePatch(null);
    notify(`Applied ${p.relative_path}`);
    loadWorkspace();
    openFile(p.relative_path);
  };

  const acceptAllPending = async () => {
    const pending = patches.filter((p) => (p.status || "pending") === "pending");
    for (const p of pending) {
      await acceptPatch(p);
    }
  };

  const rejectPatch = async (p: StagedPatch) => {
    if (currentTaskId) {
      await fetch(`${API}/api/v1/patches/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: currentTaskId, patch_id: p.patch_id }),
      }).catch(() => {});
    }
    setPatches((prev) => prev.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "rejected" } : x)));
    if (activePatch?.patch_id === p.patch_id) setActivePatch(null);
    notify(`Rejected ${p.relative_path}`);
  };

  const runCheck = async (check: string) => {
    setRunningCheck(true);
    try {
      const res = await fetch(`${API}/api/v1/repo/run-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: workspace, check }),
      });
      setCheckResult(await res.json());
    } catch {
      notify("Failed to run check");
    } finally {
      setRunningCheck(false);
    }
  };

  const filteredFiles = useMemo(
    () => files.filter((f) => f.toLowerCase().includes(fileQuery.toLowerCase())),
    [files, fileQuery]
  );
  const fileTree = useMemo(() => buildTree(filteredFiles), [filteredFiles]);
  const pendingCount = patches.filter((p) => (p.status || "pending") === "pending").length;

  const bg = dark ? "bg-black text-zinc-100" : "bg-white text-zinc-900";
  const panel = dark ? "bg-zinc-950 border-zinc-800" : "bg-zinc-50 border-zinc-200";
  const inp = dark ? "bg-black border-zinc-800 text-zinc-100 placeholder-zinc-600" : "bg-white border-zinc-300 text-zinc-900 placeholder-zinc-400";
  const muted = dark ? "text-zinc-400" : "text-zinc-500";

  const renderTree = (nodes: TreeNode[], depth = 0) =>
    nodes.map((node) => {
      const open = fileQuery ? true : Boolean(expandedDirs[node.path]);
      if (node.isDir) {
        return (
          <div key={node.path}>
            <button
              onClick={() => setExpandedDirs((d) => ({ ...d, [node.path]: !d[node.path] }))}
              style={{ paddingLeft: `${depth * 10 + 6}px` }}
              className="w-full text-left text-[11px] py-1 px-1.5 rounded flex items-center gap-1 hover:opacity-80 truncate"
            >
              {open ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
              <Folder className="w-3 h-3 shrink-0 opacity-70" />
              <span className="truncate font-medium">{node.name}</span>
            </button>
            {open && renderTree(node.children, depth + 1)}
          </div>
        );
      }
      const isSelected = selectedFile === node.path && !activePatch;
      return (
        <button
          key={node.path}
          onClick={() => openFile(node.path)}
          style={{ paddingLeft: `${depth * 10 + 18}px` }}
          className={`w-full text-left text-[11px] font-mono py-1 px-1.5 rounded flex items-center gap-1.5 truncate ${
            isSelected ? (dark ? "bg-zinc-800 text-white" : "bg-zinc-200 text-black") : "hover:opacity-75"
          }`}
        >
          <FileCode className="w-3 h-3 shrink-0 opacity-60" />
          <span className="truncate">{node.name}</span>
        </button>
      );
    });

  return (
    <div className={`h-screen flex flex-col overflow-hidden ${bg}`}>
      {/* TOP BAR */}
      <header className={`h-12 px-4 border-b flex items-center justify-between gap-3 shrink-0 ${panel}`}>
        <div className="flex items-center gap-2.5 shrink-0">
          <Bot className="w-5 h-5" />
          <span className="font-bold text-sm">CodePilot</span>
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full border flex items-center gap-1.5 ${inp}`}
            title={backendOnline ? "FastAPI Connected" : "FastAPI Offline"}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${backendOnline && (ollamaOnline || settings.ai_provider === "cloud") ? "bg-emerald-500" : "bg-red-500"}`} />
            {running ? activeAgent : localOnly ? settings.ollama_model : settings.ai_provider}
          </span>
        </div>

        <div className="flex items-center gap-2 flex-1 max-w-xl">
          <input
            value={workspace}
            onChange={(e) => setWorkspace(e.target.value)}
            className={`flex-1 text-xs px-2.5 py-1.5 rounded-md border font-mono ${inp}`}
            placeholder="Local workspace path..."
          />
          <button
            onClick={loadWorkspace}
            className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md font-semibold ${dark ? "bg-white text-black hover:bg-zinc-200" : "bg-black text-white hover:bg-zinc-800"}`}
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button onClick={() => setShowSettings(true)} className={`p-1.5 rounded-md border ${inp}`} title="Settings">
            <Settings className="w-4 h-4" />
          </button>
          <button onClick={() => setDark(!dark)} className={`p-1.5 rounded-md border ${inp}`} title="Theme">
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 bg-zinc-900 text-white border border-zinc-700 text-xs px-4 py-2 rounded-lg shadow-xl">
          {toast}
        </div>
      )}

      {/* MAIN 3-PANE WORKBENCH */}
      <div className="flex-1 flex min-h-0">
        {/* LEFT PANE: Pending Diffs + Collapsible Repo Tree */}
        <aside className={`w-64 border-r flex flex-col shrink-0 ${panel}`}>
          <div className="px-2.5 py-2 border-b border-zinc-800/40 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
            <span>Diffs ({pendingCount})</span>
            {pendingCount > 0 && (
              <button onClick={acceptAllPending} className="text-[10px] text-emerald-500 hover:underline normal-case">
                Accept all
              </button>
            )}
          </div>
          <div className="max-h-40 overflow-y-auto p-1.5 space-y-1 border-b border-zinc-800/40">
            {patches.length === 0 && <div className={`text-[11px] p-2 ${muted}`}>No staged patches</div>}
            {patches.map((p) => {
              const st = p.status || "pending";
              return (
                <button
                  key={p.patch_id}
                  onClick={() => setActivePatch(p)}
                  className={`w-full text-left text-[11px] px-2 py-1.5 rounded flex items-center justify-between gap-1 ${
                    activePatch?.patch_id === p.patch_id ? (dark ? "bg-white text-black" : "bg-black text-white") : "hover:opacity-80"
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <GitCompare className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{p.relative_path}</span>
                  </span>
                  <span className={`text-[9px] uppercase px-1 rounded ${
                    st === "applied" ? "text-emerald-500" : st === "rejected" ? "text-red-500" : "opacity-60"
                  }`}>
                    {st === "pending" ? p.operation[0] : st[0]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="px-2.5 py-2 border-b border-zinc-800/40 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
            <span>Files ({files.length})</span>
            <button onClick={loadWorkspace} title="Refresh"><RefreshCw className="w-3 h-3" /></button>
          </div>
          <div className="p-1.5 border-b border-zinc-800/40">
            <div className="relative">
              <Search className={`w-3 h-3 absolute left-2 top-2 ${muted}`} />
              <input
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="Filter files..."
                className={`w-full pl-6 pr-2 py-1 text-[11px] rounded border ${inp}`}
              />
            </div>
            {stack.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {stack.slice(0, 5).map((s) => (
                  <span key={s} className={`text-[9px] px-1.5 py-0.5 rounded border ${inp}`}>{s}</span>
                ))}
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto p-1">{renderTree(fileTree)}</div>
        </aside>

        {/* CENTER PANE: Editable Monaco <Editor /> & Side-by-Side <DiffEditor /> */}
        <section className="flex-1 flex flex-col min-w-0">
          <div className={`h-10 px-3 border-b flex items-center justify-between gap-2 text-xs shrink-0 ${panel}`}>
            <span className="font-mono truncate flex items-center gap-1.5">
              {activePatch ? (
                <>DIFF: {activePatch.relative_path} ({activePatch.operation})</>
              ) : (
                <>
                  {selectedFile || "Monaco Editor"}
                  {isDirty && <span className="text-amber-500 font-bold" title="Unsaved changes">●</span>}
                </>
              )}
            </span>

            {activePatch ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className={`text-[10px] mr-1 ${activePatch.syntax_ok ? "text-emerald-500" : "text-red-500"}`}>
                  {activePatch.test_message}
                </span>
                <button
                  onClick={() => { navigator.clipboard.writeText(activePatch.unified_diff || ""); notify("Copied diff"); }}
                  className={`p-1 rounded border ${inp}`}
                  title="Copy unified diff"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                {(activePatch.status || "pending") === "pending" && (
                  <>
                    <button onClick={() => acceptPatch(activePatch)} className="flex items-center gap-1 bg-emerald-600 text-white px-2.5 py-1 rounded text-[11px] font-medium">
                      <Check className="w-3 h-3" /> Accept
                    </button>
                    <button onClick={() => rejectPatch(activePatch)} className="flex items-center gap-1 bg-red-600 text-white px-2.5 py-1 rounded text-[11px] font-medium">
                      <X className="w-3 h-3" /> Reject
                    </button>
                  </>
                )}
              </div>
            ) : (
              selectedFile && (
                <button
                  onClick={saveActiveFile}
                  disabled={!isDirty}
                  className={`flex items-center gap-1 text-[11px] px-2.5 py-1 rounded font-medium border ${
                    isDirty
                      ? dark ? "bg-white text-black border-white" : "bg-black text-white border-black"
                      : `${inp} opacity-50`
                  }`}
                >
                  <Save className="w-3 h-3" /> Save (Ctrl+S)
                </button>
              )
            )}
          </div>

          {activePatch?.rationale && (
            <div className={`px-3 py-1.5 border-b text-[11px] ${panel} ${muted}`}>
              <strong>Rationale:</strong> {activePatch.rationale}
            </div>
          )}

          <div className="flex-1 min-h-0">
            {activePatch ? (
              <DiffEditor
                height="100%"
                theme={dark ? "vs-dark" : "light"}
                language={guessLang(activePatch.relative_path)}
                original={activePatch.original_content}
                modified={activePatch.proposed_content}
                options={{ readOnly: true, minimap: { enabled: false }, fontSize: 13 }}
              />
            ) : (
              <Editor
                height="100%"
                theme={dark ? "vs-dark" : "light"}
                language={guessLang(selectedFile)}
                value={fileContent}
                onChange={(v) => setFileContent(v ?? "")}
                options={{ readOnly: !selectedFile, minimap: { enabled: false }, fontSize: 13 }}
              />
            )}
          </div>
        </section>

        {/* RIGHT PANE: 4 Tabbed Engineering Sidebar */}
        <aside className={`w-88 border-l flex flex-col shrink-0 ${panel}`} style={{ width: "22rem" }}>
          <div className="grid grid-cols-4 border-b border-zinc-800/40 text-[11px] font-medium shrink-0">
            {[
              { id: "mission", label: "Mission", icon: Bot },
              { id: "quality", label: "Quality", icon: ShieldCheck },
              { id: "git", label: "Git", icon: GitBranch },
              { id: "history", label: "History", icon: History },
            ].map((t) => {
              const Icon = t.icon;
              const act = rightTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => {
                    setRightTab(t.id as typeof rightTab);
                    if (t.id === "git") refreshGit(workspace);
                    if (t.id === "history") refreshHistory(workspace);
                  }}
                  className={`py-2.5 flex items-center justify-center gap-1 border-b-2 transition ${
                    act ? (dark ? "border-white text-white" : "border-black text-black") : `border-transparent ${muted}`
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </div>

          {/* MISSION TAB */}
          {rightTab === "mission" && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="p-3 border-b border-zinc-800/40 space-y-2">
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  disabled={running}
                  rows={3}
                  className={`w-full text-xs p-2.5 rounded-lg border resize-none focus:outline-none ${inp}`}
                  placeholder="Describe your engineering task..."
                />
                <div className="flex items-center justify-between text-[11px]">
                  <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className={`px-2 py-1 rounded border ${inp}`}>
                    <option value="proposed_edit">Proposed Edit</option>
                    <option value="read_only">Read Only</option>
                  </select>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <input type="checkbox" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} />
                    <span>Local Only</span>
                  </label>
                </div>
                {!running ? (
                  <button
                    onClick={runTask}
                    className={`w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 ${dark ? "bg-white text-black hover:bg-zinc-200" : "bg-black text-white hover:bg-zinc-800"}`}
                  >
                    <Play className="w-3.5 h-3.5" /> Run AI Engineering Team
                  </button>
                ) : (
                  <button onClick={stopTask} className="w-full py-2 rounded-lg text-xs font-semibold bg-red-600 text-white flex items-center justify-center gap-1.5">
                    <Square className="w-3.5 h-3.5" /> Cancel Task
                  </button>
                )}
              </div>

              <div className="p-2 border-b border-zinc-800/40 flex flex-wrap gap-1">
                {AGENTS.map((a) => {
                  const act = activeAgent === a.id;
                  return (
                    <span
                      key={a.id}
                      className={`text-[10px] px-1.5 py-0.5 rounded border flex items-center gap-1 ${
                        act ? (dark ? "bg-white text-black border-white" : "bg-black text-white border-black") : `${inp} ${muted}`
                      }`}
                    >
                      {act && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      {a.label}
                    </span>
                  );
                })}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                {plan && (
                  <div className={`p-2.5 rounded-lg border space-y-1 ${inp}`}>
                    <div className="font-semibold">Architect Plan</div>
                    <p className={`text-[11px] ${muted}`}>{plan.summary}</p>
                    <ul className="text-[10px] font-mono space-y-0.5 pt-1">
                      {plan.targets.map((t, i) => <li key={i}>• [{t.operation}] {t.relative_path}</li>)}
                    </ul>
                  </div>
                )}
                <div className="font-mono text-[11px] space-y-1.5">
                  {logs.length === 0 && <span className={muted}>Ready. Open a folder and launch a mission.</span>}
                  {logs.map((l, i) => <div key={i} className="break-words leading-relaxed">{l}</div>)}
                </div>
              </div>
            </div>
          )}

          {/* QUALITY & SECURITY TAB */}
          {rightTab === "quality" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              <div className={`p-3 rounded-lg border space-y-2 ${inp}`}>
                <div className="font-semibold flex items-center gap-1.5"><Terminal className="w-3.5 h-3.5" /> Allowlisted Checks</div>
                <div className="flex flex-wrap gap-1.5">
                  {(availableChecks.length > 0 ? availableChecks : ["pytest", "ruff", "tsc", "npm_test"]).map((chk) => (
                    <button
                      key={chk}
                      disabled={runningCheck}
                      onClick={() => runCheck(chk)}
                      className={`px-2.5 py-1 rounded border text-[11px] font-mono ${dark ? "hover:bg-white hover:text-black" : "hover:bg-black hover:text-white"} disabled:opacity-40`}
                    >
                      {chk}
                    </button>
                  ))}
                </div>
                {checkResult && (
                  <div className="pt-2 space-y-1">
                    <div className={`flex items-center gap-1 font-semibold ${checkResult.passed ? "text-emerald-500" : "text-red-500"}`}>
                      {checkResult.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {checkResult.check} (exit {checkResult.exit_code})
                    </div>
                    <pre className={`p-2 rounded border text-[10px] overflow-x-auto max-h-40 whitespace-pre-wrap ${panel}`}>
                      {checkResult.output}
                    </pre>
                  </div>
                )}
              </div>

              {review && (
                <div className={`p-3 rounded-lg border space-y-1.5 ${inp}`}>
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Review: {review.verdict.toUpperCase()}
                  </div>
                  <p className={`text-[11px] ${muted}`}>{review.summary}</p>
                  {review.issues.map((iss, i) => (
                    <div key={i} className={`text-[11px] p-1.5 rounded border ${panel}`}>
                      <strong>[{iss.severity}]</strong> {iss.file}: {iss.message}
                    </div>
                  ))}
                </div>
              )}

              {security && (
                <div className={`p-3 rounded-lg border space-y-1.5 ${inp}`}>
                  <div className="font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" /> Security: {security.risk_level.toUpperCase()}
                  </div>
                  <p className={`text-[11px] ${muted}`}>{security.summary}</p>
                  {security.findings.map((f, i) => (
                    <div key={i} className={`text-[11px] p-1.5 rounded border ${panel}`}>
                      <strong>[{f.severity}]</strong> {f.file}: {f.issue}
                      <div className={`text-[10px] ${muted}`}>{f.remediation}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* GIT & PROJECT MEMORY TAB */}
          {rightTab === "git" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              <div className={`p-3 rounded-lg border space-y-2 ${inp}`}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5" /> {gitInfo?.is_repo ? `Branch: ${gitInfo.branch}` : "Not a Git repo"}
                  </span>
                  <button onClick={() => refreshGit(workspace)}><RefreshCw className="w-3 h-3" /></button>
                </div>
                {gitInfo?.changes.map((c, i) => (
                  <div key={i} className="font-mono text-[11px] flex gap-2">
                    <span className="text-amber-500 w-5">{c.code}</span>
                    <span className="truncate">{c.path}</span>
                  </div>
                ))}
                {gitInfo?.diff && <pre className={`text-[10px] p-2 rounded border overflow-x-auto ${panel}`}>{gitInfo.diff}</pre>}
              </div>

              <div className={`p-3 rounded-lg border space-y-2 ${inp}`}>
                <div className="font-semibold flex items-center gap-1.5">
                  <Brain className="w-3.5 h-3.5" /> Project Memory
                </div>
                <textarea
                  value={memoryNotes}
                  onChange={(e) => setMemoryNotes(e.target.value)}
                  rows={5}
                  placeholder="Architecture rules, conventions, or notes Architect should always remember..."
                  className={`w-full p-2 rounded border text-[11px] resize-none ${panel}`}
                />
                <button
                  onClick={async () => {
                    await fetch(`${API}/api/v1/repo/memory`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ workspace_root: workspace, notes: memoryNotes }),
                    });
                    notify("Memory saved to SQLite");
                  }}
                  className={`w-full py-1.5 rounded font-semibold ${dark ? "bg-white text-black" : "bg-black text-white"}`}
                >
                  Save Memory
                </button>
              </div>
            </div>
          )}

          {/* SQLITE HISTORY TAB */}
          {rightTab === "history" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
              {historyList.length === 0 && <div className={`text-[11px] ${muted}`}>No saved missions yet.</div>}
              {historyList.map((t) => (
                <div key={t.id} className={`p-2.5 rounded-lg border space-y-1.5 ${inp}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium leading-snug line-clamp-2">{t.prompt}</span>
                    <button
                      onClick={async () => {
                        await fetch(`${API}/api/v1/history/${t.id}`, { method: "DELETE" });
                        refreshHistory(workspace);
                      }}
                      className="opacity-60 hover:text-red-500 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className={`text-[10px] ${muted}`}>{t.created_at} • {t.status} • {t.patches.length} patch(es)</div>
                  <button
                    onClick={() => {
                      setCurrentTaskId(t.id);
                      setPrompt(t.prompt);
                      setPlan(t.plan);
                      setPatches(t.patches);
                      setActivePatch(t.patches[0] || null);
                      setReview(t.review);
                      setSecurity(t.security);
                      setLogs(t.logs);
                      setRightTab("mission");
                    }}
                    className={`w-full py-1 rounded text-[11px] font-medium border ${panel}`}
                  >
                    Restore Run
                  </button>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      <SettingsModal
        open={showSettings}
        dark={dark}
        apiBase={API}
        ollamaOnline={ollamaOnline}
        settings={settings}
        installedModels={installedModels}
        onClose={() => setShowSettings(false)}
        onSaved={(u) => { setSettings(u); refreshHealthAndSettings(); }}
        onModelsChanged={refreshHealthAndSettings}
        notify={notify}
      />
    </div>
  );
}