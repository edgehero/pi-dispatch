"""Work first (#1352): two features placed cleanly in the one layout, 10 Dec.

Cards:
- WorkLocks (#1394): System > Fleet > Locks: named locks, who holds each, who waits oldest first, and every state
  around a lock. A lock is declared on a trigger (`run.locks`) and enforced as one more hold in the scope gate, so it
  appears where jobs and automations already are: here, on Jobs, on a run, and in an automation's form.
- WorkVenues (#1361): System > Fleet > Venues: the four venues compared, which machines allow each, and one in full. It
  keeps the old Fleet matrix and VenueDetail whole.
- WorkMerging (#1315): an automation's Merging tab: risk classes from the changed paths, the floor, the reviewer, each
  class's shadow record against the bar, and the decisions; Stop all merging. One place for everything a merge grant
  is, so Overview and History only summarise it."""
from gen_work7 import *

P61 = "**Built (#1361, part of #1352).**"

P8L = "**Built (#1394, in the one layout by #1361).** `/fleet/locks`. A waiting run says its lock where every wait is said, and One at a time with is a box on an automation's Edit tab. A lock kept by a run that waits for an answer (#1567) says so, with the way to its question and Free it now."
P8M = "**Built (#1315).** An automation's Merging tab (`admin/src/console/panels/automation-merging.mjs`, with the parts `automation-page.mjs` held already): merge grants with risk classes, a deployment floor, the reviewer's `person` word and a bar per class, in the one layout of #1352. The owner accepted every suggested answer on 9 Dec.\n\n**Built otherwise than drawn.** `p-wmg-decisions`, `p-wmg-grant` and `p-wmg-floor` are the WorkAutomation card's `p-wa1-decisions`, `p-wa1-grant` and `p-wa1-floor`. The grant is said in words, not as JSON. `p-wmg-states` draws only what is so of this grant now."


# The line under a question, as the WorkQuestions card draws it (gen_work14): Held now has it where its job waits for an answer.
CSS8L = """
.wq-lines { list-style: none; margin: 0; padding: 0; }
.wq-lines li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-lines li > span:nth-child(2) { display: grid; flex: 1 1 280px; gap: 2px; min-width: 0; }
.wq-lines li > span:nth-child(3) { display: flex; flex-wrap: wrap; gap: 8px; }
.wq-lines b { font-size: 15px; line-height: 22px; }
.wq-lines small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-pill { flex: 0 0 118px; padding: 4px 12px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 13px; line-height: 18px; font-weight: 650; }
"""


# ---------------------------------------------------------------- WorkLocks
def locks_page():
    rows = wt([("Lock", False), ("Named by", False), ("Now", False), ("Waiting", True), ("", False)], [
        [code("staging-stack"), "Deploy web to staging, Deploy api to staging", "held by " + code("gh-9a41") + " web#540, on build3, 41m", "2", btn("Open", "ghost", "chev-r")],
        [code("billing-db"), "Migrate the billing database", "held by " + code("gh-2f18") + " billing#264, on mini1, 22m<br>" + mark("ask") + " waits for your answer, until 10:30 at most", "2", btn("Open", "ghost", "chev-r")],
        [code("dev-board"), "Bench tests", "free", "0", btn("Open", "ghost", "chev-r")]])
    lst = wcard("Locks", rows + note("A lock runs the jobs of every automation that names it one at a time, in any repository, on any machine."), id_="p-wlk-list", sub="3")
    line_ = wcard("staging-stack: who waits", wt([("", False), ("Job", False), ("Task", False), ("Waiting", False), ("Gives up", False), ("", False)], [
        ["1", code("gh-b7c2"), "api#170 Deploy to staging", "38m", "in 1h 22m", btn("Cancel", "ghost", "cancel")],
        ["2", code("gh-c0d4"), "web#541 Deploy to staging", "12m", "in 1h 48m", btn("Cancel", "ghost", "cancel")]]) +
        note("Oldest first, by when the job was made: a retry from the console keeps its age. A waiting job holds no project slot, so api&#39;s other jobs keep running."),
        id_="p-wlk-line", end=btn("Open the holder", "ghost", "chev-r"))
    held = wcard("Held now", props([("By", code("gh-9a41") + " Deploy web to staging, for web#540"), ("On", "build3, since 09:43"),
                                    ("Covers", "the whole job: the deploy and its end-to-end tests"), ("Claim", "renewed every 5 minutes; lapses 35 minutes after its last renewal")]) +
                 note("Cancel the holder to free the lock now; its claim goes when its container has stopped."), id_="p-wlk-held")
    asks = wcard("Held now, while its job waits for you", props([("By", code("gh-2f18") + ' <a class="link" href="#">billing#264</a> Usage metering'), ("On", "mini1, since 10:02"),
                                    ("Waits for your answer", '<a class="link" href="#">Does the old meter table go?</a>'), ("Asked", "10:15, 9 minutes ago"), ("Until", "10:30 at most, in 6 minutes")]) +
                 '<ul class="wq-lines"><li><span class="wq-pill tone-refused">Holds a lock</span><span><b>pi keeps its place for 6 minutes</b><small>It holds billing-db, and 2 jobs wait for it. After 15 minutes the sandbox closes and the lock is free. Your answer then starts a new run.</small></span>' +
                 f'<span>{btn("Free it now", "")}</span></li></ul>' + note("The 15 minutes count over all the questions of one run. Free it now closes the sandbox and leaves the question open."), id_="p-wlk-asks", sub="billing-db")
    how = wcard("How a lock is set", props([("On an automation", "One at a time with: up to 4 lock names, set in its form"), ("Gives up after", "2h, the default for every lock " + btn("Change", "ghost", "edit")),
                                           ("Not covered", "jobs a job chains take no lock (known gap)")]) +
                yaml_block('triggers.json, Deploy web to staging\n<span class="ae-add">+ "locks": ["staging-stack"]</span>', "What the form writes"), id_="p-wlk-how")
    states = wcard("A lock in every state", tile_row(
        state_tile(None, "Free", "Nothing holds it. The next job that names it starts.", ""),
        state_tile(None, "Held", "One job holds it; the others wait oldest first.", ""),
        state_tile("fix", "Its machine stopped", "build3 stopped beating. The lock frees when the container is confirmed gone, or when the claim lapses in 12m.", ""),
        state_tile("fix", "Container not confirmed gone", "A stop did not take, so the lock stays held until mini2 confirms the container is gone.", btn("Open mini2", "ghost")),
        state_tile("fix", "Gave up waiting", "gh-77e1 waited 2h for staging-stack, held by gh-9a41, and ended: lock-wait-expired. Nothing was spent.", btn("Run again", "ghost", "rerun")),
        state_tile("fix", "Holder not known", "Valkey could not be read, so jobs that name a lock wait rather than risk two at once (owner, 10 Dec).", ""),
        state_tile(None, "An older worker", "A worker below the triggers file&#39;s version holds every job until it is upgraded.", btn("Upgrade", "ghost", "rerun")),
        state_tile("fix", "A claim no worker wrote", "Its value is not one a worker writes, so no job can take the lock until it lapses. Run doctor on the machine.", ""),
        state_tile("ask", "Held while its job waits for you", "A run that waits for an answer keeps a lock on something shared, for 15 minutes at most over all its questions. Then its sandbox closes and the lock is free.", btn("Open the question", "ghost") + btn("Free it now", "ghost")),
        state_tile(None, "Given back while its job waits", "A lock that only makes jobs take turns is free while its job waits for an answer. That job takes it again before it goes on, and stands in this line for it.", "")), id_="p-wlk-states")
    inner = (head("Fleet", "Locks: jobs that share a resource, such as one test stack, run one at a time across every machine.") + views(FLEET_VIEWS, "Locks", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{lst}{line_}</div><div class="wf-stack">{held}{asks}{how}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Locks"], inner)


# ---------------------------------------------------------------- WorkVenues
# The worker's own table (worker/src/backends.mjs): 14 properties a venue declares, in its order, and its word on each of
# local, podman, openshell, openshell-bind: e enforced, a asserted, n absent. SERVES the same, y yes, i with the image, n no.
VENUES = ["local", "podman", "openshell", "openshell-bind"]


def _venue_table():
    """The worker's table as the console reads it (read-model.mjs, venuesView), kept beside the generators so the build
    needs no node. The console's WorkVenues ledger holds this file to it."""
    import json, pathlib
    return json.loads(pathlib.Path(__file__).with_name("venue_table.json").read_text(encoding="utf-8"))


def venues_page():
    table = _venue_table()
    by = {v["name"]: v for v in table["venues"]}
    word = lambda w: f'<span class="vn-w vn-w--{w}">{sm({"enforced": "shield", "asserted": "done", "absent": "minus"}[w])}{w}</span>'
    serves = lambda w: f'<span class="vn-w vn-w--{ {"yes": "enforced", "image": "asserted", "no": "absent"}[w] }">{sm({"yes": "done", "image": "info", "no": "minus"}[w])}{"with the image" if w == "image" else w}</span>'
    custody = {"layer": "OpenShell&#39;s layer, outside the job", "container": "the job&#39;s container"}
    where = {"local": ("mini1, mini2", "mini1, mini2"), "podman": ("build3", "build3"), "openshell": ("mini2", "none"), "openshell-bind": ("mini2", "none")}
    what = {"local": "Docker", "podman": "rootless Podman", "openshell": "NVIDIA OpenShell", "openshell-bind": "OpenShell, for jobs on a folder"}
    lst = wcard("Venues", wt([("Venue", False), ("Allowed on", False), ("The default on", False), ("Credentials are held by", False), ("", False)], [
        [f'<b>{code(n)}</b><span class="reason">{what[n]}</span>', where[n][0], where[n][1], custody[by[n]["custody"]], '<a class="link" href="#">In full</a>'] for n in VENUES]) +
        note("A venue is where a job&#39;s container runs. Each machine&#39;s worker says when it starts which it allows; nothing here is read from a machine now."), id_="p-wvn-list", sub="4, on 3 machines")
    rows = [[f'<b>{p["label"]}</b>' + (f' <small class="muted">while {p["armedBy"]} is on</small>' if p["armedBy"] else "")] + [word(by[n]["properties"][i]["word"]) for n in VENUES] for i, p in enumerate(by["local"]["properties"])]
    rows += [[f'<b>{s["label"]}</b> <small class="muted">it can do</small>'] + [serves(by[n]["serves"][i]["word"]) for n in VENUES] for i, s in enumerate(by["local"]["serves"])]
    cmp_ = wcard("Compared: what each promises", wt([("", False)] + [(n, False) for n in VENUES], rows, "wt--ven") +
                 f'<p class="wf-sys__l vn-key">{word("enforced")} pi-dispatch builds it and a test proves it. {word("asserted")} something else provides it, which pi-dispatch cannot check. {word("absent")} not there.</p>', id_="p-wvn-compare", sub="14 promises, and 4 things it can do")
    os_ = by["openshell"]
    seg = '<div class="seg vn-seg" role="group" aria-label="Venue">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == "openshell" else ""}>{n}</a>' for n in VENUES) + "</div>"
    def row(p):
        extra = f'<small>Asserted by {p["assertedBy"]}.</small>' if p["word"] == "asserted" and p["assertedBy"] else ""
        extra += f'<small>Holds where {p["observedText"]}; elsewhere it counts as asserted.</small>' if p["observedText"] else ""
        extra += '<small class="tone-attention tinted">build3 asks for enforced: this venue falls below it, so build3 would refuse it.</small>' if p["property"] == "egress" else ""
        return f'<li class="vn-p">{word(p["word"])}<span><b>{p["label"]}</b> <span class="code">{p["property"]}</span><small>{p["question"]}</small>{extra}</span></li>'
    one = wcard("openshell in full", seg + f'<ul class="vn-ps">{"".join(row(p) for p in os_["properties"])}</ul>', id_="p-wvn-one", sub="each promise, and who makes it true")
    floors = wcard("What a machine asks of a venue", props([("build3", code("egress=enforced") + " podman meets it, openshell falls below it"), ("mini1, mini2", "ask for nothing")]) +
                   note("Set on the machine as PI_BACKEND_FLOOR. A venue below it is refused there before anything is spent."), id_="p-wvn-floors")
    gate = wcard("OpenShell on each machine", wt([("Machine", False), ("Engine", False), ("Modes", False), ("Its gateway", False)], [["mini2", "podman", "openshell, openshell-bind", "runs on mini2 itself"]]) +
                 note("A gateway on another machine is refused: every OpenShell job there ends as openshell-gateway-not-local. Run the gateway on that machine and register it.") +
                 cmd("openshell gateway add https://127.0.0.1:17670 --local"), id_="p-wvn-gateway", sub="as its worker started")
    can = wcard("What openshell can do", '<ul class="vn-ps">' + "".join(f'<li class="vn-p">{serves(s["word"])}<span><b>{s["label"]}</b><small>{s["text"]}</small></span></li>' for s in os_["serves"]) + "</ul>" +
                note("With the image: only a job image that has it. What a venue can do is no promise, so no machine asks for it."), id_="p-wvn-serves")
    tiles = tile_row(
        state_tile(None, "A machine that says nothing", "mini3 runs an older worker, so which venues it allows is not known. It is named, never counted as none.", ""),
        state_tile("fix", "The gateway is on another machine", "mini2 refuses its OpenShell jobs until its gateway runs on mini2.", btn("Open mini2", "ghost", "chev-r")),
        state_tile(None, "The machines could not be read", "What each venue promises still shows: it is this release&#39;s own table. Where each runs is not known.", ""),
        state_tile(None, "As a viewer", "The same page, without the command: nothing here acts.", ""))
    states = wcard("This page in its other states", tiles, id_="p-wvn-states", sub="each is drawn in place, where it holds")
    inner = (head("Fleet", "Venues: where a job&#39;s container runs, what each promises, and which machines allow it") + views(FLEET_VIEWS, "Venues", "Fleet views") + lst + cmp_ +
             f'<div class="wf-cols"><div class="wf-stack">{one}</div><div class="wf-stack">{can}{floors}{gate}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Venues"], inner)


# ---------------------------------------------------------------- WorkMerging (#1315)
def merging_page():
    classes = wcard("Classes, by what a change touches", wt([("Class", False), ("Files in it", False), ("The gate needs", False), ("Mode", False), ("Record", False), ("", False)], [
        [badge("ok", "low"), code("docs/**") + " " + code("**/*.md"), "checks pass; no review is bought", "merge", "10 of the last 10 agreed", btn("Back to shadow", "ghost", "pause")],
        [badge("attention", "normal"), "the rest of " + code("src/**"), "checks pass and the reviewer approves", "shadow", "8 of the last 9 agreed: 1 more decision to the bar", '<span class="muted">Turn shadow off: closed</span>'],
        [badge("refused", "person"), code("src/billing/**") + " " + code("src/auth/**") + " and the floor", "a person, before any review is bought", "never", "", ""]]) +
        note("A change takes the class of its riskiest file. The bar is 10 decisions with 9 agreeing, per class; Turn shadow off is closed below it and says how far. Classes sort only files inside the grant&#39;s paths."),
        id_="p-wmg-classes", sub="Fix frontend issues, on acme/web")
    floor = wcard("The floor", props([("pi-dispatch&#39;s own", "lockfiles, CI workflows, .pi/, package manifests"), ("This deployment&#39;s", code("auth/**") + " " + code("infra/**") + " " + code("migrations/**") + " <small class='muted'>3 of 64</small>")]) +
                acts(btn("Add to the floor", "", "plus")) + note("Every grant leaves these to a person. The floor only adds: no class takes a path off it, and adding one never resets a record."), id_="p-wmg-floor")
    review = wcard("The reviewer", props([("Skill", "review, from the default branch&#39;s .pi/, so a pull request cannot edit its own judge"), ("Cap", "$0.30 a review"),
                                         ("Runs on", "the automation&#39;s own model or pool, with no packages"),
                                         ("It answers", "approve, reject, or person: worth a person&#39;s eye, with a reason")]) +
                 note("A person verdict leaves the pull request as review-person; its reason shows to operators only, escaped. Approve stays one condition among the others."), id_="p-wmg-review")
    dec = wcard("Decisions", wt([("Pull request", False), ("Class", False), ("The gate", False), ("You", False), ("Counts", False)], [
        ['<a class="link" href="#">#523</a>', "normal, src/export/format.ts", "would merge, in shadow", "not merged yet", "once you decide"],
        ['<a class="link" href="#">#510</a>', "normal, src/export/csv.ts", "would merge, in shadow", "merged it: agreed", "yes"],
        ['<a class="link" href="#">#519</a>', "low, docs/exports.md", "merged", "", "not yet (#1315)"],
        ['<a class="link" href="#">#517</a>', "person, src/billing/refund.ts", "left: class-person, no review bought", "", "no"],
        ['<a class="link" href="#">#515</a>', "normal", "left: review-person, &#34;changes the public CSV header&#34;", "", "no"],
        ['<a class="link" href="#">#508</a>', "normal", "would merge, in shadow", "closed it: disagreed", "yes"]]) +
        note("Agreement is read back at a day and at a week. Left decisions never count toward the bar."), id_="p-wmg-decisions")
    change = wcard("The grant", yaml_block("""triggers.json, Fix frontend issues, mergeGrant
  "paths": ["docs/**", "src/**"],
  "review": { "flow": "review", "maxCostUsd": "0.30" },
  "classes": { "low": ["docs/**", "**/*.md"],
               "person": ["src/billing/**", "src/auth/**"] },
  "mode": { "low": "merge", "normal": "shadow" }""", "As the form writes it") +
                   acts(btn("Change classes", "", "edit")) + note("Any change but the mode starts a class&#39;s record again."), id_="p-wmg-grant")
    who = wcard("Who may", nexts([("shield", "Turn shadow off", "a person, at the bar"), ("pause", "Back to shadow", "a person, or an agent token unattended: it only narrows. api opted out on its Settings"),
                                  ("cancel", "Stop all merging", "every grant on every automation, until a person resumes")]) +
                acts(btn("Stop all merging", "danger", "pause")), id_="p-wmg-who")
    states = wcard("Around a grant", tile_row(
        state_tile(None, "Merging from before the bar", "This grant merged before the bar existed. It keeps merging until its next edit, and its record shows here.", ""),
        state_tile(None, "Shadow only on this forge", "On GitLab and Azure DevOps classes run in shadow until their labs pass (#1250, #1253).", ""),
        state_tile("fix", "Stopped", "ops stopped all merging at 14:20. Every grant records, none merges.", btn("Resume merging", "", "play")),
        state_tile(None, "Record started again", "The classes changed on 9 Dec, so each class counts from 0. The floor never resets it.", ""),
        state_tile("fix", "A merge went wrong", "#498, merged as low, was taken back. It counts against low, and Back to shadow stops the next one.", btn("Back to shadow", "ghost", "pause"))), id_="p-wmg-states")
    inner = (head("Fix frontend issues", f'When an issue gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request. Has run in {ptag("web")}',
                  end=onoff("Fix frontend issues")) +
             views(AUTO_TABS, "Merging", "Automation views") + classes +
             f'<div class="wf-cols"><div class="wf-stack">{dec}{change}</div><div class="wf-stack">{floor}{review}{who}</div></div>' + states)
    return wshell("Automations", ["Automations", "Fix frontend issues", "Merging"], inner)


README8 = {
    "WorkLocks": rd("System > Fleet > Locks: each named lock, the automations that name it, who holds it, who waits oldest first, how one is set, and every state around a lock.",
                    "- **Locks**: name, the automations that name it, the holder, how many wait.\n- **Who waits**: oldest first by when the job was made, how long, when it gives up; Cancel. A waiting job holds no project slot.\n- **Held now**: the holder, its machine, what the hold covers, its claim.\n- **Held while its job waits for an answer** (#1567): the same card, with the question and the way to it, since when, until when, and Free it now, which closes the sandbox and leaves the question open. A lock that is given back meanwhile is free, and its job stands in line for it once the answer is there.\n- **How a lock is set**: One at a time with, in an automation's form (`run.locks`, up to 4 names); the wait limit, 2h by default and changeable in Settings.\n- **Every state**: free, held, its machine stopped, container not confirmed gone, gave up waiting (`lock-wait-expired`), holder not known, an older worker, held or given back while its job waits for an answer.",
                    ["p-wlk-list", "p-wlk-line", "p-wlk-held", "p-wlk-asks", "p-wlk-how", "p-wlk-states"],
                    "`run.locks` on the trigger, the scope gate at pickup with the scope lease (`slot:s:<hash>`), an ordered waiter set per lock, the `lock-busy` deferral with its holder, `lock-wait-expired`.",
                    "A lock is one more hold in the scope gate, so it shows where jobs already show: here, in Held and delayed, on a run that waits, and in an automation's form. `p-wlk-asks` is the card's: the page has one Held now, in the form its lock is in.", P8L),
    "WorkVenues": rd("System > Fleet > Venues: where a job's container can run. Which machines allow each venue, what each promises beside the others, one in full, what a machine asks for, and OpenShell on each machine.",
                     "- **Venues**: each of the four, the machines that allow it, where it is the default, and who holds a job's credentials.\n- **Compared**: the 14 promises and the 4 things a venue can do, one column a venue. Each word has its own mark, so it is never colour alone.\n- **One in full**: a venue by name, each promise with the question it answers, its key in the settings, who makes it true when pi-dispatch does not, and what it depends on.\n- **What a machine asks of a venue**: `PI_BACKEND_FLOOR` in words, with whether each venue it names meets it.\n- **OpenShell on each machine**: engine, modes and where its gateway runs, with the command that sets a gateway right folded under it.\n- **Other states**: a machine that says nothing, a gateway elsewhere, machines that could not be read, and a viewer, who sees the page without the command.",
                     ["p-wvn-list", "p-wvn-compare", "p-wvn-one", "p-wvn-serves", "p-wvn-floors", "p-wvn-gateway", "p-wvn-states"],
                     "This release's own table of venues (`worker/src/backends.mjs`; `design/tools/venue_table.json` is it as the console reads it), and what each live machine's worker published when it started: the venues it allows, its default, its floor, and OpenShell's engine, modes and gateway.",
                     "What a venue promises is this release's, so it shows even when no machine can be read. `/fleet/venue?name=` opens the same page with that venue in full. `p-wvn-states` is the card's: the page draws each state in place, where it holds.", P61),
    "WorkMerging": rd("An automation's Merging tab: its risk classes from the changed paths, the floor, the reviewer, each class's record against the bar, the decisions, the grant as written, and who may switch what.",
                      "- **Classes**: low, normal, person; the files in each, what the gate needs, mode, record against the bar (10 with 9 agreeing); Turn shadow off closed below the bar and saying how far; Back to shadow.\n- **The floor**: pi-dispatch's own and the deployment's mergeFloor; Add to the floor, add-only.\n- **The reviewer**: approve, reject or person with a reason, shown to operators only.\n- **Decisions**: each with its class, what the gate did, what you did, and whether it counts.\n- **The grant** as the form writes it; Change classes.\n- **Who may**: Turn shadow off a person; Back to shadow an agent token too, unless the project opts out; Stop all merging.\n- **Around a grant**: merging from before the bar, shadow-only forges, stopped, record started again, and later a merge that went wrong (#1315).",
                      ["p-wmg-classes", "p-wmg-decisions", "p-wmg-grant", "p-wmg-floor", "p-wmg-review", "p-wmg-who", "p-wmg-states"],
                      "The grant and `classOfChange` in merge-grant.mjs, each decision's recorded class (`facts.files.class`), the shared shadow bar, `mergeFloor`, the reviewer's verdict, the project's opt-out.",
                      "Everything a merge grant is lives on one tab, so Overview and History only point to it.", P8M),
}

CARDS8 = [
    ("WorkVenues", 1600, 1440, "Fleet > Venues: which machines allow each, what each promises", "Venues", venues_page),
    ("WorkLocks", 1000, 1440, "Named locks: who holds each, who waits", "Locks", locks_page),
    ("WorkMerging", 1200, 1440, "An automation's Merging tab: classes, floor, bar", "Fix frontend issues, Merging", merging_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS8:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + (CSS8L if name == "WorkLocks" else ""))
        readme(name, README8[name])
    print("work first, locks and merging, written")
