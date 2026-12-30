import { ThemeId } from "./types";

export interface ThemeOption {
  id: ThemeId;
  label: string;
  dark: boolean;
  swatch: string[];
}

export const THEMES: ThemeOption[] = [
  { id: "vscode-dark", label: "VS Code Dark+", dark: true, swatch: ["#1e1e1e", "#252526", "#007acc"] },
  { id: "oled", label: "Pitch Black OLED", dark: true, swatch: ["#000000", "#0b0b0d", "#3b82f6"] },
  { id: "graphite", label: "Graphite Slate", dark: true, swatch: ["#1c1f24", "#252a31", "#8b9cf6"] },
  { id: "tokyo", label: "Tokyo Midnight", dark: true, swatch: ["#1a1b26", "#24283b", "#7aa2f7"] },
  { id: "forest", label: "Forest Terminal", dark: true, swatch: ["#0d1512", "#13201a", "#4ade80"] },
  { id: "paper", label: "Crisp Paper Light", dark: false, swatch: ["#fbfaf8", "#f1efe9", "#2563eb"] },
];

export const DEFAULT_THEME: ThemeId = "vscode-dark";

export function themeOption(id: ThemeId): ThemeOption {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export const MONACO_THEME_DEFS: Record<string, {
  base: "vs" | "vs-dark";
  inherit: boolean;
  rules: { token: string; foreground?: string; fontStyle?: string }[];
  colors: Record<string, string>;
}> = {
  "vscode-dark": {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#1e1e1e",
      "editor.foreground": "#d4d4d4",
      "editorLineNumber.foreground": "#6e7681",
      "editorCursor.foreground": "#aeafad",
      "editor.selectionBackground": "#264f78",
      "editor.lineHighlightBackground": "#2a2d2e",
      "editorGutter.background": "#1e1e1e",
    },
  },
  "oled": {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#000000",
      "editor.foreground": "#e5e7eb",
      "editorLineNumber.foreground": "#3f3f46",
      "editorCursor.foreground": "#60a5fa",
      "editor.selectionBackground": "#1d4ed866",
      "editor.lineHighlightBackground": "#0b0b0d",
      "editorGutter.background": "#000000",
    },
  },
  "graphite": {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#1c1f24",
      "editor.foreground": "#e2e6ee",
      "editorLineNumber.foreground": "#5c6675",
      "editorCursor.foreground": "#a5b4fc",
      "editor.selectionBackground": "#3b4a6b99",
      "editor.lineHighlightBackground": "#232832",
      "editorGutter.background": "#1c1f24",
    },
  },
  "tokyo": {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#1a1b26",
      "editor.foreground": "#c0caf5",
      "editorLineNumber.foreground": "#3b4261",
      "editorCursor.foreground": "#c0caf5",
      "editor.selectionBackground": "#33467c",
      "editor.lineHighlightBackground": "#1f2335",
      "editorGutter.background": "#1a1b26",
    },
  },
  "forest": {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#0d1512",
      "editor.foreground": "#d1fae5",
      "editorLineNumber.foreground": "#3f5f52",
      "editorCursor.foreground": "#4ade80",
      "editor.selectionBackground": "#16653499",
      "editor.lineHighlightBackground": "#13201a",
      "editorGutter.background": "#0d1512",
    },
  },
  "paper": {
    base: "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#fbfaf8",
      "editor.foreground": "#1f2937",
      "editorLineNumber.foreground": "#9ca3af",
      "editorCursor.foreground": "#2563eb",
      "editor.selectionBackground": "#bfdbfe",
      "editor.lineHighlightBackground": "#f1efe9",
      "editorGutter.background": "#fbfaf8",
    },
  },
};
