"use client";

import React, { useMemo, useState } from "react";
import {
  ChevronRight, ChevronDown, Folder, FolderOpen, FileCode, Search, RefreshCw,
  FilePlus2, FolderPlus, Pencil, Trash2, Check, X, GitCompare, Loader2, AlertTriangle,
  PanelLeftClose,
} from "lucide-react";
import { StagedPatch, TreeNode } from "../lib/types";

interface Props {
  files: string[];
  directories: string[];
  stack: string[];
  activeTabPath: string;
  viewingFile: boolean;
  expandedDirs: Record<string, boolean>;
  setExpandedDirs: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  pendingPatches: StagedPatch[];
  activePatchId?: string | null;
  onOpenFile: (path: string) => void;
  onCollapse?: () => void;
  onRefresh: () => void;
  onSelectPatch: (p: StagedPatch) => void;
  onAcceptPatch: (p: StagedPatch) => void;
  onRejectPatch: (p: StagedPatch) => void;
  onAcceptAllPending: () => void;
  onCreatePath: (rel: string, kind: "file" | "folder") => Promise<boolean>;
  onRenamePath: (oldRel: string, newRel: string) => Promise<boolean>;
  onDeletePath: (rel: string) => Promise<boolean>;
}

function buildTree(files: string[], directories: string[]): TreeNode[] {
  const root: TreeNode[] = [];
  const map = new Map<string, TreeNode>();

  const ensureDir = (dirPath: string): TreeNode => {
    const existing = map.get(dirPath);
    if (existing) return existing;
    const parts = dirPath.split("/");
    const name = parts[parts.length - 1];
    const parentPath = parts.slice(0, -1).join("/");
    const node: TreeNode = { name, path: dirPath, isDir: true, children: [] };
    if (parentPath) ensureDir(parentPath).children.push(node);
    else root.push(node);
    map.set(dirPath, node);
    return node;
  };

  directories.forEach((d) => {
    if (d) ensureDir(d);
  });

  files.forEach((rel) => {
    const parts = rel.split("/");
    const name = parts[parts.length - 1];
    const parentPath = parts.slice(0, -1).join("/");
    const parentChildren = parentPath ? ensureDir(parentPath).children : root;
    if (!parentChildren.some((n) => !n.isDir && n.path === rel)) {
      parentChildren.push({ name, path: rel, isDir: false, children: [] });
    }
  });

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    nodes.forEach((n) => sortNodes(n.children));
  };
  sortNodes(root);
  return root;
}

const iconBtn = "p-0.5 rounded hover:opacity-100 opacity-60 transition";
const inputStyle: React.CSSProperties = {
  background: "var(--input)", borderColor: "var(--accent)", color: "var(--text-strong)",
};

export default function ExplorerPanel({
  files, directories, stack, activeTabPath, viewingFile, expandedDirs, setExpandedDirs,
  pendingPatches, activePatchId, onOpenFile, onCollapse, onRefresh, onSelectPatch, onAcceptPatch,
  onRejectPatch, onAcceptAllPending, onCreatePath, onRenamePath, onDeletePath,
}: Props) {
  const [fileQuery, setFileQuery] = useState("");
  const [creating, setCreating] = useState<{ parent: string; kind: "file" | "folder"; value: string } | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; isDir: boolean; value: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TreeNode | null>(null);
  const [busy, setBusy] = useState(false);

  const filteredFiles = useMemo(
    () => files.filter((f) => f.toLowerCase().includes(fileQuery.trim().toLowerCase())),
    [files, fileQuery],
  );
  const tree = useMemo(
    () => buildTree(fileQuery.trim() ? filteredFiles : files, fileQuery.trim() ? [] : directories),
    [filteredFiles, files, directories, fileQuery],
  );

  const startCreate = (parent: string, kind: "file" | "folder") => {
    setRenaming(null);
    setCreating({ parent, kind, value: "" });
    if (parent) setExpandedDirs((d) => ({ ...d, [parent]: true }));
  };

  const submitCreate = async () => {
    if (!creating || busy) return;
    const name = creating.value.trim().replace(/^\/+|\/+$/g, "");
    if (!name) return;
    const rel = creating.parent ? `${creating.parent}/${name}` : name;
    setBusy(true);
    const ok = await onCreatePath(rel, creating.kind);
    setBusy(false);
    if (ok) setCreating(null);
  };

  const submitRename = async () => {
    if (!renaming || busy) return;
    const next = renaming.value.trim().replace(/^\/+|\/+$/g, "");
    if (!next) return;
    const parts = renaming.path.split("/");
    const parent = parts.slice(0, -1).join("/");
    const newRel = parent ? `${parent}/${next}` : next;
    if (newRel === renaming.path) {
      setRenaming(null);
      return;
    }
    setBusy(true);
    const ok = await onRenamePath(renaming.path, newRel);
    setBusy(false);
    if (ok) setRenaming(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    const ok = await onDeletePath(deleteTarget.path);
    setBusy(false);
    if (ok) setDeleteTarget(null);
  };

  const inlineCreateRow = (depth: number) => {
    if (!creating) return null;
    return (
      <div className="flex items-center gap-1 py-0.5 pr-1" style={{ paddingLeft: `${depth * 12 + 20}px` }}>
        {creating.kind === "folder" ? (
          <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
        ) : (
          <FileCode className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
        )}
        <input
          autoFocus
          value={creating.value}
          onChange={(e) => setCreating({ ...creating, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); submitCreate(); }
            if (e.key === "Escape") { e.preventDefault(); setCreating(null); }
          }}
          placeholder={creating.kind === "folder" ? "folder-name" : "file-name.ts"}
          className="flex-1 min-w-0 text-[11px] font-mono px-1.5 py-0.5 rounded border focus:outline-none"
          style={inputStyle}
        />
        <button onClick={submitCreate} disabled={busy} className={iconBtn} title="Create" style={{ color: "var(--success)" }}>
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
        </button>
        <button onClick={() => setCreating(null)} className={iconBtn} title="Cancel" style={{ color: "var(--danger)" }}>
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  };

  const renderTree = (nodes: TreeNode[], depth = 0) =>
    nodes.map((node) => {
      const open = fileQuery.trim() ? true : Boolean(expandedDirs[node.path]);
      const isRenaming = renaming?.path === node.path;
      const rowPad = node.isDir ? depth * 12 + 6 : depth * 12 + 20;

      if (isRenaming) {
        return (
          <div key={node.path} className="flex items-center gap-1 py-0.5 pr-1" style={{ paddingLeft: rowPad }}>
            {node.isDir ? <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} /> : <FileCode className="w-3.5 h-3.5 shrink-0 opacity-70" />}
            <input
              autoFocus
              value={renaming.value}
              onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); submitRename(); }
                if (e.key === "Escape") { e.preventDefault(); setRenaming(null); }
              }}
              className="flex-1 min-w-0 text-[11px] font-mono px-1.5 py-0.5 rounded border focus:outline-none"
              style={inputStyle}
            />
            <button onClick={submitRename} disabled={busy} className={iconBtn} title="Rename" style={{ color: "var(--success)" }}>
              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
            </button>
            <button onClick={() => setRenaming(null)} className={iconBtn} title="Cancel" style={{ color: "var(--danger)" }}>
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      }

      if (node.isDir) {
        return (
          <div key={node.path}>
            <div
              className="group flex items-center gap-1 rounded hover:bg-[var(--hover)] pr-1"
              style={{ paddingLeft: `${rowPad}px` }}
            >
              <button
                onClick={() => setExpandedDirs((d) => ({ ...d, [node.path]: !d[node.path] }))}
                className="flex-1 min-w-0 text-left text-[12px] py-1 flex items-center gap-1.5 truncate"
                title={node.path}
              >
                {open ? <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />}
                {open
                  ? <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
                  : <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />}
                <span className="truncate">{node.name}</span>
              </button>
              <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
                <button onClick={() => startCreate(node.path, "file")} className={iconBtn} title="New File Here" style={{ color: "var(--text)" }}>
                  <FilePlus2 className="w-3 h-3" />
                </button>
                <button onClick={() => startCreate(node.path, "folder")} className={iconBtn} title="New Folder Here" style={{ color: "var(--text)" }}>
                  <FolderPlus className="w-3 h-3" />
                </button>
                <button onClick={() => { setCreating(null); setRenaming({ path: node.path, isDir: true, value: node.name }); }} className={iconBtn} title="Rename" style={{ color: "var(--text)" }}>
                  <Pencil className="w-3 h-3" />
                </button>
                <button onClick={() => setDeleteTarget(node)} className={iconBtn} title="Delete" style={{ color: "var(--danger)" }}>
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
            {open && (
              <>
                {creating?.parent === node.path && inlineCreateRow(depth + 1)}
                {renderTree(node.children, depth + 1)}
              </>
            )}
          </div>
        );
      }

      const isSel = viewingFile && activeTabPath === node.path;
      return (
        <div
          key={node.path}
          className="group flex items-center gap-1 rounded pr-1 transition-colors"
          style={{
            paddingLeft: `${rowPad}px`,
            background: isSel ? "var(--active)" : undefined,
            color: isSel ? "var(--text-strong)" : undefined,
          }}
        >
          <button
            onClick={() => onOpenFile(node.path)}
            className="flex-1 min-w-0 text-left text-[12px] py-1 flex items-center gap-1.5 truncate hover:bg-[var(--hover)] rounded"
            title={node.path}
          >
            <FileCode className="w-3.5 h-3.5 shrink-0 opacity-70" />
            <span className="truncate">{node.name}</span>
          </button>
          <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
            <button onClick={() => { setCreating(null); setRenaming({ path: node.path, isDir: false, value: node.name }); }} className={iconBtn} title="Rename" style={{ color: "var(--text)" }}>
              <Pencil className="w-3 h-3" />
            </button>
            <button onClick={() => setDeleteTarget(node)} className={iconBtn} title="Delete" style={{ color: "var(--danger)" }}>
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    });

  return (
    <>
      <div className="px-3 py-2 border-b flex items-center justify-between gap-1 text-[11px] font-semibold uppercase tracking-wider shrink-0" style={{ borderColor: "var(--border)", color: "var(--text)" }}>
        <span>Explorer</span>
        <div className="flex items-center gap-1">
          <button onClick={() => startCreate("", "file")} title="New File" className={iconBtn} style={{ color: "var(--text)" }}>
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => startCreate("", "folder")} title="New Folder" className={iconBtn} style={{ color: "var(--text)" }}>
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => { setExpandedDirs({}); setCreating(null); }}
            title="Collapse Folders"
            className={iconBtn}
            style={{ color: "var(--text)" }}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button onClick={onRefresh} title="Refresh Workspace" className={iconBtn} style={{ color: "var(--text)" }}>
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {onCollapse && (
            <button onClick={onCollapse} title="Collapse Primary Side Bar (Ctrl+B)" className={iconBtn} style={{ color: "var(--text)" }}>
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {pendingPatches.length > 0 && (
        <div className="p-2 border-b space-y-1 shrink-0" style={{ borderColor: "var(--border)" }}>
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase" style={{ color: "var(--warning)" }}>
            <span>Pending Diffs ({pendingPatches.length})</span>
            <button onClick={onAcceptAllPending} className="normal-case hover:underline" style={{ color: "var(--success)" }}>
              Accept all
            </button>
          </div>
          <div className="max-h-32 overflow-y-auto space-y-1">
            {pendingPatches.map((p) => (
              <div
                key={p.patch_id}
                className="flex items-center gap-1 rounded border px-1.5 py-1"
                style={{
                  borderColor: activePatchId === p.patch_id ? "var(--accent)" : "var(--border)",
                  background: activePatchId === p.patch_id ? "var(--accent-soft)" : "var(--bg)",
                }}
              >
                <button
                  onClick={() => onSelectPatch(p)}
                  className="flex-1 min-w-0 text-left text-[11px] flex items-center gap-1.5"
                  title={p.relative_path}
                >
                  <GitCompare className="w-3 h-3 shrink-0" style={{ color: "var(--warning)" }} />
                  <span className="truncate font-mono">{p.relative_path}</span>
                  <span className="text-[9px] font-mono shrink-0" style={{ color: "var(--success)" }}>+{p.added ?? 0}</span>
                  <span className="text-[9px] font-mono shrink-0" style={{ color: "var(--danger)" }}>-{p.removed ?? 0}</span>
                </button>
                <button onClick={() => onAcceptPatch(p)} title="Accept Patch" className="p-0.5 rounded hover:opacity-80" style={{ color: "var(--success)" }}>
                  <Check className="w-3 h-3" />
                </button>
                <button onClick={() => onRejectPatch(p)} title="Reject Patch" className="p-0.5 rounded hover:opacity-80" style={{ color: "var(--danger)" }}>
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="p-2 border-b shrink-0" style={{ borderColor: "var(--border)" }}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1.5" style={{ color: "var(--muted)" }} />
          <input
            value={fileQuery}
            onChange={(e) => setFileQuery(e.target.value)}
            placeholder="Search files..."
            className="w-full pl-7 pr-2 py-1 text-[11px] rounded border focus:outline-none"
            style={{ background: "var(--input)", borderColor: "var(--border)", color: "var(--text)" }}
          />
        </div>
        {stack.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {stack.slice(0, 4).map((s) => (
              <span
                key={s}
                className="text-[9px] px-1.5 py-0.5 rounded border"
                style={{ borderColor: "var(--border)", color: "var(--muted)", background: "var(--bg)" }}
              >
                {s}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-1">
        {creating?.parent === "" && inlineCreateRow(0)}
        {tree.length === 0 && !creating && (
          <div className="text-[11px] px-2 py-3" style={{ color: "var(--muted)" }}>
            {fileQuery ? "No files match your search." : "This folder is empty. Use the + buttons to create a file."}
          </div>
        )}
        {renderTree(tree)}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-[90] bg-black/55 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setDeleteTarget(null); }}>
          <div
            className="w-full max-w-sm rounded-xl border p-4 space-y-3 shadow-2xl cp-fade-in"
            style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", color: "var(--text)" }}
          >
            <div className="flex items-center gap-2 font-semibold text-sm" style={{ color: "var(--danger)" }}>
              <AlertTriangle className="w-4 h-4" /> Delete {deleteTarget.isDir ? "folder" : "file"}?
            </div>
            <div className="text-xs space-y-1" style={{ color: "var(--muted)" }}>
              <div className="font-mono break-all" style={{ color: "var(--text-strong)" }}>{deleteTarget.path}</div>
              {deleteTarget.isDir && <div>This deletes the folder and everything inside it. This cannot be undone from Explorer.</div>}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={busy}
                className="px-3 py-1.5 rounded-lg border text-xs"
                style={{ borderColor: "var(--border)", color: "var(--text)" }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={busy}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                style={{ background: "var(--danger)" }}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
