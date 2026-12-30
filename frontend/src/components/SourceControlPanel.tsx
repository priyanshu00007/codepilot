"use client";

import React, { useState } from "react";
import {
  GitBranch, RefreshCw, Plus, Minus, ArrowUp, ArrowDown, Check, Link2, Loader2, GitCommitHorizontal
} from "lucide-react";
import { GitStatusFull, GitCommit } from "../lib/types";

interface Props {
  dark?: boolean;
  apiBase: string;
  workspace: string;
  status: GitStatusFull | null;
  commits: GitCommit[];
  activeCommit?: string | null;
  bypassApprovals?: boolean;
  onRefresh: () => void;
  onViewGitDiff: (path: string) => void;
  onViewCommit: (commit: GitCommit) => void;
  notify: (msg: string) => void;
}

const inputStyle: React.CSSProperties = {
  background: "var(--input)", borderColor: "var(--border)", color: "var(--text)",
};
const boxStyle: React.CSSProperties = {
  background: "var(--bg-elevated)", borderColor: "var(--border)",
};
const ghostBtn: React.CSSProperties = {
  borderColor: "var(--border)", color: "var(--text)",
};
const solidBtn = "w-full py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 text-white";

export default function SourceControlPanel({
  apiBase, workspace, status, commits, activeCommit, bypassApprovals = false,
  onRefresh, onViewGitDiff, onViewCommit, notify,
}: Props) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [newBranch, setNewBranch] = useState("");
  const [showBranchBox, setShowBranchBox] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [showRemoteBox, setShowRemoteBox] = useState(false);

  const runGit = async (payload: Record<string, unknown>, label: string) => {
    if (payload.action === "push" && !bypassApprovals) {
      if (!window.confirm(`Push to remote 'origin' (${status?.branch || "current branch"})?`)) return;
    }
    setBusy(label);
    try {
      const res = await fetch(`${apiBase}/api/v1/git/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace_root: workspace, ...payload }),
      });
      const d = await res.json();
      notify(d.output || d.detail || (d.ok ? "Done" : "Git action failed"));
      if (d.ok && payload.action === "commit") setMessage("");
      onRefresh();
    } catch {
      notify("Git API error");
    } finally {
      setBusy("");
    }
  };

  if (!status?.is_repo) {
    return (
      <div className="flex-1 p-4 space-y-3 text-xs">
        <div className="p-4 rounded-xl border space-y-3" style={boxStyle}>
          <div className="font-semibold flex items-center gap-2"><GitBranch className="w-4 h-4" /> Initialize Git Repository</div>
          <p style={{ color: "var(--muted)" }}>Turn this folder into a Git repo to track diffs, switch branches, commit, and push to GitHub.</p>
          <button
            onClick={() => runGit({ action: "init" }, "init")}
            className={solidBtn}
            style={{ background: "var(--accent)" }}
          >
            Initialize Repository
          </button>
        </div>
      </div>
    );
  }

  const totalChanges = status.staged.length + status.unstaged.length + status.untracked.length;

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
      {/* Branch Bar + Sync */}
      <div className="p-2.5 rounded-lg border space-y-2" style={boxStyle}>
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <select
              value={status.branch || ""}
              onChange={(e) => runGit({ action: "checkout", branch: e.target.value, create: false }, "checkout")}
              className="text-[11px] font-mono px-1.5 py-0.5 rounded border truncate flex-1"
              style={inputStyle}
            >
              {status.branches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => setShowBranchBox(!showBranchBox)} className="p-1 rounded border" style={ghostBtn} title="New branch"><Plus className="w-3 h-3" /></button>
            <button onClick={() => setShowRemoteBox(!showRemoteBox)} className="p-1 rounded border" style={ghostBtn} title="Connect GitHub remote"><Link2 className="w-3 h-3" /></button>
            <button onClick={onRefresh} className="p-1 rounded border" style={ghostBtn} title="Refresh"><RefreshCw className="w-3 h-3" /></button>
          </div>
        </div>

        {showBranchBox && (
          <div className="flex gap-1.5 pt-1">
            <input
              value={newBranch}
              onChange={(e) => setNewBranch(e.target.value)}
              placeholder="feature/my-branch"
              className="flex-1 px-2 py-1 rounded border text-[11px] font-mono"
              style={inputStyle}
            />
            <button
              onClick={() => { runGit({ action: "checkout", branch: newBranch, create: true }, "branch"); setNewBranch(""); setShowBranchBox(false); }}
              className="px-2.5 py-1 rounded font-semibold text-white"
              style={{ background: "var(--accent)" }}
            >
              Create
            </button>
          </div>
        )}

        {showRemoteBox && (
          <div className="flex gap-1.5 pt-1">
            <input
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="https://github.com/user/repo.git"
              className="flex-1 px-2 py-1 rounded border text-[11px] font-mono"
              style={inputStyle}
            />
            <button
              onClick={() => { runGit({ action: "add_remote", remote_url: remoteUrl }, "remote"); setShowRemoteBox(false); }}
              className="px-2.5 py-1 rounded font-semibold text-white"
              style={{ background: "var(--accent)" }}
            >
              Link
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            disabled={Boolean(busy)}
            onClick={() => runGit({ action: "pull" }, "pull")}
            className="py-1 rounded border text-[11px] flex items-center justify-center gap-1 disabled:opacity-50"
            style={inputStyle}
          >
            <ArrowDown className="w-3 h-3" /> Pull
          </button>
          <button
            disabled={Boolean(busy)}
            onClick={() => runGit({ action: "push", branch: status.branch }, "push")}
            className="py-1 rounded border text-[11px] flex items-center justify-center gap-1 disabled:opacity-50"
            style={inputStyle}
          >
            <ArrowUp className="w-3 h-3" /> Push
          </button>
        </div>
      </div>

      {/* Commit Message Box */}
      <div className="space-y-1.5">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              runGit({ action: "commit", message }, "commit");
            }
          }}
          rows={2}
          placeholder="Message (Ctrl+Enter to commit)"
          className="w-full p-2 rounded-lg border text-xs resize-none focus:outline-none"
          style={inputStyle}
        />
        <button
          disabled={Boolean(busy) || !message.trim()}
          onClick={() => runGit({ action: "commit", message }, "commit")}
          className={solidBtn}
          style={{ background: "var(--accent)" }}
        >
          {busy === "commit" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Commit ({status.staged.length} staged)
        </button>
      </div>

      {/* Staged Changes */}
      {status.staged.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider px-1">
            <span>Staged ({status.staged.length})</span>
            <button onClick={() => runGit({ action: "unstage", path: "__all__" }, "unstage")} className="opacity-70 hover:opacity-100">Unstage All</button>
          </div>
          {status.staged.map((f) => (
            <div key={`s-${f.path}`} className="flex items-center justify-between px-2 py-1 rounded border" style={inputStyle}>
              <button onClick={() => onViewGitDiff(f.path)} className="truncate font-mono text-[11px] text-left flex-1">
                <span style={{ color: "var(--success)" }} className="mr-1.5 font-bold">{f.code}</span>{f.path}
              </button>
              <button onClick={() => runGit({ action: "unstage", path: f.path }, "unstage")} className="p-0.5 hover:opacity-70" title="Unstage">
                <Minus className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Unstaged & Untracked Changes */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider px-1">
          <span>Changes ({status.unstaged.length + status.untracked.length})</span>
          {(status.unstaged.length > 0 || status.untracked.length > 0) && (
            <button onClick={() => runGit({ action: "stage", path: "__all__" }, "stage")} className="opacity-70 hover:opacity-100">Stage All</button>
          )}
        </div>
        {totalChanges === 0 && <div className="text-[11px] px-1" style={{ color: "var(--muted)" }}>Working tree clean</div>}
        {[...status.unstaged, ...status.untracked].map((f) => (
          <div key={`u-${f.path}`} className="flex items-center justify-between px-2 py-1 rounded border" style={inputStyle}>
            <button onClick={() => onViewGitDiff(f.path)} className="truncate font-mono text-[11px] text-left flex-1">
              <span style={{ color: "var(--warning)" }} className="mr-1.5 font-bold">{f.code}</span>{f.path}
            </button>
            <button onClick={() => runGit({ action: "stage", path: f.path }, "stage")} className="p-0.5 hover:opacity-70" title="Stage">
              <Plus className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>

      {/* Commit Graph / History */}
      <div className="pt-2 border-t space-y-2" style={{ borderColor: "var(--border)" }}>
        <div className="text-[10px] font-semibold uppercase tracking-wider px-1">Graph / History ({commits.length})</div>
        {commits.length === 0 && <div className="text-[11px] px-1" style={{ color: "var(--muted)" }}>No commits yet.</div>}
        <div className="relative pl-4 space-y-1.5">
          {commits.length > 0 && (
            <div className="absolute left-[5px] top-2 bottom-2 w-px" style={{ background: "var(--border-strong)" }} />
          )}
          {commits.map((c, idx) => (
            <button
              key={c.hash}
              onClick={() => onViewCommit(c)}
              title="View commit diff"
              className="relative w-full text-left rounded-lg p-1.5 -ml-1 transition-colors"
              style={activeCommit === c.hash ? { background: "var(--accent-soft)" } : undefined}
            >
              <span
                className="w-2.5 h-2.5 rounded-full border-2 absolute -left-[15px] top-2.5"
                style={{
                  background: idx === 0 ? "var(--success)" : "var(--bg-elevated)",
                  borderColor: idx === 0 ? "var(--success)" : "var(--muted)",
                }}
              />
              <div className="space-y-0.5">
                <div className="font-medium text-[11px] leading-snug pr-1" style={{ color: "var(--text-strong)" }}>{c.message}</div>
                <div className="text-[10px] flex flex-wrap items-center gap-1.5" style={{ color: "var(--muted)" }}>
                  <GitCommitHorizontal className="w-3 h-3" />
                  <span className="font-mono">{c.short_hash}</span>
                  <span>• {c.author}</span>
                  <span>• {c.date}</span>
                  {c.refs && (
                    <span className="px-1 rounded border text-[9px] font-mono" style={{ borderColor: "var(--border)", color: "var(--text)" }}>{c.refs}</span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
