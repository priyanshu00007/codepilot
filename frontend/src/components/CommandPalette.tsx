"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { Search, FileCode, Zap, X, Clock } from "lucide-react";

export interface PaletteAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  onRun: () => void;
}

interface Props {
  open: boolean;
  initialQuery?: string;
  dark?: boolean;
  files: string[];
  actions: PaletteAction[];
  recentFiles?: string[];
  onClose: () => void;
  onOpenFile: (path: string) => void;
}

interface Entry {
  key: string;
  kind: "file" | "action";
  label: string;
  sub: string;
  category?: string;
  shortcut?: string;
  icon?: "recent";
  run: () => void;
}

function fuzzyScore(query: string, target: string): number | null {
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase();
  if (!q) return 0;
  const idx = t.indexOf(q);
  if (idx >= 0) return 1000 - idx * 2 - (t.length - q.length) * 0.02;
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    const streak = found === prev + 1 ? 1 : 0;
    score += 10 + streak * 12 - (found - ti) * 0.2;
    prev = found;
    ti = found + 1;
  }
  return score;
}

function scoreFile(query: string, path: string): number | null {
  if (!query.trim()) return 0;
  const base = path.split("/").pop() || path;
  const sBase = fuzzyScore(query, base);
  const sPath = fuzzyScore(query, path);
  if (sBase === null && sPath === null) return null;
  return Math.max(sBase === null ? -1 : sBase + 120, sPath === null ? -1 : sPath);
}

function baseName(path: string): string {
  return path.split("/").pop() || path;
}

export default function CommandPalette({
  open, initialQuery = "", files, actions, recentFiles = [], onClose, onOpenFile,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setActiveIdx(0);
      const t = setTimeout(() => {
        inputRef.current?.focus();
        const end = inputRef.current?.value.length ?? 0;
        inputRef.current?.setSelectionRange(end, end);
      }, 20);
      return () => clearTimeout(t);
    }
  }, [open, initialQuery]);

  const trimmed = query.trim();
  const isCommand = trimmed.startsWith(">");
  const isAtFile = trimmed.startsWith("@");
  const term = isCommand ? trimmed.slice(1).trim() : isAtFile ? trimmed.slice(1).trim() : trimmed;

  const entries = useMemo<Entry[]>(() => {
    if (isCommand) {
      const scored = actions
        .map((a) => {
          const hay = `${a.label} ${a.category} ${a.keywords || ""}`;
          const s = fuzzyScore(term, hay);
          return s === null ? null : { a, s };
        })
        .filter(Boolean) as { a: PaletteAction; s: number }[];
      scored.sort((x, y) => y.s - x.s || x.a.label.localeCompare(y.a.label));
      return scored.map(({ a }) => ({
        key: `a-${a.id}`,
        kind: "action" as const,
        label: a.label,
        sub: a.category,
        category: a.category,
        shortcut: a.shortcut,
        run: () => { a.onRun(); onClose(); },
      }));
    }

    const scored = files
      .map((f) => {
        const s = scoreFile(term, f);
        return s === null ? null : { f, s };
      })
      .filter(Boolean) as { f: string; s: number }[];
    scored.sort((x, y) => y.s - x.s || x.f.localeCompare(y.f));

    const recentEntries: Entry[] = [];
    if (!term) {
      recentFiles.forEach((f) => {
        if (files.includes(f)) {
          recentEntries.push({
            key: `r-${f}`,
            kind: "file",
            label: baseName(f),
            sub: f,
            icon: "recent",
            run: () => { onOpenFile(f); onClose(); },
          });
        }
      });
    }

    const fileEntries: Entry[] = scored
      .filter(({ f }) => !recentEntries.some((r) => r.sub === f))
      .slice(0, 50)
      .map(({ f }) => ({
        key: `f-${f}`,
        kind: "file" as const,
        label: baseName(f),
        sub: f,
        run: () => { onOpenFile(f); onClose(); },
      }));

    return [...recentEntries, ...fileEntries].slice(0, 60);
  }, [isCommand, term, files, actions, recentFiles, onOpenFile, onClose]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, entries.length, open]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (entries.length ? Math.min(entries.length - 1, i + 1) : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "PageDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(entries.length - 1, i + 8));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 8));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(Math.max(0, entries.length - 1));
    } else if (e.key === "Enter" && entries[activeIdx]) {
      e.preventDefault();
      entries[activeIdx].run();
    }
  };

  const placeholder = isCommand
    ? "Type a command name..."
    : isAtFile
      ? "Type a file name..."
      : "Search files by name (type '>' for commands)";

  let lastCategory = "";

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/45 flex items-start justify-center pt-[9vh] px-4 cp-fade-in"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="w-full max-w-2xl rounded-xl border shadow-2xl overflow-hidden cp-fade-in"
        style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", boxShadow: "0 24px 80px var(--shadow)" }}
        onKeyDown={handleKeyDown}
      >
        <div className="px-3.5 py-3 border-b flex items-center gap-2.5" style={{ borderColor: "var(--border)" }}>
          <Search className="w-4 h-4 shrink-0" style={{ color: "var(--muted)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            className="flex-1 bg-transparent text-[13px] focus:outline-none"
            style={{ color: "var(--text-strong)" }}
          />
          {query && (
            <button
              onClick={() => { setQuery(isCommand ? ">" : ""); inputRef.current?.focus(); }}
              className="text-[10px] px-1.5 py-0.5 rounded border"
              style={{ color: "var(--muted)", borderColor: "var(--border)" }}
              title="Clear"
            >
              clear
            </button>
          )}
          <button onClick={onClose} className="p-0.5 rounded hover:opacity-70" style={{ color: "var(--muted)" }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[52vh] min-h-[120px] overflow-y-auto py-1.5">
          {entries.length === 0 && (
            <div className="text-xs text-center py-10" style={{ color: "var(--muted)" }}>
              {isCommand ? "No matching commands." : `No matching files${term ? ` for “${term}”` : ""}.`}
              {!isCommand && (
                <div className="mt-1.5 text-[11px]">
                  Press <span className="font-mono">Ctrl+Shift+P</span> and type <span className="font-mono">&gt;</span> for commands.
                </div>
              )}
            </div>
          )}
          {entries.map((item, idx) => {
            const active = idx === activeIdx;
            let header: React.ReactNode = null;
            if (isCommand && item.category && item.category !== lastCategory) {
              lastCategory = item.category;
              header = (
                <div key={`h-${item.category}`} className="px-3.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>
                  {item.category}
                </div>
              );
            }
            return (
              <React.Fragment key={item.key}>
                {header}
                <button
                  data-idx={idx}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={item.run}
                  className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors"
                  style={active ? { background: "var(--accent)", color: "#fff" } : { color: "var(--text)" }}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    {item.kind === "file" ? (
                      item.icon === "recent" ? <Clock className="w-3.5 h-3.5 shrink-0 opacity-80" /> : <FileCode className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    ) : (
                      <Zap className="w-3.5 h-3.5 shrink-0" style={{ color: active ? "#fff" : "var(--warning)" }} />
                    )}
                    <span className="font-medium truncate text-[12px]">{item.label}</span>
                    <span className={`text-[10px] font-mono truncate ${active ? "text-blue-100" : ""}`} style={active ? undefined : { color: "var(--muted)" }}>
                      {item.sub}
                    </span>
                  </span>
                  {item.shortcut && (
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0"
                      style={active ? { borderColor: "rgba(255,255,255,0.35)", color: "#fff" } : { borderColor: "var(--border)", color: "var(--muted)" }}
                    >
                      {item.shortcut}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="px-3.5 py-2 border-t flex items-center justify-between text-[10px]" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
          <span className="flex items-center gap-3">
            <span><span className="font-mono">↑↓</span> navigate</span>
            <span><span className="font-mono">↵</span> open</span>
            <span><span className="font-mono">esc</span> close</span>
          </span>
          <span className="font-mono">{isCommand ? "commands" : "files"} · {entries.length}</span>
        </div>
      </div>
    </div>
  );
}
