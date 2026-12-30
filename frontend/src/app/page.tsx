"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import Editor, { DiffEditor, type BeforeMount } from "@monaco-editor/react";
import {
  Bot, FolderOpen, FileCode, Files, GitCompare, GitBranch, Check, X, Settings,
  Loader2, ShieldCheck, AlertTriangle, RefreshCw, Search, Save, History,
  Terminal, CheckCircle2, XCircle, Copy, Trash2, Pencil, Palette, BookOpen,
  MessageSquare, FilePlus2, FolderPlus, PanelLeftClose, PanelLeftOpen,
  ChevronDown, ChevronRight, Brain, Zap, ShieldOff, Coins, Repeat2,
} from "lucide-react";
import SettingsModal from "../components/SettingsModal";
import TerminalDrawer from "../components/TerminalDrawer";
import SourceControlPanel from "../components/SourceControlPanel";
import CommandPalette, { type PaletteAction } from "../components/CommandPalette";
import ExplorerPanel from "../components/ExplorerPanel";
import ChatPanel, { type ChatMode } from "../components/ChatPanel";
import SearchPanel from "../components/SearchPanel";
import WelcomePage from "../components/WelcomePage";
import {
  StagedPatch, ChatTurn, TaskHistory, CheckResult, OpenTab,
  GitStatusFull, GitCommit, GitFileDiff, GitCommitDiff, SettingsState,
  ContextFile, AgentAction, SkillsResponse, ThemeId, AgentAutonomy,
  ReasoningMode, TokenEstimate, ThinkingInfo, AgentLoopEntry,
} from "../lib/types";
import { THEMES, DEFAULT_THEME, themeOption, MONACO_THEME_DEFS } from "../lib/themes";
import { estimateTokens, formatTokens } from "../lib/tokens";

const API = "/api/backend";
const DEFAULT_WORKSPACE = "D:\\Zprojects\\codepilot-sandbox";

const RULES_TEMPLATE = `# CodePilot Repository Rules

- Keep changes small, focused, and consistent with the existing code style.
- Read files before editing; use SEARCH/REPLACE hunks for existing files.
- Never commit secrets, .env files, tokens, or credentials.
- Run the relevant check before claiming work is done (pytest, tsc, ruff, or the project's test script).
- Preserve existing public APIs and behavior unless the task explicitly changes them.
- Explain non-obvious decisions briefly in the final summary.
`;

type SideView = "explorer" | "search" | "git" | "quality" | "skills" | "history";
type ResizeKind = "sidebar" | "chat" | "terminal";

function guessLang(path: string): string {
  const p = path.toLowerCase();
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".ts") || p.endsWith(".tsx")) return "typescript";
  if (p.endsWith(".js") || p.endsWith(".jsx") || p.endsWith(".mjs") || p.endsWith(".cjs")) return "javascript";
  if (p.endsWith(".json")) return "json";
  if (p.endsWith(".css") || p.endsWith(".scss")) return "css";
  if (p.endsWith(".md")) return "markdown";
  if (p.endsWith(".html")) return "html";
  if (p.endsWith(".sql")) return "sql";
  if (p.endsWith(".yml") || p.endsWith(".yaml")) return "yaml";
  if (p.endsWith(".sh")) return "shell";
  if (p.endsWith(".ps1")) return "powershell";
  return "plaintext";
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const d = await res.json();
    return d.detail || d.error || fallback;
  } catch {
    return fallback;
  }
}

export default function CodePilotWorkbench() {
  // Layout & theme
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [sideView, setSideView] = useState<SideView | null>("explorer");
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [chatOpen, setChatOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(256);
  const [chatWidth, setChatWidth] = useState(384);
  const [terminalHeight, setTerminalHeight] = useState(208);
  const [outlineCollapsed, setOutlineCollapsed] = useState(true);
  const [timelineCollapsed, setTimelineCollapsed] = useState(true);

  // Workspace & explorer
  const [workspace, setWorkspace] = useState(DEFAULT_WORKSPACE);
  const workspaceRef = useRef(DEFAULT_WORKSPACE);
  const [files, setFiles] = useState<string[]>([]);
  const [directories, setDirectories] = useState<string[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [stack, setStack] = useState<string[]>([]);
  const [availableChecks, setAvailableChecks] = useState<string[]>([]);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>([]);
  const [outline, setOutline] = useState("");

  // Editor tabs & diff views
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const openTabsRef = useRef<OpenTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState("");
  const activeTabRef = useRef("");
  const [patches, setPatches] = useState<StagedPatch[]>([]);
  const [activePatch, setActivePatch] = useState<StagedPatch | null>(null);
  const [editingPatch, setEditingPatch] = useState(false);
  const [gitDiffView, setGitDiffView] = useState<GitFileDiff | null>(null);
  const [commitDiff, setCommitDiff] = useState<GitCommitDiff | null>(null);
  const [activeCommit, setActiveCommit] = useState<string | null>(null);

  // Chat / agent state
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<ChatMode>("auto");
  const [autonomy, setAutonomy] = useState<AgentAutonomy>("autopilot");
  const [reasoning, setReasoning] = useState<ReasoningMode>("auto");
  const [localOnly, setLocalOnly] = useState(true);
  const [running, setRunning] = useState(false);
  const [activeAgent, setActiveAgent] = useState("");
  const [currentTaskId, setCurrentTaskId] = useState<string | null>(null);
  const currentTaskRef = useRef<string | null>(null);
  const [threadId, setThreadId] = useState("");
  const threadIdRef = useRef("");
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});

  // Quality / git / history / skills
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [runningCheck, setRunningCheck] = useState(false);
  const [gitStatus, setGitStatus] = useState<GitStatusFull | null>(null);
  const [gitCommits, setGitCommits] = useState<GitCommit[]>([]);
  const [historyList, setHistoryList] = useState<TaskHistory[]>([]);
  const [skillsData, setSkillsData] = useState<SkillsResponse | null>(null);

  // Health, settings, palette
  const [backendOnline, setBackendOnline] = useState(false);
  const [ollamaOnline, setOllamaOnline] = useState(false);
  const [tokenConfigured, setTokenConfigured] = useState(true);
  const [numCtx, setNumCtx] = useState(4096);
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [toast, setToast] = useState("");

  const esRef = useRef<EventSource | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [jumpToLine, setJumpToLine] = useState<{ path: string; line: number; nonce: number } | null>(null);
  const editorRef = useRef<{
    revealLineInCenter: (line: number) => void;
    setPosition: (pos: { lineNumber: number; column: number }) => void;
    focus: () => void;
  } | null>(null);

  useEffect(() => { workspaceRef.current = workspace; }, [workspace]);
  useEffect(() => { openTabsRef.current = openTabs; }, [openTabs]);
  useEffect(() => { activeTabRef.current = activeTabPath; }, [activeTabPath]);

  // Theme, recent files/workspaces, and layout prefs (client-only hydration-safe storage)
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("cp-theme") as ThemeId | null;
      if (savedTheme && THEMES.some((t) => t.id === savedTheme)) setTheme(savedTheme);
      const savedRecent = localStorage.getItem("cp-recent-files");
      if (savedRecent) {
        const parsed = JSON.parse(savedRecent);
        if (Array.isArray(parsed)) setRecentFiles(parsed.filter((x) => typeof x === "string"));
      }
      const savedWsList = localStorage.getItem("cp-recent-workspaces");
      if (savedWsList) {
        const parsed = JSON.parse(savedWsList);
        if (Array.isArray(parsed)) setRecentWorkspaces(parsed.filter((x) => typeof x === "string"));
      }
      const savedAutonomy = localStorage.getItem("cp-autonomy") as AgentAutonomy | null;
      if (savedAutonomy && ["propose", "agent", "autopilot"].includes(savedAutonomy)) setAutonomy(savedAutonomy);
      const savedReasoning = localStorage.getItem("cp-reasoning") as ReasoningMode | null;
      if (savedReasoning && ["auto", "think", "direct"].includes(savedReasoning)) setReasoning(savedReasoning);
      const savedWidths = localStorage.getItem("cp-layout");
      if (savedWidths) {
        const l = JSON.parse(savedWidths);
        if (typeof l.sidebar === "number") setSidebarWidth(Math.min(480, Math.max(180, l.sidebar)));
        if (typeof l.chat === "number") setChatWidth(Math.min(640, Math.max(300, l.chat)));
        if (typeof l.terminal === "number") setTerminalHeight(Math.min(520, Math.max(120, l.terminal)));
      }
    } catch { /* ignore storage errors */ }
  }, []);

  useEffect(() => {
    try { localStorage.setItem("cp-autonomy", autonomy); } catch { /* ignore */ }
  }, [autonomy]);
  useEffect(() => {
    try { localStorage.setItem("cp-reasoning", reasoning); } catch { /* ignore */ }
  }, [reasoning]);
  useEffect(() => {
    try { localStorage.setItem("cp-layout", JSON.stringify({ sidebar: sidebarWidth, chat: chatWidth, terminal: terminalHeight })); } catch { /* ignore */ }
  }, [sidebarWidth, chatWidth, terminalHeight]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("cp-theme", theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => {
    if (!jumpToLine || jumpToLine.path !== activeTabPath) return;
    const t = setTimeout(() => {
      editorRef.current?.revealLineInCenter(jumpToLine.line);
      editorRef.current?.setPosition({ lineNumber: jumpToLine.line, column: 1 });
      editorRef.current?.focus();
    }, 120);
    return () => clearTimeout(t);
  }, [jumpToLine, activeTabPath]);

  const dark = themeOption(theme).dark;
  const currentTab = openTabs.find((t) => t.path === activeTabPath) || null;
  const isDirty = Boolean(currentTab) && !activePatch && !gitDiffView && !commitDiff && currentTab!.content !== currentTab!.savedContent;
  const viewingFile = !activePatch && !gitDiffView && !commitDiff;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 3400);
  }, []);

  // --- DATA REFRESHERS ---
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
        if (typeof h.token_configured === "boolean") setTokenConfigured(h.token_configured);
        if (typeof h.num_ctx === "number") setNumCtx(h.num_ctx);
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

  const refreshGit = useCallback(async (wsOverride?: string) => {
    const ws = (wsOverride ?? workspaceRef.current).trim();
    if (!ws) return;
    try {
      const [sRes, lRes] = await Promise.all([
        fetch(`${API}/api/v1/git/status?workspace=${encodeURIComponent(ws)}`),
        fetch(`${API}/api/v1/git/log?workspace=${encodeURIComponent(ws)}`),
      ]);
      if (sRes.ok) setGitStatus(await sRes.json());
      if (lRes.ok) setGitCommits((await lRes.json()).commits || []);
    } catch { /* ignore */ }
  }, []);

  const refreshHistory = useCallback(async (wsOverride?: string) => {
    const ws = (wsOverride ?? workspaceRef.current).trim();
    try {
      const url = ws ? `${API}/api/v1/history?workspace=${encodeURIComponent(ws)}` : `${API}/api/v1/history`;
      const res = await fetch(url);
      if (res.ok) setHistoryList((await res.json()).tasks || []);
    } catch { /* ignore */ }
  }, []);

  const refreshSkills = useCallback(async (wsOverride?: string) => {
    const ws = (wsOverride ?? workspaceRef.current).trim();
    try {
      const res = await fetch(`${API}/api/v1/skills?workspace=${encodeURIComponent(ws)}`);
      if (res.ok) setSkillsData(await res.json());
    } catch { /* ignore */ }
  }, []);

  const loadWorkspace = useCallback(async (overridePath?: string, opts?: { silent?: boolean }) => {
    const ws = (overridePath ?? workspaceRef.current).trim();
    if (!ws) return;
    try {
      const res = await fetch(`${API}/api/v1/repo/files?workspace=${encodeURIComponent(ws)}`);
      if (!res.ok) {
        if (!opts?.silent) notify(await readError(res, "Failed to load folder"));
        return;
      }
      const data = await res.json();
      if (workspaceRef.current !== ws) return;
      setFiles(data.files || []);
      setDirectories(data.directories || []);
      setStack(data.stack?.frameworks || []);
      setAvailableChecks(data.stack?.available_checks || []);
      setOutline(data.outline || "");
      await Promise.all([refreshGit(ws), refreshHistory(ws), refreshSkills(ws)]);
      if (!opts?.silent) notify(`Loaded ${(data.files || []).length} files`);
    } catch {
      if (!opts?.silent) notify("Backend offline (start uvicorn on 127.0.0.1:8765)");
    }
  }, [notify, refreshGit, refreshHistory, refreshSkills]);

  const rememberWorkspace = useCallback((ws: string) => {
    setRecentWorkspaces((prev) => {
      const next = [ws, ...prev.filter((x) => x !== ws)].slice(0, 8);
      try { localStorage.setItem("cp-recent-workspaces", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const switchWorkspace = useCallback(async (raw: string) => {
    const ws = raw.trim();
    if (!ws) return;
    workspaceRef.current = ws;
    setWorkspace(ws);
    rememberWorkspace(ws);
    try { localStorage.setItem("cp-workspace", ws); } catch { /* ignore */ }
    setOpenTabs([]); openTabsRef.current = [];
    setActiveTabPath(""); activeTabRef.current = "";
    setActivePatch(null); setEditingPatch(false); setGitDiffView(null); setCommitDiff(null); setActiveCommit(null);
    setPatches([]); setTurns([]); setExpandedThinking({});
    setThreadId(""); threadIdRef.current = "";
    setCurrentTaskId(null); currentTaskRef.current = null;
    setCheckResult(null); setGitStatus(null); setGitCommits([]); setHistoryList([]); setSkillsData(null);
    setExpandedDirs({});
    await loadWorkspace(ws);
  }, [loadWorkspace, rememberWorkspace]);

  const pickNativeFolder = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/v1/repo/pick-folder?initial=${encodeURIComponent(workspaceRef.current)}`);
      if (!res.ok) {
        notify("Could not open folder dialog");
        return;
      }
      const d = await res.json();
      if (d.selected) await switchWorkspace(d.selected);
    } catch {
      notify("Backend offline — cannot open folder picker");
    }
  }, [notify, switchWorkspace]);

  useEffect(() => {
    void refreshHealthAndSettings();
    let initial = DEFAULT_WORKSPACE;
    try {
      const savedWs = localStorage.getItem("cp-workspace");
      if (savedWs) initial = savedWs;
    } catch { /* ignore */ }
    workspaceRef.current = initial;
    setWorkspace(initial);
    rememberWorkspace(initial);
    void loadWorkspace(initial);
  }, [refreshHealthAndSettings, loadWorkspace, rememberWorkspace]);

  // --- FILE OPERATIONS ---
  const rememberRecent = useCallback((rel: string) => {
    setRecentFiles((prev) => {
      const next = [rel, ...prev.filter((x) => x !== rel)].slice(0, 12);
      try { localStorage.setItem("cp-recent-files", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const openFile = useCallback(async (rel: string, force = false, line?: number) => {
    const ws = workspaceRef.current;
    const existing = openTabsRef.current.find((t) => t.path === rel);
    if (existing && !force) {
      setActivePatch(null); setEditingPatch(false);
      setGitDiffView(null); setCommitDiff(null); setActiveCommit(null);
      setActiveTabPath(rel); activeTabRef.current = rel;
      rememberRecent(rel);
      if (line) setJumpToLine({ path: rel, line, nonce: Date.now() });
      return;
    }
    try {
      const res = await fetch(`${API}/api/v1/repo/file?workspace=${encodeURIComponent(ws)}&path=${encodeURIComponent(rel)}`);
      if (!res.ok) {
        notify(await readError(res, "Blocked or unreadable file"));
        return;
      }
      const data = await res.json();
      setOpenTabs((prev) => {
        const exists = prev.some((t) => t.path === rel);
        const next = exists
          ? prev.map((t) => (t.path === rel ? { ...t, content: data.content, savedContent: data.content, sha256: data.sha256 } : t))
          : [...prev, { path: rel, content: data.content, savedContent: data.content, sha256: data.sha256 }];
        openTabsRef.current = next;
        return next;
      });
      setActivePatch(null); setEditingPatch(false);
      setGitDiffView(null); setCommitDiff(null); setActiveCommit(null);
      setActiveTabPath(rel); activeTabRef.current = rel;
      rememberRecent(rel);
      if (line) setJumpToLine({ path: rel, line, nonce: Date.now() });
    } catch {
      notify("Could not open file");
    }
  }, [notify, rememberRecent]);

  const refreshTabFromDisk = useCallback(async (rel: string) => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/file?workspace=${encodeURIComponent(ws)}&path=${encodeURIComponent(rel)}`);
      if (!res.ok) return;
      const data = await res.json();
      setOpenTabs((prev) => {
        const next = prev.map((t) => (t.path === rel ? { ...t, content: data.content, savedContent: data.content, sha256: data.sha256 } : t));
        openTabsRef.current = next;
        return next;
      });
    } catch { /* ignore */ }
  }, []);

  const closeTab = (rel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const tab = openTabsRef.current.find((t) => t.path === rel);
    if (tab && tab.content !== tab.savedContent && !window.confirm(`Close ${rel} without saving your changes?`)) return;
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.path !== rel);
      openTabsRef.current = next;
      if (activeTabRef.current === rel) {
        const n = next[next.length - 1]?.path || "";
        activeTabRef.current = n;
        setActiveTabPath(n);
      }
      return next;
    });
  };

  const saveActiveFile = useCallback(async () => {
    const tab = openTabsRef.current.find((t) => t.path === activeTabRef.current);
    if (!tab || activePatch || gitDiffView || commitDiff || tab.content === tab.savedContent) return;
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace_root: ws,
          relative_path: tab.path,
          content: tab.content,
          expected_sha256: tab.sha256,
        }),
      });
      if (!res.ok) {
        notify(await readError(res, "Save failed"));
        return;
      }
      const d = await res.json();
      setOpenTabs((prev) => {
        const next = prev.map((t) => (t.path === tab.path ? { ...t, savedContent: t.content, sha256: d.sha256 } : t));
        openTabsRef.current = next;
        return next;
      });
      void refreshGit(ws);
      notify(`Saved ${tab.path}`);
    } catch {
      notify("Save failed — backend offline");
    }
  }, [activePatch, gitDiffView, commitDiff, notify, refreshGit]);

  const createPathApi = useCallback(async (rel: string, kind: "file" | "folder"): Promise<boolean> => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: ws, relative_path: rel, kind }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.detail || "Create failed");
        return false;
      }
      await loadWorkspace(ws, { silent: true });
      notify(`Created ${kind} ${d.relative_path}`);
      if (kind === "file") await openFile(d.relative_path, true);
      return true;
    } catch {
      notify("Create failed — backend offline");
      return false;
    }
  }, [loadWorkspace, notify, openFile]);

  const createViaPrompt = useCallback(async (kind: "file" | "folder") => {
    const rel = window.prompt(kind === "file" ? "New file path (relative to workspace):" : "New folder path (relative to workspace):");
    if (!rel || !rel.trim()) return;
    await createPathApi(rel.trim(), kind);
  }, [createPathApi]);

  const renamePathApi = useCallback(async (oldRel: string, newRel: string): Promise<boolean> => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: ws, relative_path: oldRel, new_relative_path: newRel }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.detail || "Rename failed");
        return false;
      }
      setOpenTabs((prev) => {
        const next = prev.map((t) => {
          if (t.path === oldRel) return { ...t, path: newRel };
          if (t.path.startsWith(`${oldRel}/`)) return { ...t, path: newRel + t.path.slice(oldRel.length) };
          return t;
        });
        openTabsRef.current = next;
        return next;
      });
      setActiveTabPath((prev) => {
        let next = prev;
        if (prev === oldRel) next = newRel;
        else if (prev.startsWith(`${oldRel}/`)) next = newRel + prev.slice(oldRel.length);
        activeTabRef.current = next;
        return next;
      });
      await loadWorkspace(ws, { silent: true });
      void refreshGit(ws);
      notify(`Renamed to ${d.to}`);
      return true;
    } catch {
      notify("Rename failed — backend offline");
      return false;
    }
  }, [loadWorkspace, notify, refreshGit]);

  const deletePathApi = useCallback(async (rel: string): Promise<boolean> => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: ws, relative_path: rel }),
      });
      const d = await res.json();
      if (!res.ok) {
        notify(d.detail || "Delete failed");
        return false;
      }
      const isDeletedPath = (p: string) => p === rel || p.startsWith(`${rel}/`);
      setOpenTabs((prev) => {
        const next = prev.filter((t) => !isDeletedPath(t.path));
        openTabsRef.current = next;
        if (activeTabRef.current && isDeletedPath(activeTabRef.current)) {
          const fallback = next[next.length - 1]?.path || "";
          activeTabRef.current = fallback;
          setActiveTabPath(fallback);
        }
        return next;
      });
      setActivePatch((cur) => (cur && isDeletedPath(cur.relative_path) ? null : cur));
      setGitDiffView((cur) => (cur && isDeletedPath(cur.relative_path) ? null : cur));
      await loadWorkspace(ws, { silent: true });
      void refreshGit(ws);
      notify(`Deleted ${d.relative_path}`);
      return true;
    } catch {
      notify("Delete failed — backend offline");
      return false;
    }
  }, [loadWorkspace, notify, refreshGit]);

  // --- PATCHES ---
  const acceptPatch = useCallback(async (p: StagedPatch) => {
    const ws = workspaceRef.current;
    const taskId = p.task_id || currentTaskRef.current || "";
    try {
      const res = await fetch(`${API}/api/v1/patches/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task_id: taskId || null,
          patch_id: p.patch_id,
          workspace_root: ws,
          relative_path: p.relative_path,
          operation: p.operation,
          proposed_content: p.proposed_content,
          original_sha256: p.original_sha256,
        }),
      });
      if (!res.ok) {
        notify(await readError(res, "Apply failed"));
        return;
      }
      setPatches((prev) => prev.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "applied" } : x)));
      setTurns((prev) => prev.map((t) => ({
        ...t,
        patches: t.patches.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "applied" } : x)),
      })));
      setActivePatch((cur) => (cur && cur.patch_id === p.patch_id ? null : cur));
      setEditingPatch(false);
      setOpenTabs((prev) => {
        const next = prev.filter((t) => t.path !== p.relative_path);
        openTabsRef.current = next;
        return next;
      });
      await loadWorkspace(ws, { silent: true });
      await openFile(p.relative_path, true);
      notify(`Applied ${p.relative_path}`);
    } catch {
      notify("Apply failed — backend offline");
    }
  }, [loadWorkspace, notify, openFile]);

  const rejectPatch = useCallback(async (p: StagedPatch) => {
    const taskId = p.task_id || currentTaskRef.current;
    if (taskId) {
      await fetch(`${API}/api/v1/patches/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: taskId, patch_id: p.patch_id }),
      }).catch(() => {});
    }
    setPatches((prev) => prev.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "rejected" } : x)));
    setTurns((prev) => prev.map((t) => ({
      ...t,
      patches: t.patches.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "rejected" } : x)),
    })));
    setActivePatch((cur) => (cur && cur.patch_id === p.patch_id ? null : cur));
    setEditingPatch(false);
    notify(`Rejected ${p.relative_path}`);
  }, [notify]);

  const revertPatch = useCallback(async (p: StagedPatch) => {
    const ws = workspaceRef.current;
    const taskId = p.task_id || currentTaskRef.current;
    if (!taskId) {
      notify("Cannot revert: missing task id.");
      return;
    }
    try {
      const res = await fetch(`${API}/api/v1/patches/revert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_id: taskId, patch_id: p.patch_id, workspace_root: ws }),
      });
      if (!res.ok) {
        notify(await readError(res, "Revert failed"));
        return;
      }
      setPatches((prev) => prev.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "reverted" } : x)));
      setTurns((prev) => prev.map((t) => ({
        ...t,
        patches: t.patches.map((x) => (x.patch_id === p.patch_id ? { ...x, status: "reverted" } : x)),
      })));
      setActivePatch((cur) => (cur && cur.patch_id === p.patch_id ? null : cur));
      setEditingPatch(false);
      if (p.operation === "create") {
        setOpenTabs((prev) => {
          const next = prev.filter((t) => t.path !== p.relative_path);
          openTabsRef.current = next;
          if (activeTabRef.current === p.relative_path) {
            const fallback = next[next.length - 1]?.path || "";
            activeTabRef.current = fallback;
            setActiveTabPath(fallback);
          }
          return next;
        });
      }
      await loadWorkspace(ws, { silent: true });
      if (p.operation !== "create") {
        await openFile(p.relative_path, true);
      } else if (activeTabRef.current && activeTabRef.current !== p.relative_path) {
        await refreshTabFromDisk(activeTabRef.current);
      }
      void refreshGit(ws);
      notify(`Reverted ${p.relative_path}`);
    } catch {
      notify("Revert failed — backend offline");
    }
  }, [loadWorkspace, notify, openFile, refreshGit, refreshTabFromDisk]);

  const acceptAllPending = useCallback(async () => {
    const pending = patches.filter((x) => (x.status || "pending") === "pending");
    for (const p of pending) await acceptPatch(p);
  }, [patches, acceptPatch]);

  // --- TASK STREAMING ---
  const runTask = useCallback((overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text || running) return;
    const ws = workspaceRef.current;
    const activeFile = activeTabRef.current || undefined;
    const turnId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let tid = threadIdRef.current;
    if (!tid) {
      tid = `thread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      threadIdRef.current = tid;
      setThreadId(tid);
    }

    setPrompt("");
    setRunning(true);
    setActiveAgent("supervisor");
    setChatOpen(true);
    setTurns((prev) => [...prev, {
      id: turnId, prompt: text, activeFile, steps: [], answer: null, plan: null,
      patches: [], actions: [], context: [], thinking: null, tokens: null, loops: [],
      check: null, review: null, security: null, insights: null,
      status: "running", mode, autonomy, reasoning,
    }]);
    setExpandedThinking((p) => ({ ...p, [turnId]: true }));

    let streamTaskId = "";
    let finished = false;
    const q = new URLSearchParams({
      workspace: ws, prompt: text, mode, local_only: String(localOnly),
      autonomy: autonomy === "autopilot" ? "agent" : autonomy,
      auto_approve: String(autonomy === "autopilot"),
      reasoning, thread_id: tid,
    });
    if (activeFile) q.set("active_file", activeFile);

    const es = new EventSource(`${API}/api/v1/tasks/stream?${q.toString()}`);
    esRef.current = es;

    const tagPatches = (list: StagedPatch[], taskId: string): StagedPatch[] =>
      list.map((p) => ({ ...p, task_id: p.task_id || taskId }));

    es.onmessage = (e) => {
      let d: Record<string, unknown>;
      try { d = JSON.parse(e.data); } catch { return; }
      if (typeof d.task_id === "string" && d.task_id) {
        streamTaskId = d.task_id;
        currentTaskRef.current = d.task_id;
        setCurrentTaskId(d.task_id);
      }
      if (typeof d.agent === "string" && d.agent) setActiveAgent(d.agent);
      const evTaskId = (typeof d.task_id === "string" ? d.task_id : "") || streamTaskId || "";
      const incomingPatches = Array.isArray(d.patches) ? tagPatches(d.patches as StagedPatch[], evTaskId) : null;
      const incomingActions = Array.isArray(d.actions) ? (d.actions as AgentAction[]) : null;

      setTurns((prev) => prev.map((t) => {
        if (t.id !== turnId) return t;
        const next: ChatTurn = { ...t };
        if (typeof d.message === "string" && d.message) next.steps = [...t.steps, d.message];
        if (typeof d.answer === "string") next.answer = d.answer;
        if (d.plan && typeof d.plan === "object") next.plan = d.plan as ChatTurn["plan"];
        if (incomingPatches) next.patches = incomingPatches;
        if (incomingActions) next.actions = incomingActions;
        if (Array.isArray(d.context)) next.context = d.context as ContextFile[];
        if (d.thinking && typeof d.thinking === "object") next.thinking = d.thinking as ThinkingInfo;
        if (d.tokens && typeof d.tokens === "object") next.tokens = d.tokens as TokenEstimate;
        if (Array.isArray(d.loops)) next.loops = d.loops as AgentLoopEntry[];
        if (d.check && typeof d.check === "object") {
          next.check = d.check as CheckResult;
          setCheckResult(d.check as CheckResult);
        }
        if (d.review && typeof d.review === "object") next.review = d.review as ChatTurn["review"];
        if (d.security && typeof d.security === "object") next.security = d.security as ChatTurn["security"];
        if (d.insights && typeof d.insights === "object") next.insights = d.insights as ChatTurn["insights"];
        if (typeof d.hint === "string") next.hint = d.hint;
        if (d.type === "done") next.status = d.error ? "error" : "done";
        return next;
      }));

      if (incomingPatches) {
        setPatches(incomingPatches);
        setActivePatch((cur) => {
          if (!cur) return incomingPatches[0] || null;
          return incomingPatches.find((x) => x.patch_id === cur.patch_id) || cur;
        });
        setGitDiffView(null);
        setCommitDiff(null);
        setActiveCommit(null);
        setEditingPatch(false);
      }

      if (d.type === "done") {
        if (finished) return;
        finished = true;
        es.close();
        esRef.current = null;
        setRunning(false);
        setActiveAgent("");
        setExpandedThinking((p) => ({ ...p, [turnId]: false }));
        void refreshHistory(ws);

        const finalPatches = incomingPatches || [];
        const appliedPaths = finalPatches.filter((p) => p.status === "applied").map((p) => p.relative_path);
        const hadExecutedActions = (incomingActions || []).some((a) => a.status === "done" || a.status === "failed");
        if (!d.error && (appliedPaths.length > 0 || hadExecutedActions)) {
          void (async () => {
            await loadWorkspace(ws, { silent: true });
            for (const rel of appliedPaths) await refreshTabFromDisk(rel);
            void refreshGit(ws);
            if (appliedPaths.length > 0) {
              notify(`Agent applied ${appliedPaths.length} file(s). Use Revert to undo.`);
            }
          })();
        }
      }
    };

    es.onerror = () => {
      if (finished) return;
      finished = true;
      es.close();
      esRef.current = null;
      setRunning(false);
      setActiveAgent("");
      setTurns((prev) => prev.map((t) => (t.id === turnId
        ? { ...t, status: "error", hint: "Lost connection to the backend. Make sure uvicorn is running on 127.0.0.1:8765, then click Retry." }
        : t)));
      void refreshHistory(ws);
    };
  }, [prompt, running, mode, localOnly, autonomy, reasoning, notify, refreshHistory, loadWorkspace, refreshTabFromDisk, refreshGit]);

  const stopTask = useCallback(async () => {
    const tid = currentTaskRef.current;
    if (tid) {
      await fetch(`${API}/api/v1/tasks/${tid}/cancel`, { method: "POST" }).catch(() => {});
    }
    esRef.current?.close();
    esRef.current = null;
    setRunning(false);
    setActiveAgent("");
    setTurns((prev) => prev.map((t) => (t.status === "running" ? { ...t, status: "error", hint: "Stopped by user." } : t)));
  }, []);

  const executeAction = useCallback(async (turnId: string, action: AgentAction, approve: boolean) => {
    const ws = workspaceRef.current;
    if (!approve) {
      setTurns((prev) => prev.map((t) => (t.id === turnId
        ? { ...t, actions: (t.actions || []).map((a) => (a.action_id === action.action_id ? { ...a, status: "rejected" as const } : a)) }
        : t)));
      notify("Action denied");
      return;
    }
    setTurns((prev) => prev.map((t) => (t.id === turnId
      ? { ...t, actions: (t.actions || []).map((a) => (a.action_id === action.action_id ? { ...a, status: "running" as const } : a)) }
      : t)));
    try {
      const res = await fetch(`${API}/api/v1/actions/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: ws, action, confirmed: true }),
      });
      const d = await res.json();
      const ok = res.ok && Boolean(d.ok);
      const output = d.output || d.detail || (ok ? "Done" : "Action failed");
      setTurns((prev) => prev.map((t) => (t.id === turnId
        ? { ...t, actions: (t.actions || []).map((a) => (a.action_id === action.action_id ? { ...a, status: ok ? "done" as const : "failed" as const, output } : a)) }
        : t)));
      await loadWorkspace(ws, { silent: true });
      void refreshGit(ws);
      notify(ok ? `${action.kind} completed` : String(output).split("\n")[0] || "Action failed");
    } catch {
      setTurns((prev) => prev.map((t) => (t.id === turnId
        ? { ...t, actions: (t.actions || []).map((a) => (a.action_id === action.action_id ? { ...a, status: "failed" as const, output: "Failed to reach backend." } : a)) }
        : t)));
      notify("Action request failed — backend offline");
    }
  }, [loadWorkspace, notify, refreshGit]);

  // --- GIT / CHECKS / SKILLS ---
  const viewGitDiff = useCallback(async (rel: string) => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/git/diff?workspace=${encodeURIComponent(ws)}&path=${encodeURIComponent(rel)}`);
      if (!res.ok) {
        notify(await readError(res, "Could not load git diff"));
        return;
      }
      const d: GitFileDiff = await res.json();
      setActivePatch(null); setEditingPatch(false);
      setCommitDiff(null); setActiveCommit(null);
      setGitDiffView(d);
    } catch {
      notify("Could not load git diff");
    }
  }, [notify]);

  const viewCommit = useCallback(async (commit: GitCommit) => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/git/commit-diff?workspace=${encodeURIComponent(ws)}&commit=${encodeURIComponent(commit.hash)}`);
      if (!res.ok) {
        notify(await readError(res, "Could not load commit diff"));
        return;
      }
      const d: GitCommitDiff = await res.json();
      setActivePatch(null); setEditingPatch(false);
      setGitDiffView(null);
      setCommitDiff(d);
      setActiveCommit(commit.hash);
    } catch {
      notify("Could not load commit diff");
    }
  }, [notify]);

  const runCheck = useCallback(async (chk: string) => {
    setRunningCheck(true);
    try {
      const res = await fetch(`${API}/api/v1/repo/run-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: workspaceRef.current, check: chk }),
      });
      if (res.ok) setCheckResult(await res.json());
      else notify(await readError(res, "Check failed to start"));
    } catch {
      notify("Check request failed — backend offline");
    } finally {
      setRunningCheck(false);
    }
  }, [notify]);

  const createRulesTemplate = useCallback(async () => {
    const ws = workspaceRef.current;
    try {
      const res = await fetch(`${API}/api/v1/repo/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: ws, relative_path: ".codepilot/rules.md", content: RULES_TEMPLATE, expected_sha256: null }),
      });
      if (!res.ok) {
        notify(await readError(res, "Could not create rules file"));
        return;
      }
      await loadWorkspace(ws, { silent: true });
      await refreshSkills(ws);
      await openFile(".codepilot/rules.md", true);
      setSideView("skills");
      notify("Created .codepilot/rules.md");
    } catch {
      notify("Could not create rules file");
    }
  }, [loadWorkspace, notify, openFile, refreshSkills]);

  const restoreHistory = useCallback((t: TaskHistory) => {
    const restoredPatches = t.patches.map((p) => ({ ...p, task_id: p.task_id || t.id }));
    setCurrentTaskId(t.id);
    currentTaskRef.current = t.id;
    if (t.thread_id) {
      threadIdRef.current = t.thread_id;
      setThreadId(t.thread_id);
    }
    setPatches(restoredPatches);
    setActivePatch(restoredPatches[0] || null);
    setEditingPatch(false);
    setGitDiffView(null);
    setCommitDiff(null);
    setActiveCommit(null);
    setTurns([{
      id: t.id, prompt: t.prompt, steps: t.logs || [], answer: t.answer || null,
      plan: t.plan, patches: restoredPatches, actions: t.actions || [],
      context: [], review: t.review, security: t.security, insights: t.insights || null,
      status: "done", mode: t.mode,
    }]);
    setChatOpen(true);
  }, []);

  // --- COMMAND PALETTE ACTIONS ---
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const actions: PaletteAction[] = [
      { id: "file.new", label: "File: New File...", category: "File", keywords: "create add", onRun: () => void createViaPrompt("file") },
      { id: "file.newFolder", label: "File: New Folder...", category: "File", keywords: "directory create", onRun: () => void createViaPrompt("folder") },
      { id: "file.save", label: "File: Save", category: "File", shortcut: "Ctrl+S", keywords: "write", onRun: () => void saveActiveFile() },
      { id: "file.openFolder", label: "File: Open Folder...", category: "File", keywords: "workspace switch picker", onRun: () => void pickNativeFolder() },
      { id: "workspace.refresh", label: "Workspace: Refresh Files & Git", category: "Workspace", keywords: "reload rescan", onRun: () => void loadWorkspace(undefined, { silent: false }) },
      { id: "view.toggleSidebar", label: "View: Toggle Primary Side Bar", category: "View", shortcut: "Ctrl+B", keywords: "collapse expand move in out", onRun: () => setSideView((v) => (v ? null : "explorer")) },
      { id: "view.explorer", label: "View: Show Explorer", category: "View", onRun: () => setSideView("explorer") },
      { id: "view.search", label: "View: Show Search", category: "View", shortcut: "Ctrl+Shift+F", keywords: "find grep content", onRun: () => setSideView("search") },
      { id: "view.git", label: "View: Show Source Control", category: "View", shortcut: "Ctrl+Shift+G", onRun: () => { setSideView("git"); void refreshGit(); } },
      { id: "view.quality", label: "View: Show Quality & Security", category: "View", onRun: () => setSideView("quality") },
      { id: "view.skills", label: "View: Show Skills & Rules", category: "View", onRun: () => { setSideView("skills"); void refreshSkills(); } },
      { id: "view.history", label: "View: Show Task History", category: "View", onRun: () => { setSideView("history"); void refreshHistory(); } },
      { id: "view.terminal", label: "View: Toggle Terminal", category: "View", shortcut: "Ctrl+`", keywords: "shell command", onRun: () => setTerminalOpen((v) => !v) },
      { id: "view.chat", label: "View: Toggle Chat Panel", category: "View", onRun: () => setChatOpen((v) => !v) },
      { id: "agent.propose", label: "Agent: Switch to Propose Mode", category: "Agent", keywords: "review accept deny", onRun: () => { setAutonomy("propose"); notify("Switched to Propose mode"); } },
      { id: "agent.agent", label: "Agent: Switch to Agent Mode (auto-apply)", category: "Agent", keywords: "autonomous", onRun: () => { setAutonomy("agent"); notify("Switched to Agent mode"); } },
      { id: "agent.autopilot", label: "Agent: Switch to Autopilot (bypass approvals)", category: "Agent", keywords: "yolo bypass permissions loop", onRun: () => { setAutonomy("autopilot"); notify("Autopilot ON — non-blocked tools run without prompts"); } },
      { id: "reasoning.auto", label: "Reasoning: Auto-detect Thinking / Direct", category: "Agent", keywords: "smart think direct", onRun: () => { setReasoning("auto"); notify("Reasoning: Auto"); } },
      { id: "reasoning.think", label: "Reasoning: Always Think", category: "Agent", keywords: "deep step by step", onRun: () => { setReasoning("think"); notify("Reasoning: Think"); } },
      { id: "reasoning.direct", label: "Reasoning: Always Direct", category: "Agent", keywords: "fast concise", onRun: () => { setReasoning("direct"); notify("Reasoning: Direct"); } },
      { id: "preferences.settings", label: "Preferences: Open Settings", category: "Preferences", shortcut: "Ctrl+,", keywords: "model provider token license", onRun: () => setShowSettings(true) },
    ];
    availableChecks.forEach((chk) => {
      actions.push({
        id: `check.${chk}`, label: `Check: Run ${chk}`, category: "Quality", keywords: "test lint typecheck verify",
        onRun: () => { setSideView("quality"); void runCheck(chk); },
      });
    });
    THEMES.forEach((t) => {
      actions.push({
        id: `theme.${t.id}`, label: `Theme: ${t.label}`, category: "Preferences", keywords: "color appearance dark light",
        onRun: () => setTheme(t.id),
      });
    });
    return actions;
  }, [createViaPrompt, saveActiveFile, pickNativeFolder, loadWorkspace, refreshGit, refreshSkills, refreshHistory, notify, availableChecks, runCheck]);

  // --- KEYBOARD SHORTCUTS ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && e.shiftKey && key === "p") {
        e.preventDefault();
        setPaletteQuery(">");
        setPaletteOpen(true);
        return;
      }
      if (mod && key === "p") {
        e.preventDefault();
        setPaletteQuery("");
        setPaletteOpen(true);
        return;
      }
      if (mod && e.shiftKey && key === "e") {
        e.preventDefault();
        setSideView((v) => (v === "explorer" ? null : "explorer"));
        return;
      }
      if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        setSideView((v) => (v === "search" ? null : "search"));
        return;
      }
      if (mod && e.shiftKey && key === "g") {
        e.preventDefault();
        setSideView((v) => (v === "git" ? null : "git"));
        void refreshGit();
        return;
      }
      if (mod && key === "b") {
        e.preventDefault();
        setSideView((v) => (v ? null : "explorer"));
        return;
      }
      if (mod && key === ",") {
        e.preventDefault();
        setShowSettings(true);
        return;
      }
      if (mod && e.altKey && key === "t") {
        e.preventDefault();
        setReasoning("think");
        notify("Thinking: ON (step-by-step reasoning)");
        return;
      }
      if (mod && e.altKey && key === "d") {
        e.preventDefault();
        setReasoning("direct");
        notify("Thinking: OFF (fast direct answers)");
        return;
      }
      if (mod && e.altKey && key === "a") {
        e.preventDefault();
        setReasoning("auto");
        notify("Thinking: Auto (per-request detection)");
        return;
      }
      if (mod && e.altKey && key === "y") {
        e.preventDefault();
        setAutonomy((v) => (v === "autopilot" ? "propose" : "autopilot"));
        notify(autonomy === "autopilot" ? "Autopilot OFF" : "Autopilot ON — bypass approvals");
        return;
      }
      if (mod && key === "s" && currentTab && !activePatch && !gitDiffView && !commitDiff) {
        e.preventDefault();
        void saveActiveFile();
        return;
      }
      if (mod && e.key === "`") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentTab, activePatch, gitDiffView, commitDiff, saveActiveFile, refreshGit, notify, autonomy]);

  // --- RESIZABLE PANES ---
  const beginResize = useCallback((kind: ResizeKind, e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startSidebar = sidebarWidth;
    const startChat = chatWidth;
    const startTerminal = terminalHeight;
    const onMove = (ev: MouseEvent) => {
      if (kind === "sidebar") setSidebarWidth(Math.min(480, Math.max(180, startSidebar + ev.clientX - startX)));
      else if (kind === "chat") setChatWidth(Math.min(640, Math.max(300, startChat + startX - ev.clientX)));
      else setTerminalHeight(Math.min(520, Math.max(120, startTerminal + startY - ev.clientY)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = kind === "terminal" ? "row-resize" : "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [sidebarWidth, chatWidth, terminalHeight]);

  const monacoRef = useRef<Parameters<BeforeMount>[0] | null>(null);
  const handleBeforeMount = useCallback<BeforeMount>((monaco) => {
    monacoRef.current = monaco;
    Object.entries(MONACO_THEME_DEFS).forEach(([id, def]) => {
      monaco.editor.defineTheme(id, def as Parameters<typeof monaco.editor.defineTheme>[1]);
    });
    monaco.editor.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    monacoRef.current?.editor.setTheme(theme);
  }, [theme]);

  const editorOptions = useMemo(() => ({
    minimap: { enabled: false },
    fontSize: 13,
    automaticLayout: true,
    scrollBeyondLastLine: false,
    fontFamily: "Consolas, 'Cascadia Code', 'Fira Code', monospace",
  }), []);

  const selectPatch = useCallback((p: StagedPatch) => {
    setActivePatch(p);
    setEditingPatch(false);
    setGitDiffView(null);
    setCommitDiff(null);
    setActiveCommit(null);
  }, []);

  const updateActivePatchContent = useCallback((value: string) => {
    setActivePatch((cur) => {
      if (!cur) return cur;
      const updated = { ...cur, proposed_content: value };
      setPatches((prev) => prev.map((x) => (x.patch_id === updated.patch_id ? updated : x)));
      setTurns((prev) => prev.map((t) => ({
        ...t,
        patches: t.patches.map((x) => (x.patch_id === updated.patch_id ? { ...x, proposed_content: value } : x)),
      })));
      return updated;
    });
  }, []);

  const latestTurn = turns[turns.length - 1];
  const pendingPatches = useMemo(() => patches.filter((p) => (p.status || "pending") === "pending"), [patches]);
  const pendingCount = pendingPatches.length;
  const gitChangeCount = (gitStatus?.staged.length || 0) + (gitStatus?.unstaged.length || 0) + (gitStatus?.untracked.length || 0);
  const activePatchStatus = activePatch?.status || "pending";

  return (
    <div className="h-screen flex flex-col overflow-hidden cp-fade-in" style={{ background: "var(--bg)", color: "var(--text)" }}>
      {/* TITLE BAR */}
      <header className="h-10 px-3 border-b flex items-center justify-between gap-3 shrink-0" style={{ background: "var(--panel)", borderColor: "var(--border)" }}>
        <div className="flex items-center gap-2 shrink-0">
          <Bot className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span className="font-semibold text-xs tracking-wide" style={{ color: "var(--text-strong)" }}>CodePilot</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full border flex items-center gap-1.5" style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--text)" }}>
            <span
              className={`w-1.5 h-1.5 rounded-full ${running ? "cp-pulse-dot" : ""}`}
              style={{ background: running ? "var(--warning)" : backendOnline && (ollamaOnline || settings.ai_provider === "cloud") ? "var(--success)" : "var(--danger)" }}
            />
            {running ? activeAgent : settings.ai_provider === "cloud" ? settings.cloud_model : settings.ollama_model}
          </span>
        </div>

        <button
          onClick={() => { setPaletteQuery(""); setPaletteOpen(true); }}
          className="hidden xl:flex items-center justify-center gap-2 h-6 px-3 rounded-md border text-[11px] hover:bg-[var(--hover)] transition-colors max-w-md mx-auto"
          style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--muted)" }}
          title="Command Center — search files or commands (Ctrl+P / Ctrl+Shift+P)"
        >
          <Search className="w-3 h-3 shrink-0" />
          <span className="truncate max-w-[220px]">{workspace.split(/[\\/]/).filter(Boolean).pop() || "CodePilot"}</span>
          <span className="opacity-50">— Search files &amp; commands</span>
          <span className="font-mono text-[9px] opacity-60 ml-1">Ctrl+Shift+P</span>
        </button>

        <div className="flex items-center gap-1.5 flex-1 max-w-xl">
          {!sideView && (
            <button
              onClick={() => setSideView("explorer")}
              className="p-1 rounded hover:bg-[var(--hover)] shrink-0"
              title="Show Primary Side Bar (Ctrl+B)"
              style={{ color: "var(--muted)" }}
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <input
            value={workspace}
            onChange={(e) => setWorkspace(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void switchWorkspace(workspace); }}
            className="flex-1 text-[11px] px-2.5 py-1 rounded border font-mono focus:outline-none"
            style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--text)" }}
            title="Workspace folder (press Enter to load)"
          />
          <button
            onClick={() => void pickNativeFolder()}
            className="flex items-center gap-1 text-[11px] px-2.5 py-1 rounded text-white font-medium shrink-0"
            style={{ background: "var(--accent)" }}
            title="Open native folder picker"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Open Folder
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => { setPaletteQuery(""); setPaletteOpen(true); }}
            className="hidden md:flex items-center gap-2 text-[10px] px-2 py-1 rounded border mr-1.5 hover:opacity-80"
            style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--muted)" }}
            title="Command Palette (Ctrl+Shift+P)"
          >
            <Search className="w-3 h-3" /> Commands <span className="font-mono opacity-70">Ctrl+Shift+P</span>
          </button>
          <button
            onClick={() => setChatOpen((v) => !v)}
            className="p-1.5 rounded hover:bg-[var(--hover)]"
            style={{ color: chatOpen ? "var(--accent)" : "var(--muted)" }}
            title="Toggle Chat Panel"
          >
            <MessageSquare className="w-4 h-4" />
          </button>
          <button
            onClick={() => setTerminalOpen((v) => !v)}
            className="p-1.5 rounded hover:bg-[var(--hover)]"
            style={{ color: terminalOpen ? "var(--accent)" : "var(--muted)" }}
            title="Toggle Terminal (Ctrl+`)"
          >
            <Terminal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {toast && (
        <div
          className="fixed bottom-9 right-5 z-[100] text-xs px-3.5 py-2 rounded-lg border shadow-2xl cp-fade-in max-w-md"
          style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", color: "var(--text-strong)", boxShadow: "0 12px 40px var(--shadow)" }}
        >
          {toast}
        </div>
      )}

      {/* MAIN IDE SHELL */}
      <div className="flex-1 flex min-h-0">
        {/* ACTIVITY BAR */}
        <nav className="w-12 border-r flex flex-col items-center justify-between py-2 shrink-0 relative" style={{ background: "var(--activity)", borderColor: "var(--border)" }}>
          <div className="flex flex-col items-center gap-1 w-full">
            {([
              { id: "explorer", icon: Files, title: "Explorer (Ctrl+Shift+E / Ctrl+B)" },
              { id: "search", icon: Search, title: "Search (Ctrl+Shift+F)" },
              { id: "git", icon: GitBranch, title: "Source Control (Ctrl+Shift+G)", badge: gitChangeCount },
              { id: "quality", icon: ShieldCheck, title: "Run & Debug — Quality & Security" },
              { id: "skills", icon: BookOpen, title: "Skills & Rules" },
              { id: "history", icon: History, title: "Task History" },
            ] as { id: SideView; icon: React.ComponentType<{ className?: string }>; title: string; badge?: number }[]).map((item) => {
              const Icon = item.icon;
              const act = sideView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    // One click brings the view in, clicking the active icon again moves it out.
                    setSideView((v) => (v === item.id ? null : item.id));
                    if (item.id === "git") void refreshGit();
                    if (item.id === "history") void refreshHistory();
                    if (item.id === "skills") void refreshSkills();
                  }}
                  title={item.title}
                  className="relative w-full h-10 flex items-center justify-center border-l-2 transition-colors hover:bg-[var(--hover)]"
                  style={{
                    borderLeftColor: act ? "var(--accent)" : "transparent",
                    color: act ? "var(--text-strong)" : "var(--muted)",
                    background: act ? "var(--hover)" : undefined,
                  }}
                >
                  <Icon className="w-5 h-5" />
                  {item.badge ? (
                    <span className="absolute right-1.5 top-1.5 text-[9px] min-w-[14px] h-[14px] px-1 rounded-full text-white flex items-center justify-center font-bold" style={{ background: "var(--accent)" }}>
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col items-center gap-1 w-full">
            <button
              onClick={() => setShowThemeMenu((v) => !v)}
              title="Color Theme"
              className="w-full h-10 flex items-center justify-center hover:bg-[var(--hover)]"
              style={{ color: showThemeMenu ? "var(--accent)" : "var(--muted)" }}
            >
              <Palette className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowSettings(true)}
              title="Settings"
              className="w-full h-10 flex items-center justify-center hover:bg-[var(--hover)]"
              style={{ color: "var(--muted)" }}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {showThemeMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setShowThemeMenu(false)} />
              <div
                className="absolute left-[46px] bottom-2 z-50 w-52 rounded-lg border shadow-2xl overflow-hidden cp-fade-in"
                style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", boxShadow: "0 16px 45px var(--shadow)" }}
              >
                <div className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider border-b" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
                  Color Theme
                </div>
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => { setTheme(t.id); setShowThemeMenu(false); }}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[var(--hover)]"
                    style={{ color: theme === t.id ? "var(--text-strong)" : "var(--text)" }}
                  >
                    <span className="flex items-center gap-2">
                      <span className="flex items-center gap-0.5">
                        {t.swatch.map((c, i) => <span key={i} className="w-2.5 h-2.5 rounded-sm border" style={{ background: c, borderColor: "rgba(128,128,128,0.35)" }} />)}
                      </span>
                      {t.label}
                    </span>
                    {theme === t.id && <Check className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </nav>

        {/* PRIMARY SIDEBAR */}
        <aside className="flex flex-col shrink-0 border-r min-w-0" style={{ width: sideView ? sidebarWidth : 0, background: "var(--panel)", borderColor: "var(--border)", overflow: "hidden" }}>
          {sideView && (<>
          {sideView === "explorer" && (
            <>
            <ExplorerPanel
              files={files}
              directories={directories}
              stack={stack}
              activeTabPath={activeTabPath}
              viewingFile={viewingFile}
              expandedDirs={expandedDirs}
              setExpandedDirs={setExpandedDirs}
              pendingPatches={pendingPatches}
              activePatchId={activePatch?.patch_id || null}
              onOpenFile={(p) => void openFile(p)}
              onCollapse={() => setSideView(null)}
              onRefresh={() => void loadWorkspace(undefined, { silent: false })}
              onSelectPatch={selectPatch}
              onAcceptPatch={(p) => void acceptPatch(p)}
              onRejectPatch={(p) => void rejectPatch(p)}
              onAcceptAllPending={() => void acceptAllPending()}
              onCreatePath={createPathApi}
              onRenamePath={renamePathApi}
              onDeletePath={deletePathApi}
            />
            <div className="border-t shrink-0" style={{ borderColor: "var(--border)" }}>
              <button
                onClick={() => setOutlineCollapsed((v) => !v)}
                className="w-full px-3 py-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider hover:bg-[var(--hover)]"
                style={{ color: "var(--muted)" }}
              >
                {outlineCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} Outline
              </button>
              {!outlineCollapsed && (
                <pre className="px-3 pb-2 text-[10px] font-mono whitespace-pre-wrap max-h-40 overflow-auto" style={{ color: "var(--text)" }}>
                  {outline || "(No symbols indexed)"}
                </pre>
              )}
              <button
                onClick={() => setTimelineCollapsed((v) => !v)}
                className="w-full px-3 py-1.5 border-t flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider hover:bg-[var(--hover)]"
                style={{ borderColor: "var(--border)", color: "var(--muted)" }}
              >
                {timelineCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />} Timeline
              </button>
              {!timelineCollapsed && (
                <div className="px-3 pb-2 space-y-1 max-h-40 overflow-auto">
                  {historyList.slice(0, 8).map((h) => (
                    <button
                      key={h.id}
                      onClick={() => restoreHistory(h)}
                      className="w-full text-left text-[10px] truncate hover:underline"
                      style={{ color: "var(--muted)" }}
                      title={h.prompt}
                    >
                      <span className="font-mono opacity-60 mr-1">{h.created_at.slice(5, 16)}</span>{h.prompt}
                    </button>
                  ))}
                  {historyList.length === 0 && <div className="text-[10px]" style={{ color: "var(--muted)" }}>No timeline entries.</div>}
                </div>
              )}
            </div>
            </>
          )}

          {sideView === "search" && (
            <SearchPanel
              apiBase={API} workspace={workspace}
              onOpenFile={(p, line) => void openFile(p, false, line)}
              notify={notify}
            />
          )}

          {sideView === "git" && (
            <>
              <div className="px-3 py-2 border-b text-[11px] font-semibold uppercase tracking-wider shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
                Source Control
              </div>
              <SourceControlPanel
                dark={dark} apiBase={API} workspace={workspace}
                status={gitStatus} commits={gitCommits} activeCommit={activeCommit}
                bypassApprovals={autonomy === "autopilot"}
                onRefresh={() => void refreshGit()}
                onViewGitDiff={(p) => void viewGitDiff(p)}
                onViewCommit={(c) => void viewCommit(c)}
                notify={notify}
              />
            </>
          )}

          {sideView === "quality" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text)" }}>Quality &amp; Security</div>
              <div className="p-2.5 rounded-lg border space-y-2" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                <div className="text-[11px] font-semibold" style={{ color: "var(--text-strong)" }}>Run Checks</div>
                <div className="flex flex-wrap gap-1">
                  {(availableChecks.length > 0 ? availableChecks : ["pytest", "ruff", "tsc", "npm_test"]).map((chk) => (
                    <button
                      key={chk}
                      disabled={runningCheck}
                      onClick={() => void runCheck(chk)}
                      className="px-2 py-1 rounded border text-[10px] font-mono hover:opacity-80 disabled:opacity-50 flex items-center gap-1"
                      style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                    >
                      {runningCheck && <Loader2 className="w-2.5 h-2.5 animate-spin" />} {chk}
                    </button>
                  ))}
                </div>
                {checkResult && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: checkResult.passed ? "var(--success)" : "var(--danger)" }}>
                      {checkResult.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {checkResult.check} (exit {checkResult.exit_code})
                    </div>
                    <pre className="p-2 rounded border text-[10px] overflow-x-auto max-h-48 whitespace-pre-wrap font-mono" style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}>{checkResult.output}</pre>
                  </div>
                )}
              </div>
              {latestTurn?.review && (
                <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="font-semibold flex items-center gap-1.5 text-[11px]" style={{ color: "var(--warning)" }}>
                    <AlertTriangle className="w-3.5 h-3.5" /> Review: {latestTurn.review.verdict.toUpperCase()}
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--muted)" }}>{latestTurn.review.summary}</p>
                  {latestTurn.review.issues?.map((iss, i) => (
                    <div key={i} className="text-[10px] font-mono" style={{ color: "var(--text)" }}>
                      [{iss.severity}] {iss.file}: {iss.message}
                    </div>
                  ))}
                </div>
              )}
              {latestTurn?.security && (
                <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="font-semibold flex items-center gap-1.5 text-[11px]" style={{ color: latestTurn.security.risk_level === "low" ? "var(--success)" : "var(--danger)" }}>
                    <ShieldCheck className="w-3.5 h-3.5" /> Security: {latestTurn.security.risk_level.toUpperCase()}
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--muted)" }}>{latestTurn.security.summary}</p>
                  {latestTurn.security.findings?.map((f, i) => (
                    <div key={i} className="text-[10px]" style={{ color: "var(--text)" }}>
                      <span className="font-mono">[{f.severity}] {f.file}</span>: {f.issue} — {f.remediation}
                    </div>
                  ))}
                </div>
              )}
              {!latestTurn?.review && !latestTurn?.security && (
                <div className="text-[11px]" style={{ color: "var(--muted)" }}>Run an edit task to see reviewer and security findings here.</div>
              )}
            </div>
          )}

          {sideView === "skills" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text)" }}>Skills &amp; Rules</span>
                <button onClick={() => void refreshSkills()} className="p-1 rounded hover:opacity-70" title="Refresh" style={{ color: "var(--muted)" }}>
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="p-2.5 rounded-lg border space-y-2" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                <div className="text-[11px] font-semibold" style={{ color: "var(--text-strong)" }}>Repository Rules</div>
                {skillsData?.repo_rules_path ? (
                  <>
                    <div className="text-[10px] font-mono" style={{ color: "var(--accent)" }}>{skillsData.repo_rules_path}</div>
                    <pre className="p-2 rounded border text-[10px] max-h-44 overflow-auto whitespace-pre-wrap font-mono" style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}>
                      {skillsData.repo_rules || "(empty)"}
                    </pre>
                  </>
                ) : (
                  <>
                    <p className="text-[10px] leading-relaxed" style={{ color: "var(--muted)" }}>
                      No AGENTS.md or .codepilot/rules.md found. Create one so CodePilot follows your project conventions automatically.
                    </p>
                    <button
                      onClick={() => void createRulesTemplate()}
                      className="w-full py-1.5 rounded text-[10px] font-semibold text-white flex items-center justify-center gap-1.5"
                      style={{ background: "var(--accent)" }}
                    >
                      <FilePlus2 className="w-3 h-3" /> Create .codepilot/rules.md
                    </button>
                  </>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>
                  Active Skills ({skillsData?.skills?.length || 0})
                </div>
                {(skillsData?.skills || []).map((sk) => (
                  <details key={`${sk.source}-${sk.id}`} className="rounded-lg border overflow-hidden" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                    <summary className="px-2.5 py-2 cursor-pointer text-[11px] flex items-center justify-between gap-2">
                      <span className="font-semibold" style={{ color: "var(--text-strong)" }}>{sk.name}</span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded border shrink-0" style={{ borderColor: "var(--border)", color: sk.source === "workspace" ? "var(--accent)" : "var(--muted)" }}>{sk.source}</span>
                    </summary>
                    <div className="px-2.5 pb-2 space-y-1.5 border-t pt-2" style={{ borderColor: "var(--border)" }}>
                      <p className="text-[10px]" style={{ color: "var(--muted)" }}>{sk.description}</p>
                      <div className="flex flex-wrap gap-1">
                        {sk.tools.map((tl) => <span key={tl} className="text-[9px] font-mono px-1 py-0.5 rounded border" style={{ borderColor: "var(--border)", color: "var(--text)" }}>{tl}</span>)}
                      </div>
                      <pre className="text-[10px] whitespace-pre-wrap font-sans leading-relaxed max-h-48 overflow-auto" style={{ color: "var(--text)" }}>{sk.body}</pre>
                    </div>
                  </details>
                ))}
                {!skillsData && <div className="text-[11px]" style={{ color: "var(--muted)" }}>Loading skills...</div>}
              </div>
            </div>
          )}

          {sideView === "history" && (
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text)" }}>Task History</span>
                <button onClick={() => void refreshHistory()} className="p-1 rounded hover:opacity-70" title="Refresh" style={{ color: "var(--muted)" }}>
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              {historyList.length === 0 && <div className="text-[11px]" style={{ color: "var(--muted)" }}>No saved runs yet.</div>}
              {historyList.map((t) => (
                <div key={t.id} className="p-2.5 rounded-lg border space-y-1.5" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium line-clamp-2 text-[11px]" style={{ color: "var(--text-strong)" }}>{t.prompt}</span>
                    <button
                      onClick={async () => {
                        await fetch(`${API}/api/v1/history/${t.id}`, { method: "DELETE" }).catch(() => {});
                        void refreshHistory();
                      }}
                      className="opacity-60 hover:opacity-100 shrink-0"
                      title="Delete run"
                      style={{ color: "var(--danger)" }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--muted)" }}>{t.created_at} • {t.status} • {t.mode}</div>
                  <button
                    onClick={() => restoreHistory(t)}
                    className="w-full py-1 rounded text-[10px] border hover:opacity-80"
                    style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
          </>)}
        </aside>

        {sideView && (
          <div
            onMouseDown={(e) => beginResize("sidebar", e)}
            className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)] transition-colors"
            style={{ background: "var(--border)" }}
            title="Drag to resize sidebar"
          />
        )}

        {/* CENTER: EDITOR + TERMINAL */}
        <section className="flex-1 flex flex-col min-w-0" style={{ background: "var(--bg)" }}>
          {/* TAB BAR */}
          <div className="h-9 border-b flex items-center justify-between shrink-0 overflow-x-auto" style={{ background: "var(--panel)", borderColor: "var(--border)" }}>
            <div className="flex items-center h-full min-w-0">
              {openTabs.map((t) => {
                const act = viewingFile && t.path === activeTabPath;
                const dirty = t.content !== t.savedContent;
                return (
                  <button
                    key={t.path}
                    onClick={() => {
                      setActivePatch(null); setEditingPatch(false);
                      setGitDiffView(null); setCommitDiff(null); setActiveCommit(null);
                      setActiveTabPath(t.path); activeTabRef.current = t.path;
                    }}
                    className="h-full px-3 flex items-center gap-2 text-[11px] font-mono border-r transition-colors shrink-0"
                    style={{
                      background: act ? "var(--bg)" : "transparent",
                      color: act ? "var(--text-strong)" : "var(--muted)",
                      borderColor: "var(--border)",
                      borderTop: `2px solid ${act ? "var(--accent)" : "transparent"}`,
                    }}
                    title={t.path}
                  >
                    <FileCode className="w-3 h-3 opacity-70" />
                    <span>{t.path.split("/").pop()}</span>
                    {dirty && <span style={{ color: "var(--warning)" }}>●</span>}
                    <span
                      role="button"
                      tabIndex={0}
                      className="opacity-60 hover:opacity-100 p-0.5 rounded"
                      onClick={(e) => closeTab(t.path, e)}
                      onKeyDown={(e) => { if (e.key === "Enter") closeTab(t.path, e as unknown as React.MouseEvent); }}
                      title="Close tab"
                    >
                      <X className="w-3 h-3" />
                    </span>
                  </button>
                );
              })}
              {activePatch && (
                <div className="h-full px-3 flex items-center gap-2 text-[11px] font-mono shrink-0 border-r" style={{ background: "var(--bg)", color: "var(--text-strong)", borderColor: "var(--border)", borderTop: "2px solid var(--warning)" }}>
                  <GitCompare className="w-3 h-3" style={{ color: "var(--warning)" }} />
                  <span className="max-w-[220px] truncate">{activePatch.relative_path}</span>
                  <span style={{ color: "var(--success)" }}>+{activePatch.added ?? 0}</span>
                  <span style={{ color: "var(--danger)" }}>-{activePatch.removed ?? 0}</span>
                  <button onClick={() => { setActivePatch(null); setEditingPatch(false); }} className="opacity-60 hover:opacity-100" title="Close diff">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              {gitDiffView && (
                <div className="h-full px-3 flex items-center gap-2 text-[11px] font-mono shrink-0 border-r" style={{ background: "var(--bg)", color: "var(--text-strong)", borderColor: "var(--border)", borderTop: "2px solid var(--accent)" }}>
                  <GitBranch className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  <span>HEAD ↔ {gitDiffView.relative_path}</span>
                  <button onClick={() => setGitDiffView(null)} className="opacity-60 hover:opacity-100" title="Close diff">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              {commitDiff && (
                <div className="h-full px-3 flex items-center gap-2 text-[11px] font-mono shrink-0 border-r" style={{ background: "var(--bg)", color: "var(--text-strong)", borderColor: "var(--border)", borderTop: "2px solid var(--accent)" }}>
                  <GitBranch className="w-3 h-3" style={{ color: "var(--accent)" }} />
                  <span>commit {commitDiff.short_hash}</span>
                  <button onClick={() => { setCommitDiff(null); setActiveCommit(null); }} className="opacity-60 hover:opacity-100" title="Close commit">
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 px-2 shrink-0">
              {activePatch ? (
                <>
                  {activePatchStatus === "pending" && (
                    <button
                      onClick={() => setEditingPatch((v) => !v)}
                      className="flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
                      style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                    >
                      <Pencil className="w-3 h-3" /> {editingPatch ? "Diff" : "Edit"}
                    </button>
                  )}
                  <button
                    onClick={() => { navigator.clipboard.writeText(activePatch.unified_diff || ""); notify("Copied diff"); }}
                    className="p-1 rounded border"
                    style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                    title="Copy unified diff"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  {activePatchStatus === "pending" && (
                    <>
                      <button onClick={() => void acceptPatch(activePatch)} className="flex items-center gap-1 text-white px-2 py-0.5 rounded text-[10px] font-medium" style={{ background: "var(--success)" }}>
                        <Check className="w-3 h-3" /> Accept
                      </button>
                      <button onClick={() => void rejectPatch(activePatch)} className="flex items-center gap-1 text-white px-2 py-0.5 rounded text-[10px] font-medium" style={{ background: "var(--danger)" }}>
                        <X className="w-3 h-3" /> Reject
                      </button>
                    </>
                  )}
                  {activePatchStatus === "applied" && (
                    <button onClick={() => void revertPatch(activePatch)} className="flex items-center gap-1 text-white px-2 py-0.5 rounded text-[10px] font-medium" style={{ background: "var(--warning)" }}>
                      <RefreshCw className="w-3 h-3" /> Revert
                    </button>
                  )}
                  {activePatchStatus !== "pending" && activePatchStatus !== "applied" && (
                    <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded border" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>{activePatchStatus}</span>
                  )}
                </>
              ) : currentTab && isDirty ? (
                <button onClick={() => void saveActiveFile()} className="flex items-center gap-1 text-white px-2.5 py-0.5 rounded text-[10px] font-medium" style={{ background: "var(--accent)" }}>
                  <Save className="w-3 h-3" /> Save
                </button>
              ) : null}
            </div>
          </div>

          {/* EDITOR AREA */}
          <div className="flex-1 min-h-0">
            {activePatch ? (
              editingPatch && activePatchStatus === "pending" ? (
                <Editor
                  height="100%" theme={theme} beforeMount={handleBeforeMount}
                  language={guessLang(activePatch.relative_path)}
                  value={activePatch.proposed_content}
                  onChange={(v) => updateActivePatchContent(v ?? "")}
                  options={editorOptions}
                />
              ) : (
                <DiffEditor
                  height="100%" theme={theme} beforeMount={handleBeforeMount}
                  language={guessLang(activePatch.relative_path)}
                  original={activePatch.original_content}
                  modified={activePatch.proposed_content}
                  options={{ ...editorOptions, readOnly: true }}
                />
              )
            ) : gitDiffView ? (
              <DiffEditor
                height="100%" theme={theme} beforeMount={handleBeforeMount}
                language={guessLang(gitDiffView.relative_path)}
                original={gitDiffView.original}
                modified={gitDiffView.modified}
                options={{ ...editorOptions, readOnly: true }}
              />
            ) : commitDiff ? (
              <div className="h-full flex flex-col">
                <div className="px-3 py-1.5 border-b flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] shrink-0" style={{ borderColor: "var(--border)", background: "var(--panel)", color: "var(--muted)" }}>
                  <span className="font-semibold" style={{ color: "var(--text-strong)" }}>{commitDiff.message}</span>
                  <span>{commitDiff.author}</span>
                  <span>{commitDiff.date}</span>
                  <span>{commitDiff.files.length} file(s) changed</span>
                </div>
                <div className="flex-1 min-h-0">
                  <Editor
                    height="100%" theme={theme} beforeMount={handleBeforeMount}
                    language="diff"
                    value={commitDiff.patch || "(empty patch)"}
                    options={{ ...editorOptions, readOnly: true, fontSize: 12, wordWrap: "on" }}
                  />
                </div>
              </div>
            ) : currentTab ? (
              <Editor
                onMount={(ed) => { editorRef.current = ed; }}
                height="100%" theme={theme} beforeMount={handleBeforeMount}
                language={guessLang(currentTab.path)}
                value={currentTab.content}
                onChange={(v) => {
                  const val = v ?? "";
                  setOpenTabs((prev) => {
                    const next = prev.map((t) => (t.path === currentTab.path ? { ...t, content: val } : t));
                    openTabsRef.current = next;
                    return next;
                  });
                }}
                options={editorOptions}
              />
            ) : (
              <WelcomePage
                workspace={workspace}
                recentWorkspaces={recentWorkspaces}
                onOpenFolder={() => void pickNativeFolder()}
                onSwitchWorkspace={(p) => void switchWorkspace(p)}
                onNewFile={() => void createViaPrompt("file")}
                onPalette={(q) => { setPaletteQuery(q || ""); setPaletteOpen(true); }}
                onStartTask={(text) => { setPrompt(text); setChatOpen(true); }}
                onShowSkills={() => setSideView("skills")}
              />
            )}
          </div>

          <details className="border-t shrink-0 group" style={{ borderColor: "var(--border)", background: "var(--panel)" }}>
            <summary className="px-3 py-1.5 flex items-center gap-3 text-[10px] cursor-pointer select-none" style={{ color: "var(--muted)" }}>
              <span className="flex items-center gap-1"><XCircle className="w-3 h-3" /> 0</span>
              <span className="flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> 0</span>
              <span className="ml-auto font-semibold uppercase tracking-wider">Shortcuts &amp; Token Budget</span>
            </summary>
            <div className="px-3 py-2 border-t flex flex-wrap gap-x-5 gap-y-1 text-[10px]" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
              {[
                ["Ctrl+Shift+P", "Commands"], ["Ctrl+P", "Files"], ["Ctrl+B", "Toggle Sidebar"],
                ["Ctrl+Shift+E", "Explorer"], ["Ctrl+Shift+F", "Search"], ["Ctrl+Shift+G", "Git"],
                ["Ctrl+S", "Save"], ["Ctrl+`", "Terminal"], ["Ctrl+Alt+T", "Think"],
                ["Ctrl+Alt+D", "Direct"], ["Ctrl+Alt+A", "Auto"], ["Ctrl+Alt+Y", "Autopilot"],
              ].map(([k, label]) => (
                <span key={k} className="flex items-center gap-1"><kbd className="font-mono px-1 rounded border" style={{ borderColor: "var(--border)", background: "var(--input)" }}>{k}</kbd> {label}</span>
              ))}
              <span className="flex items-center gap-1 ml-auto font-mono">
                <Coins className="w-3 h-3" style={{ color: "var(--accent)" }} /> ~{formatTokens(estimateTokens(prompt))} / {formatTokens(numCtx)} ctx
              </span>
            </div>
          </details>

          {terminalOpen && (
            <div
              onMouseDown={(e) => beginResize("terminal", e)}
              className="h-1 shrink-0 cursor-row-resize hover:bg-[var(--accent)] transition-colors"
              style={{ background: "var(--border)" }}
              title="Drag to resize terminal"
            />
          )}
          <TerminalDrawer
            open={terminalOpen} dark={dark} apiBase={API} workspace={workspace} height={terminalHeight}
            bypassApprovals={autonomy === "autopilot"}
            onClose={() => setTerminalOpen(false)}
            onCommandDone={() => {
              const ws = workspaceRef.current;
              void refreshGit(ws);
              void loadWorkspace(ws, { silent: true });
            }}
          />
        </section>

        {/* RIGHT: AI CHAT PANEL */}
        {chatOpen && (
          <>
            <div
              onMouseDown={(e) => beginResize("chat", e)}
              className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)] transition-colors"
              style={{ background: "var(--border)" }}
              title="Drag to resize chat"
            />
            <aside className="flex flex-col shrink-0 border-l min-w-0" style={{ width: chatWidth, background: "var(--panel)", borderColor: "var(--border)" }}>
              <ChatPanel
                turns={turns} running={running} activeAgent={activeAgent}
                prompt={prompt} setPrompt={setPrompt}
                mode={mode} setMode={setMode}
                localOnly={localOnly} setLocalOnly={setLocalOnly}
                autonomy={autonomy} setAutonomy={setAutonomy}
                reasoning={reasoning} setReasoning={setReasoning} numCtx={numCtx}
                sessions={historyList}
                onSelectSession={(t) => restoreHistory(t)}
                onNewSession={() => {
                  setTurns([]);
                  setPatches([]);
                  setActivePatch(null);
                  setEditingPatch(false);
                  setGitDiffView(null);
                  setCommitDiff(null);
                  setActiveCommit(null);
                  setCurrentTaskId(null);
                  currentTaskRef.current = null;
                  threadIdRef.current = "";
                  setThreadId("");
                  setCheckResult(null);
                  notify("Started a new session");
                }}
                activeTabPath={activeTabPath} files={files}
                expandedThinking={expandedThinking}
                onToggleThinking={(id) => setExpandedThinking((p) => ({ ...p, [id]: !p[id] }))}
                onRunTask={runTask}
                onStop={() => void stopTask()}
                onOpenPatch={selectPatch}
                onExecuteAction={(turnId, action, approve) => void executeAction(turnId, action, approve)}
              />
            </aside>
          </>
        )}
      </div>

      {/* STATUS BAR */}
      <footer className="h-6 px-3 flex items-center justify-between text-[10px] font-mono shrink-0" style={{ background: "var(--status-bg)", color: "var(--status-text)" }}>
        <div className="flex items-center gap-3">
          <button onClick={() => setSideView("git")} className="flex items-center gap-1 hover:underline">
            <GitBranch className="w-3 h-3" /> {gitStatus?.branch || "no-git"}
          </button>
          <span>{pendingCount} diff(s)</span>
          <span>{gitChangeCount} git change(s)</span>
          {activePatch && <span>viewing patch: {activePatchStatus}</span>}
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setReasoning((r) => (r === "auto" ? "think" : r === "think" ? "direct" : "auto"))}
            className="flex items-center gap-1 hover:underline"
            title="Click to cycle Thinking: Auto → Think → Direct (Ctrl+Alt+T / D / A)"
          >
            {reasoning === "think" ? <Brain className="w-3 h-3" /> : reasoning === "direct" ? <Zap className="w-3 h-3" /> : <Repeat2 className="w-3 h-3" />}
            {reasoning}
          </button>
          {autonomy === "autopilot" && <span className="flex items-center gap-1"><ShieldOff className="w-3 h-3" /> Bypass</span>}
          <span className="flex items-center gap-1"><Coins className="w-3 h-3" /> ~{formatTokens(estimateTokens(prompt))}/{formatTokens(numCtx)}</span>
          <span>{openTabs.length} tab(s)</span>
          <span>{currentTab ? guessLang(currentTab.path) : "plain"}</span>
          <span>UTF-8</span>
          <span>{settings.ai_provider === "cloud" ? settings.cloud_model : settings.ollama_model}</span>
        </div>
      </footer>

      <SettingsModal
        open={showSettings} dark={dark} apiBase={API} ollamaOnline={ollamaOnline} tokenConfigured={tokenConfigured}
        settings={settings} installedModels={installedModels}
        onClose={() => setShowSettings(false)}
        onSaved={(u) => { setSettings(u); void refreshHealthAndSettings(); }}
        onModelsChanged={() => void refreshHealthAndSettings()}
        notify={notify}
      />

      <CommandPalette
        open={paletteOpen}
        initialQuery={paletteQuery}
        dark={dark}
        files={files}
        actions={paletteActions}
        recentFiles={recentFiles}
        onClose={() => setPaletteOpen(false)}
        onOpenFile={(p) => void openFile(p)}
      />
    </div>
  );
}
