from typing import Literal
from pydantic import BaseModel, Field


class PlanStep(BaseModel):
    tool: Literal[
        "create_file", "modify_file", "delete_path", "create_folder",
        "rename_path", "git_command", "run_command",
    ] = Field(description="The agent tool to use for this step")
    path: str = Field(default="", description="Relative file or folder path (source path for rename/delete)")
    new_path: str = Field(default="", description="Destination relative path, only for rename_path")
    command: str = Field(default="", description="Full command for git_command or run_command")
    instructions: str = Field(default="", description="Focused instructions for file edits, or why the action is needed")


class ImplementationPlan(BaseModel):
    summary: str = Field(description="One-sentence summary of the intended change")
    steps: list[PlanStep] = Field(description="Max 5 focused steps. Never list the same file twice.")
    test_strategy: str = Field(description="How to verify the change (pytest, tsc, ruff, manual check)")


class FilePatchOutput(BaseModel):
    proposed_content: str = Field(description="Complete updated file content (valid syntax, no markdown fences)")
    rationale: str


class ReviewIssue(BaseModel):
    severity: Literal["low", "medium", "high"]
    file: str
    message: str


class ReviewReport(BaseModel):
    verdict: Literal["approve", "warn", "block"]
    summary: str
    issues: list[ReviewIssue] = Field(default_factory=list)


class SecurityFinding(BaseModel):
    severity: Literal["low", "medium", "high", "critical"]
    file: str
    issue: str
    remediation: str


class SecurityReport(BaseModel):
    risk_level: Literal["low", "medium", "high", "critical"]
    summary: str
    findings: list[SecurityFinding] = Field(default_factory=list)
