from typing import Literal, Optional
from pydantic import BaseModel, Field

class PlanTarget(BaseModel):
    relative_path: str = Field(description="Relative file path inside the workspace")
    operation: Literal["create", "modify"]
    instructions: str = Field(description="Exact focused change to implement")

class ImplementationPlan(BaseModel):
    summary: str
    targets: list[PlanTarget] = Field(description="Max 3 focused files to create or modify")
    test_strategy: str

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