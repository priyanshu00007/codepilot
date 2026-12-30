"use client";

import React from "react";
import {
  FilePlus2, FolderOpen, Search, Terminal, Sparkles, History,
  Play, ShieldCheck, GitBranch, Puzzle, ArrowRight, Bot,
} from "lucide-react";

interface Props {
  workspace: string;
  recentWorkspaces: string[];
  onOpenFolder: () => void;
  onSwitchWorkspace: (path: string) => void;
  onNewFile: () => void;
  onPalette: (initialQuery?: string) => void;
  onStartTask: (prompt: string) => void;
  onShowSkills: () => void;
}

const COLUMNS = [
  {
    title: "Start",
    icon: Play,
    items: [
      { label: "New File...", icon: FilePlus2, run: "new" },
      { label: "Open Folder...", icon: FolderOpen, run: "folder" },
      { label: "Command Palette...", icon: Search, run: "palette" },
      { label: "Run Checks...", icon: Terminal, run: "checks" },
      { label: "Skills & Rules", icon: Puzzle, run: "skills" },
    ],
  },
  {
    title: "Agent Loop",
    icon: Bot,
    items: [
      { label: "Explain this workspace", icon: Sparkles, run: "task:What does this workspace do? Start with the main entry points." },
      { label: "Find bugs & edge cases", icon: ShieldCheck, run: "task:Review the code for likely bugs, missing validation, and edge cases." },
      { label: "Show git status & recent commits", icon: GitBranch, run: "task:Run git status and summarize the recent commit history." },
    ],
  },
];

export default function WelcomePage({
  workspace, recentWorkspaces, onOpenFolder, onSwitchWorkspace,
  onNewFile, onPalette, onStartTask, onShowSkills,
}: Props) {
  const run = (action: string) => {
    if (action === "new") return onNewFile();
    if (action === "folder") return onOpenFolder();
    if (action === "palette") return onPalette(">");
    if (action === "checks") return onPalette(">Check:");
    if (action === "skills") return onShowSkills();
    if (action.startsWith("task:")) return onStartTask(action.slice(5));
  };

  return (
    <div className="h-full overflow-y-auto px-6 md:px-12 py-10 cp-fade-in" style={{ color: "var(--text)" }}>
      <div className="max-w-4xl mx-auto space-y-10">
        <div className="flex items-center gap-3">
          <div
            className="w-12 h-12 rounded-2xl flex items-center justify-center border"
            style={{ background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" }}
          >
            <Bot className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ color: "var(--text-strong)" }}>CodePilot</h1>
            <p className="text-xs mt-0.5" style={{ color: "var(--muted)" }}>
              Agentic IDE — context, model, tools, and verification in one continuous loop.
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          {COLUMNS.map((col) => {
            const Icon = col.icon;
            return (
              <div key={col.title} className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--text-strong)" }}>
                  <Icon className="w-4 h-4" style={{ color: "var(--accent)" }} /> {col.title}
                </div>
                <div className="space-y-1">
                  {col.items.map((item) => {
                    const ItemIcon = item.icon;
                    return (
                      <button
                        key={item.label}
                        onClick={() => run(item.run)}
                        className="w-full text-left px-2 py-1.5 rounded-md flex items-center gap-2.5 text-xs hover:bg-[var(--hover)] transition-colors"
                        style={{ color: "var(--text)" }}
                      >
                        <ItemIcon className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--text-strong)" }}>
            <History className="w-4 h-4" style={{ color: "var(--accent)" }} /> Recent Workspaces
          </div>
          <div className="flex flex-wrap gap-2">
            {(recentWorkspaces.length ? recentWorkspaces : [workspace]).filter(Boolean).map((p) => (
              <button
                key={p}
                onClick={() => onSwitchWorkspace(p)}
                className="px-3 py-1.5 rounded-lg border text-[11px] font-mono flex items-center gap-2 hover:bg-[var(--hover)] transition-colors max-w-full"
                style={{ background: "var(--bg-elevated)", borderColor: "var(--border)", color: "var(--text)" }}
                title={p}
              >
                <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
                <span className="truncate max-w-[280px]">{p}</span>
                <ArrowRight className="w-3 h-3 opacity-60 shrink-0" />
              </button>
            ))}
          </div>
        </div>

        <div
          className="rounded-xl border p-5 space-y-3"
          style={{ background: "var(--bg-elevated)", borderColor: "var(--border)" }}
        >
          <div className="text-sm font-semibold flex items-center gap-2" style={{ color: "var(--text-strong)" }}>
            <Sparkles className="w-4 h-4" style={{ color: "var(--accent)" }} /> The Basic Agent Loop
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {["Context", "Model", "Work complete?", "Execute tool", "Append result", "Repeat"].map((step, i) => (
              <React.Fragment key={step}>
                <span
                  className="px-2.5 py-1 rounded-md border font-medium"
                  style={{
                    borderColor: step === "Work complete?" ? "var(--success)" : "var(--border)",
                    background: "var(--input)",
                    color: step === "Work complete?" ? "var(--success)" : "var(--text)",
                  }}
                >
                  {step}
                </span>
                {i < 5 && <ArrowRight className="w-3 h-3 opacity-50" />}
              </React.Fragment>
            ))}
          </div>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--muted)" }}>
            Autopilot mode reads repository rules and skills, plans tool steps, runs real checks, feeds failures back into
            context, and iterates until the work is verified. Blocked destructive patterns are always refused.
          </p>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          {[
            { title: "Command Palette", hint: "Ctrl+Shift+P for commands, Ctrl+P for files", icon: Search },
            { title: "@file mentions", hint: "Type @ in chat to attach a specific file", icon: FilePlus2 },
            { title: "Thinking / Direct", hint: "Auto-detected, or switch per request", icon: Bot },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div key={card.title} className="p-3 rounded-lg border space-y-1.5" style={{ background: "var(--bg-elevated)", borderColor: "var(--border)" }}>
                <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: "var(--text-strong)" }}>
                  <Icon className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} /> {card.title}
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--muted)" }}>{card.hint}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
