"""The run in the gateway's own terminal tab (#793, after #754), and observer mode (#792).

Two cards:
- SandboxTerminalRun: the gateway's terminal tab, with its run in one line under the title and the way back to it.
- SandboxWatch: another operator watches a browser shell, read only, when the person typing allows it.

A run's own Workspace row was RunWorkspace's and RunWorkspaceStates', whose words are WorkRunLive's now (#1360), and their
cards went with it. Nothing here starts a container from the browser: the gateway stays attach-only (#754)."""
from pulse import *
from gen_gateway import CSS as GW_CSS
from gen_gateway_workbench import CSS as WORKBENCH_CSS, run_reference


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


# ---------------------------------------------------------------- SandboxTerminalRun: the gateway tab, with its run
RUN_CSS = """
.gwr-watchers { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 10px var(--space-5); border-top: 1px solid var(--line); background: var(--running-tint); font-size: 13px; line-height: 20px; color: var(--ink-muted); }
.gwr-watchers b { color: var(--ink); font-weight: 650; }
.gwr-watchers .ic { flex: none; color: var(--running-ink); }
.gwr-ro { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; font-size: 13px; color: var(--ink-muted); }
.gwr-ro b { color: var(--ink); font-weight: 650; }
.gwr-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-top: var(--space-2); font-size: 14px; line-height: 22px; color: var(--ink-muted); }
.gw-head .btn .ic { margin-right: 2px; }
"""


def terminal_run_page():
    return run_reference()


def watch_page():
    return run_reference(watch=True)


# ---------------------------------------------------------------- READMEs
README = {
"SandboxTerminalRun": """
The gateway's terminal tab when it knows its run: the run in one line under the title, and the way back to it.

**How a person uses it.**
- **The title** names the sandbox and its host; the line under it says the run's outcome, project, target, flow and when it ended.
- **The terminal** uses the shared workbench: tabs and splits preserve the same attachment, driver idle logout, Disconnect, nothing recorded and only new output.
- **Back to gh-9575** in the header replaces the generic return, and the line under the terminal says where a finding goes: the run's page, where the next run sees it.
- **Let operators watch** (observer mode, #792), off by default. On, other operators can watch from the run page or Sandboxes. A line under the toolbar names each watcher with **Remove**, and says they see what is typed. Turning it off ends every watch at once.
- On a phone, no terminal opens. The console provides the native command; a generic arrival exposes no private run context.

**Panels.** `p-gateway-run`, `p-gateway-terminal`.

**The server provides.** The console adds the run's id, outcome, project, target, flow and end time to the one-use grant it already makes, and the gateway shows them only after authorization. They are run record facts: no transcript, question or issue text crosses.

**Who sees what.** The operator who opened it, as on SandboxTerminal.

**Why it works this way.**
- **Know what you type into.** A prompt says only `gh-9575`; the run's target and outcome say whether this is the change about to be merged or a run that failed. The way back goes to the run, because the next useful step after a look is there.
- **Watching is the driver's choice, and always on their screen.** A watcher sees everything the shell prints, including what is typed, such as a pasted token. So it is off until the person typing turns it on, and they see who watches.

**Fixture note.** gh-9575 and its facts are the fixture. Sample: the terminal output and the commit line, and lee watching.
""",
"SandboxWatch": """
Observer mode (#792): another operator watches a browser shell, read only, when the person typing allows it. For pairing, review and teaching.

**How a person uses it.**
- On the run page or in Sandboxes, an operator sees *lee is driving, and lets operators watch* and **Watch**. It asks for their own token again, as opening does, and opens this tab.
- **The title** says whose shell and which run: Watching gh-9575, with the run's line under it.
- **The terminal** shows the same new output as the driver's, at the driver's size (120 × 36 here), with an internal scroll viewport when it does not fit. The toolbar says *Read only: you cannot type*. There is no Tab-focus switch and no Disconnect; **Stop watching** closes the tab's watch.
- Watching ends when the driver disconnects, turns watching off or removes the watcher, when the shell ends, or when the watcher's own session ends.
- On a phone, no terminal opens.

**Panels.** `p-gateway-run`, `p-gateway-watch`.

**The server provides.**
- A `watch` grant: one use, 60 seconds, after the watcher's fresh sign-in with their own token, for that exact sandbox, only while its driver allows watching.
- The driver's terminal size as it changes, and new output. No history, input or resize from a watcher.

**Who sees what.** Operators only, at most three at a time. A viewer, an agent and a read-only console cannot watch: terminal output can hold issue text and anything typed.

**Why it works this way.**
- **Read only by construction.** The watcher's attach has no input stream, and the gateway drops any input or resize a watcher sends before it reaches the runtime. The tab's read-only look is not what stops typing.
- **The driver decides.** A watcher sees what is typed, a pasted token included, so watching is off by default, turned on by the person typing, and every watcher is listed on their screen with Remove.
- **Audited, not recorded.** Each watch's start and end are audited with who watched whom. What is shown is not kept, as for the driver.
- **One driver.** A watcher never types. Two people typing into one prompt is what a native terminal joining a shell already allows; the browser does not add a second way.

**Fixture note.** gh-9575 and its facts are the fixture. Sample: lee as a second operator (added to `fixture.py`), the terminal output and the 120 × 36 size.
""",
}


if __name__ == "__main__":
    write("SandboxTerminalRun", card_marker("Runs", 1100, 1440, "The gateway’s terminal tab with its run: one line under the title and the way back to the run"),
          "Sandbox terminal for gh-9575", terminal_run_page(), GW_CSS + RUN_CSS + WORKBENCH_CSS)
    write("SandboxWatch", card_marker("Runs", 1000, 1440, "Observer mode: another operator watches a browser shell, read only, when the person typing allows it"),
          "Watching gh-9575", watch_page(), GW_CSS + RUN_CSS + WORKBENCH_CSS)
    for name, text in README.items():
        readme(name, text)
    print("workspace cards written")
