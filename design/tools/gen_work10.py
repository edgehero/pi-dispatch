"""Work first (#1352): Network, 12 Dec.

Cards:
- WorkNetwork (#1416): System > Fleet > Network: what the egress proxy refused, from which automation and project, and
  the lists that decide it: everyone's, each project's and each automation's allowlist, and a blocklist that wins over
  every allow. A refused host is allowed or blocked from its row, at a scope a person picks, after a preview. pi may
  propose an allow; only a person confirms one. Nothing reaches a job from outside, and the page says so."""
from gen_work9 import *

PNET = ("**Planned (#1416).** Not built. Refusals are not recorded today (the proxy keeps no log), and the allowlist is one "
        "file for every job. Decided by the owner on 12 Dec: lists for everyone, each project and each automation; a "
        "blocklist that wins over every allow; a person adds, pi may propose; refused hosts scrubbed, for operators only.")

def box(v):
    return f'<span class="wf-box wf-box--sm">{v}</span>'


MENU = """<div class="wnet-menu" role="menu" aria-label="Allow registry.yarnpkg.com for">
  <button role="menuitem" type="button"><b>For Fix frontend issues</b><small>its jobs only</small></button>
  <button role="menuitem" type="button"><b>For project web</b><small>every automation and task of web</small></button>
  <button role="menuitem" type="button"><b>For everyone</b><small>every job of every project</small></button>
</div>"""

NET_ROWS = [
    # host, why refused, from, refusals, runs, last, flag
    ("registry.yarnpkg.com", "on no list", "Fix frontend issues · web", 14, 6, "3m ago", None),
    ("fonts.googleapis.com", "on no list", "2 automations · web", 31, 12, "9m ago", None),
    ("hooks.slack.com", "on billing&#39;s blocklist", "billing&#39;s fix · billing", 9, 3, "26m ago", None),
    ("gist.github.com", "on everyone&#39;s blocklist", "Answer @pi in comments · web", 2, 1, "41m ago", None),
    ("pypi.org", "on no list", "a task started by hand · docs", 4, 2, "1h ago", None),
    ("[secret].webhook.site", "on no list", "Triage new api issues · api", 1, 1, "2h ago", "data"),
]


def net_page():
    rows = []
    for i, (host, why, frm, n, runs, last, flag) in enumerate(NET_ROWS):
        if flag == "data":
            hostcell = f'{mark("fix")} {code(host)} <small class="wnet-flag">a part matched a secret and was replaced</small>'
            act = btn("Block for everyone", "ghost", "refused") + btn("Open the run", "ghost", "chev-r")
        elif "blocklist" in why:
            hostcell = code(host)
            act = btn("Change the blocklist", "ghost", "edit")
        else:
            hostcell = code(host)
            act = btn("Allow", "", "plus") + btn("Block", "ghost", "refused") + (MENU if i == 0 else "")
        rows.append([hostcell, why, frm, f"{n}", f"{runs}", last, act])
    blocked = wcard("Refused in the last 24 hours", wt([("Host", False), ("Why", False), ("From", False), ("Refused", True), ("Runs", True), ("Last", False), ("", False)], rows) +
                    note("Allow on a row asks for whom: the automation, its project or everyone. Each opens a preview first. Hosts are scrubbed of secrets and shown to operators only."),
                    id_="p-wnet-refused", sub="61 refusals of 6 hosts, on 3 machines",
                    end='<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">All</button><button aria-pressed="false">By project</button><button aria-pressed="false">By automation</button></div>')
    suggest = wcard("pi suggests", f"""<ul class="wnet-sug">
  <li><span><b>Allow registry.yarnpkg.com for Fix frontend issues</b><small>Refused 14 times in 6 of its runs, each during yarn install. web already allows registry.npmjs.org.</small></span>{btn("Preview", "", "eye")}{btn("Not now", "ghost")}</li>
  <li><span><b>Allow fonts.googleapis.com for project web</b><small>Refused 31 times in 12 runs of 2 web automations, all from page loads in browser tests.</small></span>{btn("Preview", "", "eye")}{btn("Not now", "ghost")}</li>
</ul>""" + note("A suggestion is pi-dispatch counting refusals, or an agent asking in its request. Only a person confirms one. Not now hides it for 7 days."), id_="p-wnet-suggest")
    lists = wcard("The lists", wt([("List", False), ("Allows", False), ("Blocks", False), ("Applies to", False), ("", False)], [
        ["Everyone", "12 hosts: api.anthropic.com, .github.com and 10 more", "gist.github.com", "every job", btn("Change", "ghost", "edit")],
        [ptag("web"), "cdn.jsdelivr.net, unpkg.com", "nothing", "web&#39;s automations and tasks", btn("Change", "ghost", "edit")],
        [ptag("billing"), "nothing", "hooks.slack.com", "billing&#39;s automations and tasks", btn("Change", "ghost", "edit")],
        ["Fix frontend issues", "storybook.js.org", "", "its jobs", btn("Change", "ghost", "edit")],
        ["billing&#39;s fix", "api.stripe.com", "", "its jobs", btn("Change", "ghost", "edit")]]) +
        note("3 projects and 5 automations have no list of their own: their jobs reach everyone&#39;s list. An automation only allows; a project or everyone may also block."),
        id_="p-wnet-lists", end=btn("Add a list", "", "plus"))
    edit = wcard("Fix frontend issues: what its jobs may also reach", props([
        ("Add a host", box("registry.yarnpkg.com") + " " + btn("Add", "", "plus")),
        ("Its list", f'{code("storybook.js.org")} {btn("Remove", "ghost")}')]) +
        '<p class="wf-hint">A bare hostname; a leading dot covers its subdomains (.yarnpkg.com). No address, port or path. Up to 32.</p>' +
        yaml_block('triggers.json, Fix frontend issues, run.egress\n  storybook.js.org\n<span class="ae-add">+ registry.yarnpkg.com</span>', "The change") +
        confirm("safe", "Preview: allow registry.yarnpkg.com for Fix frontend issues", [
            "Its jobs may reach registry.yarnpkg.com: a tunnel to 443, or a plain request to 80",
            "Its 2 running jobs reach it within 30 seconds; no proxy reload",
            "Not for web&#39;s other automations, and never past a blocklist",
            "Audited as egress-allow, with your name"], "Remove it again from this list", "Allow for Fix frontend issues"),
        id_="p-wnet-edit")
    reach = wcard("What one job reaches", f"""<ol class="wnet-steps">
  <li><b>Everyone&#39;s list</b><span>12 hosts</span></li>
  <li><b>+ its project&#39;s</b><span>web: cdn.jsdelivr.net, unpkg.com</span></li>
  <li><b>+ its automation&#39;s</b><span>Fix frontend issues: storybook.js.org</span></li>
  <li><b>&#8722; every blocklist that applies</b><span>everyone&#39;s: gist.github.com; web&#39;s: none</span></li>
  <li><b>+ endpoints it is granted</b><span>private endpoints and the model servers its models dial, as today</span></li>
</ol>""" + note("A block wins over every allow. Only two shapes pass: a tunnel to port 443, or a plain request to port 80. The same lists go into each job&#39;s policy on the openshell venue."),
                  id_="p-wnet-reach", sub="a job of Fix frontend issues, in web")
    inbound = wcard("From outside", say("Nothing reaches a job from outside.", "ok", "ready") + props([
        ("Ports", "none published, on a job&#39;s container or on the proxy"),
        ("Network", "a job&#39;s own internal network: no route in or out but the proxy"),
        ("Terminals", "a sandbox terminal attaches through the container runtime, not the network (#754)"),
        ("Checked", "doctor --live reads it back on each machine")]) +
        note("So there is nothing inbound to block or list."), id_="p-wnet-inbound")
    states = wcard("The page in every state", tile_row(
        state_tile("fix", "Not recorded on mini2", "mini2&#39;s proxy runs rules from before refusals were kept. Up offers the refresh.", btn("Refresh the rules", "ghost", "rerun")),
        state_tile("fix", "Could not read build3", "build3&#39;s refusals could not be read since 14:02. The rest show; build3&#39;s count is marked unknown.", btn("Open build3", "ghost", "chev-r")),
        state_tile(None, "Egress off on a machine", "PI_EGRESS=0 on build3: nothing is refused there, so nothing shows from it.", ""),
        state_tile(None, "On the openshell venue", "The same lists go into each job&#39;s policy. Its refusals are not recorded yet.", ""),
        state_tile("fix", "Data in a name", "A part of the host matched a secret the job held and was replaced. Block it for everyone, and open the run.", ""),
        state_tile(None, "Allowed a moment ago", "Refusals from before the change stay, marked earlier, so the count does not lie.", ""),
        state_tile(None, "Many hosts", "Past 500 hosts a day, the rest are counted, not listed. A job that loops is counted once a minute per host.", ""),
        state_tile(None, "As a viewer", "Counts only: 61 refusals of 6 hosts. No hosts, no automations, no actions.", ""),
        state_tile("ready", "Nothing refused", "No job was refused in 24 hours.", "")), id_="p-wnet-states")
    inner = (head("Fleet", "Network: what the proxy refused, and the lists that decide what each job may reach.") + views(FLEET_VIEWS, "Network", "Fleet views") +
             blocked + f'<div class="wf-cols"><div class="wf-stack">{suggest}{lists}{edit}</div><div class="wf-stack">{reach}{inbound}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Network"], inner)


CSS10 = """
.wnet-flag { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-menu { display: grid; gap: 2px; width: min(100%, 260px); margin: 8px 0 0; padding: 6px; border-radius: var(--radius-md); background: var(--surface); box-shadow: 0 0 0 1px var(--line), 0 8px 24px rgba(0,0,0,.12); }
.wnet-menu button { display: grid; gap: 2px; padding: 8px 10px; border: 0; border-radius: var(--radius-md); background: none; color: var(--ink); text-align: left; font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }
.wnet-menu button:hover, .wnet-menu button:focus-visible { background: var(--surface-2); }
.wnet-menu small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-sug { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wnet-sug li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.wnet-sug li > span { display: grid; gap: 2px; flex: 1 1 260px; min-width: 0; font-size: 14px; line-height: 20px; }
.wnet-sug small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-steps { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; counter-reset: s; }
.wnet-steps li { display: grid; gap: 2px; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 14px; line-height: 20px; }
.wnet-steps span { color: var(--ink-muted); }
#p-wnet-edit .confirm { margin: 4px 0 0; }
"""

README10 = {
    "WorkNetwork": rd("System > Fleet > Network: what the egress proxy refused, from which automation and project, and the lists that decide what each job may reach.",
                      "- **Refused in the last 24 hours**: each host with why (on no list, or on a blocklist), the automation and project it came from, how often and in how many runs, and when last. Show all, by project or by automation. **Allow** on a row asks for whom: the automation, its project or everyone; **Block** puts it on a blocklist. Each opens a preview first.\n"
                      "- **pi suggests**: an allow worth making, with the refusals behind it: pi-dispatch counting them, or an agent asking in its request. Only a person confirms; Not now hides it for 7 days.\n"
                      "- **The lists**: everyone's, each project's and each automation's allows; everyone's and each project's blocks. Change opens a list.\n"
                      "- **A list open**: add a host with its rule (a bare hostname; a leading dot covers subdomains), remove one, the change to its file, and the preview. An automation's or a project's list reaches its running jobs within 30 seconds with no reload.\n"
                      "- **What one job reaches**: everyone's list, plus its project's, plus its automation's, minus every blocklist that applies, plus the endpoints it is granted. A block wins.\n"
                      "- **From outside**: nothing reaches a job, so there is nothing inbound to block.\n"
                      "- **Every state**: not recorded on a machine, a machine that could not be read, egress off, the openshell venue, data in a name, allowed a moment ago, many hosts, as a viewer, nothing refused.",
                      ["p-wnet-refused", "p-wnet-suggest", "p-wnet-lists", "p-wnet-edit", "p-wnet-reach", "p-wnet-inbound", "p-wnet-states"],
                      "Each machine's proxy refusals, read from the proxy's own file by that machine's worker, tied to a job by the address the request came in on, scrubbed with that job's secret values, counted per host and job in Valkey for 7 days (#1416). The lists from egress-allowlist.conf, a new egress-blocklist.conf beside it, projects.json and triggers.json.",
                      "Deny by default already holds; what was missing is seeing it. A refused host is the moment a person knows what a job needs, so the allow is one click from it, at the narrowest scope that works. A blocked name can carry data a job tried to send out, so it is scrubbed and kept from viewers.", PNET),
}

CARDS10 = [
    ("WorkNetwork", 1500, 1440, "Network: what the proxy refused, and the lists that decide each job's reach", "Network", net_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS10:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS10)
        readme(name, README10[name])
    print("work first, network, written")
