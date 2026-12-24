"""The sample deployment every card draws: one day at acme, as one source.

Every name, id and time a card shows should come from here, or at least agree with it. `check_fixture.py` scans the
built cards and names every run drawn with a target, host or venue that disagrees with this file.

The day is Thursday 8 October 2026 and the time is 15:39 UTC, so a card's dates stay in the past (Zero touch's fixes are
24 and 29 September for that reason). The deployment is the repo's own `launch/fixture-deployment.mjs` shape: three
hosts, five projects and seven triggers, the six rules the Automations cards add (8 to 13, #1359), and the planned screens'
additions marked `planned`.

The Work cards tell a December story on top of it: where a card names a day ahead or behind (a roadmap, a plan, a To do), its
today is Wednesday 9 December 2026 (gen_work3 sets the timelines to it, gen_work's `STORY_DATE` what a request says on hover).
The runs and their times of day stay this file's.
"""

DAY = "Thursday 8 October 2026"
NOW = "15:39"            # UTC, the "now" line on every timeline

PEOPLE = {
    "ops": "operator token: every write, every action",
    "watcher": "viewer token: numbers, states and tool names only",
    "lee": "a second operator token, drawn driving or watching a shell (observer mode, #792)",
    "sam": "a third operator token, distinct from native opener ops and browser driver lee",
}

# host: (venues it runs, its default venue first; what it is)
HOSTS = {
    "mini1": (["local"], "Mac mini, 8 cores, 16 GiB, the console's own host"),
    "mini2": (["local", "openshell", "openshell-bind"], "Mac mini with an OpenShell gateway"),
    "build3": (["podman"], "Linux build box, 12 cores, 24 GiB, rootless Podman"),
}

# project: its members (repositories and local folders)
PROJECTS = {
    "web": ["acme/web"],
    "api": ["acme/api", "acme/api-docs"],
    "billing": ["acme/billing", "acme/billing-ui", "local:billing-jobs"],
    "docs": ["acme/docs"],   # the Work cards' (docs#88, docs#93)
    "ops": ["local:site", "local:pm"],
    "shop": [],          # watch jobs only (Watch, #735)
}

# number: (kind, when, flow)
TRIGGERS = {
    1: ("cron", "every day at 03:00 UTC, folder site on mini1", "tidy"),
    2: ("label", "pi:frontend added to an issue", "frontend-fix"),
    3: ("comment", '"@pi" in a comment, keeps a session, has instructions', "answer"),
    4: ("pull_request", "a merge request is opened or updated (GitLab)", "review"),
    5: ("issue", "issue #40 is closed, once", "release-notes"),
    6: ("cron", "every Monday at 06:00 UTC, folder pm on mini1", "weekly-report"),
    7: ("label", "pi:triage added to an issue; two replicas, recovery armed", "triage"),
    8: ("label", "pi:fix added to an issue", "fix"),
    9: ("label", "pi:fix-billing added to an issue, on build3", "fix"),
    10: ("watch", "shop-5xx: the same error 5 times in 10 minutes, from prod-alerts", "triage-incident"),
    11: ("watch", "deploys: a release, from release-hook; keeps an issue, no model", "no skill"),
    12: ("cron", "every day at 05:00 UTC, folder docs on mini1", "docs-fix"),
    13: ("cron", "every day at 06:00 UTC, api's roadmap, folder pm on mini1", "roadmap-keeper"),
}

# The runs of the day, as the Runs card lists them: id -> (ended, target, flow, host, venue, outcome)
# GitLab merge requests are written project!iid, as the run record writes them.
RUNS = {
    "gh-e9a0": ("15:30", "acme/billing#260", "fix", "build3", "podman", "refused"),
    "gh-a91e": ("15:25", "acme/web#422", "fix", "mini2", "openshell", "completed"),
    "gh-2f6a": ("15:13", "acme/api#131", "triage", "mini1", "local", "awaiting"),
    "gh-9575": ("15:12", "acme/web#490", "fix", "mini1", "local", "completed"),
    "gh-f0c2": ("15:10", "acme/web#491", "fix", "mini1", "local", "failed"),
    "gh-ebd7": ("14:48", "acme/billing#259", "fix", "build3", "podman", "completed"),
    "gh-4add": ("14:39", "acme/web#489", "fix", "mini1", "local", "completed"),
    "gh-a3ac": ("14:34", "acme/web#487", "fix", "mini1", "local", "completed"),
    "gh-8251-r2": ("14:17", "acme/web#408", "frontend-fix", "mini2", "local", "completed"),
    "gh-bd09": ("14:09", "acme/web#488", "fix", "mini1", "local", "completed"),
    "gh-e12d": ("14:06", "acme/web#486", "fix", "mini1", "local", "completed"),
    "gh-8251-r1": ("13:55", "acme/web#408", "frontend-fix", "mini1", "local", "completed"),
    "gl-9a2c": ("13:49", "acme/billing-ui!405", "review", "mini2", "local", "completed"),
    "gh-03a9": ("12:43", "acme/api#122", "fix", "mini2", "local", "completed"),
    "gh-7cdf": ("12:39", "acme/billing#258", "fix", "build3", "podman", "completed"),
    "gh-98f4": ("12:23", "acme/web#657", "fix", "mini1", "local", "completed"),
    "gh-985d": ("11:05", "acme/api#121", "fix", "mini1", "local", "completed"),
    "gh-4a7e": ("10:59", "acme/billing#290", "fix", "build3", "podman", "cancelled"),
    "gl-021a": ("10:44", "acme/billing-ui!404", "review", "mini2", "local", "completed"),
    "gh-7813": ("10:43", "acme/billing#257", "fix", "build3", "podman", "completed"),
    "gh-444c": ("09:45", "acme/api#120", "fix", "mini2", "local", "completed"),
    "gh-52a8": ("09:29", "acme/billing#256", "fix", "build3", "podman", "completed"),
    "gh-b0bd": ("08:58", "acme/web#656", "fix", "mini1", "local", "completed"),
    "gl-af91": ("yesterday", "acme/billing-ui!403", "review", "mini2", "local", "completed"),
    "gh-476b": ("yesterday", "acme/billing#254", "fix", "build3", "podman", "completed"),
    "gh-c3f8": ("yesterday", "acme/billing#253", "fix", "build3", "podman", "completed"),
}

# Runs that are not in the ended list: running, waiting, or drawn by one planned screen.
OTHER_RUNS = {
    "gh-b3d7": ("running", "acme/web#415", "fix", "mini1", "local", "running"),
    "gh-c41f": ("running", None, None, "mini1", "local", "running"),
    "gh-e802": ("running", None, None, "build3", "podman", "running"),
    "gh-77c1": ("waiting", "acme/web#415", "fix", None, None, "held"),
    "gh-6e21": ("waiting", "acme/web#418", None, None, None, "delayed"),
    "gh-5d10": ("recovering", None, None, None, None, "running"),
    "gh-91a0": ("waiting", "acme/api#140", None, None, None, "held"),
    "gh-6e1d": ("15:35", "acme/web#512", "fix", "mini2", "local", "awaiting"),   # an old card, gone with #1357
    "gh-5a02": ("14:31", "acme/web#498", "fix", None, None, "completed"),        # an old card, gone with #1357
    "sb-3c1f": ("open", "acme/web", None, "mini1", "local", "sandbox"),          # WorkSandboxes
    "gh-d40e": ("09:12", "acme/web#484", "fix", "mini1", "local", "failed"),     # an old card, gone with #1360: out of memory
    "gh-4b12": ("14:52", "acme/api#132", "triage", "mini1", "local", "failed"),  # an old card, gone with #1360: linear did not answer, retried
    "gh-6b0d": ("14:21", "acme/api#133", "triage", "mini1", "local", "refused"), # an old card, gone with #1360: linear could not be used, not retried
    "gh-6f0d": (None, "acme/api#152", "fix", "mini2", "local", "awaiting"),   # planned: WorkTask, the answer rule drafted an answer
    "gh-a41c": (None, "acme/api#152", "draft-answer", "mini2", "local", "completed"),   # planned: WorkTask, the draft job
    "gh-5e02": (None, "acme/api#118", "triage", None, None, "awaiting"),         # planned: WorkTask, a question that cannot be answered here
    "gh-03b7": (None, "acme/api#126", "triage", None, None, "completed"),        # planned: WorkTask, answered from an edited draft
    "gh-c41e": (None, "acme/api#131", "council", "mini1", "local", "completed"),  # planned: WorkCouncil, api#131's council
    "gh-c52a": (None, "acme/web#415", "council", None, None, "completed"),       # planned: WorkTask, web#415's council, in shadow
    "gh-5e7a": ("running", "acme/api#165", "fix", "mini2", "local", "running"),  # planned: WorkRunActions, WorkJobs, WorkRuns
    "gh-91c3": ("11:10", "acme/api#157", "fix", "mini1", "local", "completed"),  # planned: WorkRuns, WorkSandboxes
    "gh-9c15": ("14:53", "acme/web#516", "review", None, None, "completed"),     # planned: WorkRun, a second agent's review (#1310)
    "gh-b2c7": (None, "acme/web#521", "fix", "mini2", "local", "running"),       # planned: WorkRun, a follow-up on what it found (#1310)
    "gh-6c3d": (None, "acme/web#521", "review", None, None, "completed"),        # planned: WorkBoard, the same findings twice (#1310)
    "gh-2d7f": ("15:21", "acme/web#534", None, "mini2", "local", "awaiting"),    # planned: WorkNeedsYou, a To do with its words alone (#1470)
    "gh-8b20": ("14:54", "acme/billing#268", "fix", "build3", "podman", "awaiting"),   # planned: WorkNeedsYou, a To do for one person (#1470)
    "gh-5b3e": ("14:32", "acme/docs#93", None, "mini1", "local", "awaiting"),     # planned: WorkNeedsYou, a To do (#1470)
    "gh-0c4e": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1357; fill in when a second card draws it
    "gh-38aa": (None, None, None, None, None, None),     # first drawn on the old overview; fill in when a second card draws it
    "gh-3c90": ("running", "acme/billing#261", "fix", "build3", "podman", "running"),  # WorkBoard, WorkJobs, WorkHost, Home and its run timeline (#1476)
    "gh-3e71": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1360; fill in when a second card draws it
    "gh-40a1": (None, None, None, None, None, None),     # first drawn on TriggersScreen; fill in when a second card draws it
    "gh-55d2": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1357; fill in when a second card draws it
    "gh-5d10-r1": (None, None, None, None, None, None),  # first drawn on an old card, gone with #1360; fill in when a second card draws it
    "gh-5d10-r2": (None, None, None, None, None, None),  # first drawn on an old card, gone with #1360; fill in when a second card draws it
    "gh-71aa": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1357; fill in when a second card draws it
    "gh-71b2": (None, None, None, None, None, None),     # first drawn on the old overview; fill in when a second card draws it
    "gh-77e0": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1360; fill in when a second card draws it
    "gh-7b21": ("15:27", "acme/web#415", "frontend-fix", "mini2", "local", "awaiting"),  # Home: Needs you, and its run timeline (#1476)
    "gh-81b2": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1360; fill in when a second card draws it
    "gh-91d2": (None, None, None, None, None, None),     # first drawn on HostDetail; fill in when a second card draws it
    "gh-91d4": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1357; fill in when a second card draws it
    "gh-9d14": (None, None, None, None, None, None),     # first drawn on ConfirmStates; fill in when a second card draws it
    "gh-a07c": (None, None, None, None, None, None),     # first drawn on an old card, gone with #1357; fill in when a second card draws it
    "gh-c9e1": ("waiting", None, "fix", "build3", "podman", "delayed"),          # trigger 3's one job in line: TriggerDetail, Overview, TriggerEnvironmentChange
    "gh-c0a7": ("15:02", "acme/web#493", "fix", "mini1", "local", "completed"),  # proposed: UpdatesScreen, a canary with pi-lint 1.4.3
    # Home's run timeline (#1476): the runs Home's other cards name, each on its machine.
    "gh-8d14": ("running", "acme/web#520", "frontend-fix", "mini1", "local", "running"),
    "gh-7c21": ("14:49", None, "frontend-fix", "mini2", "local", "failed"),
    "gh-4d71": ("15:31", "acme/web#521", "frontend-fix", "mini2", "local", "completed"),
    "gh-4c2e": ("14:47", "acme/web#516", "frontend-fix", "mini1", "local", "completed"),  # Home: its run timeline (#1476); WorkRun, WorkRuns, WorkSandboxes
    "gh-6d3b": ("15:20", "acme/docs#88", "fix", "mini1", "local", "awaiting"),
}

PARKED_QUESTION = "Should the export rate limit apply per API key or per account? The issue mentions both."

# Residents (#1136): long-running services an operator reviewed, supervised by their worker outside the job slots.
# The resident cards draw them, and so do the built cards residents touch (Overview's needs you, Fleet, Host detail and
# Spend capacity). Both run on mini2, venue local, and share one exchange: triage writes actions that labeler reads, and
# labeler writes receipts that triage reads. triage is the model side (a decision model and a chat model, with a $3.00 day
# of which $0.84 is settled; ops restarted it at 14:52); labeler is the writer (the operator's own GitHub App, renewed
# through the credential drop), and runs; the one in a crash loop is ops-desk, on mini1 (gen_work ALWAYS). Times are UTC,
# today. WorkResident and WorkResidentEdit read every value here; Home's rows say the same numbers.
RESIDENTS = {
    "triage": dict(
        purpose="Sort new api and web issues into the labels they need next, for labeler to apply.",
        side="model", host="mini2", venue="local", project="api", worker="mini2",
        image="ghcr.io/acme/triage-resident@sha256:dfcff2d7a5e153f1f09731e9ba113ba28f67bac21cf0d6d284959303bb18c0c5",
        command="/triage-loop", folder="/srv/pi/state/triage", memory="1g", cpus="0.5",
        heartbeat=120, restart=(5, 10),
        models=[("openrouter/nace-ai/drex-max", "decisions"), ("openai/gpt-5", "chat")],
        rates={"openrouter/nace-ai/drex-max": "$0.06", "openai/gpt-5": "$1.25"},   # per million input tokens, pi's catalog
        keys={"OPENROUTER_API_KEY": "op://ci/openrouter/key", "OPENAI_API_KEY": "op://ci/openai/key"},
        day_hold="3.00", spent="0.84", hold_spent_at=None, week="4.10",
        egress=["openrouter.ai", "api.openai.com"],
        reads={"triggers": [], "repos": ["github:acme/api", "github:acme/api-docs", "github:acme/web"]},
        exchange=dict(partner="labeler", out="/srv/pi/exchange/actions", into="/srv/pi/exchange/receipts"),
        state="running", segment=42, since="14:52", uptime="47m", beat="18s", restarts_window=0, restarts_today=1,
        lease=7, entry_digest="89ba6b85e1f0", asks=1,
        # its closed segments, newest first: number, started, lasted, why it ended and its code, what it settled, a note
        segments=[(41, "today 00:00", "14h 52m", "Restart asked", "restart-asked", "$0.84", ""),
                  (40, "8 Dec 18:48", "5h 12m", "The day ended", "segment-end", "$0.00", "it ran without its keys: the day was spent"),
                  (39, "8 Dec 11:16", "7h 32m", "No verified exit line", "crashed", "$2.52", "at its reservation: its holder was gone"),
                  (38, "8 Dec 00:00", "10h 2m", "Paused", "paused", "$0.48", ""),
                  (37, "7 Dec 00:00", "24h", "The day ended", "segment-end", "$0.26", "")],
    ),
    "labeler": dict(
        purpose="Apply the labels triage asks for on acme/api, as the operator's own GitHub App.",
        side="writer", host="mini2", venue="local", project="api", worker="mini2",
        image="ghcr.io/acme/labeler-resident@sha256:f3db033d68177645618a72e8384ddd1ddc6ab58ebbadf80b9600f21ebc71894f",
        command="/apply-labels", folder="/srv/pi/state/labeler", memory="512m", cpus="0.25",
        heartbeat=60, restart=(5, 10),
        forge=dict(profile="acme-labeler-app", host="github.com", renewed="14:21", expires="15:21", renewals=20),
        egress=["api.github.com"],
        exchange=dict(partner="triage", out="/srv/pi/exchange/receipts", into="/srv/pi/exchange/actions"),
        state="running", segment=None, restarts_window=0, restarts_today=0,
        stopped_at="15:21",   # the old layout's cards alone: they tell the day it stopped in a crash loop
        lease=3, entry_digest="f594012e7c3d",
    ),
}


def run(job_id):
    """The fixture's row for a run id, or None."""
    return RUNS.get(job_id) or OTHER_RUNS.get(job_id)
