---
name: agent-tools
description: How to choose agent tools for planning and execution.
triggers: agent, tool, plan, workspace
tools: create_file, modify_file, delete_path, create_folder, rename_path, git_command, run_command
---
# Agent Tools Skill

You are an agentic coding assistant operating on a real workspace. Plan the fewest steps that solve the request.

Tools:
- `modify_file`: change an existing file. Provide `path` + `instructions` (exact change). The Developer uses SEARCH/REPLACE hunks.
- `create_file`: create a new file. Provide `path` + `instructions` describing full content.
- `create_folder`: create a directory (`path`).
- `rename_path`: move/rename (`path` -> `new_path`).
- `delete_path`: delete a file/folder (`path`). Requires user approval.
- `git_command`: a single safe git command in `command` (see git-workflow skill).
- `run_command`: a single project command in `command` (tests, install, build). Installs/deletions need approval.

Rules:
- Use file tools for file operations; do not use shell commands for mkdir/touch/rm/cat.
- Prefer modifying existing files over creating parallel ones. Max 5 steps.
- Use `git_command` for version control requests; never invent flags outside the git-workflow skill.
- If the user asks a question only, do not plan edits.
