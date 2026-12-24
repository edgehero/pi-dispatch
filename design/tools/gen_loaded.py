"""What a project's runs loaded: pi and its image, the model, extensions, skills and MCP servers, as the runs had them.

What a job loads depends on the host's overlay and staged packages, the repository at its base commit, the trigger and the
image, and each of those changes on its own. So the page reads the runs' own records and says when runs of one project
differ by host. One line per kind, and the details fold.

One card: ProjectLoads, the project page's What its runs load. A run's own list was RunLoaded's and LoadedStates', whose words
are WorkRun's What it loaded now (#1360), and their cards went with it."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def state_line(tone, icon, text):
    return f'<span class="ld-st tone-{tone}">{ic(icon, "ic ic--sm")}<span>{text}</span></span>'


# The console never reads this folder at runtime, so the rules it will paste must stand apart from the rules only the
# card's sample pages need. LOADED_CSS is what the console ships for these panels, and it names no c2- class: those
# rules live in gen_config2's COMMON_CSS and the console ships none of them, so a pasted panel would lose its layout on
# a page that looks fine here. LOADED_CARD_CSS is the rest of the sample page.
LOADED_CSS = """
.ld-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.ld-st .ic { margin-top: 2px; }
.ld-st > span { min-width: 0; overflow-wrap: anywhere; }
.ld-st .code, .ld-v .code, .ld-more .code, .ld-foot .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ld-top { display: block; margin-bottom: var(--space-4); font-size: 14px; }
.ld-top small { display: block; margin-top: 2px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
/* A way to where a problem is fixed can name a host or a commit, and a button's own rule keeps it on one line whatever its width.
   Here it wraps, in a corner a second line fits. */
.ld-top .btn { height: auto; min-height: 30px; max-width: 100%; padding-block: 4px; border-radius: var(--radius-md); white-space: normal; overflow-wrap: anywhere; }
.ld-top .btn { margin: 2px 6px 2px 0; }
/* The record's names stand in the headline too: its target and flow. */
#p-headline { overflow-wrap: anywhere; }
/* "Completed, without its flow and with 2 failed extensions" is wider than a phone, and a badge's own rule holds it on one line. */
#p-headline .badge, #p-proj-recent .badge { height: auto; min-height: 24px; padding-block: 2px; white-space: normal; }
.ld-list { display: grid; gap: 12px; }
.ld-row { display: grid; grid-template-columns: 128px minmax(0, 1fr); gap: 2px 14px; align-items: baseline; font-size: 14px; line-height: 20px; }
.ld-k { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--ink-muted); }
.ld-k .ic { flex: none; }
.ld-v { min-width: 0; color: var(--ink); overflow-wrap: anywhere; }
.ld-v b { font-weight: 650; overflow-wrap: anywhere; }
.ld-v small { display: block; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.ld-more { margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--line); }
.ld-more summary { cursor: pointer; font-size: 13px; color: var(--ink-muted); }
.ld-more .tbl-wrap { margin-top: var(--space-3); }
.ld-foot { display: flex; gap: 8px; align-items: flex-start; margin-top: var(--space-4); font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.ld-foot .ic { flex: none; margin-top: 2px; }
.ld-host td { vertical-align: top; }
.ld-top .link, .ld-fold td, .ld-host td { overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .ld-row { grid-template-columns: minmax(0, 1fr); }
  /* The bundle's stacked row is a shrinking column beside an auto one. A long name in the auto column takes the whole
     width and leaves the kind laid over it, so the kind gets its own line and the name the shrinking column. These
     select on .tbl--stack and name no card rule, because the console pastes this block beside the bundle alone. */
  .tbl--stack.ld-fold td:first-child { grid-column: 1 / -1; font-size: 12px; font-weight: 650; color: var(--ink-muted); }
  .tbl--stack.ld-fold .ld-fold__n { grid-column: 1; min-width: 0; overflow-wrap: anywhere; }
  .tbl--stack.ld-fold td:empty { display: none; }
}
"""

LOADED_CARD_CSS = """
.code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.ld-lead { display: flex; gap: 8px; align-items: flex-start; margin-bottom: var(--space-4); font-size: 13px; line-height: 20px; color: var(--ink-muted); }
.ld-lead .ic { flex: none; margin-top: 2px; }
.ld-h3 { margin: var(--space-6) 0 var(--space-3); font-size: 15px; font-weight: 700; }
@media (max-width: 1100px) { .cols { grid-template-columns: minmax(0, 1fr); } }
"""

CSS = COMMON_CSS + LOADED_CSS + LOADED_CARD_CSS


def row(icon, label, value, more=""):
    small = f"<small>{more}</small>" if more else ""
    return f'<li class="ld-row"><span class="ld-k">{ic(icon, "ic ic--sm")}{label}</span><span class="ld-v">{value}{small}</span></li>'


# ---------------------------------------------------------------- ProjectLoads: the project page's What its runs load
def run_link(job):
    return f'<a class="link code" href="#">{job}</a>'


def loads_card():
    top = (f'<p class="ld-top">{state_line("attention", "attention", "Runs differ by host: build3 also loads git-guard from its overlay.")} '
           f'<a class="link" href="#">Open build3</a></p>')
    lines = "".join([
        row("box", "pi", f'pi 1.5.0 in {code("pi-job:4.3.1")}', "all 21 recorded runs"),
        row("bolt", "Models", "anthropic / claude-sonnet-5-5", "all 21 recorded runs"),
        row("layers", "Extensions", "pi-lint 1.4.2, pi-test-runner 0.9.0", "from each host’s newest run able to show them, and git-guard on build3; 3 did not load or were not recorded"),
        row("skill", "Flows", f'{code("fix")} in 15, {code("review")} in 6', "fix from acme/billing’s .pi/skills; review from the overlay"),
        row("plug", "MCP", "none", "no recorded run names a server"),
        row("refused", "Missing", "nothing", "no record says a run lacked its flow or an extension, or was stopped by an MCP server"),
        row("minus", "Not read", "3 of 24 runs", f"{run_link('gh-e9a0')} was refused before its container started; {run_link('gh-4a7e')}’s runner did not say what it loaded; an older release wrote {run_link('gh-c3f8')}’s record"),
        row("skill", "Used", f'{code("fix")} in 15 runs, {code("review")} in 6 runs, {code("db-migrate")} in 2 runs', "of the 21 runs that say which skills they used"),
    ])
    hosts = [
        [(f'<b class="code">build3</b> {venue("podman")}', ""), ("18", "num"), ("15", "num"),
         ('pi-lint 1.4.2, pi-test-runner 0.9.0, git-guard <span class="muted">(overlay)</span>', "wide"),
         (code("fix"), "")],
        [(f'<b class="code">mini2</b> {venue("local")}', ""), ("6", "num"), ("6", "num"),
         ("pi-lint 1.4.2, pi-test-runner 0.9.0", "wide"),
         (code("review"), "")],
    ]
    tbl = table([("Host", ""), ("Runs", "num"), ("Recorded", "num"), ("Extensions", ""), ("Flow", "")], hosts, cls="tbl ld-host", caption="What billing’s runs load, by host", stack=True)
    foot = (f'<p class="ld-foot">{ic("info", "ic ic--sm")}<span>From the records of its runs in the last 7 days. A host’s pi, packages and overlay are from its newest run able to show each, and are that host’s own, '
            f'so runs of one project can load different things on different hosts.</span></p>')
    return card("What its runs load", top + f'<ul class="ld-list">{lines}</ul>' + f'<div class="ld-more">{tbl}</div>' + foot,
                sub="24 runs in the last 7 days", id_="p-proj-loads")


def loads_incomplete_card():
    top = (f'<p class="ld-top">{state_line("attention", "attention", "Read from 9 of its 24 runs in the last 7 days, so runs may differ in ways this does not show.")}'
           f'<small>15 did not load or were not recorded: 12 from an older release, 2 refused, 1 whose runner did not say.</small></p>')
    lines = "".join([
        row("box", "pi", f'pi 1.5.0 in {code("pi-job:4.3.1")}', "the 9 recorded"),
        row("layers", "Extensions", "pi-lint 1.4.2, pi-test-runner 0.9.0, git-guard", "from its newest run able to show them; 15 did not load or were not recorded"),
        row("refused", "Missing", "nothing in the 9 recorded", "a run with no record cannot say"),
    ])
    return card("What its runs load", top + f'<ul class="ld-list">{lines}</ul>', sub="24 runs in the last 7 days", id_="p-proj-loads-incomplete")


def loads_same_card():
    top = f'<p class="ld-top">{state_line("ok", "done", "Runs load the same on each host: mini1 and mini2.")}</p>'
    lines = "".join([
        row("box", "pi", f'pi 1.5.0 in {code("pi-job:4.3.1")}', "every recorded run"),
        row("layers", "Extensions", "pi-lint 1.4.2, pi-test-runner 0.9.0", "from each host’s newest run able to show them"),
    ])
    foot = f'<p class="ld-foot">{ic("info", "ic ic--sm")}<span>A host’s pi, packages and overlay are from its newest run able to show each, so an update every host took is no difference.</span></p>'
    return card("What its runs load", top + f'<ul class="ld-list">{lines}</ul>' + foot, sub="8 runs in the last 7 days", id_="p-proj-loads-same")


def loads_none_card():
    top = f'<p class="ld-top">{state_line("idle", "minus", "Nothing to read: no run of this project recorded what it loaded in the last 7 days.")}<small>Either none ran, or an older release wrote their records.</small></p>'
    return card("What its runs load", top, sub="0 runs in the last 7 days", id_="p-proj-loads-none")


def project_page():
    M = [("github:acme/billing", "git", "repository", "18 runs this week", "15:30 UTC"),
         ("gitlab:acme/billing-ui", "git", "repository", "6 runs this week", "13:49 UTC")]
    members = card("Members", '<ul class="rows">' + "".join(
        f'<li class="rowpill">{ic(i, "ic ic--sm")}<b class="code">{E(n)}</b><span>{k}</span><span class="end">{r} · last {l}</span></li>' for n, i, k, r, l in M) + "</ul>",
        id_="p-proj-members", sub="2 repositories")
    trg = card("Triggers that ran here", f"""<ul class="rows">
  <li class="rowpill">{ic('comment', 'ic ic--sm')}<b>3</b><span>comment {code('"@pi"')} → fix</span><span class="end">9 runs</span></li>
  <li class="rowpill">{ic('pr', 'ic ic--sm')}<b>4</b><span>pull request on gitlab → review</span><span class="end">2 runs</span></li>
</ul>""", id_="p-proj-triggers", sub="last 24 hours")
    lead = (f'<p class="ld-lead">{ic("info", "ic ic--sm")}<span>A new card on the project page, beside the ones ProjectDetail draws. '
            f'The rest of the page is unchanged.</span></p>')
    # The other three states carry the console's own sub, as runs in the last 7 days, so what tells them apart is said above each.
    states = (f'<h3 class="ld-h3">While most runs have no record</h3>{loads_incomplete_card()}'
              f'<h3 class="ld-h3">On web, when no host differs</h3>{loads_same_card()}'
              f'<h3 class="ld-h3">On shop, with no record</h3>{loads_none_card()}')
    inner = lead + f'<div class="cols"><div class="stack">{loads_card()}{states}</div><div class="stack">{members}{trg}</div></div>'
    sub = f'<span class="c2-lead">{tag("billing")}<span class="muted">2 members · id</span><span class="code">billing</span><span class="muted">in</span><span class="code">…/deploy/projects.json</span></span>'
    return shell("Projects", section_tabs("Project views", PROJECT_TABS, "Settings") + inner, "billing", sub=sub, end=btn("Open in Runs", "", "runs", sm=False), back="Projects")


# The Members rows wrap beside this card at 1440 as well as on a phone, and a pill's curve only holds one line: wrapped
# text sits in its corner. So the radius and padding hold at every width.
PROJECT_CSS = """
#p-proj-members .rowpill { min-width: 0; flex-wrap: wrap; padding: 8px 12px; border-radius: var(--radius-md); }
#p-proj-members .rowpill .end { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; font-size: 12px; }
@media (max-width: 760px) { #p-proj-members .rowpill .end { margin-left: 26px; } }
"""


# ---------------------------------------------------------------- READMEs
README = {
"ProjectLoads": """
The project page's **What its runs load**: what its runs had in the last 7 days, one line per kind, and a warning when runs of one project load different things on different hosts.

**How a person uses it.**
- **The top line** says what differs. Here build3's overlay adds git-guard, so the 15 recorded runs of acme/billing on build3 load an extension the 6 on mini2 do not. *Open build3*. A host's fact comes from the newest of its runs able to show that fact: pi and its image from its newest run on the host's own image, its packages from its newest run that did not withhold them, was no canary and kept their whole list, and its overlay from its newest run with the overlay open and its whole list kept. So a host that ran 1.4.2 and then 1.4.3 has 1.4.3 whichever trigger ran last, and a routine Adopt is no difference.
- **One line per kind:** pi and image, models, extensions, flows and where each was found, MCP servers, what was missing, and the runs it could not read. Extensions says what each host's newest run able to show them had, and the rest count recorded runs: of the 18 on build3, gh-e9a0 was refused before its container started, gh-4a7e's runner did not say what it loaded, and an older release wrote gh-c3f8's record. A record cannot tell why a runner did not say (an older image, a runner that died), so none is claimed; a cancel with a live runner does write its line, on SIGTERM, so cancelled alone does not mean not recorded.
- **By host:** a table of each host's runs, how many of them are recorded, the extensions its newest runs able to show them had, and the flows.
- **Used** (an operator's): the skills the runs read, the most used first, each with how many of the runs that say used it; "not known" where no run's job image says.
- **While most runs have no record** (`p-proj-loads-incomplete`): the same card, whose top line says how few it read and why, and that runs may differ in ways it does not show. It claims no sameness on what it cannot read, and says why for each host it cannot. A difference between two hosts it did read stands, however few runs that was: the card above then says how few under its top line. A run with no agent loads nothing, so the card leaves it out and says how many it left out.
- **When no host differs** (`p-proj-loads-same`): one green line naming the hosts, on web, whose 8 runs in the last 7 days are all it counts. It is green only with nothing missing: when a run lacked its flow or an extension, or an MCP server stopped it, Missing says so and the line takes the attention tone, however well the hosts agree.
- **When nothing has a record** (`p-proj-loads-none`): one muted line, on shop, saying so, with no rows to read.

**Panels.** `p-proj-loads`, and `p-proj-loads-incomplete`, `p-proj-loads-same` and `p-proj-loads-none` (the same panel in those states), beside ProjectDetail's panels.

**The server provides.** Nothing new beyond RunLoaded's `loaded` field: the page groups its runs' records by host.

**Who sees what.** As the rest of the project page. A viewer reads the same words, and the top line has no *Open build3* (LoadedStates draws the same rule).

**Why it works this way.**
- **A project spans hosts,** and each host has its own overlay and staged packages. A difference by host is the one thing no single run page shows.
- **From records, not configuration,** so it shows what happened, including after an Adopt that one host missed.
- **The last 7 days, rolling.** A calendar week would empty this card every Monday, when a person is most likely to ask what ran over the weekend. Members, under it, stays this week from Monday 00:00 UTC (`costsSinceMs("week")`) and says so, so the two can differ; here 18 and 6 add up to this card's 24 because nothing of billing's ran earlier.
- **A model canary and a restricted run say nothing of a host's overlay,** which they have shut by their kind. A package canary is an ordinary job on its host's switch, fired by hand from a cron trigger, so its overlay is its host's; only its candidate stays out.
- **The image id is not a difference.** The image id on this host; two local builds of one tag differ, so it never counts as a host difference.

**Fixture note.** billing, its two repositories with 18 and 6 runs this week, its triggers' 9 and 2 runs in the last 24 hours, build3 for acme/billing, mini2 for acme/billing-ui, and gh-e9a0, gh-4a7e and gh-c3f8 are as on ProjectDetail, LoadedStates and in the fixture. Sample: git-guard in build3's overlay, review in the overlay (as on TriggerEnvironment), the incomplete card's 9 of 24 and its split, which are all build3's and so hold git-guard, the same and none states on web and shop, and pi 1.5.0 in pi-job:4.3.1 (RunLoaded's note says why).
""",
}


if __name__ == "__main__":
    write("ProjectLoads", card_marker("Configuration", 1100, 1440, "The project page’s What its runs load: one line per kind, and a warning when runs differ by host"),
          "billing, what its runs load", project_page(), CSS + PROJECT_CSS)
    for name, text in README.items():
        readme(name, text)
    print("loaded cards written")
