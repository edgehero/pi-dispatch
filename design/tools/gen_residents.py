"""Residents (#1136, built): long-running services an operator reviewed, supervised by their worker outside the job
slots. The fixture's two residents and the words other cards draw them with (gen_overview.py and gen_artifact_pages.py).
The residents' own cards went with their pages in #1359: WorkResident and WorkResidentEdit draw them, and their
generator with them. Writes no card. Pulse kit. It reads fixture.RESIDENTS and never imports gen_fleet or gen_fleet2
(they write their cards when imported)."""
from pulse import *
from fixture import RESIDENTS

def utc(day, hm):
    """A time as the console writes one (`timeHtml`): the date, the minute and the zone."""
    return f'<time datetime="{day}T{hm}Z">{day} {hm} UTC</time>'

TODAY = "2026-10-08"
TRIAGE, LABELER = RESIDENTS["triage"], RESIDENTS["labeler"]

# The console's words for each state (`RESIDENT_STATE_WORDS`): a tone, a glyph and a word. A resident holds no slot, so
# blue here means its container is up, not that it fills a slot.
STATE = {
    "starting": ("idle", "hourglass", "Starting"),
    "running": ("running", "running", "Running"),
    "restarting": ("attention", "rerun", "Restarting"),
    "paused": ("attention", "pause", "Paused"),
    "crash-loop": ("failed", "failed", "Crash loop"),
    "stopped": ("idle", "cancel", "Stopped"),
    "refused": ("refused", "refused", "Refused"),
    "elsewhere": ("idle", "fleet", "Runs elsewhere"),
}
