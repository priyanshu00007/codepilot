export interface PlanTarget {
  relative_path: string;
  operation: "create" | "modify";
  instructions: string;
}

export interface ImplementationPlan {
  summary: string;
  targets: PlanTarget[];
  test_strategy: string;
}

export interface StagedPatch {
  patch_id: string;
  relative_path: string;
  operation: "create" | "modify";
  status?: "pending" | "applied" | "rejected";
  original_sha256: string | null;
  original_content: string;
  proposed_content: string;
  unified_diff: string;
  rationale: string;
  syntax_ok: boolean;
  test_message: string;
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

export interface TaskHistory {
  id: string;
  workspace: string;
  prompt: string;
  mode: string;
  model: string;
  status: string;
  plan: ImplementationPlan | null;
  patches: StagedPatch[];
  review: ReviewReport | null;
  security: SecurityReport | null;
  logs: string[];
  created_at: string;
}

export interface CheckResult {
  check: string;
  passed: boolean;
  exit_code: number;
  output: string;
}

export interface GitInfo {
  is_repo: boolean;
  branch: string | null;
  changes: { code: string; path: string }[];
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