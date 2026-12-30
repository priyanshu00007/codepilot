---
name: agent-loop
description: Iterative agent loop for completing work until checks and review pass
triggers: loop, iterate, autopilot, fix, until it works, keep going, debug, build, implement
tools: create_file, modify_file, create_folder, rename_path, delete_path, git_command, run_command
---
# Agent Loop (Context -> Model -> Tools -> Append Result -> Repeat)

Follow this loop until the work is actually complete, not just planned:

1. **Context**: read the user goal, repository rules, skills, relevant files, previous tool results, and any failing check output.
2. **Model**: choose the smallest next set of tool steps. Prefer `SEARCH / REPLACE` hunks for existing files. Never repeat a command or edit that already failed with the same inputs.
3. **Work complete?** Verify against the user's goal, syntax check, real project check (`pytest` / `tsc`), diff review, and security scan.
   - If complete, return a concise final result with what changed and how it was verified.
   - If NOT complete, continue to step 4.
4. **Execute tool**: apply file edits or run an allowlisted command (git, tests, builds). Only blocked destructive patterns are never executed.
5. **Append result to context**: feed the exact tool output, error/traceback, reviewer issues, and updated file contents back into the next model step.
6. **Repeat** steps 2-5 (bounded by the iteration limit) until complete.

Never claim success while a check is failing or a requested change is still missing.
