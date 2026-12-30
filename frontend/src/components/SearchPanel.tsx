"use client";

import React, { useEffect, useState } from "react";
import { Search, RefreshCw, CaseSensitive, Regex, AlertTriangle, FileCode } from "lucide-react";
import { SearchResponse } from "../lib/types";

interface Props {
  apiBase: string;
  workspace: string;
  onOpenFile: (path: string, line?: number) => void;
  notify: (msg: string) => void;
}

export default function SearchPanel({ apiBase, workspace, onOpenFile, notify }: Props) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResult(null);
      setError("");
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const url = `${apiBase}/api/v1/repo/search?workspace=${encodeURIComponent(workspace)}&q=${encodeURIComponent(q)}&case_sensitive=${caseSensitive}&regex=${regex}`;
        const res = await fetch(url, { signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok) {
          setError(data.detail || "Search failed");
          setResult(null);
        } else {
          setResult(data);
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError("Search failed — backend offline");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [query, caseSensitive, regex, workspace, apiBase]);

  const grouped = React.useMemo(() => {
    const map = new Map<string, { path: string; line: number; text: string }[]>();
    (result?.matches || []).forEach((m) => {
      const arr = map.get(m.path) || [];
      arr.push(m);
      map.set(m.path, arr);
    });
    return Array.from(map.entries());
  }, [result]);

  return (
    <>
      <div className="px-3 py-2 border-b flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
        <span>Search</span>
        {loading && <RefreshCw className="w-3 h-3 animate-spin" style={{ color: "var(--accent)" }} />}
      </div>
      <div className="p-2 border-b space-y-1.5 shrink-0" style={{ borderColor: "var(--border)" }}>
        <div
          className="flex items-center gap-1 rounded border px-1.5"
          style={{ background: "var(--input)", borderColor: "var(--border)" }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--muted)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search across files..."
            className="flex-1 min-w-0 py-1 text-[11px] bg-transparent focus:outline-none"
            style={{ color: "var(--text-strong)" }}
          />
          <button
            onClick={() => setCaseSensitive((v) => !v)}
            title="Match Case"
            className="p-0.5 rounded"
            style={{ color: caseSensitive ? "var(--accent)" : "var(--muted)", background: caseSensitive ? "var(--accent-soft)" : undefined }}
          >
            <CaseSensitive className="w-3 h-3" />
          </button>
          <button
            onClick={() => setRegex((v) => !v)}
            title="Use Regular Expression"
            className="p-0.5 rounded"
            style={{ color: regex ? "var(--accent)" : "var(--muted)", background: regex ? "var(--accent-soft)" : undefined }}
          >
            <Regex className="w-3 h-3" />
          </button>
        </div>
        {result && (
          <div className="text-[10px]" style={{ color: "var(--muted)" }}>
            {result.matches.length} result{result.matches.length === 1 ? "" : "s"} in {grouped.length} file{grouped.length === 1 ? "" : "s"}
            {result.truncated ? " (truncated)" : ""} · scanned {result.files_scanned} files
          </div>
        )}
        {error && (
          <div className="text-[10px] flex items-center gap-1" style={{ color: "var(--danger)" }}>
            <AlertTriangle className="w-3 h-3" /> {error}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
        {!query.trim() && (
          <div className="p-3 text-[11px] leading-relaxed" style={{ color: "var(--muted)" }}>
            Search file contents across the workspace. Toggle <span className="font-mono">Aa</span> for case sensitivity or
            <span className="font-mono">.*</span> for regular expressions. Click any result to open it.
          </div>
        )}
        {grouped.map(([path, matches]) => (
          <div key={path} className="space-y-0.5">
            <div className="px-1.5 py-1 text-[10px] font-mono flex items-center gap-1.5 truncate" style={{ color: "var(--text-strong)" }} title={path}>
              <FileCode className="w-3 h-3 shrink-0" style={{ color: "var(--accent)" }} />
              <span className="truncate">{path}</span>
              <span className="ml-auto opacity-60 shrink-0">{matches.length}</span>
            </div>
            {matches.map((m, i) => (
              <button
                key={`${path}:${m.line}:${i}`}
                onClick={() => { onOpenFile(path, m.line); notify(`${path}:${m.line}`); }}
                className="w-full text-left px-2 py-1 rounded hover:bg-[var(--hover)] flex items-start gap-2 text-[10px] font-mono"
                style={{ color: "var(--muted)" }}
              >
                <span className="shrink-0 w-7 text-right opacity-70">{m.line}</span>
                <span className="truncate" style={{ color: "var(--text)" }}>{m.text}</span>
              </button>
            ))}
          </div>
        ))}
        {query.trim() && !loading && !error && grouped.length === 0 && (
          <div className="p-3 text-[11px]" style={{ color: "var(--muted)" }}>No matches found.</div>
        )}
      </div>
    </>
  );
}
