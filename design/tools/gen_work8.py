"""Work first (#1352): two features placed cleanly in the one layout, 10 Dec.

Cards:
- WorkLocks (#1394): System > Fleet > Locks: named locks, who holds each, who waits oldest first, and every state
  around a lock. A lock is declared on a trigger (`run.locks`) and enforced as one more hold in the scope gate, so it
  appears where jobs and automations already are: here, on Jobs, on a run, and in an automation's form.
- WorkMerging (#1315): an automation's Merging tab: risk classes from the changed paths, the floor, the reviewer, each
  class's shadow record against the bar, and the decisions; Stop all merging. One place for everything a merge grant
  is, so Overview and History only summarise it."""
from gen_work7 import *

P8L = "**Planned in the one layout; built on today's pages (#1394).** Fleet's Locks tab (`/fleet/locks`) draws `p-wlk-list`, `p-wlk-line`, `p-wlk-how` and `p-wlk-states`; Held now is a column of the list. A waiting run says its lock where every wait is said, and One at a time with is a box on a trigger's page. Named locks in the one layout of #1352: declared on a trigger as `run.locks`, enforced at pickup as one more hold in the scope gate, fleet-wide through the scope lease."   # as the #1394 build wrote it (4fce4c9a)
P8M = "**Planned (#1315).** Not built. Merge grants with risk classes, a deployment floor, the reviewer's `person` word and a bar per class, in the one layout of #1352. The owner accepted every suggested answer on 9 Dec."


# ---------------------------------------------------------------- WorkLocks
def locks_page():
    rows = wt([("Lock", False), ("Named by", False), ("Now", False), ("Waiting", True), ("", False)], [
        [code("staging-stack"), "Deploy web to staging, Deploy api to staging", "held by " + code("gh-9a41") + " web#540, on build3, 41m", "2", btn("Open", "ghost", "chev-r")],
        [code("dev-board"), "Bench tests", "free", "0", btn("Open", "ghost", "chev-r")]])
    lst = wcard("Locks", rows + note("A lock runs the jobs of every automation that names it one at a time, in any repository, on any machine."), id_="p-wlk-list", sub="2, from the triggers file")
    line_ = wcard("staging-stack: who waits", wt([("", False), ("Job", False), ("Task", False), ("Waiting", False), ("Gives up", False), ("", False)], [
        ["1", code("gh-b7c2"), "api#170 Deploy to staging", "38m", "in 1h 22m", btn("Cancel", "ghost", "cancel")],
        ["2", code("gh-c0d4"), "web#541 Deploy to staging", "12m", "in 1h 48m", btn("Cancel", "ghost", "cancel")]]) +
        note("Oldest first, by when the job was made: a retry from the console keeps its age. A waiting job holds no project slot, so api&#39;s other jobs keep running."),
        id_="p-wlk-line", end=btn("Open the holder", "ghost", "chev-r"))
    held = wcard("Held now", props([("By", code("gh-9a41") + " Deploy web to staging, for web#540"), ("On", "build3, since 09:43"),
                                    ("Covers", "the whole job: the deploy and its end-to-end tests"), ("Claim", "renewed every 5 minutes; lapses 35 minutes after its last renewal")]) +
                 note("Cancel the holder to free the lock now; its claim goes when its container has stopped."), id_="p-wlk-held")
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
        state_tile(None, "An older worker", "A worker below the triggers file&#39;s version holds every job until it is upgraded.", btn("Upgrade", "ghost", "rerun"))), id_="p-wlk-states")
    inner = (head("Fleet", "Locks: jobs that share a resource, such as one test stack, run one at a time across every machine.") + views(FLEET_VIEWS, "Locks", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{lst}{line_}</div><div class="wf-stack">{held}{how}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Locks"], inner)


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
                                         ("Runs on", "the automation&#39;s own model or pool, here strong, with no packages"),
                                         ("It answers", "approve, reject, or person: worth a person&#39;s eye, with a reason")]) +
                 note("A person verdict leaves the pull request as review-person; its reason shows to operators only, escaped. Approve stays one condition among the others."), id_="p-wmg-review")
    dec = wcard("Decisions", wt([("Pull request", False), ("Class", False), ("The gate", False), ("You", False), ("Counts", False)], [
        ['<a class="link" href="#">#523</a>', "normal, src/export/format.ts", "would merge, in shadow", "not merged yet", "once you decide"],
        ['<a class="link" href="#">#510</a>', "normal, src/export/csv.ts", "would merge, in shadow", "merged it: agreed", "yes"],
        ['<a class="link" href="#">#519</a>', "low, docs/exports.md", "merged", "", "when #1308 lands"],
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
        state_tile("fix", "A merge went wrong", "Later, with #1308: #498, merged as low, was reverted. Back to shadow for low.", btn("Back to shadow", "ghost", "pause"))), id_="p-wmg-states")
    inner = (head("Fix frontend issues", f'When an issue gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request. Has run in {ptag("web")}',
                  end=onoff("Fix frontend issues")) +
             views(AUTO_TABS, "Merging", "Automation views") + classes +
             f'<div class="wf-cols"><div class="wf-stack">{dec}{change}</div><div class="wf-stack">{floor}{review}{who}</div></div>' + states)
    return wshell("Automations", ["Automations", "Fix frontend issues", "Merging"], inner)


README8 = {
    "WorkLocks": rd("System > Fleet > Locks: each named lock, the automations that name it, who holds it, who waits oldest first, how one is set, and every state around a lock.",
                    "- **Locks**: name, the automations that name it, the holder, how many wait.\n- **Who waits**: oldest first by when the job was made, how long, when it gives up; Cancel. A waiting job holds no project slot.\n- **Held now**: the holder, its machine, what the hold covers, its claim.\n- **How a lock is set**: One at a time with, in an automation's form (`run.locks`, up to 4 names); the wait limit, 2h by default and changeable in Settings.\n- **Every state**: free, held, its machine stopped, container not confirmed gone, gave up waiting (`lock-wait-expired`), holder not known, an older worker.",
                    ["p-wlk-list", "p-wlk-line", "p-wlk-held", "p-wlk-how", "p-wlk-states"],
                    "`run.locks` on the trigger, the scope gate at pickup with the scope lease (`slot:s:<hash>`), an ordered waiter set per lock, the `lock-busy` deferral with its holder, `lock-wait-expired`.",
                    "A lock is one more hold in the scope gate, so it shows where jobs already show: here, in Held and delayed, on a run that waits, and in an automation's form.", P8L),
    "WorkMerging": rd("An automation's Merging tab: its risk classes from the changed paths, the floor, the reviewer, each class's record against the bar, the decisions, the grant as written, and who may switch what.",
                      "- **Classes**: low, normal, person; the files in each, what the gate needs, mode, record against the bar (10 with 9 agreeing); Turn shadow off closed below the bar and saying how far; Back to shadow.\n- **The floor**: pi-dispatch's own and the deployment's mergeFloor; Add to the floor, add-only.\n- **The reviewer**: approve, reject or person with a reason, shown to operators only.\n- **Decisions**: each with its class, what the gate did, what you did, and whether it counts.\n- **The grant** as the form writes it; Change classes.\n- **Who may**: Turn shadow off a person; Back to shadow an agent token too, unless the project opts out; Stop all merging.\n- **Around a grant**: merging from before the bar, shadow-only forges, stopped, record started again, and later a merge that went wrong (#1308).",
                      ["p-wmg-classes", "p-wmg-decisions", "p-wmg-grant", "p-wmg-floor", "p-wmg-review", "p-wmg-who", "p-wmg-states"],
                      "The grant and `classOfChange` in merge-grant.mjs, each decision's recorded class (`facts.files.class`), the shared shadow bar, `mergeFloor`, the reviewer's verdict, the project's opt-out.",
                      "Everything a merge grant is lives on one tab, so Overview and History only point to it.", P8M),
}

CARDS8 = [
    ("WorkLocks", 1000, 1440, "Named locks: who holds each, who waits", "Locks", locks_page),
    ("WorkMerging", 1200, 1440, "An automation's Merging tab: classes, floor, bar", "Fix frontend issues, Merging", merging_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS8:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6)
        readme(name, README8[name])
    print("work first, locks and merging, written")
