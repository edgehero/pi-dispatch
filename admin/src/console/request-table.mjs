/**
 * A table pi put in a request, in place of a detail's text (issue #1704): what a person has to compare, as a table and never as a sentence. The
 * worker judged its shape and cleaned its words (`request-contract.mjs`); every cell is drawn as text here, whatever stands in it.
 *
 * An item is a link only where this console knows its repository: the one the request itself is about, or one of a project. Any other is named
 * whole, with its owner, so that nobody takes it for one of their own. A run is a link only where this load read it.
 */
import { projectOf } from "@edgehero/pi-dispatch/projects";
import { RESIDENT_PAGE_TONES } from "@edgehero/pi-dispatch/resident-view";
import { forgeLinkOf } from "../read-model.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { timeHtml } from "./when.mjs";

const ITEM_RE = /^([a-z]+):(.+)#(\d+)$/;
const partsOf = (item) => { const m = ITEM_RE.exec(item ?? ""); return m === null ? null : { kind: m[1], repo: m[2], number: m[3] }; };

/** What `withTableLinks` needs of a page: the projects it read, the runs it lists and the forges' addresses, with `own` the item the request is about. */
export function tableFacts(view, own = null) {
  const s = view?.data?.snapshot;
  const listed = [...(Array.isArray(s?.runsDay?.runs) ? s.runsDay.runs : []), ...(Array.isArray(s?.runs) ? s.runs : [])];
  return { own, projects: Array.isArray(s?.projects?.projects) ? s.projects.projects : null, runs: new Set(listed.map((r) => r?.jobId)), env: view?.env ?? {} };
}

/**
 * A request's details with each item and run in their tables given its address, or none: `{ item, href }`, `{ job, href }`. `own` is the item the
 * request is about (`github:owner/repo#n`), `projects` the projects this console reads, `runs` the ids of the runs it lists and `env` the forges'
 * addresses.
 */
export function withTableLinks(details, { own = null, projects = null, runs = null, env = {} } = {}) {
  if (!Array.isArray(details) || !details.some((d) => Array.isArray(d?.table?.rows))) return details;
  const at = partsOf(own);
  const cell = (c) => {
    if (typeof c?.job === "string") return { job: c.job, href: runs?.has(c.job) === true ? hrefOf("run", { id: c.job }) : null };
    const item = typeof c?.item === "string" ? partsOf(c.item) : null;
    if (item === null) return c;
    const same = at !== null && at.kind === item.kind && at.repo.toLowerCase() === item.repo.toLowerCase();
    const known = same || (Array.isArray(projects) && projectOf({ kind: item.kind, repo: item.repo }, projects) !== null);
    return { item: c.item, href: known ? forgeLinkOf({ kind: item.kind, target: `${item.repo}#${item.number}` }, env) : null };
  };
  return details.map((d) => (Array.isArray(d?.table?.rows) ? { ...d, table: { ...d.table, rows: d.table.rows.map((row) => row.map(cell)) } } : d));
}

function cellHtml(c, now) {
  if (typeof c === "number") return String(c);
  if (typeof c === "string") return c;
  if (typeof c?.item === "string") {
    const { repo, number } = partsOf(c.item) ?? { repo: c.item, number: "" };
    return typeof c.href === "string" ? ui.outLink({ href: c.href, label: `${repo.split("/").at(-1)}#${number}` }) : html`<span class="code">${number === "" ? repo : `${repo}#${number}`}</span>`;
  }
  if (typeof c?.job === "string") return typeof c.href === "string" ? html`<a class="link code" href="${c.href}">${c.job}</a>` : html`<span class="code">${c.job}</span>`;
  if (typeof c?.time === "string") return timeHtml(Date.parse(c.time), now);
  if (typeof c?.status === "string") return ui.badge(RESIDENT_PAGE_TONES.includes(c.status) ? c.status : "idle", c.text || c.status);
  return "";
}

/** One detail's table, `label` its title. Null for a detail that has none, whose text is drawn then. */
export function requestTableHtml(table, { label, now = null } = {}) {
  if (!Array.isArray(table?.columns) || !Array.isArray(table?.rows)) return null;
  return html`<div class="rqt-w" role="region" aria-label="${label}" tabindex="0"><table class="rqt"><thead><tr>${table.columns.map((name) => html`<th scope="col">${name}</th>`)}</tr></thead><tbody>${table.rows.map((row) => html`<tr>${row.map((c) => html`<td>${cellHtml(c, now)}</td>`)}</tr>`)}</tbody></table></div>`;
}
