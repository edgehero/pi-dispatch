"""Work first (#1352): Network, 12 Dec.

Cards:
- WorkNetwork (#1416): System > Fleet > Network: what the egress proxy refused, from which automation and project, and
  the lists that decide it: everyone's, each project's and each automation's allowlist, and a blocklist that wins over
  every allow. A refused host is allowed or blocked from its row, at a scope a person picks, after a preview. pi may
  propose an allow; only a person confirms one. Nothing reaches a job from outside, and the page says so."""
from gen_work9 import *

PNET = ("**Built (#1416)**, at `/fleet/network`, with an automation's list on its Edit tab, a project's in its Settings and "
        "everyone's here. Decided by the owner on 12 Dec: lists for everyone, each project and each automation; a "
        "blocklist that wins over every allow; a person adds, pi may propose; refused hosts scrubbed, for operators only.")


def pick(label, glyph, entries, open_=False):
    """Allow or Block on a row: whom it is for is asked first, under the button, each a press that opens its preview."""
    rows = "".join(f'<button type="button"><b>{t}</b><small>{d}</small></button>' for t, d in entries)
    return (f'<details class="wnet-pick"{" open" if open_ else ""}><summary class="btn btn--sm">{sm(glyph)}{label}</summary>'
            f'<div class="wnet-menu">{rows}</div></details>')


def allow_for(auto, project, open_=False):
    return pick("Allow", "plus", [(f"For {auto}", "its jobs only"), (f"For project {project}", f"every automation and task of {project}"), ("For everyone", "every job of every project")], open_)


def block_for(project):
    return pick("Block", "refused", [(f"For project {project}", f"every automation and task of {project}"), ("For everyone", "every job of every project")])


NET_ROWS = [
    # host, why refused, automation, project, machines, requests, runs, last, flag
    ("registry.yarnpkg.com", "on no list", "Fix frontend issues", "web", "mini1", 14, 6, "3m ago", None),
    ("fonts.googleapis.com", "on no list", "Check the pages", "web", "mini1, mini2", 31, 12, "9m ago", None),
    ("hooks.slack.com", "on billing&#39;s blocklist", "billing&#39;s fix", "billing", "build3", 9, 3, "26m ago", "project"),
    ("gist.github.com", "on everyone&#39;s blocklist", "Answer @pi in comments", "web", "mini1", 2, 1, "41m ago", "everyone"),
    ("pypi.org", "on no list", None, "docs", "mini2", 4, 2, "1h ago", None),
    ("[redacted].webhook.site", "on no list", "Triage new api issues", "api", "mini1", 1, 1, "2h ago", "data"),
]


def from_cell(auto, project, machines):
    who = f'<a class="link" href="#">{auto}</a>' if auto else "a run started by hand"
    return f'<div class="wnet-from">{who} {ptag(project)}<small class="wnet-flag">on {machines}</small></div>'


def under(words, value):
    """A cell's heading, seen where the rows stack (a phone)."""
    return f'<span class="wnet-h">{words} </span>{value}'


def net_rows(headers, rows):
    names = [name for name, _ in headers]
    return '<div class="wnet-rows">' + wt(headers, [[c if names[i] in ("Host", "Why", "From", "List", "") else under(names[i], c) for i, c in enumerate(r)] for r in rows]) + "</div>"


def net_page():
    rows = []
    for i, (host, why, auto, project, machines, n, runs, last, flag) in enumerate(NET_ROWS):
        open_run = btn("Open the run", "ghost", "chev-r")
        if flag == "data":
            hostcell = f'{code(host)}<small class="wnet-flag">a part of it may be a secret, so it was taken out</small>'
            act = open_run
        elif flag:
            hostcell = code(host)
            act = btn("Open the blocklist", "ghost", "edit") + open_run
        else:
            hostcell = code(host)
            act = (allow_for(auto, project, i == 0) if auto else pick("Allow", "plus", [(f"For project {project}", f"every automation and task of {project}"), ("For everyone", "every job of every project")])) + block_for(project) + open_run
        rows.append([hostcell, why, from_cell(auto, project, machines), f"{n}", f"{runs}", last + ('<small class="wnet-flag wnet-first">first 1d ago</small>' if i < 2 else ""), f'<div class="wnet-acts">{act}</div>'])
    blocked = wcard("Refused in the last 7 days", net_rows([("Host", False), ("Why", False), ("From", False), ("Refused", True), ("Runs", True), ("Last", False), ("", False)], rows) +
                    note("A run that asks the same host again and again counts once a minute. Allow and Block ask for whom, and each opens a preview first.") + note("Secrets are taken out of a host before it is stored, and only operators read one.") +
                    note("7 more requests could not be tied to one run, so their hosts are not kept: a proxy or a clock that had just started, or a run whose secrets were not at hand."),
                    id_="p-wnet-refused", sub="61 requests to 6 hosts, on 3 machines",
                    end='<nav class="seg" aria-label="Group by"><a href="#" aria-current="page">All</a><a href="#">By project</a><a href="#">By automation</a></nav>')
    suggest = wcard("Worth a look", f"""<ul class="wnet-sug">
  <li><span><b>Allow registry.yarnpkg.com for Fix frontend issues</b><small>No list has it, and 6 of its runs were refused there.</small></span>{btn("Preview", "", "eye")}</li>
  <li><span><b>Allow fonts.googleapis.com for Check the pages</b><small>No list has it, and 12 of its runs were refused there.</small></span>{btn("Preview", "", "eye")}</li>
</ul>""" + note("pi-dispatch counts: 3 runs of one automation refused at one host. Nothing opens before a person confirms it."), id_="p-wnet-suggest")
    lists = wcard("The lists", net_rows([("List", False), ("Allows", False), ("Blocks", False), ("Applies to", False), ("", False)], [
        ["Everyone", "12 hosts: api.anthropic.com, .github.com and 10 more", "gist.github.com", "every job", btn("Change", "ghost", "edit")],
        [ptag("web"), "cdn.jsdelivr.net, unpkg.com", "nothing", "web&#39;s automations and tasks", btn("Change", "ghost", "edit")],
        [ptag("billing"), "nothing", "hooks.slack.com", "billing&#39;s automations and tasks", btn("Change", "ghost", "edit")],
        ["Fix frontend issues", "storybook.js.org", "nothing: it only allows", "its jobs", btn("Change", "ghost", "edit")],
        ["billing&#39;s fix", "api.stripe.com", "nothing: it only allows", "its jobs", btn("Change", "ghost", "edit")]]) +
        fold("Give another its own list", '<div class="tk__acts">' + "".join(btn(t, "ghost") for t in ("api", "docs", "infra", "Check the pages", "Triage new api issues", "Answer @pi in comments")) + "</div>", sub="3 projects, 5 automations") +
        note("Everyone&#39;s is as this console&#39;s folder has it. Each machine has its own copy, and a change is asked of each."),
        id_="p-wnet-lists")
    edit = wcard("Fix frontend issues: hosts its jobs may also reach", f"""<ul class="wnet-list"><li>{code("storybook.js.org")}{btn("Take off", "ghost")}</li></ul>
  <div class="wnet-add"><div class="field"><label for="wnet-add">Allow more hosts</label><input class="input" id="wnet-add" value="registry.yarnpkg.com"><span class="field__hint">One or more, with a space between. A leading dot takes the subdomains too: .yarnpkg.com. No address, port or path. 32 at most.</span></div>{btn("Preview", "", "plus")}</div>""" +
        confirm("danger", "Allow registry.yarnpkg.com for Fix frontend issues", [
            "Its jobs may reach it, on port 443 and on 80 for plain HTTP: what they hold can be sent there",
            "Jobs that run now have it within 30 seconds; a job on OpenShell from its next run",
            "A connection that is already open stays open until it ends",
            "Audited as egress-allow, with your name"], "Take registry.yarnpkg.com off the list again", "Allow 1 host"),
        id_="p-wnet-edit", sub="triggers.json, row 1")
    reach = wcard("What a job reaches", f"""<ol class="wnet-steps">
  <li><b>Everyone&#39;s list</b><span>12 hosts</span></li>
  <li><b>and its project&#39;s</b><span>web: cdn.jsdelivr.net, unpkg.com</span></li>
  <li><b>and its automation&#39;s</b><span>Fix frontend issues: storybook.js.org</span></li>
  <li><b>but nothing on a blocklist</b><span>everyone&#39;s: gist.github.com. web&#39;s: nothing</span></li>
  <li><b>and what it is granted</b><span>private endpoints and the model servers its models dial, apart from these lists</span></li>
</ol>""" + note("A block wins over every allow. Two shapes pass: a tunnel to port 443, or a plain request to port 80.") + note("A machine without an egress policy uses none of this: its jobs reach every host."),
                  id_="p-wnet-reach", sub="a job of Fix frontend issues, in web")
    inbound = wcard("From outside", props([
        ("Ports", "none is published, on a job&#39;s container or on the proxy"),
        ("Network", "a job is on a network of its own, whose one way out is the proxy"),
        ("Terminals", "a sandbox terminal attaches through the container runtime, not the network"),
        ("Checked by", "doctor --live, on each machine")]) +
        note("Nothing connects to a job from outside, so there is nothing inbound to allow or block. This page changes nothing about that."), id_="p-wnet-inbound")
    states = wcard("The page in every state", tile_row(
        state_tile("fix", "Not recorded on mini2 yet", "Its proxy is from before this release, so what it refuses is not kept and is not in the count.", code("pi-dispatch up") + '<small class="wnet-flag">on mini2: makes its proxy again, once, which ends the connections of the jobs that run then</small>'),
        state_tile("fix", "Whether build3 records is not known", "Its proxy did not answer its worker, or its worker is older. The count may be too low.", btn("Open build3", "ghost", "chev-r")),
        state_tile(None, "No egress policy on build3", "Its jobs reach every host, so nothing is refused there and no list holds.", ""),
        state_tile(None, "OpenShell on mini2", "The same lists go into each job&#39;s policy. What it refuses there is not recorded.", ""),
        state_tile("fix", "Could not read what was refused", "Valkey did not answer. What was refused is not known, which is not the same as nothing.", ""),
        state_tile(None, "A list has it by now", "The refusals from before stay for 7 days, and the row says that a list has the host by now.", ""),
        state_tile("fix", "Which automation is not known", "Written down before this release, or two automations fit the run. No Allow for the automation is offered.", ""),
        state_tile(None, "Many hosts", "Past 500 hosts a day, or 100 of one run, the rest are counted and not listed.", ""),
        state_tile(None, "As a viewer", "Numbers only: 68 requests, 6 hosts. No host, no list, no button.", ""),
        state_tile("ready", "Nothing refused", "Every proxy records, and none refused a request in 7 days.", "")), id_="p-wnet-states")
    run = wcard("On a run&#39;s page: hosts it was refused", wt([("Host", False), ("Why", False), ("Last", False)], [
        [code("registry.yarnpkg.com"), "on no list", "3m ago"]]) + acts(btn("Allow or block on Fleet &gt; Network", "ghost", "chev-r")) +
        note("What this run asked for and did not get. A viewer reads how many."), id_="p-wnet-run", sub="gh-77b1")
    ask = wcard("On a request: pi asks to reach a host", say("I need the package registry to run the tests. May I reach it?") + f"""<ul class="wnet-list"><li>{code("registry.yarnpkg.com")}<small class="wnet-flag">on no list</small></li></ul>""" +
        acts(btn("Allow and answer", "", "plus")) + note("One press, after a preview: the host goes on the list of the automation that goes on with this, and pi is told so. Nothing is open before that.") +
        note("It stays on that list until a person takes it off, on Fleet &gt; Network.") + note("Where a host was left out: 1 host it asked to reach left out: a part of it may be a secret.") + note("An answer in your own words opens nothing, and neither does a comment, an answer rule or a council."),
        id_="p-wnet-ask", sub="asked by Fix frontend issues")
    inner = (head("Fleet", "Network: what the proxy refused, and the lists that decide what each job may reach.") + views(FLEET_VIEWS, "Network", "Fleet views") +
             blocked + f'<div class="wf-cols"><div class="wf-stack">{suggest}{lists}{edit}</div><div class="wf-stack">{reach}{inbound}</div></div>' + states + f'<div class="cards-2">{run}{ask}</div>')
    return wshell("Fleet", ["System", "Fleet", "Network"], inner)


CSS10 = """
#p-wnet-edit .confirm { margin: 4px 0 0; }
"""

README10 = {
    "WorkNetwork": rd("System > Fleet > Network: what the egress proxies refused, from which automation, project and machine, and the lists that decide what each job may reach.",
                      "- **Refused in the last 7 days**: each host with why (on no list, on a blocklist, another port), the automation, project and machines it came from, how often, in how many runs, and when first and last. All, by project or by automation. **Allow** on a row asks for whom: the automation, its project or everyone; **Block** the same for a project or everyone. Each opens a preview first. What was counted without a name says so and why.\n"
                      "- **Worth a look**: a host no list has that three runs of one automation were refused at. A proposal: a person confirms it or leaves it.\n"
                      "- **The lists**: everyone's, each project's and each automation's allows; everyone's and each project's blocks. Change opens one.\n"
                      "- **A list open**: take a host off, add one or more, and the preview.\n"
                      "- **What a job reaches**: everyone's list, its project's and its automation's, but nothing on a blocklist that applies, and the endpoints it is granted.\n"
                      "- **From outside**: nothing connects to a job, so there is nothing inbound to block.\n"
                      "- **On a run's page**: the hosts that run was refused. **On a request**: hosts pi asks to reach (`egressHosts`), opened by one press after a preview, by a person alone; how many were left out as a possible secret, never which.\n"
                      "- **Every state**: not recorded on a machine, not known, no egress policy, OpenShell, not read, on a list by now, which automation is not known, many hosts, as a viewer, nothing refused.",
                      ["p-wnet-refused", "p-wnet-suggest", "p-wnet-lists", "p-wnet-edit", "p-wnet-reach", "p-wnet-inbound", "p-wnet-states", "p-wnet-run", "p-wnet-ask"],
                      "Each machine's proxy refusals, read from the proxy's own log by that machine's worker, tied to a run by the address the request came in on, scrubbed with that run's secrets, counted in Valkey for 7 days. The lists from egress-allowlist.conf, egress-blocklist.conf, projects.json and triggers.json.",
                      "Deny by default already holds; what was missing is seeing it. A refused host is the moment a person knows what a job needs, so the allow is one press from it, at the narrowest scope that works. A refused name can carry data a job tried to send out, so it is scrubbed and kept from viewers.", PNET) + """
**Changed while building it (#1416).** The count is of 7 days, as it is kept, not of 24 hours. Not now is gone from a proposal: it leaves by itself once a list has the host, or 7 days after the last refusal. A row whose host is partly taken out offers no block: the name that would be blocked is not known. Refresh the rules is a command to run on the machine, since making a proxy again ends the connections of running jobs. A saved conversation goes on under the automation its reply goes through, so that one's list gets the host, and the preview says so where it is not the one that asked. The answer pi gets names no host: it is quoted in a comment on the issue.
""",
}

CARDS10 = [
    ("WorkNetwork", 1500, 1440, "Network: what the proxies refused, and the lists that decide what each job may reach", "Network", net_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS10:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS10)
        readme(name, README10.get(name))
    print("work first, network, written")
