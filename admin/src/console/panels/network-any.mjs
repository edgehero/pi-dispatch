/**
 * Any site on Network (issue #1876, REQ-EGRESS-ANY-SITE, the WorkNetworkCalm card's `p-wnc-open`): the project the address names, where its jobs
 * may reach every public site: since when and by whom, the switch, what stays shut, the machines that can't hold it, and every site its runs
 * reached in seven days, the new ones first, each with Block. Drawn while the switch is on and for that project alone.
 *
 * WHAT WAS REACHED IS AN OPERATOR'S TO READ, as what was refused is: a name can say what a project works on. Everyone else with a page reads
 * that the project reaches any site, and since when.
 *
 * NEVER A ZERO NOBODY COUNTED: a list that was not read says so, and a machine whose proxy can't hold the switch says that its jobs keep to the
 * lists, so nothing is reached there beyond them.
 */
import { egressListed } from "@edgehero/pi-dispatch/egress-names";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { changesOffered, clockHtml, plural } from "./common.mjs";
import { list, note, operatorOf } from "./fleet-parts.mjs";
import { hostsText, listAt, networkHref, networkOf } from "./network-parts.mjs";

const REACHED_FIRST = 4;
const REACHED_MOST = 500;
const DAY_MS = 86_400_000;

/** Since when a project reaches any site and by whom, in the page's words. A file that says neither is a switch someone set by hand. */
export function sinceHtml(any, now) {
  const at = Date.parse(any?.since ?? "");
  return html`${Number.isFinite(at) ? html`since ${clockHtml(at, now)}` : "since when is not in the file"}${typeof any?.by === "string" ? `, by ${any.by}` : ""}`;
}

/** The sites a project's runs reached, one line a host, those first reached today first and then by the runs that did. */
export function reachedSites(rows, id, now) {
  const by = new Map(), today = Math.floor(now / DAY_MS);
  for (const row of rows) {
    if (row.project !== id) continue;
    const had = by.get(row.host) ?? { host: row.host, hidden: row.hidden === true, runs: 0, first: Infinity, last: 0 };
    by.set(row.host, { ...had, runs: had.runs + row.runs, first: Math.min(had.first, row.first || row.last), last: Math.max(had.last, row.last) });
  }
  return [...by.values()].map((site) => ({ ...site, fresh: Math.floor(site.first / DAY_MS) === today })).sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.runs - a.runs || (a.host < b.host ? -1 : 1));
}

/** The machines whose proxy can't hold it, by name, and whether one does not say. */
export function anySiteMachines(net) {
  const machines = list(net?.machines);
  const policed = machines.filter((m) => m.name !== null && !(Array.isArray(m.lists) && m.lists.length === 0));
  return {
    cannot: policed.filter((m) => list(m.anySite).some((l) => l.able === false && l.runtime !== "openshell")).map((m) => m.name),
    shell: policed.filter((m) => list(m.lists).some((l) => l.runtime === "openshell")).map((m) => m.name),
    silent: policed.filter((m) => !Array.isArray(m.anySite) && !(Array.isArray(m.lists) && m.lists.every((l) => l.runtime === "openshell"))).map((m) => m.name),
  };
}

/** `p-wnc-open`, or null where the address names no project that has it on. */
export function networkAny(view) {
  const net = networkOf(view), key = typeof view.query?.list === "string" ? view.query.list : "";
  if (net === null || !key.startsWith("project-")) return null;
  const id = key.slice("project-".length), any = list(net.anySite).find((p) => p.id === id);
  if (!any) return null;
  const title = `${id} reaches any site`, sub = sinceHtml(any, view.now);
  if (!operatorOf(view)) return wfCard({ title, sub, body: note("Its jobs reach every public site that nobody blocks. Which ones they reached is an operator's to read.") });
  const sw = changesOffered(view) ? ui.switchHtml({ action: "project-any-site", hidden: [["project", id], ["on", false, "json"]], on: true, label: "Any site" }) : ui.switchHtml({ on: true, label: "Any site" });
  const l = listAt(view, key), everyone = net.lists?.everyone?.block ?? null;
  const blocks = everyone === null || l === null || l.unread ? null : [...new Set([...everyone, ...l.block])];
  const box = (n, words, small, cls = null) => html`<li${cls === null ? null : html` class="${cls}"`}><a href="#p-wnc-edit"><b>${n}</b><span>${words}<small>${small}</small></span></a></li>`;
  const { cannot, shell, silent } = anySiteMachines(net);
  // A row each: whose jobs keep to the lists, and why.
  const row = (names, words) => (names.length === 0 ? null : html`<li class="setr"><span><b>${listed(names)}</b><small>${words}</small></span></li>`);
  const machines = [
    row(cannot, `can't do it yet: ${cannot.length === 1 ? "its proxy is" : "their proxies are"} from before this, so jobs of ${id} keep to the lists there. pi-dispatch up on that machine makes its proxy again, once.`),
    row(shell, "a job on OpenShell keeps to the lists there: OpenShell has a policy of its own."),
    row(silent, `${silent.length === 1 ? "does not say if it" : "do not say if they"} can do it. Where not, jobs of ${id} keep to the lists.`),
  ];
  const reached = Array.isArray(net.reached?.rows) ? reachedSites(net.reached.rows, id, view.now) : null;
  const fresh = list(reached).filter((site) => site.fresh).length;
  const most = Math.max(1, ...list(reached).map((site) => site.runs));
  const drawn = list(reached).slice(0, view.query?.rows === "all" ? REACHED_MOST : REACHED_FIRST);
  const bar = (share) => html`<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="bz-f" width="${Math.max(2, Math.round(share * 100))}%" height="10" rx="5"/></svg>`;
  const shut = (site) => blocks !== null && egressListed(blocks, site.host) !== null;
  const line = (site) => html`<li><a href="${networkHref({ list: key }, "#p-wnc-edit")}"><span>${site.host}<small>${shut(site) ? "you block it by now" : site.fresh ? "new today" : html`since ${clockHtml(site.first, view.now)}`}${site.hidden ? ", a part of it may be a secret, so it was taken out" : null}</small></span>${bar(site.runs / most)}<b>${site.runs}</b></a><div class="bz-act" data-slot-line>${site.hidden || shut(site) || !changesOffered(view) ? null : ui.actForm({ action: "egress-block", label: html`Block…<span class="sr"> ${site.host}</span>`, hidden: [["level", "project"], ["levels", "project everyone"], ["project", id], ["names", site.host]] })}</div></li>`;
  return wfCard({
    title, sub,
    body: html`<ul class="setl"><li class="setr"><span><b>Any site</b><small>its jobs reach every public site, and pi never asks for one</small></span>${sw}</li>${machines}</ul><ol class="rch rch--2">${box("Any site", `for ${id}`, "on port 443 and 80")}${box(blocks === null ? "?" : String(blocks.length), "blocked", blocks === null ? "not read, and your own network" : blocks.length === 0 ? "your own network alone" : html`${hostsText(blocks)}, and your own network`, "rch--no")}</ol><h3 class="wf-h3">Reached in 7 days ${reached === null ? null : html`<small class="muted">${plural(reached.length, "site")}${fresh > 0 ? `, ${fresh} new today` : ""}</small>`}</h3>${reached === null ? note("What its runs reached could not be read just now.") : reached.length === 0 ? note("No run of it has reached a site that is on no list.") : html`<ul class="bz bz--a">${drawn.map(line)}</ul>`}${list(reached).length <= drawn.length ? null : view.query?.rows === "all" ? note(`${list(reached).length - drawn.length} more, not drawn.`) : html`<a class="cl-more" href="${networkHref({ list: key, rows: "all" }, "#p-wnc-open")}">${list(reached).length - drawn.length} more</a>`}${list(net.reached?.rows).length > 0 || !net.reached?.untied ? null : note("Some requests could be tied to no run, so they are not here.")}`,
  });
}
