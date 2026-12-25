/**
 * The hosts jobs may reach, as every page that shows a list draws them (issue #1416, the WorkNetwork card): one list open with a way to
 * take a host off and to add more, a project's own card for its page, an automation's for its Edit tab, and what one run was refused.
 * Each is a part of its own, so that a page can take it along when it moves.
 *
 * EVERY PRESS IS `egress-allow`, `egress-block` OR `egress-remove` (`egress-actions.mjs`), a person's alone, and each opens a preview that
 * says whom it reaches before anything is written. A form carries the list it changes and, for an automation, its entry's digest as this
 * page drew it, so a file that changed since refuses instead of changing another automation.
 *
 * A HOST IS AN OPERATOR'S TO READ (REQ-CONSOLE-SECURITY). A refused name is whatever a job typed. It is escaped as every value here is, it
 * stands in no address this page links to, and a page of any other role holds none: `refusedFor` hands it none.
 */
import { EGRESS_LIST_MAX } from "@edgehero/pi-dispatch/egress-names";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { ageText, canAct, changesOffered, deploymentUnread, noChangeText, plural, triggerNameAt } from "./common.mjs";
import { note, operatorOf, tableOf } from "./fleet-parts.mjs";

/** The words these parts share, for the ledgers and the tests. */
export const NETWORK_WORDS = Object.freeze({
  hint: `One or more, with a space between. A leading dot takes the subdomains too: .example.com. No address, port or path. ${EGRESS_LIST_MAX} at most.`,
  hintEveryone: "One or more, with a space between. A leading dot takes the subdomains too: .example.com. No address, port or path.",
  viewer: "Which hosts are on a list is an operator's to read.",
  unread: "What the proxies refused could not be read just now, so nothing here says that nothing was.",
  projectUnread: "Its list is in the projects file, so which hosts are on it is not known.",
  listsUnread: "The file that holds this list could not be read, so which hosts are on it is not known.",
  nobody: "nothing",
  open: "Open Fleet > Network",
  machines: "As this console's folder has it. Each machine has its own copy, and a change is asked of every machine that has an egress policy.",
  copies: "A machine that keeps its own copy of the file needs the change there too.",
  runNote: "What this run asked for and did not get. A request that could not be tied to one run is on no run's page.",
});

/** The page's read (`refusedHosts`), or null where it was not made or did not answer. */
export const networkOf = (view) => (view?.data?.network && typeof view.data.network === "object" ? view.data.network : null);
export const networkHref = (query = {}, at = "") => `${hrefOf("network", query)}${at}`;
/** What the address calls a list: `everyone`, `project-web`, `automation-3`. */
export const listKey = (l) => (l.level === "everyone" ? "everyone" : l.level === "project" ? `project-${l.project}` : `automation-${l.index}`);
export const LIST_KEY_RE = /^(?:everyone|project-[a-z0-9][a-z0-9-]{0,31}|automation-\d{1,6})$/;

/** What a person calls the automation at `row`, `{ index, type, flow }`. */
export const automationNamed = (view, row) => triggerNameAt(view, row.index, `${row.flow ?? row.type ?? "automation"} (row ${row.index + 1})`);
export const code = (host) => html`<span class="code wnet-host">${host}</span>`;
export const ago = (view, at) => (Number.isSafeInteger(at) && Number.isFinite(view.now) ? html`<span class="wnet-ago" title="${new Date(at).toISOString()}">${ageText(Math.max(0, view.now - at))} ago</span>` : "not known");

/** Why a request was refused, in the page's words. */
export function whyRefused(row) {
  if (row.reason === "blocked-everyone") return "on everyone's blocklist";
  if (row.reason === "blocked-project") return row.project ? `on ${row.project}'s blocklist` : "on its project's blocklist";
  if (row.reason === "port") return "another port than 443, or 80 for plain HTTP";
  if (row.reason === "proxy") return "by the proxy's own rules, whatever the lists say";
  return "on no list";
}

/** The fields that say which list a form changes. */
export const levelFields = (l) => [["level", l.level], ...(l.level === "project" ? [["project", l.project]] : l.level === "automation" ? [["index", l.index, "int"], ["pageDigest", l.pageDigest]] : [])];

/** One list's hosts, each with Take off, or a line that says there is none. */
function hostsHtml(view, l, which, slotTo) {
  const hosts = l[which];
  if (hosts === null) return note(NETWORK_WORDS.listsUnread);
  if (hosts.length === 0) return note(which === "allow" ? (l.level === "everyone" ? "Nothing: no job reaches a host by it." : "Nothing beyond everyone's list.") : "Nothing.");
  return html`<ul class="wnet-list">${hosts.map((host) => html`<li>${code(host)}${changesOffered(view) ? ui.actForm({ action: "egress-remove", hidden: [...levelFields(l), ["list", which], ["names", host]], label: html`Take off<span class="sr"> ${host}</span>`, kind: ["ghost", "sm"], slotTo }) : null}</li>`)}</ul>`;
}
function addForm(view, l, which, slotTo) {
  if (!changesOffered(view) || l[which] === null) return null;
  const id = `wnet-${listKey(l)}-${which}`;
  const label = which === "allow" ? "Allow more hosts" : "Block more hosts";
  return html`<div class="wnet-add">${ui.actForm({
    action: `egress-${which}`, hidden: levelFields(l), slotTo, label: "Preview", icon: which === "allow" ? "plus" : "refused",
    fields: ui.field({ id, label, control: ui.input({ id, name: "names", code: true, spellcheck: false, describedBy: `${id}-hint` }), hint: l.level === "everyone" ? NETWORK_WORDS.hintEveryone : NETWORK_WORDS.hint }),
  })}</div>`;
}

/** The file one list is in, as a page says it offers no change to it. */
const FILE_OF = { everyone: "egress lists", project: "projects file", automation: "triggers file" };
/** Said once where a list's forms would be, on a page that could not read the deployment (`changesOffered`), or null. */
export const listNoChange = (view, l) => (canAct(view) && deploymentUnread(view) ? note(noChangeText(view, FILE_OF[l.level])) : null);

/** One list open: what it allows and, for a project and everyone, what it blocks. An automation only allows. */
export function listEditor(view, l, { slotTo = null } = {}) {
  if (!operatorOf(view)) return note(NETWORK_WORDS.viewer);
  const part = (which, title) => html`<h3 class="wf-h3">${title}</h3>${hostsHtml(view, l, which, slotTo)}${addForm(view, l, which, slotTo)}`;
  if (l.level === "automation") return html`${hostsHtml(view, l, "allow", slotTo)}${addForm(view, l, "allow", slotTo)}`;
  return html`${part("allow", "Allows")}${part("block", "Blocks, whatever any list allows")}`;
}

/** Every list there is by its key, or null for one that is not there; `unread` where its file was not read. */
export function listAt(view, key) {
  const lists = networkOf(view)?.lists;
  if (!lists || typeof key !== "string" || !LIST_KEY_RE.test(key)) return null;
  if (key === "everyone") return { level: "everyone", ...lists.everyone };
  const [level, id] = [key.slice(0, key.indexOf("-")), key.slice(key.indexOf("-") + 1)];
  if (level === "project") {
    if (lists.projects === null) return { unread: true };
    const p = lists.projects.find((row) => row.id === id);
    return p ? { level, project: p.id, allow: p.allow, block: p.block } : null;
  }
  if (lists.automations === null) return { unread: true };
  const a = lists.automations.find((row) => row.index === Number(id));
  return a ? { level, ...a } : null;
}

/** A list in a few words, the first two hosts of it: "cdn.example.com, unpkg.example and 3 more". */
export function hostsText(hosts, none = NETWORK_WORDS.nobody) {
  if (hosts === null) return "not read";
  if (hosts.length === 0) return none;
  return html`${hosts.slice(0, 2).map((host, i) => html`${i > 0 ? ", " : null}<span class="wnet-host">${host}</span>`)}${hosts.length > 2 ? ` and ${hosts.length - 2} more` : null}`;
}

/** `p-wps-network`: a project's own list on the project's page, and what its jobs were refused in 7 days. */
export function projectNetwork(view) {
  const id = view.query?.id;
  const net = networkOf(view);
  if (!operatorOf(view)) return wfCard({ title: "Network", body: note(NETWORK_WORDS.viewer) });
  const l = net?.lists ? listAt(view, `project-${id}`) : { unread: true };
  // Why the project's file gives no list (it does not load, or could not be read) is the page's own first word: here only what follows.
  if (l === null || l.unread) return wfCard({ title: "Network", body: note(net?.lists ? NETWORK_WORDS.projectUnread : "The lists were not read for this page.") });
  const rows = Array.isArray(net.rows) ? net.rows.filter((row) => row.project === id) : null;
  const refused = rows === null ? "not read" : rows.length === 0 ? (net.counts.recorded === "all" && net.more === 0 && net.untied === 0 ? "nothing" : "none that was listed") : `${plural(rows.reduce((sum, row) => sum + row.count, 0), "request")} to ${plural(new Set(rows.map((row) => row.host)).size, "host")}`;
  return wfCard({
    title: "Network",
    body: html`${props([["Allows", hostsText(l.allow, "nothing beyond everyone's list")], ["Blocks", hostsText(l.block)], ["Refused in 7 days", refused]])}<div class="tk__acts">${ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: canAct(view) ? "Change on Fleet > Network" : NETWORK_WORDS.open, href: networkHref({ list: `project-${id}` }, "#p-wnet-edit") })}</div>${note(`${id}'s lists apply to all its automations and tasks. A block here wins over every allow.`)}`,
  });
}

/** `p-wae-reach`: the hosts one automation's jobs may reach beyond everyone's and its project's, on its Edit tab. */
export function automationReach(view, index) {
  const title = "May reach";
  if (!operatorOf(view)) return wfCard({ title, body: note(NETWORK_WORDS.viewer) });
  const l = networkOf(view)?.lists ? listAt(view, `automation-${index}`) : { unread: true };
  if (l === null || l.unread) return wfCard({ title, body: note(NETWORK_WORDS.listsUnread) });
  return wfCard({
    title, sub: l.allow.length === 0 ? null : plural(l.allow.length, "host"),
    body: html`${note(html`Its jobs reach everyone's list and its project's. These hosts are for this automation alone; <a class="link" href="${networkHref({ list: `automation-${index}` })}">Fleet &gt; Network</a> has every list and what was refused.`)}${listEditor(view, l, { slotTo: "p-wae-reach" })}`,
  });
}

/** `p-wr-hosts`: the hosts one run was refused, or null where it was refused none: how many, for a viewer. */
export function runRefusedHosts(view) {
  const got = view.data?.refusals;
  // Asked and not answered: said, since no card at all reads as nothing refused.
  if (got === null) return wfCard({ title: "Hosts it was refused", body: note("What the network proxy refused to this run could not be read, so it is not known.") });
  if (!got || typeof got !== "object" || !(got.count > 0)) return null;
  const operator = operatorOf(view) && Array.isArray(got.rows);
  const open = html`<div class="tk__acts">${ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: canAct(view) ? "Allow or block on Fleet > Network" : NETWORK_WORDS.open, href: networkHref() })}</div>`;
  if (!operator) return wfCard({ title: "Hosts it was refused", sub: String(got.count), body: html`${note(`The network proxy refused ${plural(got.count, "host")} to this run. Which is an operator's to read.`)}` });
  return wfCard({
    title: "Hosts it was refused", sub: String(got.count),
    body: html`${tableOf("Hosts it was refused", ["Host", "Why", "Last"], got.rows.map((row) => [code(row.host), whyRefused(row), ago(view, row.last)]))}${open}${note(NETWORK_WORDS.runNote)}`,
  });
}
