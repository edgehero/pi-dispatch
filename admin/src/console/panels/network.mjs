/**
 * Fleet's Network (issue #1416, the WorkNetworkCalm card): what the egress proxies refused in seven days, with an Allow or a Block from its
 * row, and every list that decides what a job may reach. Read from the workers' own count (`refusedHosts`, INT-EGRESS-REFUSALS-KEY) and
 * from the lists' files as they are now, so a Confirm shows on the next page of every console of this folder.
 *
 * NEVER A ZERO NOBODY COUNTED. A proxy from before this release records nothing, a machine may not say, and a read may fail: each is its
 * own sentence, and "nothing was refused" is said only where every proxy says that it records. What was refused without a name, and what
 * was past a day's most, is counted beside the hosts.
 *
 * Nothing connects to a job from outside, so there is nothing inbound to allow or block, and the page says that it changes nothing there.
 *
 * THE PAGE (issues #1714 and #1875, the WorkNetworkCalm card): `p-wnc-ref`, each site that is still closed on a line of its own, what a To do
 * waits for first and then by the runs that missed it, with Allow…, whose preview opens under that line; a search over every site of the seven days; `p-wnc-reach`, what one job may reach, added up; `p-wnc-lists`, each list with something on it;
 * `p-wnc-in`, that nothing comes in. What its lines open, on this page and only while the address names it: every refused host as a
 * table, what is worth a look, the lists in full, one list open, how they come together, From outside in full, and the machines.
 */
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, tile, wfCard } from "./automation-page.mjs";
import { hrefOf } from "../addresses.mjs";
import { RUN_ID_RE, changesOffered, plural } from "./common.mjs";
import { hostHref, linkHost, list, moreLink, note, operatorOf, said, tableOf } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { NETWORK_WORDS, ago, automationNamed, code, hostsText, listAt, listEditor, listNoChange, networkHref, networkOf, whyRefused } from "./network-parts.mjs";
import { sinceHtml } from "./network-any.mjs";
import { projectTag } from "./runs.mjs";
import { refusedSites } from "../../egress-view.mjs";

/** The page's own words, for the ledger and the tests. */
export const NETWORK_PAGE_WORDS = Object.freeze({
  refused: "Refused in the last 7 days",
  about: ["A run that asks the same host again and again counts once a minute. Allow and Block open a preview first, which asks for whom.", "Secrets are taken out of a host before it is stored, and only operators read one."],
  viewer: "Which hosts, from which run and automation, is an operator's to read.",
  hidden: "a part of it may be a secret, so it was taken out",
  nothing: "Every proxy records what it refuses, and none has refused a request in 7 days.",
  some: "Nothing is recorded in 7 days, and not every machine records what its proxy refuses, so there may be more.",
  none: "Not recorded yet: no machine's proxy records what it refuses, so nothing here says that nothing was.",
  off: "No machine that runs now has an egress policy, so nothing is refused and no list holds.",
  unknown: "Nothing is recorded in 7 days, and whether the proxies record what they refuse is not known.",
  tooLow: "Not every machine records what its proxy refuses, so these numbers may be too low. The machines below say which.",
  suggest: "pi-dispatch counts: 3 runs of one automation refused at one host. Nothing opens before a person confirms it.",
  maybeOpen: "A file that holds lists could not be read, so a site that is open by now may stand here as closed.",
  listsNotKnown: "Not known: a file that holds lists could not be read, so whether a list has a refused host by now is not known either.",
  noSuggest: "No host that is known was refused to 3 runs of one automation without a list having it.",
  inbound: "Nothing connects to a job from outside, so there is nothing inbound to allow or block. This page changes nothing about that.",
});
const DRAWN = 50;
const DRAWN_MOST = 500;
/**
 * Allow… or Block… on a line (issue #1875): one press, whose preview opens under that line with for whom to open it, the narrowest thing that
 * helps the next job picked: the project, else the automation, else everyone. Its form sends what each choice of it needs, so picking another
 * is the same form with another `level` (`egress-actions.mjs` `choicesOf`). Null where no list can take the host.
 */
function lineForm(view, row) {
  const change = row.allowFor.length > 0 ? "allow" : "block", levels = change === "allow" ? row.allowFor : row.blockFor;
  if (levels.length === 0 || !changesOffered(view)) return null;
  return ui.actForm({
    action: `egress-${change}`, label: html`${change === "allow" ? "Allow…" : "Block…"}<span class="sr"> ${row.host}</span>`,
    hidden: [["level", levels[0]], ["levels", levels.join(" ")], ...(row.project === null ? [] : [["project", row.project]]), ...(levels.includes("automation") ? [["index", row.allow.index, "int"], ["pageDigest", row.allow.pageDigest]] : []), ...(RUN_ID_RE.test(String(row.lastRun)) ? [["run", row.lastRun]] : []), ["names", row.host]],
  });
}
const openRun = (row) => (RUN_ID_RE.test(String(row.lastRun)) ? ui.btn({ kind: ["ghost", "sm"], label: html`Open the run<span class="sr"> ${row.lastRun}</span>`, href: hrefOf("run", { id: row.lastRun }) }) : null);
/** The list that shuts a host out, as a button to it, or null. */
function itsList(row) {
  const list = row.reason === "blocked-everyone" ? "everyone" : row.reason === "blocked-project" && row.project ? `project-${row.project}` : null;
  return list === null ? null : ui.btn({ kind: ["ghost", "sm"], label: html`Its list<span class="sr">, which blocks ${row.host}</span>`, href: networkHref({ list }, "#p-wnc-edit") });
}

/** What a row says of an automation it cannot link: that it is gone only where the triggers file was read. */
const lostWords = (view, row) => `${row.automation.id ?? row.automation.flow ?? "an automation"}${row.of === "unsure" ? ", but which automation is not known" : networkOf(view)?.lists?.automations ? ", which is no longer there" : ""}`;
const fromHtml = (view, row) => html`<div class="wnet-from">${row.automation === null ? "a run no automation started" : row.index === null ? lostWords(view, row) : html`<a class="link" href="${networkHref({ list: `automation-${row.index}` }, "#p-wnc-edit")}">${automationNamed(view, { index: row.index, ...row.automation })}</a>`}${row.project ? html` ${projectTag(row.project, view)}` : html`<span class="muted">, no project</span>`}<small class="wnet-flag">${list(row.machines).length === 0 ? "machine not recorded" : `on ${listed(row.machines)}`}</small></div>`;

/** A cell under its own heading, which is seen where the rows stack: on a phone a row's buttons are not behind a sideways scroll. */
const under = (words, value) => html`<span class="wnet-h">${words} </span>${value}`;
const stacks = (table) => html`<div class="wnet-rows">${table}</div>`;

function rowCells(view, row) {
  const flags = [row.hidden ? NETWORK_PAGE_WORDS.hidden : null, row.since === "allowed" && row.reason !== "port" ? "a list allows it by now" : row.since === "blocked" && !String(row.reason).startsWith("blocked") ? "a list blocks it by now" : null].filter(Boolean);
  return [
    html`${code(row.host)}${flags.map((words) => html`<small class="wnet-flag">${words}</small>`)}`, said(whyRefused(row)), fromHtml(view, row), under("Refused", String(row.count)), under("Runs", String(row.runs)), html`${under("Last", ago(view, row.last))}${Number.isSafeInteger(row.first) && row.last - row.first >= 60_000 ? html`<small class="wnet-flag wnet-first">first ${ago(view, row.first)}</small>` : null}`,
    html`<div class="wnet-acts" data-slot-line>${lineForm(view, row) ?? itsList(row)}${openRun(row)}</div>`,
  ];
}

/** The rows under their project's or automation's heading, each group by its latest refusal. */
function grouped(view, rows, by) {
  const groups = new Map();
  for (const row of rows) {
    const key = by === "project" ? row.project ?? "" : row.index !== null ? `i${row.index}` : row.automation ? `g${JSON.stringify(row.automation)}` : "";
    if (!groups.has(key)) groups.set(key, { group: by === "project" ? row.project ?? "No project" : row.index !== null ? automationNamed(view, { index: row.index, ...row.automation }) : row.automation ? lostWords(view, row) : "Runs no automation started", rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].flatMap((g) => [{ group: g.group }, ...g.rows.map((row) => rowCells(view, row))]);
}
const HEADS = Object.freeze(["Host", "Why", "From", { words: "Refused", num: true }, { words: "Runs", num: true }, "Last", { name: "What you can do" }]);
const emptyWords = (recorded) => ({ all: NETWORK_PAGE_WORDS.nothing, some: NETWORK_PAGE_WORDS.some, none: NETWORK_PAGE_WORDS.none, off: NETWORK_PAGE_WORDS.off })[recorded] ?? NETWORK_PAGE_WORDS.unknown;

const REFUSED_FIRST = 4;
const GROUPS_FIRST = 8;
/** The most sites the search looks through: seven days keep 3,500 hosts at most, and a line of one is about a kilobyte. */
const SITES_SEARCHED = 1500;
const LISTS_FIRST = 5;
/** The sites that are still closed, added up by the project or automation that missed them, the one that missed most first. */
function added(view, sites, by) {
  const groups = new Map();
  for (const { host, rows } of sites) for (const row of rows) {
    const name = by === "project" ? row.project ?? "No project" : row.index !== null ? automationNamed(view, { index: row.index, ...row.automation }) : row.automation ? lostWords(view, row) : "Runs no automation started";
    groups.set(name, (groups.get(name) ?? new Set()).add(host));
  }
  return [...groups].map(([name, hosts]) => ({ name, sites: hosts.size })).sort((a, b) => b.sites - a.sites);
}

/** The machines whose proxy does not hold every list, or answers no to every host (`proxyTile`'s words): what is refused there is not what the lists say. */
const NOT_HELD = Object.freeze(["blocklist", "helper", "stale", "unreadable"]);
function notHeldWords(net) {
  const names = list(net.machines).filter((m) => m.name !== null && list(m.lists).some((l) => NOT_HELD.includes(l.word))).map((m) => m.name);
  return names.length === 0 ? null : `The lists do not hold on ${names.length === 1 ? names[0] : plural(names.length, "machine")}`;
}

/** `p-wnc-ref`: the hosts refused most in seven days, an operator's to read; the numbers for everyone else. */
export function networkShort(view) {
  const net = networkOf(view);
  const title = NETWORK_PAGE_WORDS.refused;
  if (net === null || net.counts?.read !== "whole") return wfCard({ title, body: ui.banner({ status: "attention", sm: true, title: "Not read", body: NETWORK_WORDS.unread }) });
  const { requests, hosts, recorded } = net.counts;
  const unheld = notHeldWords(net);
  const states = (words) => html`<a class="cl-more" href="#p-wnc-states">${words}</a>`;
  if (requests === 0) return wfCard({ title, body: html`${note(emptyWords(recorded))}${states(unheld ?? "The machines")}` });
  const low = html`${recorded === "all" ? null : states(recorded === "off" ? "From before: no machine has an egress policy now" : "These may be too low: not every machine records")}${unheld === null ? (recorded === "all" ? states("The machines") : null) : states(unheld)}`;
  const sub = `${net.floor?.requests ? "at least " : ""}${plural(requests, "request")}`;
  if (!operatorOf(view) || !Array.isArray(net.rows)) return wfCard({ title, sub, body: html`${note(`${hosts === 0 ? "To hosts that are not known." : `To ${net.floor?.hosts ? "at least " : ""}${plural(hosts, "host")}.`} ${NETWORK_PAGE_WORDS.viewer}`)}${low}` });
  const by = view.query?.by ?? null;
  const keep = view.query?.list ? { list: view.query.list } : {};
  const seg = ui.seg([[null, "All"], ["project", "By project"], ["automation", "By automation"]].map(([value, label]) => ({ label, href: networkHref({ ...(value === null ? {} : { by: value }), ...keep }), on: by === value })), { label: "Group by" });
  const sites = refusedSites(net.rows, list(view.data?.networkWaits));
  const closed = sites.filter((site) => site.state === "closed"), open = sites.filter((site) => site.state === "open").length, blocked = sites.length - closed.length - open;
  const who = (row) => (row.automation === null ? `started by a person${row.project ? ` in ${row.project}` : ""}` : row.index === null ? lostWords(view, row) : automationNamed(view, { index: row.index, ...row.automation }));
  const small = ({ state, top, rows, waits }) => {
    if (waits.length > 0) return `${waits[0].title}${waits.length > 1 ? ` and ${waits.length - 1} more` : ""} waits for it`;
    const asked = new Set(rows.map(who)).size - 1;
    return `${state === "open" ? "open by now, " : state === "blocked" ? "you block it, " : ""}${who(top)}${asked > 0 ? ` and ${asked} more` : ""}${top.hidden ? `, ${NETWORK_PAGE_WORDS.hidden}` : ""}`;
  };
  const bar = (share) => html`<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="bz-f" width="${Math.max(2, Math.round(share * 100))}%" height="10" rx="5"/></svg>`;
  const most = Math.max(1, ...closed.map((site) => site.runs));
  const first = by === null ? REFUSED_FIRST : 0;
  const line = (site, i) => html`<li data-site="${site.host}"${i < first && site.state === "closed" ? html` data-first` : html` hidden`}><a href="#p-wnc-all"><span>${site.host}<small>${small(site)}</small></span>${bar(Math.min(1, site.runs / most))}<b>${site.runs}</b></a><div class="bz-act" data-slot-line>${lineForm(view, site.top) ?? itsList(site.top) ?? openRun(site.top)}</div></li>`;
  const searched = sites.slice(0, SITES_SEARCHED);
  const groups = by === null ? [] : added(view, closed, by);
  const shown = by === null ? Math.min(closed.length, first) : groups.length;
  const worth = list(net.suggestions).length;
  // A list that was not read opens nothing here, so a site that is open by now can stand among the closed ones.
  const unread = Array.isArray(net.suggestions) ? null : html`<p class="wf-sys__l">${NETWORK_PAGE_WORDS.maybeOpen}</p>`;
  const counts = [open > 0 ? `${open} ${open === 1 ? "is" : "are"} open by now` : null, blocked > 0 ? `${blocked} you block` : null].filter(Boolean).join(", ");
  const find = sites.length <= REFUSED_FIRST ? null : html`<input class="wf-box wf-box--sm" type="search" aria-label="Find a site" placeholder="Find a site" autocomplete="off" spellcheck="false" data-find-site>`;
  return wfCard({
    title, sub: by === null ? `by how many runs missed it${net.floor?.requests ? ", at least" : ""}` : "by how many sites it missed", end: html`${find}${seg}`,
    body: html`${unread}${sites.length === 0 ? note("Which hosts is not known: none could be tied to a run.") : shown === 0 ? html`<p class="wf-sys__l" data-find-off>No site is closed to a job that asked for it.</p>` : null}${groups.length === 0 ? null : html`<ul class="bz" data-find-off>${groups.slice(0, GROUPS_FIRST).map((g) => html`<li><a href="#p-wnc-all"><span>${g.name}</span>${bar(g.sites / groups[0].sites)}<b>${g.sites}</b></a></li>`)}</ul>`}${searched.length === 0 ? null : html`<ul class="bz bz--a">${searched.map(line)}</ul>`}<p class="wf-sys__l" data-find-none hidden>No site of these 7 days has that in its name.${sites.length > searched.length ? ` Only the first ${SITES_SEARCHED} of ${sites.length} are looked through.` : ""}</p><div class="flt" data-find-off>${by === null ? (closed.length > shown ? moreLink(closed.length - shown, "#p-wnc-all") : sites.length === 0 ? null : html`<a class="cl-more" href="#p-wnc-all">In full</a>`) : groups.length > GROUPS_FIRST ? moreLink(groups.length - GROUPS_FIRST, "#p-wnc-all") : null}${counts === "" ? null : html`<a class="cl-more" href="#p-wnc-all">${counts}</a>`}${worth === 0 ? null : html`<a class="cl-more" href="#p-wnc-suggest">${worth} worth a look</a>`}${low}</div>`,
  });
}

/**
 * `p-wnc-reach`: what a job of one automation may reach, added up: everyone's hosts, its project's, its own, less what is blocked. A job's
 * project is its repository's: an automation that names its repository or folder has the very lists the worker holds its job to, and one
 * that starts for whatever repository an event comes from says the most a project of it adds. A list that was not read is a box that says
 * so, and what is blocked in all is not known then.
 */
export function networkSum(view) {
  const title = "What a job may reach";
  if (!operatorOf(view)) return wfCard({ title, body: note(NETWORK_WORDS.viewer) });
  const lists = networkOf(view)?.lists;
  if (!lists) return wfCard({ title, body: note("The lists were not read for this page.") });
  const key = view.query?.list ?? "";
  const asked = key === "" ? null : listAt(view, key);
  // A project asked for by an address whose lists were not read is still the one asked for.
  const project = asked?.level === "project" ? asked.project : asked?.unread && key.startsWith("project-") ? key.slice("project-".length) : null;
  const a = asked?.level === "automation" ? asked : project !== null ? null : list(lists.automations).find((one) => one.allow.length > 0) ?? null;
  const lost = asked?.unread === true && project === null;
  const held = project !== null ? { one: true, of: [{ id: project, allows: true }] } : a === null ? { one: true, of: [] } : a.heldTo;
  const missed = lost || held === null || (held.of.length > 0 && lists.projects === null);
  const of = missed ? [] : held.of.flatMap(({ id, allows }) => list(lists.projects).filter((one) => one.id === id).map((one) => ({ ...one, allows })));
  const size = (hosts) => (hosts === null || hosts === undefined ? "?" : String(hosts.length));
  const box = (n, words, small, href, cls = null) => html`<li${cls === null ? null : html` class="${cls}"`}><a href="${href}"><b>${n}</b><span>${words}<small>${small}</small></span></a></li>`;
  const open = (to) => networkHref({ ...(view.query?.by ? { by: view.query.by } : {}), list: to }, "#p-wnc-edit");
  const openAny = (id) => networkHref({ ...(view.query?.by ? { by: view.query.by } : {}), list: `project-${id}` }, "#p-wnc-open");
  const most = (sizes) => String(Math.max(...sizes));
  const several = !missed && !held.one && of.length > 1;
  const names = `${of.slice(0, 2).map((p) => p.id).join(", ")}${of.length > 2 ? ` or ${plural(of.length - 2, "other")}` : ""}`;
  const ofProject = missed ? box("?", `for ${project ?? "its project"}`, "not read", "#p-wnc-listall")
    : several ? box(of.some((p) => p.allows && p.anySite) ? "Any" : most(of.map((p) => p.allow.length)), of.some((p) => p.allows && p.anySite) ? "public site at most, for its project" : "at most, for its project", names, "#p-wnc-listall")
      : of.filter((p) => p.allows).map((p) => (p.anySite ? box("Any", `public site, for ${p.id}`, "on port 443 and 80", openAny(p.id)) : box(size(p.allow), `for ${p.id}`, hostsText(p.allow), open(`project-${p.id}`))));
  const all = lists.everyone.block;
  // A job is held to the blocks of every project that counts for it; where which project it is depends on the event, to one's, or to none's.
  const sums = missed || all === null ? null : held.one ? [[...new Set([...all, ...of.flatMap((p) => p.block)])]] : [all, ...of.map((p) => [...new Set([...all, ...p.block])])];
  const apart = sums !== null && !held.one && sums.some((sum) => sum.length > all.length);
  const blocked = sums === null ? box("?", "blocked", "not known", "#p-wnc-rule", "rch--no")
    : apart ? box(most(sums.map((sum) => sum.length)), "blocked at most", all.length === 0 ? "its project's" : html`${hostsText(all)} and its project's`, "#p-wnc-rule", "rch--no")
      : box(size(sums[0]), "blocked", hostsText(sums[0]), "#p-wnc-rule", "rch--no");
  return wfCard({
    title, sub: a !== null ? `a job of ${automationNamed(view, a)}` : project !== null ? `a job of ${project}` : lost ? "a job of an automation" : "any job", end: html`<a class="link" href="#p-wnc-listall">Another automation</a>`,
    body: html`<ol class="rch">${box(size(lists.everyone.allow), "for everyone", hostsText(lists.everyone.allow), open("everyone"))}${ofProject}${lost ? box("?", "for the automation", "not read", "#p-wnc-listall") : a === null ? null : box(size(a.allow), `for ${automationNamed(view, a)}`, hostsText(a.allow), open(`automation-${a.index}`))}${blocked}</ol>`,
  });
}

/** `p-wnc-lists`: a line for each list that has something on it, everyone's first. */
export function networkListsShort(view) {
  const title = "The lists";
  const openTo = (id) => networkHref({ ...(view.query?.by ? { by: view.query.by } : {}), list: `project-${id}` }, "#p-wnc-open");
  const since = (any) => html`any site, ${sinceHtml({ since: any.since }, view.now)}`;
  // That a project reaches any site is for everyone with this page; which hosts a list has is an operator's.
  const open = operatorOf(view) ? [] : list(networkOf(view)?.anySite).map((any) => ({ mark: "folder", title: any.id, small: since(any), href: openTo(any.id) }));
  if (!operatorOf(view)) return wfCard({ title, body: html`${open.length === 0 ? null : ui.lineList(open, { say: true })}${note(NETWORK_WORDS.viewer)}` });
  const lists = networkOf(view)?.lists;
  if (!lists) return wfCard({ title, body: note("The lists were not read for this page.") });
  const own = (l) => l.anySite !== undefined || list(l.allow).length > 0 || list(l.block).length > 0;
  const words = (l) => (l.allow === null ? "not read" : [l.allow.length > 0 || list(l.block).length === 0 ? `${l.allow.length} allowed` : null, list(l.block).length > 0 ? `${l.block.length} blocked` : null].filter(Boolean).join(", "));
  const row = (icon, name, l, key) => ({ mark: icon, title: name, small: l.anySite ? since(l.anySite) : words(l), href: l.anySite ? openTo(l.id) : networkHref({ ...(view.query?.by ? { by: view.query.by } : {}), list: key }, "#p-wnc-edit") });
  const rows = [row("globe", "Everyone", lists.everyone, "everyone"), ...list(lists.projects).filter(own).map((p) => row("folder", p.id, p, `project-${p.id}`)), ...list(lists.automations).filter(own).map((a) => row("bolt", automationNamed(view, a), a, `automation-${a.index}`))];
  const missing = [lists.projects === null ? "the projects'" : null, lists.automations === null ? "the automations'" : null].filter(Boolean);
  return wfCard({ title, body: html`${ui.lineList(rows.slice(0, LISTS_FIRST), { say: true })}${moreLink(rows.length - LISTS_FIRST, "#p-wnc-listall")}${missing.length === 0 ? null : note(`Not read: ${listed(missing)} lists.`)}<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: changesOffered(view) ? "plus" : "chev-r", label: changesOffered(view) ? "Give another its own list" : "The lists in full", href: "#p-wnc-listall" })}</div>` });
}

/** `p-wnc-in`: nothing comes in, in one sentence. */
export const networkIn = () => wfCard({ title: "From outside", end: html`<a class="link" href="#p-wnc-inbound">How</a>`, body: html`<p class="pg-say">Nothing can connect to a job.</p>${note("No port is published. Each machine checks this with doctor.")}` });

/** `p-wnc-all`: each refused host of seven days, an operator's to read and to allow or block; the numbers for everyone else. */
export function networkRefused(view) {
  const net = networkOf(view);
  const title = "Every refused host";
  if (net === null || net.counts?.read !== "whole") return wfCard({ title, body: ui.banner({ status: "attention", sm: true, title: "Not read", body: NETWORK_WORDS.unread }) });
  const { requests, hosts, recorded } = net.counts;
  const low = recorded === "all" || requests === 0 ? null : note(recorded === "off" ? "No machine that runs now has an egress policy, so nothing new is refused: these are from before." : NETWORK_PAGE_WORDS.tooLow);
  const machines = operatorOf(view) ? new Set(list(net.rows).flatMap((row) => list(row.machines))).size : 0;
  // Where every one was counted without its host, how many hosts there were is not known: a floor of 0 would read as none.
  const counted = `${net.floor?.requests ? "at least " : ""}${plural(requests, "request")}${hosts === 0 ? ", to hosts that are not known" : ` to ${net.floor?.hosts ? "at least " : ""}${plural(hosts, "host")}`}`;
  const sub = requests === 0 ? null : `${counted}${machines > 0 ? `, on ${plural(machines, "machine")}` : ""}`;
  if (requests === 0) return wfCard({ title, body: note(emptyWords(recorded)) });
  if (!operatorOf(view) || !Array.isArray(net.rows)) return wfCard({ title, sub, body: html`${note(`The network proxies refused ${counted}. ${NETWORK_PAGE_WORDS.viewer}`)}${low}` });
  const by = view.query?.by ?? null;
  const most = view.query?.rows === "all" ? DRAWN_MOST : DRAWN;
  const rows = net.rows.slice(0, most);
  const left = net.rows.length - rows.length;
  const hrefBy = (value) => networkHref({ ...(value === null ? {} : { by: value }), ...(view.query?.list ? { list: view.query.list } : {}) });
  const seg = ui.seg([[null, "All"], ["project", "By project"], ["automation", "By automation"]].map(([value, label]) => ({ label, href: hrefBy(value), on: by === value })), { label: "Group by" });
  const body = html`${rows.length === 0 ? null : stacks(tableOf(title, HEADS, by === null ? rows.map((row) => rowCells(view, row)) : grouped(view, rows, by)))}${left === 0 ? null : note(html`${plural(left, "more row")} not drawn, the oldest.${most === DRAWN ? html` <a class="link" href="${networkHref({ ...(by === null ? {} : { by }), rows: "all" })}">Show ${left + DRAWN > DRAWN_MOST ? `the first ${DRAWN_MOST}` : "all"}</a>` : null}`)}${rows.length === 0 ? null : NETWORK_PAGE_WORDS.about.map((words) => note(words))}${net.untied > 0 ? note(`${plural(net.untied, rows.length === 0 ? "request" : "more request")} could not be tied to one run, so ${net.untied === 1 ? "its host is" : "their hosts are"} not kept: a proxy or a clock that had just started, or a run whose secrets were not at hand.`) : null}${net.more > 0 ? note(`${plural(net.more, "more request")} came after a day's 500 hosts, or after 100 of one run, and ${net.more === 1 ? "is" : "are"} counted without a host.`) : null}${low}`;
  return wfCard({ title, sub, end: seg, body });
}

/** `p-wnc-suggest`: a host three runs of one automation were refused at, which no list has. */
export function networkSuggest(view) {
  const net = networkOf(view);
  const title = "Worth a look";
  if (net === null || net.counts?.read !== "whole") return wfCard({ title, body: note("Not known: what was refused could not be read.") });
  if (!operatorOf(view)) return wfCard({ title, body: note(net.counts.suggested > 0 ? `${plural(net.counts.suggested, "host")} that 3 or more runs of one automation were refused at. Which is an operator's to read.` : NETWORK_PAGE_WORDS.noSuggest) });
  const rows = list(net.suggestions);
  if (!Array.isArray(net.suggestions)) return wfCard({ title, body: note(NETWORK_PAGE_WORDS.listsNotKnown) });
  if (rows.length === 0) return wfCard({ title, body: note(NETWORK_PAGE_WORDS.noSuggest) });
  return wfCard({
    title, sub: String(rows.length),
    body: html`<ul class="wnet-sug">${rows.map((row) => html`<li><span><b>Allow ${row.host} for ${automationNamed(view, { index: row.index, ...row.automation })}</b><small>No list has it, and ${plural(row.runs, "run")} of it ${row.runs === 1 ? "was" : "were"} refused there.</small></span>${changesOffered(view) ? ui.actForm({ action: "egress-allow", hidden: [["level", "automation"], ["index", row.allow.index, "int"], ["pageDigest", row.allow.pageDigest], ["names", row.host]], label: html`Preview<span class="sr"> ${row.host}</span>`, icon: "eye", slotTo: "p-wnc-suggest" }) : null}</li>`)}</ul>${note(NETWORK_PAGE_WORDS.suggest)}`,
  });
}

const openLabel = (view) => (changesOffered(view) ? "Change" : "Open");
const openList = (view, key, name) => ui.btn({ kind: ["ghost", "sm"], icon: changesOffered(view) ? "edit" : "chev-r", label: html`${openLabel(view)}<span class="sr"> ${name}</span>`, href: networkHref({ ...(view.query?.by ? { by: view.query.by } : {}), list: key }, "#p-wnc-edit") });

/** `p-wnc-listall`: every list with something on it, and a way to give any other its own. */
export function networkLists(view) {
  const title = "The lists in full";
  if (!operatorOf(view)) return wfCard({ title, body: note(NETWORK_WORDS.viewer) });
  const lists = networkOf(view)?.lists;
  if (!lists) return wfCard({ title, body: note("The lists were not read for this page.") });
  const projects = list(lists.projects), automations = list(lists.automations);
  const own = (l) => l.anySite !== undefined || l.allow.length > 0 || list(l.block).length > 0;
  const rows = [
    ["Everyone", said(hostsText(lists.everyone.allow)), said(hostsText(lists.everyone.block)), "every job", openList(view, "everyone", "everyone's lists")],
    ...projects.filter(own).map((p) => [projectTag(p.id, view), p.anySite ? html`<a class="link" href="${networkHref({ list: `project-${p.id}` }, "#p-wnc-open")}">any site</a>` : said(hostsText(p.allow)), said(hostsText(p.block)), `${p.id}'s automations and tasks`, openList(view, `project-${p.id}`, p.id)]),
    ...automations.filter(own).map((a) => [automationNamed(view, a), said(hostsText(a.allow)), "nothing: it only allows", "its jobs", openList(view, `automation-${a.index}`, automationNamed(view, a))]),
  ];
  const others = [...projects.filter((p) => !own(p)).map((p) => [`project-${p.id}`, p.id]), ...automations.filter((a) => !own(a)).map((a) => [`automation-${a.index}`, automationNamed(view, a)])];
  const counted = [[projects.filter((p) => !own(p)).length, "project"], [automations.filter((a) => !own(a)).length, "automation"]].filter(([n]) => n > 0).map(([n, word]) => plural(n, word));
  const missing = [lists.projects === null ? "The projects file could not be read, so the projects' lists are not here." : null, lists.automations === null ? "The triggers file could not be read, so the automations' lists are not here." : null].filter(Boolean);
  return wfCard({
    title,
    body: html`${stacks(tableOf(title, ["List", "Allows", "Blocks", "Applies to", { name: "Open it" }], rows.map(([name, allows, blocks, to, open]) => [name, under("Allows", allows), under("Blocks", blocks), under("Applies to", to), open])))}${missing.map((words) => note(words))}${others.length === 0 || !changesOffered(view) ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}Give another its own list <span class="wf-card__sub">${counted.join(", ")}</span></summary><div class="tk__acts">${others.map(([key, name]) => ui.btn({ kind: ["ghost", "sm"], label: name, href: networkHref({ list: key }, "#p-wnc-edit") }))}</div></details>`}${note(`Everyone's is as this console's folder has it. Each machine has its own copy, and a change is asked of each.`)}`,
  });
}

/** The list the address opens, else everyone's: `{ key, l }`, `l` null for one that is not there. */
export function listShown(view) {
  const key = typeof view.query?.list === "string" ? view.query.list : "everyone";
  return { key, l: listAt(view, key) };
}
/** `p-wnc-edit`: one list open, to take a host off it or to add more. */
export function networkEdit(view) {
  if (!operatorOf(view)) return wfCard({ title: "A list, open", body: note(NETWORK_WORDS.viewer) });
  const { l } = listShown(view);
  if (!networkOf(view)?.lists) return wfCard({ title: "A list, open", body: note("The lists were not read for this page.") });
  if (l === null) return wfCard({ title: "A list, open", body: note("This list is not there any more: its project or its automation is gone. Every list there is stands above.") });
  if (l.unread) return wfCard({ title: "A list, open", body: note(NETWORK_WORDS.listsUnread) });
  const [title, sub, about] = l.level === "everyone" ? ["Everyone: hosts every job may reach", "egress-allowlist.conf and egress-blocklist.conf", NETWORK_WORDS.machines]
    : l.level === "project" ? [`${l.project}: hosts its jobs may also reach`, "projects.json", [`Beside everyone's list, for every automation and task of ${l.project}.`, NETWORK_WORDS.copies]]
      : [`${automationNamed(view, l)}: hosts its jobs may also reach`, `triggers.json, row ${l.index + 1}`, `Beside everyone's list and its project's. An automation only allows. ${NETWORK_WORDS.copies}`];
  return wfCard({ title, sub, body: html`${[about].flat().map((words) => note(words))}${listNoChange(view, l)}${listEditor(view, l, { slotTo: "p-wnc-edit" })}` });
}

/** `p-wnc-rule`: how the lists come together for a job, with the open list's own hosts in their step. */
export function networkReach(view) {
  const lists = networkOf(view)?.lists;
  const { l } = operatorOf(view) && lists ? listShown(view) : { l: null };
  const count = (hosts) => (hosts === null ? "not read" : plural(hosts.length, "host"));
  const step = (title, body) => html`<li><b>${title}</b><span>${body}</span></li>`;
  const open = l !== null && !l.unread ? l : null;
  const blocks = lists && operatorOf(view) ? html`everyone's: ${hostsText(lists.everyone.block)}${open?.level === "project" ? html`. ${open.project}'s: ${hostsText(open.block)}` : null}` : "everyone's, and its project's";
  return wfCard({
    title: "How the lists come together", sub: open === null || open.level === "everyone" ? null : open.level === "project" ? `a job of ${open.project}` : `a job of ${automationNamed(view, open)}`,
    body: html`<ol class="wnet-steps">${step("Everyone's list", lists && operatorOf(view) ? count(lists.everyone.allow) : "the same for every job")}${step("and its project's", open?.level === "project" ? html`${open.project}: ${hostsText(open.allow)}` : "where its repository or folder is in a project")}${step("and its automation's", open?.level === "automation" ? hostsText(open.allow) : "where an automation started it")}${step("but nothing on a blocklist", blocks)}${step("and what it is granted", "private endpoints and the model servers its models dial, apart from these lists")}</ol>${note("A block wins over every allow. Two shapes pass: a tunnel to port 443, or a plain request to port 80.")}${note("A machine without an egress policy uses none of this: its jobs reach every host.")}`,
  });
}

/** `p-wnc-inbound`: that nothing reaches a job from outside, and that this page changes nothing about it. */
export function networkInbound() {
  return wfCard({
    title: "From outside, in full",
    body: html`${props([["Ports", "none is published, on a job's container or on the proxy"], ["Network", "with an egress policy, a job is on a network of its own, whose one way out is the proxy"], ["Terminals", "a sandbox terminal attaches through the container runtime, not the network"], ["Checked by", "doctor --live, on each machine"]])}${note(NETWORK_PAGE_WORDS.inbound)}`,
  });
}

const RUNTIME = Object.freeze({ docker: "Docker", podman: "Podman", openshell: "OpenShell" });
const REFUSED_THERE = "a job with a list of its own is refused there before it starts, and so is every job while everyone's blocklist names a host";
const upOn = (name, after) => html`<span class="code">pi-dispatch up</span><small class="wnet-flag">on ${name}: ${after}</small>`;
const REMADE = "makes its proxy again, once, which ends the connections of the jobs that run then";
/** What one machine says of one proxy (`HELD_WORDS`), as a tile's `[slot, title, text, more]`, or null where it records and holds its lists. */
function proxyTile(name, { runtime, word }) {
  const proxy = `Its ${RUNTIME[runtime] ?? runtime} proxy`;
  const doctor = html`<span class="code">pi-dispatch doctor</span><small class="wnet-flag">on ${name}: says why and gives the command</small>`;
  if (word === "unreadable") return ["fix", `Everyone's block list on ${name} cannot be read`, "A job with a list of its own is refused there before it starts. Every other job runs as if nothing were blocked for everyone.", doctor];
  if (runtime === "openshell") return [null, `OpenShell on ${name}`, "The same lists go into each job's own policy. What it refuses there is not recorded."];
  if (word === "rules" || word === "not-loaded") return ["fix", `Not recorded on ${name} yet`, `${proxy} ${word === "rules" ? "runs the rules from before the lists" : "has not read its new rules"}, so what it refuses is not kept and is not in the count, and ${REFUSED_THERE}.`, upOn(name, REMADE)];
  if (word === "unread") return ["fix", `Whether ${name} records is not known`, `${proxy} did not answer its worker. The count may be too low.`];
  if (word === "stale") return ["fix", `A block list not read on ${name}`, `Everyone's block list was changed there outside this console and ${proxy.charAt(0).toLowerCase()}${proxy.slice(1)} has not read it: ${REFUSED_THERE}.`, doctor];
  if (word === "helper") return ["fix", `Every job is refused on ${name}`, `${proxy} asks a helper from before the lists, which answers no to every host, so no job starts there.`, upOn(name, "puts back its rules and its helper, once, which ends the connections of the jobs that run then")];
  if (word === "blocklist") return ["fix", `The lists do not hold on ${name}`, `${proxy} does not have everyone's block list as that machine's folder has it, so ${REFUSED_THERE}.`, upOn(name, REMADE)];
  return null;
}
/** `p-wnc-states`: each machine that does not record, does not say, or does not hold the lists; or that every one does. */
export function networkStates(view) {
  const title = "The machines";
  const machines = networkOf(view)?.machines;
  if (!Array.isArray(machines) && view.role === "agent" && networkOf(view) !== null) return wfCard({ title, body: note(`Which machines record what their proxies refuse is ${LEFT_OUT_TEXT}.`) });
  if (!Array.isArray(machines)) return wfCard({ title, body: note("The machines could not be read, so which of them record what their proxies refuse is not known.") });
  if (machines.length === 0) return wfCard({ title, body: note("No machine runs now, so none refuses anything. What was refused before is kept for 7 days.") });
  const tiles = machines.flatMap((m) => {
    if (m.name === null) return [["fix", "A machine could not be read", "Whether it records what its proxy refuses is not known."]];
    if (m.lists === null) return [["fix", `Whether ${m.name} records is not known`, "Its worker is older, or has not asked its proxy yet. The count may be too low.", ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: `Open ${m.name}`, href: hostHref(m.name) })]];
    if (m.lists.length === 0) return [[null, `No egress policy on ${m.name}`, "Its jobs reach every host, so nothing is refused there and no list holds."]];
    return m.lists.map((l) => proxyTile(m.name, l)).filter(Boolean);
  });
  const whole = machines.filter((m) => m.name !== null && list(m.lists).length > 0 && list(m.lists).every((l) => l.word === "held" && l.runtime !== "openshell"));
  return wfCard({
    title, sub: plural(machines.length, "machine"),
    body: html`${whole.length === 0 ? null : note(html`${whole.map((m, i) => html`${i > 0 ? ", " : null}${linkHost(m.name)}`)} ${whole.length === 1 ? "records what its proxy refuses and holds" : "record what their proxies refuse and hold"} every list.`)}${tiles.length === 0 ? null : html`<div class="stts">${tiles.map(([slot, head, text, more = null]) => tile(head, text, ui.mark(slot), more))}</div>`}`,
  });
}
