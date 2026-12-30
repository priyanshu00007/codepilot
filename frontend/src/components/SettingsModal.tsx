"use client";

import React, { useState } from "react";
import { X, Download, CheckCircle2, XCircle, Scale } from "lucide-react";
import { SettingsState } from "../lib/types";

interface Props {
  open: boolean;
  dark?: boolean;
  apiBase: string;
  ollamaOnline: boolean;
  tokenConfigured?: boolean;
  settings: SettingsState;
  installedModels: string[];
  onClose: () => void;
  onSaved: (updated: SettingsState) => void;
  onModelsChanged: () => void;
  notify: (msg: string) => void;
}

const APACHE_PRESETS = [
  { model: "qwen2.5-coder:1.5b", note: "Fast, Apache 2.0, fits 4 GB VRAM" },
  { model: "qwen3:1.7b", note: "Apache 2.0, stronger reasoning, fits 4 GB VRAM" },
];

const fieldStyle: React.CSSProperties = {
  background: "var(--input)", borderColor: "var(--border)", color: "var(--text)",
};

export default function SettingsModal({
  open, apiBase, ollamaOnline, tokenConfigured = true, settings, installedModels,
  onClose, onSaved, onModelsChanged, notify,
}: Props) {
  const [form, setForm] = useState<SettingsState>(settings);
  const [pullName, setPullName] = useState("qwen2.5-coder:1.5b");
  const [pullStatus, setPullStatus] = useState("");
  const [pulling, setPulling] = useState(false);

  React.useEffect(() => {
    setForm(settings);
  }, [settings, open]);

  if (!open) return null;

  const handleSave = async () => {
    const res = await fetch(`${apiBase}/api/v1/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ai_provider: form.ai_provider,
        ollama_model: form.ollama_model,
        ollama_num_ctx: Number(form.ollama_num_ctx),
        cloud_base_url: form.cloud_base_url,
        cloud_api_key: form.cloud_api_key,
        cloud_model: form.cloud_model,
      }),
    });
    if (res.ok) {
      const updated = await res.json();
      onSaved(updated);
      notify("Settings saved!");
      onClose();
    } else {
      notify("Failed to save settings");
    }
  };

  const handlePull = () => {
    if (!pullName.trim() || pulling) return;
    setPulling(true);
    setPullStatus(`Connecting to Ollama to download ${pullName}...`);
    const es = new EventSource(`${apiBase}/api/v1/ollama/pull?model=${encodeURIComponent(pullName.trim())}`);
    es.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.error) {
        setPullStatus(`Error: ${d.error}`);
        setPulling(false);
        es.close();
      } else {
        setPullStatus(`${d.status} (${d.percent ?? 0}%)`);
        if (d.done) {
          setPulling(false);
          es.close();
          notify(`Downloaded ${pullName}!`);
          onModelsChanged();
        }
      }
    };
    es.onerror = () => {
      setPulling(false);
      setPullStatus("Download stream closed.");
      es.close();
    };
  };

  const isCommercialUnfriendly = form.ollama_model.startsWith("qwen2.5:3b") || form.ollama_model.startsWith("qwen2.5:7b");

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border p-5 space-y-5 shadow-2xl cp-fade-in"
        style={{ background: "var(--bg-elevated)", borderColor: "var(--border-strong)", color: "var(--text)" }}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--border)" }}>
          <div>
            <h2 className="text-base font-bold" style={{ color: "var(--text-strong)" }}>CodePilot Settings</h2>
            <p className="text-xs flex items-center gap-1.5 mt-0.5" style={{ color: "var(--muted)" }}>
              {ollamaOnline ? (
                <><CheckCircle2 className="w-3.5 h-3.5" style={{ color: "var(--success)" }} /> Ollama online</>
              ) : (
                <><XCircle className="w-3.5 h-3.5" style={{ color: "var(--danger)" }} /> Ollama offline</>
              )}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:opacity-70"><X className="w-4 h-4" /></button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span style={{ color: "var(--muted)" }}>AI Provider</span>
              <select
                value={form.ai_provider}
                onChange={(e) => setForm({ ...form, ai_provider: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border"
                style={fieldStyle}
              >
                <option value="ollama">Local Ollama (4 GB VRAM)</option>
                <option value="cloud">Cloud OpenAI-Compatible</option>
              </select>
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--muted)" }}>Ollama Context (num_ctx)</span>
              <select
                value={form.ollama_num_ctx}
                onChange={(e) => setForm({ ...form, ollama_num_ctx: Number(e.target.value) })}
                className="w-full px-2.5 py-2 rounded-lg border"
                style={fieldStyle}
              >
                <option value={2048}>2048 (Fastest)</option>
                <option value={4096}>4096 (Recommended)</option>
                <option value={8192}>8192 (Needs 8+ GB VRAM)</option>
              </select>
            </label>
          </div>

          {form.ai_provider === "ollama" ? (
            <label className="block space-y-1">
              <span style={{ color: "var(--muted)" }}>Active Local Model</span>
              <select
                value={form.ollama_model}
                onChange={(e) => setForm({ ...form, ollama_model: e.target.value })}
                className="w-full px-2.5 py-2 rounded-lg border"
                style={fieldStyle}
              >
                {[form.ollama_model, ...installedModels.filter((m) => m !== form.ollama_model)].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
          ) : (
            <div className="space-y-2">
              <input
                value={form.cloud_base_url}
                onChange={(e) => setForm({ ...form, cloud_base_url: e.target.value })}
                placeholder="OpenAI-compatible Base URL"
                className="w-full px-2.5 py-2 rounded-lg border"
                style={fieldStyle}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={form.cloud_api_key}
                  onChange={(e) => setForm({ ...form, cloud_api_key: e.target.value })}
                  type="password"
                  placeholder="API Key"
                  className="w-full px-2.5 py-2 rounded-lg border"
                  style={fieldStyle}
                />
                <input
                  value={form.cloud_model}
                  onChange={(e) => setForm({ ...form, cloud_model: e.target.value })}
                  placeholder="Model (e.g. gemini-2.5-flash)"
                  className="w-full px-2.5 py-2 rounded-lg border"
                  style={fieldStyle}
                />
              </div>
            </div>
          )}

          {/* License notice */}
          <div
            className="p-3 rounded-lg border flex gap-2.5 text-[11px]"
            style={{ background: "var(--accent-soft)", borderColor: "var(--border)", color: "var(--text)" }}
          >
            <Scale className="w-4 h-4 shrink-0 mt-0.5" style={{ color: "var(--accent)" }} />
            <div className="space-y-1">
              <div className="font-semibold" style={{ color: "var(--text-strong)" }}>Model license check</div>
              <p style={{ color: "var(--muted)" }}>
                Apache 2.0 presets are recommended for commercial use. <code>qwen2.5:3b</code> is fine for personal development
                but is under the non-commercial Qwen Research License.
              </p>
              {isCommercialUnfriendly && (
                <p style={{ color: "var(--warning)" }}>
                  Current local model looks like a Qwen Research-licensed variant. Switch below before publishing or monetizing.
                </p>
              )}
            </div>
          </div>

          <div className="p-3 rounded-lg border space-y-1 text-[11px]" style={{ background: "var(--bg)", borderColor: "var(--border)" }}>
            <div className="font-semibold flex items-center gap-1.5" style={{ color: "var(--text-strong)" }}>
              <Scale className="w-3.5 h-3.5" style={{ color: tokenConfigured ? "var(--success)" : "var(--danger)" }} />
              Local API token: {tokenConfigured ? "active" : "missing"}
            </div>
            <p style={{ color: "var(--muted)" }}>
              The Next.js proxy attaches the token from <code>backend/.codepilot-token</code> (untracked) or
              <code> CODEPILOT_API_TOKEN</code>. Token estimates are shown per answer and in the status bar; they are
              heuristic (~4 chars/token), not exact provider billing.
            </p>
            <p style={{ color: "var(--muted)" }}>
              Autopilot executes non-blocked tools without approval prompts. Destructive patterns like
              <code> rm -rf /</code> or <code>git reset --hard</code> stay blocked.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {APACHE_PRESETS.map((p) => (
              <button
                key={p.model}
                onClick={() => { setPullName(p.model); setForm({ ...form, ollama_model: p.model }); }}
                className="text-left p-2.5 rounded-lg border transition"
                style={form.ollama_model === p.model ? { borderColor: "var(--accent)", background: "var(--accent-soft)" } : { borderColor: "var(--border)", background: "var(--bg)" }}
              >
                <div className="font-mono text-[11px]" style={{ color: "var(--text-strong)" }}>{p.model}</div>
                <div className="text-[10px] mt-0.5" style={{ color: "var(--muted)" }}>{p.note}</div>
              </button>
            ))}
          </div>

          {/* Local Model Downloader */}
          <div className="p-3 rounded-lg border space-y-2" style={{ background: "var(--bg)", borderColor: "var(--border)" }}>
            <div className="font-semibold" style={{ color: "var(--text-strong)" }}>Download Local Ollama Model</div>
            <p className="text-[11px]" style={{ color: "var(--muted)" }}>
              Apache 2.0 small coding picks for 4 GB VRAM: <code>qwen2.5-coder:1.5b</code>, <code>qwen3:1.7b</code>.
            </p>
            <div className="flex gap-2">
              <input
                value={pullName}
                onChange={(e) => setPullName(e.target.value)}
                placeholder="qwen2.5-coder:1.5b"
                className="flex-1 px-2.5 py-1.5 rounded-lg border font-mono"
                style={fieldStyle}
              />
              <button
                onClick={handlePull}
                disabled={pulling}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-white disabled:opacity-50"
                style={{ background: "var(--accent)" }}
              >
                <Download className="w-3.5 h-3.5" /> {pulling ? "Pulling..." : "Pull"}
              </button>
            </div>
            {pullStatus && <div className="font-mono text-[11px]" style={{ color: "var(--text)" }}>{pullStatus}</div>}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
          <button onClick={onClose} className="px-4 py-2 rounded-lg border text-xs" style={fieldStyle}>Cancel</button>
          <button
            onClick={handleSave}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white"
            style={{ background: "var(--accent)" }}
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
