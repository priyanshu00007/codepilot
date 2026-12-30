---
name: testing-debugging
description: Verify edits with syntax checks and real project checks, then repair from actual errors.
triggers: test, pytest, tsc, ruff, debug, error, failing, bug, typecheck
tools: run_command
---
# Testing & Debugging Skill

- Prefer real project checks instead of guessing: `pytest -q` for Python, `npx tsc --noEmit` for TypeScript, `ruff check .` for lint, `npm test` for JS tests.
- Use `run_command` only for checks/installs/builds the user needs. Installs and destructive commands require approval.
- Read the actual traceback/error output, identify the failing file and line, and fix the root cause with the smallest edit.
- Never hide errors by deleting tests, adding bare `except: pass`, or weakening type checks. Re-run the check after fixing.
- If a check tool is not installed, say so instead of claiming tests passed.
