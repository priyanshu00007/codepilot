const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
const TOKENS = /[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g;

/** Dependency-free approximation matching backend/tokens.py closely enough for UI budgets. */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  const cjk = (text.match(CJK) || []).length;
  const rest = text.replace(CJK, "");
  const tokens = rest.match(TOKENS) || [];
  const tokenChars = tokens.reduce((n, t) => n + t.length, 0);
  const avg = (rest.length / 3.6 + (tokenChars / 3.2 + tokens.length * 0.35) + rest.split(/\s+/).length * 1.4) / 3;
  return Math.max(1, Math.round(avg + cjk));
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}
