"use client";

import React, { useState, useRef, useEffect } from "react";
import { Terminal, X, Trash2, Loader2, ShieldAlert, Check, Ban } from "lucide-react";

interface TermEntry {
  cmd: string;
  cwd: string;
  output: string;
  exitCode: number;
}

interface Props {
  open: boolean;
  dark?: boolean;
  apiBase: string;
  workspace: string;
  height?: number;
  bypassApprovals?: boolean;
  onClose: () => void;
  onCommandDone: () => void;
}

const QUICK_CMDS = ["ls", "pwd", "git status", "git diff --stat", "pytest -q", "npm test", "clear"];

export default function TerminalDrawer({ open, apiBase, workspace, height = 208, bypassApprovals = false, onClose, onCommandDone }: Props) {
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState(workspace);
  const [running, setRunning] = useState(false);
  const [entries, setEntries] = useState<TermEntry[]>([]);
  const [histIdx, setHistIdx] = useState<number>(-1);
  const [pendingConfirm, setPendingConfirm] = useState<{ cmd: string; reason: string; risk: string } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { setCwd(workspace); }, [workspace]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [entries, running, pendingConfirm]);

  if (!open) return null;

  const execute = async (cmd: string, confirmed = false) => {
    setRunning(true);
    setPendingConfirm(null);
    setCommand("");
    setHistIdx(-1);
    try {
      const res = await fetch(`${apiBase}/api/v1/terminal/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: workspace, command: cmd, cwd, confirmed: confirmed || bypassApprovals }),
      });
      const d = await res.json();
      if (!res.ok) {
        setEntries((p) => [...p, { cmd, cwd, output: d.detail || "Terminal request failed.", exitCode: -1 }]);
        return;
      }
      if (d.needs_confirmation) {
        setPendingConfirm({ cmd, reason: d.reason || "This command can modify files or external state.", risk: d.risk || "high" });
        return;
      }
      if (d.output === "__CLEAR__") {
        setEntries([]);
      } else {
        setEntries((p) => [...p, { cmd, cwd: d.cwd || cwd, output: d.output || "", exitCode: d.exit_code ?? 0 }]);
      }
      if (d.cwd) setCwd(d.cwd);
      onCommandDone();
    } catch {
      setEntries((p) => [...p, { cmd, cwd, output: "Failed to reach backend terminal API.", exitCode: -1 }]);
    } finally {
      setRunning(false);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  };

  const runCmd = async (rawCmd?: string) => {
    const cmd = (rawCmd ?? command).trim();
    if (!cmd || running) return;
    if (cmd.toLowerCase() === "clear" || cmd.toLowerCase() === "cls") {
      setEntries([]);
      setCommand("");
      return;
    }
    await execute(cmd, false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") runCmd();
    else if (e.key === "ArrowUp" && entries.length > 0) {
      e.preventDefault();
      const next = histIdx === -1 ? entries.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setCommand(entries[next].cmd);
    } else if (e.key === "ArrowDown" && histIdx !== -1) {
      e.preventDefault();
      const next = histIdx + 1;
      if (next >= entries.length) { setHistIdx(-1); setCommand(""); }
      else { setHistIdx(next); setCommand(entries[next].cmd); }
    }
  };

  return (
    <div
      className="border-t flex flex-col shrink-0"
      style={{ height, minHeight: 120, background: "var(--panel-alt)", borderColor: "var(--border)", color: "var(--text)" }}
    >
      <div className="h-8 px-3 border-b flex items-center justify-between gap-2 text-[11px] shrink-0" style={{ background: "var(--panel)", borderColor: "var(--border)" }}>
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <span className="font-semibold uppercase tracking-wider shrink-0">Terminal</span>
          {bypassApprovals && (
            <span className="text-[9px] px-1.5 py-0.5 rounded border shrink-0" style={{ borderColor: "var(--warning)", color: "var(--warning)" }} title="Risky commands run without approval (blocked patterns still refused)">
              Bypass ON
            </span>
          )}
          <span className="font-mono truncate" style={{ color: "var(--muted)" }}>{cwd}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden xl:flex items-center gap-1 mr-2">
            {QUICK_CMDS.map((q) => (
              <button
                key={q}
                onClick={() => runCmd(q)}
                className="px-1.5 py-0.5 rounded border text-[10px] font-mono hover:opacity-80"
                style={{ borderColor: "var(--border)", background: "var(--bg-elevated)", color: "var(--text)" }}
              >
                {q}
              </button>
            ))}
          </div>
          <button onClick={() => setEntries([])} className="p-1 rounded hover:opacity-70" title="Clear">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={onClose} className="p-1 rounded hover:opacity-70" title="Close">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 font-mono text-[11px] space-y-2.5">
        {entries.length === 0 && !running && !pendingConfirm && (
          <div style={{ color: "var(--muted)" }}>
            Supports <code>mkdir</code>, <code>touch</code>, <code>ls</code>/<code>dir</code>, <code>cat</code>, <code>pwd</code>, <code>cd</code>, <code>clear</code>, <code>python</code>, <code>node</code>, <code>npm</code>, <code>pip</code>, <code>git</code>.
            Risky commands ask for approval first.
          </div>
        )}
        {entries.map((entry, idx) => (
          <div key={idx} className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span style={{ color: entry.exitCode === 0 ? "var(--success)" : "var(--danger)" }}>❯</span>
              <span className="font-semibold" style={{ color: "var(--text-strong)" }}>{entry.cmd}</span>
              <span className="text-[10px]" style={{ color: "var(--muted)" }}>exit {entry.exitCode}</span>
            </div>
            <pre className="whitespace-pre-wrap break-words pl-4 opacity-90">{entry.output}</pre>
          </div>
        ))}
        {running && (
          <div className="flex items-center gap-2" style={{ color: "var(--muted)" }}>
            <Loader2 className="w-3 h-3 animate-spin" /> Running...
          </div>
        )}
        {pendingConfirm && (
          <div className="p-2.5 rounded-lg border space-y-2" style={{ borderColor: "var(--warning)", background: "var(--bg-elevated)" }}>
            <div className="flex items-center gap-1.5 font-semibold" style={{ color: "var(--warning)" }}>
              <ShieldAlert className="w-3.5 h-3.5" /> Approve risky command?
            </div>
            <div className="font-mono text-[11px]" style={{ color: "var(--text-strong)" }}>{pendingConfirm.cmd}</div>
            <div className="text-[10px]" style={{ color: "var(--muted)" }}>{pendingConfirm.risk.toUpperCase()} risk — {pendingConfirm.reason}</div>
            <div className="flex items-center gap-2">
              <button
                disabled={running}
                onClick={() => execute(pendingConfirm.cmd, true)}
                className="flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-semibold text-white disabled:opacity-50"
                style={{ background: "var(--success)" }}
              >
                <Check className="w-3 h-3" /> Approve & Run
              </button>
              <button
                disabled={running}
                onClick={() => { setPendingConfirm(null); inputRef.current?.focus(); }}
                className="flex items-center gap-1 px-2.5 py-1 rounded border text-[10px]"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}
              >
                <Ban className="w-3 h-3" /> Deny
              </button>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="px-3 py-1.5 border-t flex items-center gap-2 shrink-0" style={{ background: "var(--panel)", borderColor: "var(--border)" }}>
        <span className="font-mono text-xs" style={{ color: "var(--accent)" }}>❯</span>
        <input
          ref={inputRef}
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={running || Boolean(pendingConfirm)}
          placeholder="Type command (mkdir src, git status, pytest, npm install)..."
          className="flex-1 bg-transparent font-mono text-xs focus:outline-none disabled:opacity-50"
          style={{ color: "var(--text-strong)" }}
        />
      </div>
    </div>
  );
}
