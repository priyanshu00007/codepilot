"use client";

import React, { useMemo, useRef, useState, useEffect } from "react";
import {
  Bot, X, Send, Square, Loader2, CheckCircle2, ChevronRight, ChevronDown,
  FileCode, GitCompare, AlertTriangle, HelpCircle, ListChecks, Lightbulb,
  ShieldAlert, Ban, Check, Play, RotateCcw, FileText, FolderPlus, FolderInput,
  Trash2, GitBranch, SquareTerminal, Sparkles, AtSign, Brain, Zap,
  Repeat2, Coins, History, Plus, ShieldOff, ChevronUp,
} from "lucide-react";
import {
  AgentAction, AgentAutonomy, ChatTurn, StagedPatch, ReasoningMode, TaskHistory,
  TokenEstimate, CheckResult,
} from "../lib/types";
import { estimateTokens, formatTokens } from "../lib/tokens";

export type ChatMode = "auto" | "ask" | "proposed_edit" | "read_only";

interface Props {
  turns: ChatTurn[];
  running: boolean;
  activeAgent: string;
  prompt: string;
  setPrompt: (value: string) => void;
  mode: ChatMode;
  setMode: (value: ChatMode) => void;
  localOnly: boolean;
  setLocalOnly: (value: boolean) => void;
  autonomy: AgentAutonomy;
  setAutonomy: (value: AgentAutonomy) => void;
  reasoning: ReasoningMode;
  setReasoning: (value: ReasoningMode) => void;
  numCtx: number;
  activeTabPath: string;
  files: string[];
  expandedThinking: Record<string, boolean>;
  onToggleThinking: (id: string) => void;
  onRunTask: (text?: string) => void;
  onStop: () => void;
  onOpenPatch: (patch: StagedPatch) => void;
  onExecuteAction: (turnId: string, action: AgentAction, approve: boolean) => void;
  sessions: TaskHistory[];
  onSelectSession: (t: TaskHistory) => void;
  onNewSession: () => void;
}

const AGENTS = [
  { id: "supervisor", label: "Supervisor" },
  { id: "architect", label: "Architect" },
  { id: "developer", label: "Developer" },
  { id: "tester", label: "Tester" },
  { id: "debugger", label: "Debugger" },
  { id: "reviewer", label: "Reviewer" },
  { id: "security_auditor", label: "Security" },
];

function renderFormattedText(text: string) {
  return text.split("\n").map((line, i) => {
    if (line.startsWith("### ")) return <h4 key={i} className="font-bold text-xs mt-2 mb-1" style={{ color: "var(--text-strong)" }}>{line.slice(4)}</h4>;
    if (line.startsWith("## ")) return <h3 key={i} className="font-bold text-xs mt-2.5 mb-1" style={{ color: "var(--accent)" }}>{line.slice(3)}</h3>;
    if (line.startsWith("# ")) return <h2 key={i} className="font-bold text-sm mt-2 mb-1" style={{ color: "var(--text-strong)" }}>{line.slice(2)}</h2>;
    if (/^\s*[-*]\s+/.test(line)) {
      return <div key={i} className="pl-3 flex gap-1.5 text-[11px] leading-relaxed"><span>•</span><span>{line.replace(/^\s*[-*]\s+/, "").replace(/\*\*/g, "").replace(/`/g, "")}</span></div>;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      return <div key={i} className="pl-3 flex gap-1.5 text-[11px] leading-relaxed"><span>{line.trim().split(".")[0]}.</span><span>{line.replace(/^\s*\d+\.\s+/, "").replace(/\*\*/g, "").replace(/`/g, "")}</span></div>;
    }
    if (!line.trim()) return <div key={i} className="h-1.5" />;
    return <p key={i} className="text-[11px] leading-relaxed">{line.replace(/\*\*/g, "").replace(/`/g, "")}</p>;
  });
}

function actionIcon(kind: AgentAction["kind"]) {
  switch (kind) {
    case "create_folder": return <FolderPlus className="w-3.5 h-3.5" />;
    case "delete_path": return <Trash2 className="w-3.5 h-3.5" />;
    case "rename_path": return <FolderInput className="w-3.5 h-3.5" />;
    case "git_command": return <GitBranch className="w-3.5 h-3.5" />;
    case "run_command": return <SquareTerminal className="w-3.5 h-3.5" />;
    default: return <Play className="w-3.5 h-3.5" />;
  }
}

function riskColor(level?: string): string {
  if (level === "high" || level === "blocked") return "var(--danger)";
  if (level === "medium") return "var(--warning)";
  return "var(--success)";
}

function patchStatusColor(status?: string): string {
  if (status === "applied") return "var(--success)";
  if (status === "reverted") return "var(--warning)";
  if (status === "rejected") return "var(--danger)";
  return "var(--accent)";
}

function TokenBadge({ tokens }: { tokens?: TokenEstimate | null }) {
  if (!tokens) return null;
  return (
    <span
      className="text-[9px] font-mono px-1.5 py-0.5 rounded-full border inline-flex items-center gap-1"
      style={{ borderColor: "var(--border)", color: "var(--muted)", background: "var(--input)" }}
      title={`Estimated tokens (${tokens.method}): ${tokens.input} in + ${tokens.output} out of ${tokens.num_ctx} context (${tokens.usage_pct}%)`}
    >
      <Coins className="w-2.5 h-2.5" style={{ color: "var(--accent)" }} />
      ~{formatTokens(tokens.input)} in / ~{formatTokens(tokens.output)} out
      {tokens.usage_pct >= 70 && <span style={{ color: "var(--warning)" }}>({tokens.usage_pct}%)</span>}
    </span>
  );
}

export default function ChatPanel({
  turns, running, activeAgent, prompt, setPrompt, mode, setMode, localOnly, setLocalOnly,
  autonomy, setAutonomy, reasoning, setReasoning, numCtx, activeTabPath, files,
  expandedThinking, onToggleThinking, onRunTask, onStop, onOpenPatch, onExecuteAction,
  sessions, onSelectSession, onNewSession,
}: Props) {
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string; idx: number } | null>(null);
  const [showSessions, setShowSessions] = useState(false);
  const [showThinkingAll, setShowThinkingAll] = useState(true);
  const bypassApprovals = autonomy === "autopilot";

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, running]);

  useEffect(() => {
    if (!prompt) setMention(null);
  }, [prompt]);

  const promptTokens = useMemo(() => estimateTokens(prompt), [prompt]);
  const promptPct = Math.round((promptTokens / Math.max(1, numCtx)) * 100);

  const mentionMatches = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return files
      .filter((f) => f.toLowerCase().includes(q))
      .sort((a, b) => {
        const ab = (a.split("/").pop() || a).toLowerCase();
        const bb = (b.split("/").pop() || b).toLowerCase();
        const aStarts = ab.startsWith(q) ? 0 : 1;
        const bStarts = bb.startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.length - b.length || a.localeCompare(b);
      })
      .slice(0, 8);
  }, [mention, files]);

  const syncMention = (value: string, caret: number | null) => {
    const pos = caret ?? value.length;
    const before = value.slice(0, pos);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) {
      setMention(null);
      return;
    }
    const query = match[1];
    const start = pos - query.length - 1;
    setMention((prev) => ({
      start,
      query,
      idx: prev && prev.query === query ? prev.idx : 0,
    }));
  };

  const insertMention = (path: string) => {
    if (!mention) return;
    const ta = taRef.current;
    const caret = ta?.selectionStart ?? prompt.length;
    const next = `${prompt.slice(0, mention.start)}@${path} ${prompt.slice(caret)}`;
    setPrompt(next);
    setMention(null);
    const nextCaret = mention.start + path.length + 2;
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const submit = () => {
    const text = prompt.trim();
    if (!text || running) return;
    setMention(null);
    onRunTask(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && mentionMatches.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMention((m) => (m ? { ...m, idx: (m.idx + 1) % mentionMatches.length } : m));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMention((m) => (m ? { ...m, idx: (m.idx - 1 + mentionMatches.length) % mentionMatches.length } : m));
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insertMention(mentionMatches[Math.min(mention.idx, mentionMatches.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const segBtn = (active: boolean): React.CSSProperties => active
    ? { background: "var(--accent)", color: "#fff" }
    : { background: "var(--input)", color: "var(--muted)" };

  return (
    <>
      <div className="h-9 px-3 border-b flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
        <span className="flex items-center gap-1.5">
          <Bot className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} /> Chat
        </span>
        <div className="flex items-center gap-1 normal-case">
          <button
            onClick={onNewSession}
            className="p-1 rounded hover:bg-[var(--hover)]"
            title="New session"
            style={{ color: "var(--muted)" }}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setShowSessions((v) => !v)}
            className="p-1 rounded hover:bg-[var(--hover)]"
            title="Sessions"
            style={{ color: showSessions ? "var(--accent)" : "var(--muted)" }}
          >
            <History className="w-3.5 h-3.5" />
          </button>
          <span
            className="text-[9px] font-medium px-1.5 py-0.5 rounded-full border flex items-center gap-1"
            style={{ borderColor: bypassApprovals ? "var(--warning)" : "var(--border)", color: bypassApprovals ? "var(--warning)" : "var(--muted)", background: "var(--bg)" }}
            title={bypassApprovals ? "Autopilot: non-blocked tools execute without approval prompts" : "Propose/Agent: risky actions ask for approval"}
          >
            {bypassApprovals ? <ShieldOff className="w-2.5 h-2.5" /> : null}
            {autonomy === "autopilot" ? "Autopilot" : autonomy === "agent" ? "Agent" : "Propose"}
          </span>
        </div>
      </div>

      {showSessions && (
        <div className="border-b p-2 space-y-1 max-h-44 overflow-y-auto shrink-0" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase px-1" style={{ color: "var(--muted)" }}>
            <span>Sessions ({sessions.length})</span>
            <button onClick={() => setShowSessions(false)} style={{ color: "var(--muted)" }}><X className="w-3 h-3" /></button>
          </div>
          {sessions.length === 0 && <div className="text-[10px] px-1" style={{ color: "var(--muted)" }}>No saved sessions yet.</div>}
          {sessions.slice(0, 10).map((s) => (
            <button
              key={s.id}
              onClick={() => { onSelectSession(s); setShowSessions(false); }}
              className="w-full text-left px-2 py-1 rounded border text-[10px] truncate"
              style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
              title={s.prompt}
            >
              <span className="font-mono opacity-60 mr-1.5">{s.created_at.slice(5, 16)}</span>{s.prompt}
            </button>
          ))}
        </div>
      )}

      <div className="p-2 border-b flex flex-wrap gap-1 shrink-0" style={{ borderColor: "var(--border)" }}>
        {AGENTS.map((a) => {
          const act = activeAgent === a.id;
          return (
            <span
              key={a.id}
              className="text-[9px] px-1.5 py-0.5 rounded border flex items-center gap-1 transition"
              style={act
                ? { background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }
                : { background: "var(--input)", color: "var(--muted)", borderColor: "var(--border)" }}
            >
              {act && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
              {a.label}
            </span>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
        {turns.length === 0 && (
          <div className="p-4 rounded-xl border border-dashed text-center space-y-2" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
            <div className="font-semibold flex items-center justify-center gap-1.5" style={{ color: "var(--text-strong)" }}>
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} /> Ask or Build Anything
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--muted)" }}>
              <strong style={{ color: "var(--text)" }}>Auto</strong> detects thinking vs direct answers and questions vs edits.
              Type <span className="font-mono">@</span> to mention a file. Autopilot loops through tools until the work is verified.
            </p>
          </div>
        )}

        {turns.map((turn) => {
          const isExp = Boolean(expandedThinking[turn.id]);
          const context = turn.context || [];
          const warnedContext = context.filter((c) => c.truncated || !c.read);
          const planSteps = turn.plan?.steps || turn.plan?.targets || [];
          const thinking = turn.thinking;
          const loops = turn.loops || [];
          return (
            <div key={turn.id} className="space-y-2.5">
              <div
                className="p-2.5 rounded-xl border ml-6 cp-fade-in"
                style={{ background: "var(--bubble)", borderColor: "var(--bubble-border)", color: "var(--text-strong)" }}
              >
                {turn.activeFile && <div className="text-[10px] font-mono mb-1" style={{ color: "var(--muted)" }}>+ {turn.activeFile}</div>}
                <div className="leading-relaxed whitespace-pre-wrap break-words">{turn.prompt}</div>
              </div>

              {thinking && (
                <div className="rounded-lg border overflow-hidden" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <button
                    onClick={() => onToggleThinking(turn.id)}
                    className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] hover:opacity-85"
                    style={{ color: "var(--text)" }}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {thinking.mode === "think"
                        ? <Brain className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--purple)" }} />
                        : <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--warning)" }} />}
                      <span className="font-semibold uppercase tracking-wider">{thinking.mode === "think" ? "Thinking" : "Direct"}</span>
                      <span className="truncate opacity-70" style={{ color: "var(--muted)" }}>
                        {thinking.auto ? "auto" : "selected"} · {thinking.summary}
                      </span>
                    </span>
                    {isExp ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
                  </button>
                  {isExp && thinking.steps.length > 0 && (
                    <div className="px-2.5 pb-2 pt-1 border-t space-y-1 text-[10px]" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
                      {thinking.steps.map((s, i) => <div key={i} className="leading-relaxed">• {s}</div>)}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-lg border overflow-hidden" style={{ borderColor: "var(--border)", background: "var(--input)" }}>
                <button
                  onClick={() => onToggleThinking(turn.id)}
                  className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] hover:opacity-80"
                  style={{ color: "var(--text)" }}
                >
                  <span className="flex items-center gap-1.5">
                    {turn.status === "running" ? (
                      <Loader2 className="w-3 h-3 animate-spin" style={{ color: "var(--accent)" }} />
                    ) : turn.status === "error" ? (
                      <AlertTriangle className="w-3 h-3" style={{ color: "var(--danger)" }} />
                    ) : (
                      <CheckCircle2 className="w-3 h-3" style={{ color: "var(--success)" }} />
                    )}
                    {turn.status === "running" ? "Thinking..." : turn.status === "error" ? "Stopped" : `Completed (${turn.steps.length} steps)`}
                  </span>
                  {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
                {isExp && (
                  <div className="px-3 pb-2 pt-1 border-t font-mono text-[10px] space-y-1 max-h-56 overflow-y-auto" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
                    {turn.steps.length === 0 && <div>Waiting for agent output...</div>}
                    {turn.steps.map((s, i) => <div key={i} className="break-words">{s}</div>)}
                  </div>
                )}
              </div>

              {loops.length > 0 && (
                <div className="p-2.5 rounded-lg border space-y-1.5" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--accent)" }}>
                    <Repeat2 className="w-3 h-3" /> Agent Loop ({loops.length}/{loops[loops.length - 1]?.max || 3})
                  </div>
                  {loops.map((l) => (
                    <div key={l.iteration} className="text-[10px] flex flex-wrap items-center gap-1.5">
                      <span className="font-mono px-1 rounded border" style={{ borderColor: "var(--border)", color: "var(--text)" }}>#{l.iteration}</span>
                      <span style={{ color: l.complete ? "var(--success)" : "var(--warning)" }}>
                        {l.complete ? "work complete" : "tool result appended → repeat"}
                      </span>
                      {l.check && (
                        <span style={{ color: l.check_passed ? "var(--success)" : "var(--danger)" }}>
                          {l.check}: {l.check_passed ? "pass" : "fail"}
                        </span>
                      )}
                      {l.review && <span style={{ color: "var(--muted)" }}>review: {l.review}</span>}
                      <span style={{ color: "var(--muted)" }}>{l.patches} patch(es), {l.actions_run} tool(s)</span>
                    </div>
                  ))}
                </div>
              )}

              {turn.check && (
                <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: turn.check.passed ? "var(--border)" : "var(--danger)", background: "var(--bg-elevated)" }}>
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: turn.check.passed ? "var(--success)" : "var(--danger)" }}>
                    {turn.check.passed ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                    Check: {turn.check.check} (exit {turn.check.exit_code})
                  </div>
                  <pre className="text-[10px] font-mono whitespace-pre-wrap max-h-24 overflow-auto" style={{ color: "var(--muted)" }}>{turn.check.output}</pre>
                </div>
              )}

              {turn.status === "error" && (
                <div className="p-3 rounded-xl border space-y-2" style={{ borderColor: "var(--danger)", background: "var(--bg-elevated)" }}>
                  <div className="flex items-center gap-1.5 font-semibold text-[11px]" style={{ color: "var(--danger)" }}>
                    <AlertTriangle className="w-3.5 h-3.5" /> Run failed
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text)" }}>{turn.hint || "The task stopped unexpectedly."}</p>
                  <button
                    onClick={() => onRunTask(turn.prompt)}
                    disabled={running}
                    className="px-2.5 py-1 rounded-md border text-[10px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    style={{ borderColor: "var(--border-strong)", color: "var(--text-strong)", background: "var(--input)" }}
                  >
                    <RotateCcw className="w-3 h-3" /> Retry
                  </button>
                </div>
              )}

              {turn.answer && (
                <div className="p-3 rounded-xl border space-y-1 cp-fade-in" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="flex flex-wrap items-center gap-1.5 pb-1.5 mb-1.5 border-b" style={{ borderColor: "var(--border)" }}>
                    {thinking && (
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded-full border inline-flex items-center gap-1"
                        style={{ borderColor: thinking.mode === "think" ? "var(--purple)" : "var(--border)", color: thinking.mode === "think" ? "var(--purple)" : "var(--muted)" }}
                      >
                        {thinking.mode === "think" ? <Brain className="w-2.5 h-2.5" /> : <Zap className="w-2.5 h-2.5" />}
                        {thinking.mode === "think" ? "Thinking answer" : "Direct answer"}
                      </span>
                    )}
                    <TokenBadge tokens={turn.tokens} />
                    {context.length > 0 && (
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded-full border"
                        style={{ borderColor: "var(--border)", color: "var(--muted)", background: "var(--input)" }}
                      >
                        {context.filter((c) => c.read).length}/{context.length} files read
                      </span>
                    )}
                    {warnedContext.length > 0 && (
                      <span
                        className="text-[9px] px-1.5 py-0.5 rounded-full border flex items-center gap-1 font-semibold"
                        style={{ borderColor: "var(--warning)", color: "var(--warning)", background: "rgba(251,191,36,0.10)" }}
                        title="Some context was truncated or skipped because of the Q&A context budget."
                      >
                        <AlertTriangle className="w-2.5 h-2.5" /> Context truncated ({warnedContext.length})
                      </span>
                    )}
                  </div>
                  {renderFormattedText(turn.answer)}
                  {warnedContext.length > 0 && (
                    <div className="mt-2 pt-1.5 border-t text-[10px] space-y-0.5" style={{ borderColor: "var(--border)", color: "var(--warning)" }}>
                      {warnedContext.map((c) => (
                        <div key={c.path} className="font-mono break-all">
                          {c.path}: {c.read ? `showed ${c.chars} of ${c.total_chars} chars` : "skipped (context budget)"}
                        </div>
                      ))}
                      <div style={{ color: "var(--muted)" }}>Tip: mention a specific file with @ or open it in the editor to give it priority.</div>
                    </div>
                  )}
                </div>
              )}

              {turn.plan && planSteps.length > 0 && (
                <div className="p-2.5 rounded-lg border space-y-1.5" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--accent)" }}>
                    <ListChecks className="w-3 h-3" /> Plan
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text)" }}>{turn.plan.summary}</p>
                  <div className="space-y-1">
                    {planSteps.map((s, i) => {
                      const target = "tool" in s
                        ? (s.tool === "rename_path" ? `${s.path} -> ${s.new_path}` : (s.command || s.path || s.tool))
                        : `${s.operation} ${s.relative_path}`;
                      const toolName = "tool" in s ? s.tool : s.operation;
                      return (
                        <div key={i} className="text-[10px] flex items-start gap-1.5" style={{ color: "var(--muted)" }}>
                          <span className="font-mono px-1 rounded border shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>{toolName}</span>
                          <span className="font-mono break-all" style={{ color: "var(--text)" }}>{target}</span>
                        </div>
                      );
                    })}
                  </div>
                  {turn.plan.test_strategy && (
                    <div className="text-[10px]" style={{ color: "var(--muted)" }}>Test strategy: {turn.plan.test_strategy}</div>
                  )}
                </div>
              )}

              {(turn.actions || []).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: bypassApprovals ? "var(--warning)" : "var(--warning)" }}>
                    <ShieldAlert className="w-3 h-3" /> Workspace Actions {bypassApprovals && <span className="normal-case font-normal">(bypass approvals on)</span>}
                  </div>
                  {(turn.actions || []).map((action) => {
                    const target = action.kind === "rename_path"
                      ? `${action.path} -> ${action.new_path}`
                      : (action.command || action.path);
                    const risk = action.risk?.level || "low";
                    const pending = action.status === "pending";
                    const runningAction = action.status === "running";
                    return (
                      <div
                        key={action.action_id}
                        className="p-2.5 rounded-lg border space-y-1.5"
                        style={{ borderColor: pending ? "var(--warning)" : "var(--border)", background: "var(--bg-elevated)" }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-1.5 min-w-0">
                            <span className="mt-0.5 shrink-0" style={{ color: riskColor(risk) }}>{actionIcon(action.kind)}</span>
                            <div className="min-w-0">
                              <div className="text-[10px] font-mono break-all" style={{ color: "var(--text-strong)" }}>
                                <span style={{ color: "var(--muted)" }}>{action.kind} </span>{target}
                              </div>
                              {action.reason && <div className="text-[10px] mt-0.5" style={{ color: "var(--muted)" }}>{action.reason}</div>}
                            </div>
                          </div>
                          <span className="text-[9px] px-1.5 py-0.5 rounded border font-mono shrink-0 uppercase" style={{ borderColor: riskColor(risk), color: riskColor(risk) }}>
                            {risk}
                          </span>
                        </div>
                        {pending && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {risk === "blocked" ? (
                              <span className="text-[10px]" style={{ color: "var(--danger)" }}>Blocked by safety policy</span>
                            ) : !bypassApprovals ? (
                              <>
                                <button
                                  disabled={running || runningAction}
                                  onClick={() => onExecuteAction(turn.id, action, true)}
                                  className="px-2 py-1 rounded text-[10px] font-semibold text-white flex items-center gap-1 disabled:opacity-40"
                                  style={{ background: risk === "high" ? "var(--danger)" : "var(--success)" }}
                                >
                                  <Check className="w-3 h-3" /> {risk === "low" ? "Run" : "Approve & Run"}
                                </button>
                                <button
                                  disabled={runningAction}
                                  onClick={() => onExecuteAction(turn.id, action, false)}
                                  className="px-2 py-1 rounded border text-[10px] flex items-center gap-1 disabled:opacity-40"
                                  style={{ borderColor: "var(--border)", color: "var(--text)" }}
                                >
                                  <Ban className="w-3 h-3" /> Deny
                                </button>
                              </>
                            ) : (
                              <span className="text-[10px]" style={{ color: "var(--muted)" }}>Waiting to run in the next loop iteration...</span>
                            )}
                          </div>
                        )}
                        {action.status === "running" && (
                          <div className="text-[10px] flex items-center gap-1.5" style={{ color: "var(--muted)" }}>
                            <Loader2 className="w-3 h-3 animate-spin" /> Running...
                          </div>
                        )}
                        {!pending && !runningAction && action.status !== "rejected" && (
                          <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: action.status === "done" ? "var(--success)" : "var(--danger)" }}>
                            {action.status}
                            {bypassApprovals && action.status === "done" && risk !== "low" && <span className="normal-case font-normal opacity-75">· auto-approved</span>}
                          </div>
                        )}
                        {action.status === "rejected" && (
                          <div className="text-[10px] font-semibold uppercase" style={{ color: "var(--muted)" }}>denied</div>
                        )}
                        {action.output && action.status !== "rejected" && (
                          <pre className="p-1.5 rounded border text-[10px] overflow-x-auto max-h-28 whitespace-pre-wrap font-mono" style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}>
                            {action.output}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {turn.patches.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1.5">
                    {turn.patches.map((p) => (
                      <button
                        key={p.patch_id}
                        onClick={() => onOpenPatch(p)}
                        className="text-[10px] font-mono px-2 py-1 rounded border flex items-center gap-1.5"
                        style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                      >
                        <GitCompare className="w-3 h-3" style={{ color: patchStatusColor(p.status) }} />
                        <span className="max-w-[170px] truncate">{p.relative_path}</span>
                        <span style={{ color: "var(--success)" }}>+{p.added ?? 0}</span>
                        <span style={{ color: "var(--danger)" }}>-{p.removed ?? 0}</span>
                        <span className="text-[9px] uppercase" style={{ color: patchStatusColor(p.status) }}>{p.status || "pending"}</span>
                      </button>
                    ))}
                  </div>
                  {!turn.tokens && <TokenBadge tokens={turn.tokens} />}
                </div>
              )}

              {turn.review && turn.review.verdict !== "approve" && (
                <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--warning)" }}>
                    <AlertTriangle className="w-3 h-3" /> Review: {turn.review.verdict}
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--muted)" }}>{turn.review.summary}</p>
                </div>
              )}

              {turn.security && turn.security.risk_level !== "low" && (
                <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--danger)", background: "var(--bg-elevated)" }}>
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--danger)" }}>
                    <ShieldAlert className="w-3 h-3" /> Security: {turn.security.risk_level}
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--muted)" }}>{turn.security.summary}</p>
                </div>
              )}

              {turn.insights && (
                <div className="space-y-1.5">
                  {turn.insights.explain_why && turn.patches.length > 0 && (
                    <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                      <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--accent)" }}>
                        <HelpCircle className="w-3 h-3" /> Explain Why
                      </div>
                      <p className="text-[11px]" style={{ color: "var(--muted)" }}>{turn.insights.explain_why}</p>
                    </div>
                  )}
                  {turn.insights.what_changed?.length > 0 && turn.patches.length > 0 && (
                    <div className="p-2.5 rounded-lg border space-y-1" style={{ borderColor: "var(--border)", background: "var(--bg-elevated)" }}>
                      <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--success)" }}>
                        <ListChecks className="w-3 h-3" /> What Changed
                      </div>
                      <ul className="list-disc list-inside text-[11px] space-y-0.5" style={{ color: "var(--muted)" }}>
                        {turn.insights.what_changed.map((w, i) => <li key={i}>{w}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {turn.insights?.next_suggestions?.length ? (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase flex items-center gap-1" style={{ color: "var(--warning)" }}>
                    <Lightbulb className="w-3 h-3" /> Next Suggestions
                  </div>
                  {turn.insights.next_suggestions.map((sug, i) => (
                    <button
                      key={i}
                      disabled={running}
                      onClick={() => onRunTask(sug)}
                      className="w-full text-left text-[11px] px-2.5 py-1.5 rounded-lg border transition disabled:opacity-50"
                      style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}
                    >
                      → {sug}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        <div ref={chatEndRef} />
      </div>

      <div className="p-2.5 border-t space-y-2 shrink-0" style={{ borderColor: "var(--border)" }}>
        {activeTabPath && (
          <div className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border max-w-full" style={{ borderColor: "var(--border)", background: "var(--input)", color: "var(--text)" }}>
            <FileCode className="w-3 h-3 shrink-0" style={{ color: "var(--accent)" }} /> <span className="truncate">{activeTabPath}</span>
          </div>
        )}
        <div className="relative">
          {mention && mentionMatches.length > 0 && (
            <div
              className="absolute bottom-full left-0 right-0 mb-1 rounded-lg border shadow-xl overflow-hidden z-30 cp-fade-in"
              style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", boxShadow: "0 10px 35px var(--shadow)" }}
            >
              <div className="px-2.5 py-1 text-[9px] uppercase tracking-wider border-b flex items-center gap-1" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
                <AtSign className="w-2.5 h-2.5" /> Mention a file
              </div>
              {mentionMatches.map((f, i) => {
                const active = i === mention.idx;
                return (
                  <button
                    key={f}
                    onMouseDown={(e) => { e.preventDefault(); insertMention(f); }}
                    onMouseEnter={() => setMention((m) => (m ? { ...m, idx: i } : m))}
                    className="w-full px-2.5 py-1.5 flex items-center gap-2 text-left text-[11px]"
                    style={active ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text)" }}
                  >
                    <FileText className="w-3 h-3 shrink-0 opacity-80" />
                    <span className="font-mono truncate">{f}</span>
                  </button>
                );
              })}
            </div>
          )}
          <textarea
            ref={taRef}
            value={prompt}
            onChange={(e) => {
              const val = e.target.value;
              setPrompt(val);
              syncMention(val, e.target.selectionStart);
            }}
            onClick={(e) => syncMention(prompt, e.currentTarget.selectionStart)}
            onKeyDown={handleKeyDown}
            onBlur={() => setTimeout(() => setMention(null), 120)}
            disabled={running}
            rows={3}
            placeholder="Ask about files or request changes... (@ to mention a file, Enter to send, Shift+Enter newline)"
            className="w-full text-xs p-2.5 rounded-lg border resize-none focus:outline-none disabled:opacity-60"
            style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--text-strong)" }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as ChatMode)}
              className="px-1.5 py-1 rounded border text-[10px] focus:outline-none"
              style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--text)" }}
              title="Task mode"
            >
              <option value="auto">Auto (Smart)</option>
              <option value="ask">Ask / Explain</option>
              <option value="proposed_edit">Proposed Edit</option>
              <option value="read_only">Read-Only Plan</option>
            </select>
            <div className="flex rounded border overflow-hidden text-[10px]" style={{ borderColor: "var(--border)" }} title="Auto detects deep vs direct. Think forces step-by-step reasoning; Direct forces a fast concise answer.">
              {(["auto", "think", "direct"] as ReasoningMode[]).map((r) => (
                <button
                  key={r}
                  onClick={() => setReasoning(r)}
                  className="px-1.5 py-1 font-medium transition capitalize flex items-center gap-1"
                  style={segBtn(reasoning === r)}
                >
                  {r === "think" && <Brain className="w-2.5 h-2.5" />}
                  {r === "direct" && <Zap className="w-2.5 h-2.5" />}
                  {r}
                </button>
              ))}
            </div>
            <div className="flex rounded border overflow-hidden text-[10px]" style={{ borderColor: "var(--border)" }} title="Propose stages diffs. Agent auto-applies safe edits. Autopilot also auto-approves non-blocked tools and loops until done.">
              {(["propose", "agent", "autopilot"] as AgentAutonomy[]).map((a) => (
                <button
                  key={a}
                  onClick={() => setAutonomy(a)}
                  className="px-1.5 py-1 font-medium transition capitalize"
                  style={segBtn(autonomy === a)}
                >
                  {a}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1 cursor-pointer text-[10px]" style={{ color: "var(--muted)" }}>
              <input type="checkbox" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} />
              <span>Local</span>
            </label>
          </div>
          {!running ? (
            <button
              onClick={submit}
              disabled={!prompt.trim()}
              className="px-3 py-1 rounded-md text-white font-semibold flex items-center gap-1 text-[11px] disabled:opacity-40"
              style={{ background: "var(--accent)" }}
            >
              <Send className="w-3 h-3" /> Send
            </button>
          ) : (
            <button
              onClick={onStop}
              className="px-3 py-1 rounded-md text-white font-semibold flex items-center gap-1 text-[11px]"
              style={{ background: "var(--danger)" }}
            >
              <Square className="w-3 h-3" /> Stop
            </button>
          )}
        </div>

        <div className="flex items-center justify-between text-[10px]" style={{ color: "var(--muted)" }}>
          <span className="flex items-center gap-1 font-mono">
            <Coins className="w-3 h-3" style={{ color: promptPct >= 70 ? "var(--warning)" : "var(--accent)" }} />
            ~{formatTokens(promptTokens)} tokens ({promptPct}% of {formatTokens(numCtx)})
          </span>
          <span>{bypassApprovals ? "Bypass approvals ON" : "Approval prompts ON"}</span>
        </div>
        {autonomy === "autopilot" && (
          <div className="text-[10px] leading-snug flex items-start gap-1" style={{ color: "var(--muted)" }}>
            <ShieldOff className="w-3 h-3 shrink-0 mt-0.5" style={{ color: "var(--warning)" }} />
            Autopilot applies verified edits and runs tools without permission prompts; blocked destructive patterns stay refused. Use Revert to undo.
          </div>
        )}
      </div>
    </>
  );
}
