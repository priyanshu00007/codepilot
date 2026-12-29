"use client";

import React, { useState } from "react";
import { X, Download, CheckCircle2, XCircle } from "lucide-react";
import { SettingsState } from "../lib/types";

interface Props {
  open: boolean;
  dark: boolean;
  apiBase: string;
  ollamaOnline: boolean;
  settings: SettingsState;
  installedModels: string[];
  onClose: () => void;
  onSaved: (updated: SettingsState) => void;
  onModelsChanged: () => void;
  notify: (msg: string) => void;
}

export default function SettingsModal({
  open, dark, apiBase, ollamaOnline, settings, installedModels,
  onClose, onSaved, onModelsChanged, notify,
}: Props) {
  const [form, setForm] = useState<SettingsState>(settings);
  const [pullName, setPullName] = useState("qwen3:1.7b");
  const [pullStatus, setPullStatus] = useState("");
  const [pulling, setPulling] = useState(false);

  React.useEffect(() => {
    setForm(settings);
  }, [settings, open]);

  if (!open) return null;

  const card = dark ? "bg-zinc-950 border-zinc-800 text-zinc-100" : "bg-white border-zinc-200 text-zinc-900";
  const inp = dark ? "bg-black border-zinc-800 text-zinc-100 focus:border-white" : "bg-zinc-50 border-zinc-300 text-zinc-900 focus:border-black";
  const muted = dark ? "text-zinc-400" : "text-zinc-500";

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

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className={`w-full max-w-xl rounded-xl border p-5 space-y-5 shadow-2xl ${card}`}>
        <div className="flex items-center justify-between border-b border-zinc-800/40 pb-3">
          <div>
            <h2 className="text-base font-bold">CodePilot Settings</h2>
            <p className={`text-xs flex items-center gap-1.5 mt-0.5 ${muted}`}>
              {ollamaOnline ? (
                <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Ollama online</>
              ) : (
                <><XCircle className="w-3.5 h-3.5 text-red-500" /> Ollama offline</>
              )}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:opacity-70"><X className="w-4 h-4" /></button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className={muted}>AI Provider</span>
              <select
                value={form.ai_provider}
                onChange={(e) => setForm({ ...form, ai_provider: e.target.value })}
                className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
              >
                <option value="ollama">Local Ollama (4 GB VRAM)</option>
                <option value="cloud">Cloud OpenAI-Compatible</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className={muted}>Ollama Context (num_ctx)</span>
              <select
                value={form.ollama_num_ctx}
                onChange={(e) => setForm({ ...form, ollama_num_ctx: Number(e.target.value) })}
                className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
              >
                <option value={2048}>2048 (Fastest)</option>
                <option value={4096}>4096 (Recommended)</option>
                <option value={8192}>8192 (Needs 8+ GB VRAM)</option>
              </select>
            </label>
          </div>

          {form.ai_provider === "ollama" ? (
            <label className="block space-y-1">
              <span className={muted}>Active Local Model</span>
              <select
                value={form.ollama_model}
                onChange={(e) => setForm({ ...form, ollama_model: e.target.value })}
                className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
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
                className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={form.cloud_api_key}
                  onChange={(e) => setForm({ ...form, cloud_api_key: e.target.value })}
                  type="password"
                  placeholder="API Key"
                  className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
                />
                <input
                  value={form.cloud_model}
                  onChange={(e) => setForm({ ...form, cloud_model: e.target.value })}
                  placeholder="Model (e.g. gemini-2.5-flash)"
                  className={`w-full px-2.5 py-2 rounded-lg border ${inp}`}
                />
              </div>
            </div>
          )}

          {/* Local Model Downloader */}
          <div className={`p-3 rounded-lg border space-y-2 ${dark ? "bg-black border-zinc-800" : "bg-zinc-50 border-zinc-200"}`}>
            <div className="font-semibold">Download Local Ollama Model</div>
            <p className={`text-[11px] ${muted}`}>
              Apache 2.0 small coding picks for 4 GB VRAM: <code>qwen3:1.7b</code>, <code>qwen2.5-coder:1.5b</code>
            </p>
            <div className="flex gap-2">
              <input
                value={pullName}
                onChange={(e) => setPullName(e.target.value)}
                placeholder="qwen3:1.7b"
                className={`flex-1 px-2.5 py-1.5 rounded-lg border ${inp}`}
              />
              <button
                onClick={handlePull}
                disabled={pulling}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold ${dark ? "bg-white text-black" : "bg-black text-white"} disabled:opacity-50`}
              >
                <Download className="w-3.5 h-3.5" /> {pulling ? "Pulling..." : "Pull"}
              </button>
            </div>
            {pullStatus && <div className="font-mono text-[11px]">{pullStatus}</div>}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800/40">
          <button onClick={onClose} className={`px-4 py-2 rounded-lg border text-xs ${inp}`}>Cancel</button>
          <button
            onClick={handleSave}
            className={`px-4 py-2 rounded-lg text-xs font-semibold ${dark ? "bg-white text-black" : "bg-black text-white"}`}
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}