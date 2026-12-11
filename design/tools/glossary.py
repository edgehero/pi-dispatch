"""The words the designs use, each in one sentence: WorkMap's Fewer words (gen_work.py). They were the Glossary card's,
which #1356 deleted once WorkMap drew every one of them, so the words outlived the old card.

`G` is the old card's table: (group, [(term, what it means, where it shows in the old layout, status)]).
`FIRST_LAYER` is what Work first shows a person instead, by term: (the word on the first layer, or None where the word
stays as it is; where the exact word stays one click away; the issue that builds that first-layer word, or "" when it
is built). A term absent from it keeps its word on every layer.
"""

G = [
    ("Starting work", [
        ("trigger", "A rule in triggers.json that says when work starts (cron, label, comment, issue or pull request) and which flow it runs.", "Triggers, Rules tab", ""),
        ("flow", "The named steps a job follows, such as fix, triage or review.", "Triggers, Runs, Spend", ""),
        ("job", "One piece of work on the queue, made by a trigger, the CLI or a dispatcher. It becomes a run when its container starts.", "Overview, Fleet", ""),
        ("queue", "Where jobs wait in Valkey until a host has a free slot: the shared pi-jobs queue and one per host.", "Overview (Waitlists), Fleet", ""),
        ("in line", "A job that has not started, with the one thing it waits for: a slot, another run, a time or check, or retry backoff.", "Overview", ""),
        ("host", "A machine running a worker (mini1, mini2, build3), with its slots and budget.", "Fleet, Host detail", ""),
        ("slot", "Room for one running job on a host.", "Overview, Fleet", ""),
        ("venue", "How a host runs a job's container: local, podman, openshell or openshell-bind.", "Fleet, Venue detail, Runs", ""),
    ]),
    ("Running", [
        ("run", "A job whose container started, from its start to its outcome.", "Runs, the run page", ""),
        ("run record", "What a run leaves behind: outcome, reason, tokens, cost and times. It holds no issue text.", "Runs, the run page", ""),
        ("re-run", "Start the same issue, flow and model again. A paid action, previewed first.", "The run page", ""),
        ("fork", "Start again from an earlier point in a run's session, optionally with another model.", "Fork a run", ""),
        ("steer", "A message that reaches a running agent at its next turn.", "The run page", ""),
        ("follow up", "A message that waits until the agent would stop, then reaches it.", "The run page", ""),
    ]),
    ("Waiting for a person", [
        ("parked", "A run that ended to wait for a person's answer. Nothing waits in a container meanwhile.", "Parked, Overview", ""),
        ("awaiting input", "The record's reason for a parked run, and its outcome word on the Runs page.", "Runs", ""),
        ("approval", "A run asks permission for a named action and waits until a person approves or declines.", "Parked, with the questions", ""),
    ]),
    ("Sandboxes", [
        ("sandbox", "A fresh container over a run's workspace, with the job's isolation, no credentials and no agent.", "The run page, Sandboxes", ""),
        ("kept workspace", "A run's workspace kept after it ends: 24 hours by default, 7 days when pinned.", "Sandboxes", ""),
        ("prepared sandbox", "A kept workspace with no run behind it, cloned as one trigger's jobs would see it.", "Sandboxes", "proposed, #771"),
    ]),
    ("Zero touch and answers", [
        ("touch", "A run a person had to act on: an answer, an approval, a re-run, a config fix after a refusal, a steer or a cancel.", "Zero touch", "proposed, #770"),
        ("touch rate", "Touched runs out of the runs that ended, per project and repository.", "Zero touch", "proposed, #770"),
        ("zero touch", "A project whose runs needed no person over the window. Merging never counts.", "Zero touch", "proposed, #770"),
        ("answer rule", "A hand-written rule that starts a draft job when a run parks. Current word: earlier cards said \"answerer\".", "Parked with an answer rule", "proposed, #772"),
        ("draft job", "The job an answer rule starts: it classifies the question and drafts an answer from cited sources. A person sends it.", "Parked with an answer rule", "proposed, #772"),
        ("standing answer", "An answer an operator wrote once, which a draft may cite.", "Parked with an answer rule", "proposed, #772"),
    ]),
    ("Watch and dispatchers", [
        ("watch rule", "A trigger that turns a finding in logs or alerts into a read-only job.", "Automation, Watch", ""),
        ("finding", "One thing a watch rule matched in a stream, with its evidence.", "Watch", ""),
        ("board", "A page a watch rule's jobs propose changes to, and a person adopts.", "Watch board", ""),
        ("dispatcher", "A trigger that reads git changes and infra streams, and may only start listed jobs and propose triggers.", "Triggers, Dispatchers tab", "proposed"),
        ("decision model (Jev)", "A model that answers choice questions with probabilities and no reasons, used to classify.", "Watch board, Parked with an answer rule", ""),
    ]),
    ("Residents", [
        ("resident", "A long-running service an operator reviewed: their own code in one container, which its worker starts, bounds, meters, renews credentials for and stops, outside the job slots, with model keys or a forge credential, never both. Unlike a job it holds no slot and keeps a folder across restarts; unlike a sandbox it runs code and may hold a credential; unlike a dispatcher it is the operator's own code, and no dispatcher becomes one.", "Fleet, Residents tab", ""),
        ("segment", "One container lifetime of a resident, ending at 00:00 UTC at the latest. It reserves what is left of the resident's day hold before it starts, and settles when it ends.", "Resident detail", ""),
        ("lifecycle feed", "A file per UTC day in a host's logs folder with each job's admission, start, park and end, as ids and codes only. Each host has its own, read by GET /api/lifecycle-feed; a resident reads a copy filtered to what its entry reads.", "Resident detail", ""),
    ]),
    ("Money", [
        ("cap", "A limit on jobs, tokens or dollars per window. A job reserves against it before it calls a model.", "Spend, Overview", ""),
        ("soft hold", "A mark on the job caps (softHoldPct) from which the worker refuses new starts, before the cap itself.", "Spend, Overview", ""),
        ("envelope", "The outer limit you set once: a dollar total for one window and a floor per project.", "Budget split", ""),
        ("allocation", "A project's share inside the envelope, moved by a plan of weights. A job over its share is refused before it spends.", "Budget split", ""),
    ]),
    ("Projects and people", [
        ("project", "A named group of repositories and folders: web, api, billing, ops. Drawn as a tag.", "Every page", ""),
        ("member", "A repository or local folder that belongs to a project.", "Project detail", ""),
        ("operator", "Signed in with an operator token: may write and act.", "Sign-in, Access states", ""),
        ("viewer", "Signed in with a viewer token: sees numbers and states, never run text or controls.", "Run as a viewer", ""),
    ]),
    ("These designs", [
        ("built", "Design status: the screen is in main, with the pull request that shipped it.", "The ribbon on each card", ""),
        ("planned", "Design status: an open issue will build it.", "The ribbon on each card", ""),
        ("proposed", "Design status: drawn so it can be discussed. Nothing is decided.", "The ribbon on each card", ""),
        ("needs a decision", "Design status: it reverses or extends a recorded decision and waits for that issue first.", "The ribbon on each card", ""),
    ]),
]


# Words the old card lacked that a person meets in the console today (#1356, WorkMap's Fewer words).
MORE = {
    "Starting work": [
        ("waitlist", "What one host or queue holds back: the jobs in line there, each with what it waits for."),
        ("held", "A job on its wait check: it starts once the check passes."),
        ("delayed", "A job the worker put off: to a date, until its wait check passes, a slot or budget frees on its host or a pause window ends, or for the wait before a retry, which runs out on its own. Start now lifts a date or a check."),
        ("backoff", "The wait before an infrastructure failure is tried again, longer each time."),
    ],
    "Money": [
        ("reserve", "What a job sets aside against every cap that applies before its first token, settled when it ends."),
    ],
    "Running": [
        ("fleet chat", "The chat that reads the whole deployment and acts through the console&#39;s own actions, each under its rule for who may act."),
    ],
}

# What a word means now, where it changed since the old card was written.
NOW = {
    "dispatcher": "A trigger whose job decides which events its watch rules admit start work: in shadow it starts nothing, and in workflow mode it runs step jobs.",
}

# The words WorkMap groups: every group of the old card but its ribbon words, each word with what it means.
WORDS = [(group, [(term, NOW.get(term, means)) for term, means, _where, _status in items] + [(t, m) for t, m in MORE.get(group, [])])
         for group, items in G if group != "These designs"]

FIRST_LAYER = {
    "trigger": ("automation, its kind in small type", "Automations &gt; an automation", "#1359"),
    "job": ("an attempt on a task", "System &gt; Runs; System &gt; Fleet &gt; Jobs", "#1360"),
    "queue": ("In line", "System &gt; Fleet &gt; Jobs", "#1309"),
    "in line": ("In line, with why in words", "System &gt; Fleet &gt; Jobs", "#1309"),
    "host": ("machine", "System &gt; Fleet", "#1361"),
    "slot": ("In line, with why in words", "System &gt; Fleet", "#1309"),
    "venue": (None, "System &gt; Fleet &gt; Venues", ""),
    "run": ("an attempt on a task", "System &gt; Runs; a task&#39;s attempts", "#1360"),
    "run record": (None, "System &gt; Runs &gt; an attempt, Under the hood", ""),
    "parked": ("Needs you", "the request itself", "#1356"),
    "awaiting input": ("Needs you", "System &gt; Runs, the outcome", "#1356"),
    "approval": ("Yours to decide", "the request itself", "#1356"),
    "watch rule": ("automation, its kind in small type", "Automations &gt; a learning automation", "#1359"),
    "dispatcher": ("automation, its kind in small type", "Automations &gt; a learning automation", "#1359"),
    "resident": ("always-on automation", "Automations &gt; an always-on automation", "#1359"),
    "segment": (None, "Automations &gt; an always-on automation, Under the hood", ""),
    "cap": ("limit", "System &gt; Spend", "#1361"),
    "soft hold": ("limit", "System &gt; Spend", "#1361"),
    "steer": ("Message pi", "System &gt; Runs &gt; an attempt", "#1360"),
    "waitlist": ("In line, with why in words", "System &gt; Fleet &gt; Jobs", "#1309"),
    "held": ("In line, with why in words", "System &gt; Fleet &gt; Jobs", "#1309"),
    "delayed": ("In line, with why in words", "System &gt; Fleet &gt; Jobs", "#1309"),
    "backoff": ("In line, with why in words", "System &gt; Fleet &gt; Jobs", "#1309"),
    "reserve": ("spent of its limit", "System &gt; Spend; a paid preview", "#1361"),
    "fleet chat": ("Assistant, opened with Ask pi", "Ask pi", "#1364"),
}
