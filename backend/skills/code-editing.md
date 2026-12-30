---
name: code-editing
description: Make minimal, syntactically valid edits using SEARCH/REPLACE hunks for existing files.
triggers: edit, modify, fix, refactor, update, implement, create, write
tools: modify_file, create_file
---
# Code Editing Skill

- Modify existing files with small, exact SEARCH/REPLACE blocks. Never rewrite a whole existing file unless explicitly asked to create it.
- Each SEARCH block must copy the existing lines exactly (including indentation) and match only one place. Keep hunks focused on the requested change.
- For a new file, output the complete file inside one fenced code block with the correct extension.
- Preserve the project's existing style, imports, naming, and error-handling patterns. Do not add unrelated refactors or dependencies.
- Validate Python/JSON syntax mentally before returning. Keep imports at the top and keep functions small.
- Paths are relative to the workspace root and never point outside it.
