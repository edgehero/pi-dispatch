"""Work first (#1352): the machines, end to end. Found by the second gap audit on 9 Dec: no card showed how a machine
joins, what a person sets per machine, how one is retired or renamed, or how the fleet upgrades in order.

Cards:
- WorkHostAdd: Fleet > Add a machine: Valkey reachable, the one thing typed on the new machine, its first heartbeat,
  and the checks after it joins (docs/multi-host.md, docs/podman.md).
- WorkHostSettings: a machine's Settings: identity, room, venues, folders, image and keys, the proxy, doctor, services
  and its log; each change is a request its worker carries out (#1293, #1321).
- WorkHostRetire: retire or rename a machine: what is still bound to it, move or cancel each, its services and queue;
  a machine that went away (docs/multi-host.md, panels/host.mjs).
- WorkConnectionsEdit: Settings > Connections as forms: a forge, keys, endpoints, an MCP server, subscriptions, the
  import from the host's pi (docs/gitlab.md, egress.md, mcp.md, subscription-auth.md, provider-keys.md).
- WorkUpgrade: Fleet > Upgrade: what a release changes, the order across machines with each one's step, re-runs after,
  and roll back (docs/upgrading.md)."""
from gen_work6 import *

P7 = "**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet."


def step(n, title, body, id_):
    return wcard(f"{n}. {title}", body, id_=id_)


def rq(state, text):
    marks = {"done": "ready", "refused": "fix", "noanswer": "fix"}
    return f'<li>{mark(marks.get(state))}<span><b>{text[0]}</b><small>{text[1]}</small></span></li>'


# ---------------------------------------------------------------- WorkHostAdd
def hostadd_page():
    valkey = step(1, "Let the new machine reach Valkey", say("Valkey on mini1 listens on 127.0.0.1 only, and its password goes only over that loopback. A second machine needs an address it can reach.") +
                  props([("Listen on", '<span class="wf-box wf-box--sm">10.0.0.5:6399</span>'), ("Reach", "your machines only: the firewall rule is yours")]) +
                  say("<b>Whoever holds the address with its password can do anything in this fleet.</b> Give it only to machines you trust.", "attention", "fix") +
                  acts(btn("Preview", "primary", "eye")), "p-wha-valkey")
    install = step(2, "On the new machine", props([("Name", '<span class="wf-box wf-box--sm">build4</span>'), ("Labels", '<span class="wf-box wf-box--sm">arch:amd64, big-disk</span>'),
                                                   ("Its own folders", "logs, jobs and sandboxes on build4 itself, never shared"), ("Time zone", "Europe/Amsterdam, as the others")]) +
                   '<p class="wf-sys__l">pi-dispatch is not on build4 yet, so this one step is typed there. The command holds the name, the folders and the Valkey address; copy it once, it shows the password.</p>' +
                   acts(btn("Copy the command for build4", "primary", "terminal")) +
                   note("One worker per container daemon. A machine with no name still joins but does not route; doctor warns."), "p-wha-install")
    wait = step(3, "Waiting for its first heartbeat", nexts([("clock", "Not seen yet", "looking every 5 seconds since 16:02")]) +
                f'<ul class="wf-next">{rq("refused", ("Seen, but refused: NOAUTH", "the password in its address is wrong"))}{rq(None, ("Not seen after 2 minutes", "check VALKEY_URL on build4; a worker below 1.7.0 publishes nothing"))}{rq("done", ("build4 joined", "beating every 30s; its own queue pi-jobs@build4 is made"))}</ul>',
                "p-wha-wait")
    checks = step(4, "After it joins", wt([("", False), ("Check", False), ("build4", False), ("The fleet", False)], [
        [mark(None), "pi-dispatch", "5.6.1", "5.6.1"], [mark(None), "Job image", code("pi-job 5.6.1") + " sha 4b1e", "the same"],
        [mark(None), "Time zone", "Europe/Amsterdam", "the same"], [mark("fix"), "Triggers file", "differs: 2 rows", "schedules stop until they agree"],
        [mark(None), "Projects", "the same 5", "the same"], [mark(None), "Model keys", "anthropic", "build3 also has openai"],
        [mark(None), "Dollar caps", "$25.00 a day", "per machine: each reads its own"]]) + acts(btn("Copy the triggers file to build4", "", "terminal"), btn("Open build4", "ghost", "chev-r")), "p-wha-checks")
    inner = (head("Add a machine", "Four steps. Only the second is typed on the new machine, because pi-dispatch is not on it yet.") + views(FLEET_VIEWS, "Machines", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{valkey}{install}</div><div class="wf-stack">{wait}{checks}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "Add a machine"], inner)


# ---------------------------------------------------------------- WorkHostSettings
def hostsettings_page():
    ident = wcard("Identity", props([("Name", "build3 " + btn("Rename", "ghost", "edit")), ("Description", '<span class="wf-box wf-box--sm">Linux build box in the office</span>'),
                                     ("Labels", '<span class="lbl">arch:amd64</span> <span class="lbl">big-disk</span> ' + btn("Change", "ghost", "edit")),
                                     ("Time zone", "Europe/Amsterdam, as the others")]), id_="p-whs-ident")
    room = wcard("Room", wt([("", False), ("Now", False), ("", False)], [
        ["Slots", "3", btn("Change", "ghost", "edit")], ["Memory budget", "24 GiB, set by hand", btn("Change", "ghost", "edit")],
        ["CPU budget", "auto: 12 cores", btn("Change", "ghost", "edit")], ["Kept for always-on", "off", btn("Change", "ghost", "edit")]]) +
        note("Doctor says how to cap a job&#39;s CPU with root on the host, as a step on the host."), id_="p-whs-room")
    venues = wcard("Venues", props([("Serves", "podman, rootless"), ("Default", '<span class="wf-box wf-box--sm">podman</span>'), ("Floor", "egress enforced: a venue below it is refused at start")]) +
                   acts(btn("Check for real", "", "doctor")) + note("Check for real starts short-lived containers to test each venue; openshell is checked before it is switched on."), id_="p-whs-venues")
    folders = wcard("Folders and retention", wt([("Folder", False), ("Path", False), ("Shared", False)], [
        ["Logs", code("/srv/pi/logs"), "no"], ["Jobs", code("/srv/pi/jobs"), "no"], ["Sandboxes", code("/srv/pi/sandbox"), "no"], ["Settings", code("/srv/pi/settings.json"), "no"]]) +
        props([("Keep logs", "30 days; the lowest across machines wins"), ("Keep run mirror", "500 runs")]) +
        note("A shared sandbox folder destroys workspaces; a shared settings file makes one cap apply everywhere. Each says so here."), id_="p-whs-folders")
    image = wcard("Image and keys", props([("Job image", code("pi-job 5.6.1") + " " + btn("Pull 5.6.2", "ghost", "rerun")), ("Model keys here", "anthropic; a job on openai here is refused"),
                                           ("Subscriptions it owns", "none: the Claude sign-in is mini1&#39;s"), ("Always-on here", "none")]) + acts(btn("Add a key here", "", "key")), id_="p-whs-image")
    proxy = wcard("Network proxy", props([("State", "down since 14:02"), ("Rules", "the shipped ones and yours, 12 hosts"), ("After an upgrade", "take the new shipped rules, keep yours")]) +
                  acts(btn("Start", "primary", "play"), btn("Reload the rules", "", "rerun"), btn("Take the new rules", "ghost", "rerun")) +
                  note("A restart cuts the tunnels of running jobs; the preview names them."), id_="p-whs-proxy")
    services = wcard("Services", wt([("Service", False), ("State", False), ("", False)], [
        ["Worker", "running 5.6.1", btn("Restart", "ghost", "rerun") + btn("Stop", "ghost", "pause")], ["Receiver", "not here", ""],
        ["Network proxy", "down", btn("Start", "", "play")], ["Leftover containers", "2, from jobs that ended", btn("Remove", "ghost", "cancel")], ["Doctor", "every 24h, last 2m ago", btn("Run now", "ghost", "doctor")]]) +
        acts(btn("The worker&#39;s log", "ghost", "runs")) + note("Uninstall is under Retire."), id_="p-whs-services")
    reqs = wcard("Requests to build3&#39;s worker", f'<ul class="wf-next">{rq(None, ("Start the proxy", "sent 14:20, taken 14:20, running"))}{rq("done", ("Labels: add big-disk", "done 13:02"))}{rq("refused", ("Memory budget 32 GiB", "refused: the machine has 24 GiB"))}{rq("noanswer", ("Pull 5.6.2", "no answer in 60s: is the worker running?"))}</ul>' +
                 note("The console asks; the machine&#39;s own worker does it and reports back. A worker before 5.7 says it cannot take requests."), id_="p-whs-requests")
    inner = (head("build3", "Its settings. Each change goes to build3&#39;s worker as a request, after a preview.") + views(["Overview", "Settings"], "Settings", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{ident}{room}{venues}{folders}</div><div class="wf-stack">{reqs}{services}{proxy}{image}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "build3", "Settings"], inner)


# ---------------------------------------------------------------- WorkHostRetire
def hostretire_page():
    bound = wcard("Still bound to mini2", wt([("What", False), ("How many", True), ("Do", False)], [
        ["Jobs on its own queue", "2", '<div class="seg" role="group" aria-label="Jobs"><button aria-pressed="true">Move to shared</button><button aria-pressed="false">Cancel</button></div>'],
        ["Recoveries that need its checkpoints", "1", "wait for mini2, or cancel"],
        ["Always-on: labeler", "1", '<div class="seg" role="group" aria-label="labeler"><button aria-pressed="true">Move to mini1</button><button aria-pressed="false">Stop</button></div>'],
        ["Kept workspaces", "3", "end them; their files stay on mini2"],
        ["Automations that name mini2", "1", "Tidy the site folder: its folder is only on mini2"],
        ["Subscriptions it owns", "0", ""]]), id_="p-whr-bound", sub="each with a preview")
    steps_ = wcard("Retire mini2", nexts([("pause", "Pause its own queue", "nothing new is queued for it"), ("clock", "Wait for its running job", "gh-77c1, about 6m"),
                                         ("cancel", "Stop and uninstall its services", "worker and network proxy"), ("failed", "Remove its queue and paused flag", "left behind otherwise, forever")]) +
                   acts(btn("Retire mini2", "danger", "")) + note("Its run records keep its name. Audited, with what each step did."), id_="p-whr-steps")
    rename = wcard("Rename mini2", props([("New name", '<span class="wf-box wf-box--sm">mac-studio</span>'), ("Moves", "its jobs and paused flag to pi-jobs@mac-studio"),
                                          ("Keeps the old name", "old run records; an automation that names mini2 until you change it")]) +
                   acts(btn("Preview the rename", "", "edit")), id_="p-whr-rename")
    gone = wcard("A machine that went away", tile_row(
        state_tile("fix", "Late beat", "No beat for 3m; expected every 30s.", btn("Open its jobs", "ghost")),
        state_tile("fix", "Gone", "Last seen 6 Dec 14:10 in its run records. Its queue and 2 jobs remain.", btn("Retire it", "")),
        state_tile(None, "Row not read", "The registry could not be read: shown as last seen.", ""),
        state_tile("fix", "Two machines, one name", "Two workers call themselves mini2: one row, one queue, folder jobs may run on the wrong one.", btn("Rename one", ""))), id_="p-whr-gone")
    inner = (head("mini2", "Retire or rename a machine: what is still bound to it, and each step with its preview.") + views(["Overview", "Settings"], "Settings", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{bound}{gone}</div><div class="wf-stack">{steps_}{rename}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "mini2", "Retire"], inner)


# ---------------------------------------------------------------- WorkUpgrade
def upgrade_page():
    what = wcard("pi-dispatch 5.7.0", nexts([("info", "What it changes", "requests a worker carries out (#1293); the network proxy&#39;s rules"),
                                             ("attention", "One trigger field changes", "jobs queued before it are refused as trigger-skew; you re-run them after"),
                                             ("done", "Checks on main", "passed, released 8 Dec")]) + acts(btn("Upgrade the fleet", "primary", "rerun")), id_="p-wup-what")
    order = wcard("The order", wt([("Step", False), ("build3", False), ("mini1", False), ("mini2", False)], [
        ["1. Pause everything", "done", "done", "done"], ["2. Wait for running jobs", "done", "done", "1 left, 6m"],
        ["3. Job image 5.7.0", "pulled", "pulled", "waiting"], ["4. Worker", "restarted", "waiting", "waiting"],
        ["5. Receiver", "not here", "waiting", "not here"], ["6. Console", "not here", "waiting", "not here"],
        ["7. Doctor", "", "", ""], ["8. Resume", "", "", ""]]) +
        note("Each machine&#39;s worker does its own steps. The image goes before the worker; Valkey restarts only when its unit changed."), id_="p-wup-order", sub="step 4 of 8")
    after = wcard("After it", nexts([("rerun", "Re-run 3 jobs refused as trigger-skew", "each with its reserve"), ("doctor", "Doctor on every machine", "a version that differs is named")]) +
                  acts(btn("Re-run 3", "", "rerun")), id_="p-wup-after")
    back = wcard("Roll back", say("Puts each machine back on 5.6.1, in the same order. A machine already on 5.7.0 that wrote the store in its new shape says it cannot.") + acts(btn("Roll back", "ghost", "rerun")), id_="p-wup-back")
    inner = (head("Upgrade", "A release, applied in order across every machine, each step shown as it happens.") + views(FLEET_VIEWS, "Machines", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{order}{after}</div><div class="wf-stack">{what}{back}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "Upgrade"], inner)


# ---------------------------------------------------------------- WorkConnectionsEdit
def connectionsedit_page():
    box = lambda v: f'<span class="wf-box wf-box--sm">{v}</span>'
    forge = wcard("Connect GitLab", props([("Address", box("https://gitlab.acme.dev")), ("Token", box("glpat-…") + " <small class='muted'>write-only</small>"),
                                          ("Scopes it needs", "api, read_repository, write_repository"), ("Webhook secret", btn("Generate", "ghost", "key")),
                                          ("Paste into GitLab", code("https://pi.acme.dev/hooks/gitlab")), ("Account pi acts as", box("pi-bot"))]) +
                  acts(btn("Check and save", "primary", "done")) + note("Forgejo and Azure DevOps use the same form in their own words. One call checks the token; the value never shows again."), id_="p-wce-forge")
    keys = wcard("Provider keys", wt([("Provider", False), ("On", False), ("", False)], [
        ["anthropic", "mini1, build3", btn("Replace", "ghost", "key")], ["openai", "build3", btn("Replace", "ghost", "key")]]) +
        acts(btn("Add a key", "", "plus")) +
        say("After Replace, a running worker keeps the old key until it restarts, and other machines do not get the new one. Revoke the old key at the provider when every machine has the new one.", "", None) +
        acts(btn("Restart the worker on mini1", "ghost", "rerun")), id_="p-wce-keys")
    ends = wcard("Model endpoints and reach", wt([("Name", False), ("Where", False), ("Detail", False), ("", False)], [
        ["ollama on mini2", code("10.0.0.7:11434"), "a local model server, 2 slots, no key", btn("Change", "ghost", "edit")],
        ["bench-device", code("10.0.0.20:8443"), "a private endpoint; only Bench tests may reach it", btn("Change", "ghost", "edit")],
        ["Allowlist", "12 hosts", "everyone&#39;s list; project and automation lists and the blocklist are on Fleet &gt; Network (#1416)", btn("Open Network", "ghost", "chev-r")]]) +
        acts(btn("Add an endpoint", "", "plus"), btn("Reload the proxy rules on every machine", "", "rerun")), id_="p-wce-endpoints")
    mcp = wcard("An MCP server of your own", props([("Name", box("acme-docs")), ("Server", box("https://mcp.acme.dev/docs") + " or a command the job image carries"),
                                                   ("Headers", box("Authorization: Bearer ${ACME_DOCS_TOKEN}")), ("Read tools", box("search, read")), ("Write tools", "none")]) +
                  acts(btn("Preview", "primary", "eye")) + note("Written to the console&#39;s own overlay file, beside the catalog&#39;s integrations; an import from the host keeps it."), id_="p-wce-mcp")
    subs = wcard("Subscription connections", props([("Claude, signed in", "owned by mini1; jobs on it run there"), ("Quota windows", "5 hours and 7 days, from the provider"),
                                                    ("Keep in reserve", box("10%")), ("Paid extra usage", '<span class="wf-sw" role="switch" aria-checked="false" aria-label="Paid extra usage"></span> off')]) +
                   acts(btn("Add a connection", "", "plus"), btn("Move to build3", "ghost", "fleet")), id_="p-wce-subs")
    imp = wcard("Import from the host&#39;s pi", nexts([("layers", "Models", "2 custom providers in models.json"), ("skill", "Skills", "4 global skills"), ("info", "Persona", "the global AGENTS.md")]) +
                acts(btn("Preview the import", "", "eye")) + note("The preview names each model, skill and persona line it brings in, and what it replaces."), id_="p-wce-import")
    inner = (head("Settings", "Connections as forms: a forge, keys, endpoints, an MCP server of your own, subscriptions, and what comes from the host&#39;s pi.") +
             f'<div class="st">{setnav("Connections")}<div class="wf-cols"><div class="wf-stack">{forge}{ends}{mcp}</div><div class="wf-stack">{keys}{subs}{imp}</div></div></div>')
    return wshell("Settings", ["System", "Settings", "Connections"], inner)


README7 = {
    "WorkHostAdd": rd("Fleet > Add a machine: let it reach Valkey, the one step typed on the new machine, its first heartbeat, and the checks after it joins.",
                      "- **1. Valkey**: listen on an address the machine can reach; the trust line: the address with its password opens the whole fleet.\n- **2. On the new machine**: name, labels, its own folders, time zone; the one command, copied, because pi-dispatch is not there yet.\n- **3. First heartbeat**: not seen, refused (NOAUTH), not seen after 2 minutes and why, joined.\n- **4. After it joins**: version, image, time zone, triggers file, projects, model keys, dollar caps against the fleet.",
                      ["p-wha-valkey", "p-wha-install", "p-wha-wait", "p-wha-checks"],
                      "Valkey's listen address, the host registry and heartbeats, doctor on the new machine (docs/multi-host.md).",
                      "It draws how a fleet grows, which no card showed.", P7),
    "WorkHostSettings": rd("A machine's Settings: identity, room, venues, folders, image and keys, the network proxy, services and the requests its worker carries out.",
                           "- **Identity**: name with Rename, description, labels (#1321), time zone.\n- **Room**: slots, memory and CPU budget, what is kept for always-on automations.\n- **Venues**: default and floor; Check for real.\n- **Folders and retention**, and whether a folder is shared.\n- **Image and keys**: pull an image, model keys on this machine, subscriptions it owns.\n- **Network proxy**: Start, Reload the rules, Take the new rules.\n- **Services**: worker, receiver, proxy, doctor; the worker's log.\n- **Requests**: sent, taken, done, refused, no answer.",
                           ["p-whs-ident", "p-whs-room", "p-whs-venues", "p-whs-folders", "p-whs-requests", "p-whs-services", "p-whs-proxy", "p-whs-image"],
                           "Each machine's own settings and .env, read and written by its worker on request (#1293, #1321), the registry, doctor.",
                           "Per-machine settings live with the machine, so a person changes build3 without a terminal on build3.", P7),
    "WorkHostRetire": rd("Retire or rename a machine: what is still bound to it with a choice each, the steps of retiring, a rename, and a machine that went away.",
                         "- **Still bound**: jobs on its own queue, recoveries, always-on automations, kept workspaces, automations that name it, subscriptions it owns; move or cancel each.\n- **Retire**: pause, wait, stop and uninstall services, remove its queue and paused flag.\n- **Rename**: what moves and what keeps the old name.\n- **Went away**: late beat, gone, row not read, two machines with one name.",
                         ["p-whr-bound", "p-whr-gone", "p-whr-steps", "p-whr-rename"],
                         "The registry, each machine's queue and paused flag, residents' leases, kept workspaces, run records (panels/host.mjs).",
                         "A machine leaves cleanly only when everything bound to it has somewhere to go.", P7),
    "WorkConnectionsEdit": rd("Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscription connections, and the import from the host's pi.",
                              "- **Connect a forge**: address, a write-only token and its scopes, a generated webhook secret, the address to paste into the forge, the account pi acts as; Check and save.\n- **Provider keys**: where each is, Add, Replace, and what Replace does to running workers and other machines.\n- **Endpoints and reach**: local model servers, private endpoints, the allowlist; Reload the proxy rules.\n- **An MCP server of your own**: server, headers with token references, read and write tools.\n- **Subscriptions**: owner machine, quota windows, reserve, paid extra usage.\n- **Import from the host's pi**: models, skills, persona, previewed.",
                              ["p-wce-forge", "p-wce-endpoints", "p-wce-mcp", "p-wce-keys", "p-wce-subs", "p-wce-import"],
                              "Forge credentials and webhooks, provider keys per machine, egress and endpoints, the overlay files, subscription connections (#1293, #1323).",
                              "Everything a person sets about connections is a form, as the owner decided on 9 Dec.", P7),
    "WorkUpgrade": rd("Fleet > Upgrade: what a release changes, the order across machines with each one's step, what to do after, and roll back.",
                      "- **The release**: what it changes, what it refuses after (trigger-skew), its checks.\n- **The order**: pause, wait, image, worker, receiver, console, doctor, resume, per machine.\n- **After it**: re-run the refused jobs, doctor everywhere.\n- **Roll back**, and when a machine cannot.",
                      ["p-wup-order", "p-wup-after", "p-wup-what", "p-wup-back"],
                      "Releases and their notes, each machine's worker carrying out its steps, doctor (docs/upgrading.md).",
                      "An upgrade is an order across machines, so the page shows the order.", P7),
}

CARDS7 = [
    ("WorkHostAdd", 1000, 1440, "Add a machine to the fleet", "Add a machine", hostadd_page),
    ("WorkHostSettings", 1200, 1440, "A machine's settings, carried out by its worker", "build3, Settings", hostsettings_page),
    ("WorkHostRetire", 1000, 1440, "Retire or rename a machine", "mini2, Retire", hostretire_page),
    ("WorkUpgrade", 1000, 1440, "Upgrade the fleet in order", "Upgrade", upgrade_page),
    ("WorkConnectionsEdit", 1200, 1440, "Connections as forms", "Settings, Connections", connectionsedit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS7:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6)
        readme(name, README7[name])
    print("work first, the machines, written")
