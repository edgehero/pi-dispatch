"""Rebuild the whole design system in design/system from these generators, then check it.

    python3 design/tools/build.py            # every card, then fix_markers, check_fixture and check
    python3 design/tools/build.py --no-check # build only

Each gen_*.py writes its cards' preview.html and README.md. fix_markers.py then sets every card's group, design status ribbon and measured
height. Edit a generator, never a card: the next build overwrites the card.

Cover/preview.html, tokens.json, components/bundle.css, README.md and design-system.json are written by hand."""
import os, subprocess, sys, pathlib

TOOLS = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

# Order matters only where one generator imports another's helpers or reads its cards.
GENERATORS = [
    "gen_components", "gen_overview", "gen_access",
    "gen_gateway", "gen_gateway_workbench", "gen_workspace", "gen_residents", "gen_roadmaps", "gen_work", "gen_work2", "gen_work3", "gen_work4", "gen_work5", "gen_work6", "gen_work7", "gen_work8", "gen_work9", "gen_work10", "gen_work11", "gen_work12", "gen_work13", "gen_work14", "gen_work15", "gen_work16", "gen_work17", "gen_work18", "gen_work_spend", "gen_work_models", "gen_work_outcomes", "gen_work19", "gen_work20", "gen_work21", "gen_work22", "gen_work23", "gen_work24", "gen_work25", "gen_work26", "gen_work27", "gen_work28", "gen_work29", "gen_work30", "gen_work31", "gen_work32", "gen_work33", "gen_work34", "gen_work35", "gen_work36", "gen_work37", "gen_work38", "gen_work39", "gen_work40", "gen_work41", "gen_work42", "gen_work43", "gen_work44", "gen_work45", "gen_work46", "gen_work47", "gen_work48", "gen_work49", "gen_work50", "gen_work51", "gen_work52", "gen_work53", "gen_guide",
]

# The cards hold text beyond ASCII (glyphs like the arrow and the check mark), and the tools open files without naming
# an encoding, so every child runs in UTF-8 mode: on Windows the default would be the locale's code page.
UTF8 = {**os.environ, "PYTHONUTF8": "1"}

def run(name):
    """Each generator in its own process, as `python3 gen_x.py` runs it, so module state never leaks between them."""
    r = subprocess.run([sys.executable, str(TOOLS / f"{name}.py")], cwd=TOOLS, capture_output=True, text=True,
                       encoding="utf-8", env=UTF8)
    if r.returncode:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(f"{name} failed")
    print(f"built {name}")

def main():
    for g in GENERATORS:
        run(g)
    run("fix_markers")
    if "--no-check" in sys.argv:
        return 0
    bad = 0
    for check in ("check_fixture", "check"):
        r = subprocess.run([sys.executable, str(TOOLS / f"{check}.py")], cwd=TOOLS, env=UTF8)
        bad |= r.returncode
    return bad

if __name__ == "__main__":
    sys.exit(main())
