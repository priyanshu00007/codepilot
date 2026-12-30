---
name: file-management
description: Create folders, rename paths, and delete files safely through dedicated tools.
triggers: folder, directory, rename, move, delete, remove, scaffold, structure
tools: create_folder, create_file, rename_path, delete_path
---
# File Management Skill

- Use `create_folder` for new directories and `create_file` for new files. Do not use shell commands such as mkdir/touch for agent operations.
- Use `rename_path` with both `path` (source) and `new_path` (destination). Never overwrite an existing destination.
- Use `delete_path` only when the user explicitly asked to remove that file/folder. Deletions always require human approval.
- Keep all paths relative to the workspace root. Never touch `.git`, `.venv`, `node_modules`, `.env`, keys, or database files.
