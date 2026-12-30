export interface PlanStep {
  tool: "create_file" | "modify_file" | "delete_path" | "create_folder" | "rename_path" | "git_command" | "run_command";
  path: string;
  new_path?: string;
  command?: string;
  instructions: string;
}

export interface ImplementationPlan {
  summary: string;
  steps: PlanStep[];
  test_strategy: string;
  /** Legacy field kept so older saved tasks still render. */
  targets?: { relative_path: string; operation: string; instructions: string }[];
}

export interface AgentAction {
  action_id: string;
  kind: "delete_path" | "create_folder" | "rename_path" | "git_command" | "run_command";
  path: string;
  new_path?: string;
  command?: string;
  reason: string;
  status: "pending" | "running" | "done" | "failed" | "rejected";
  output?: string;
  risk?: { level: string; reason: string };
}

export interface StagedPatch {
  patch_id: string;
  task_id?: string;
  relative_path: string;
  operation: "create" | "modify" | "delete";
  status?: "pending" | "applied" | "rejected" | "reverted";
  original_sha256: string | null;
  proposed_sha256?: string | null;
  original_content: string;
  proposed_content: string;
  unified_diff: string;
  added?: number;
  removed?: number;
  rationale: string;
  syntax_ok: boolean;
  test_message: string;
  edit_mode?: "hunk" | "full" | string;
  blobs_pruned?: boolean;
}

export interface PostTaskInsights {
  explain_why: string;
  what_changed: string[];
  next_suggestions: string[];
}

export interface ReviewReport {
  verdict: "approve" | "warn" | "block" | string;
  summary: string;
  issues: { severity: string; file: string; message: string }[];
}

export interface SecurityReport {
  risk_level: "low" | "medium" | "high" | "critical" | string;
  summary: string;
  findings: { severity: string; file: string; issue: string; remediation: string }[];
}

export interface ContextFile {
  path: string;
  read: boolean;
  truncated: boolean;
  chars: number;
  total_chars: number;
}

export interface TokenEstimate {
  prompt: number;
  context: number;
  extra: number;
  input: number;
  output: number;
  total: number;
  num_ctx: number;
  usage_pct: number;
  model: string;
  method: string;
}

export interface ThinkingInfo {
  mode: "think" | "direct" | string;
  auto: boolean;
  summary: string;
  steps: string[];
}

export interface AgentLoopEntry {
  iteration: number;
  max: number;
  complete: boolean;
  check?: string | null;
  check_passed?: boolean | null;
  review?: string | null;
  patches: number;
  actions_run: number;
}

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

export interface SearchResponse {
  query: string;
  matches: SearchMatch[];
  files_scanned: number;
  truncated: boolean;
}

export interface ChatTurn {
  id: string;
  prompt: string;
  activeFile?: string;
  steps: string[];
  answer?: string | null;
  plan: ImplementationPlan | null;
  patches: StagedPatch[];
  actions?: AgentAction[];
  context?: ContextFile[];
  thinking?: ThinkingInfo | null;
  tokens?: TokenEstimate | null;
  loops?: AgentLoopEntry[];
  check?: CheckResult | null;
  review: ReviewReport | null;
  security: SecurityReport | null;
  insights: PostTaskInsights | null;
  status: "running" | "done" | "error";
  hint?: string;
  mode?: string;
  autonomy?: string;
  reasoning?: string;
}

export interface TaskHistory {
  id: string;
  workspace: string;
  prompt: string;
  mode: string;
  model: string;
  status: string;
  plan: ImplementationPlan | null;
  patches: StagedPatch[];
  actions?: AgentAction[];
  review: ReviewReport | null;
  security: SecurityReport | null;
  logs: string[];
  answer?: string | null;
  insights?: PostTaskInsights | null;
  thread_id?: string | null;
  created_at: string;
}

export interface CheckResult {
  check: string;
  passed: boolean;
  exit_code: number;
  output: string;
}

export interface GitChange {
  code: string;
  path: string;
}

export interface GitStatusFull {
  is_repo: boolean;
  branch: string | null;
  branches: string[];
  remotes: string[];
  staged: GitChange[];
  unstaged: GitChange[];
  untracked: GitChange[];
}

export interface GitCommit {
  hash: string;
  short_hash: string;
  message: string;
  author: string;
  date: string;
  refs: string;
}

export interface GitCommitDiff {
  commit: string;
  short_hash: string;
  message: string;
  author: string;
  date: string;
  files: { status: string; path: string }[];
  patch: string;
}

export interface GitFileDiff {
  relative_path: string;
  original: string;
  modified: string;
  diff: string;
}

export interface SettingsState {
  ai_provider: string;
  ollama_model: string;
  ollama_host: string;
  ollama_num_ctx: number;
  cloud_base_url: string;
  cloud_api_key: string;
  cloud_model: string;
}

export interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

export interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
  sha256: string | null;
}

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  tools: string[];
  body: string;
  source: string;
}

export interface SkillsResponse {
  skills: SkillInfo[];
  repo_rules: string;
  repo_rules_path: string | null;
  repo_rules_preview: string;
}

export type ThemeId = "vscode-dark" | "oled" | "paper" | "graphite" | "tokyo" | "forest";
export type AgentAutonomy = "propose" | "agent" | "autopilot";
export type ReasoningMode = "auto" | "think" | "direct";
