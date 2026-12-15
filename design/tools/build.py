"""Rebuild the whole design system in design/system from these generators, then check it.

    python3 design/tools/build.py            # every card, then fix_markers, check_fixture and check
    python3 design/tools/build.py --no-check # build only

Each gen_*.py writes its cards' preview.html and README.md. gen_journeys.py runs last among them, because it cuts its
thumbnails from the other cards. fix_markers.py then sets every card's group, design status ribbon and measured
height. Edit a generator, never a card: the next build overwrites the card.

Cover/preview.html, tokens.json, components/bundle.css, README.md and design-system.json are written by hand. The old
layout's cards are frozen in design/legacy (legacy.py says why) and deleted from design/system after the generators run."""
import os, subprocess, sys, pathlib

TOOLS = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

# Order matters only where one generator imports another's helpers or reads its cards.
GENERATORS = [
    "gen_components", "gen_overview", "gen_runs", "gen_runs2", "gen_parked", "gen_fleet", "gen_fleet2",
    "gen_spend", "gen_spend2", "gen_pool_checks", "gen_triggers", "gen_config2", "gen_updates", "gen_devices", "gen_access", "gen_watchboard", "gen_dispatchers",
    "gen_dispatcher", "gen_merge_gate", "gen_dispatch_engine", "gen_sandboxes", "gen_gateway", "gen_gateway_workbench", "gen_workspace", "gen_loaded", "gen_trigger_env", "gen_zerotouch", "gen_residents", "gen_resident_page", "gen_fleet_chat", "gen_starters", "gen_artifact_pages", "gen_roadmaps", "gen_structure", "gen_work", "gen_work2", "gen_work3", "gen_work4", "gen_work5", "gen_work6", "gen_work7", "gen_work8", "gen_work9", "gen_work10", "gen_work11", "gen_work12", "gen_work13", "gen_guide",
    "gen_journeys",   # last: it screenshots panels of the cards above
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

def drop_legacy():
    """The old layout's cards live in design/legacy, frozen, and are never published (#1352: one layout, no legacy).
    A generator that still writes one into design/system/components has its copy deleted here."""
    import shutil
    from paths import COMPONENTS
    from legacy import LEGACY_COMPONENTS
    for d in LEGACY_COMPONENTS.iterdir():
        if (COMPONENTS / d.name).is_dir():
            shutil.rmtree(COMPONENTS / d.name)

def main():
    for g in GENERATORS:
        run(g)
    drop_legacy()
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
