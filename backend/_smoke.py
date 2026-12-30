import asyncio
import tempfile
from pathlib import Path

import agents
from schemas import ImplementationPlan, ReviewReport, SecurityReport
from agents import PostTaskInsights
from tokens import estimate_tokens
from repo_engine import apply_safe_patch, revert_safe_patch, search_repo_content


async def fake_ask_llm(system_prompt, user_prompt, schema=None, max_tokens=500, local_only=True):
    if schema is ImplementationPlan:
        if "Original goal:" in user_prompt:
            return ImplementationPlan(summary="No further steps needed", steps=[], test_strategy="done")
        return ImplementationPlan(
            summary="Add greeting helper and folder",
            steps=[
                {"tool": "create_folder", "path": "helpers", "new_path": "", "command": "", "instructions": "Create helpers folder"},
                {"tool": "create_file", "path": "app.py", "new_path": "", "command": "", "instructions": "Add greeting()"},
                {"tool": "run_command", "path": "", "new_path": "", "command": "python -m py_compile app.py", "instructions": "Check syntax"},
            ],
            test_strategy="py_compile",
        )
    if schema is ReviewReport:
        return ReviewReport(verdict="approve", summary="Looks good", issues=[])
    if schema is SecurityReport:
        return SecurityReport(risk_level="low", summary="No issues", findings=[])
    if schema is PostTaskInsights:
        return PostTaskInsights(
            explain_why="Added greeting helper.",
            what_changed=["Created helpers folder", "Added greeting() in app.py"],
            next_suggestions=["Add tests"],
        )
    if "SEARCH/REPLACE" in system_prompt:
        return "<<<<<<< SEARCH\nprint('hi')\n=======\ndef greeting(name):\n    return f'Hello {name}'\n\nprint(greeting('world'))\n>>>>>>> REPLACE"
    if "COMPLETE updated file" in system_prompt:
        return "```python\ndef greeting(name):\n    return f'Hello {name}'\n\nprint(greeting('world'))\n```"
    return "Here is the answer: app.py prints a greeting."


async def collect(gen):
    return [e async for e in gen]


async def main():
    agents.ask_llm = fake_ask_llm
    with tempfile.TemporaryDirectory(prefix="cp_smoke_") as td:
        root = Path(td)
        (root / "app.py").write_text("print('hi')\n", encoding="utf-8")

        qa_direct = await collect(agents.run_codepilot_task("q1", str(root), "What does app.py print?", mode="ask", reasoning="direct"))
        assert any(e["type"] == "thinking" and e["thinking"]["mode"] == "direct" for e in qa_direct)
        done = qa_direct[-1]
        assert done["tokens"]["input"] > 0, done
        assert done["context"][0]["read"], done
        print("QA direct OK, tokens:", done["tokens"])

        qa_think = await collect(agents.run_codepilot_task("q2", str(root), "Why does app.py print that and how could it be improved?", mode="ask", reasoning="think"))
        assert any(e["type"] == "thinking" and e["thinking"]["mode"] == "think" for e in qa_think)
        assert qa_think[-1]["tokens"]["input"] >= done["tokens"]["input"]
        print("QA think OK, tokens:", qa_think[-1]["tokens"])

        edit = await collect(agents.run_codepilot_task("e1", str(root), "Add greeting() to app.py", mode="auto", autonomy="agent", reasoning="auto", auto_approve=True))
        done = edit[-1]
        assert not done.get("error"), done
        assert (root / "helpers").is_dir()
        assert "def greeting" in (root / "app.py").read_text(encoding="utf-8")
        assert any(e["type"] == "loop" for e in edit)
        assert done["tokens"]["input"] > 0
        patch = done["patches"][0]
        assert patch["status"] == "applied", patch
        print("Autopilot edit OK, loops:", done["loops"], "tokens:", done["tokens"])
        print("Actions:", [(a["kind"], a["status"]) for a in done["actions"]])

        # Revert check
        sr = search_repo_content(str(root), "greeting")
        assert sr["matches"], sr
        print("Search OK:", sr["matches"][:2])
        print("token estimate:", estimate_tokens("def greeting(name): return 'Hello ' + name"))

        rev = revert_safe_patch(str(root), "app.py", patch["operation"], patch["original_content"], patch["proposed_content"])
        assert (root / "app.py").read_text(encoding="utf-8") == "print('hi')\n"
        print("Revert OK:", rev)

        # Loop with failing check -> follow-up plan path
        calls = {"n": 0}
        orig_checks = agents.run_staged_checks

        def fake_checks(workspace_root, patches, timeout=60):
            calls["n"] += 1
            if calls["n"] == 1:
                return {"ran": True, "passed": False, "check": "pytest", "exit_code": 1,
                        "output": "FAILED test_app.py::test_greeting - AssertionError"}
            return {"ran": True, "passed": True, "check": "pytest", "exit_code": 0, "output": "1 passed"}

        agents.run_staged_checks = fake_checks
        loop_run = await collect(agents.run_codepilot_task("e2", str(root), "Add greeting()", mode="auto", autonomy="agent", reasoning="direct", auto_approve=True))
        agents.run_staged_checks = orig_checks
        done2 = loop_run[-1]
        assert not done2.get("error"), done2
        types = [e["type"] for e in loop_run]
        assert "check" in types and "loop" in types, types
        assert len(done2["loops"]) >= 1
        print("Failing-check loop path OK:", done2["loops"], "check events:", types.count("check"))


asyncio.run(main())
