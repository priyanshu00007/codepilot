---
name: git-workflow
description: Safe git command cookbook for the agent. Prefer read-only inspection; confirmation is required for writes.
triggers: git, commit, branch, push, pull, diff, log, status, stage, remote, repository
tools: git_command
---
# Git Workflow Skill

Always put the full command in `command`, starting with `git`.

Read-only commands (safe to suggest):
- `git status` — see changed files
- `git diff` — inspect unstaged changes
- `git diff --staged` — inspect staged changes
- `git log -n 5 --oneline` — recent commits
- `git branch` — list local branches
- `git show --stat HEAD` — summarize last commit
- `git remote -v` — inspect remotes

Commands that need explicit user approval:
- `git add <path>` or `git add -A` — stage changes
- `git commit -m "short message"` — commit staged changes
- `git checkout -b feature/name` — create and switch branch
- `git push` / `git pull` — sync with remote
- `git fetch` — update remote refs

Never use: `git reset --hard`, `git clean`, `git push --force`, `git checkout -- <file>`, `git rebase`, shell chaining (`&&`, `;`, `|`), or redirects. Never change remotes from the agent; tell the user to use Source Control. Never commit secrets or `.env` files.
