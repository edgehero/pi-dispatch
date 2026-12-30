/**
 * Automations > Starters > one (issues #1193, #1324, #1359 and #1792, the WorkStarterCalm card). Before it is added: what it sets up, each part a
 * tick with the most a run may cost, where, and what it needs from this deployment. Once it is: what its automations did, the newer one, and the
 * way back.
 *
 *   p-wsrc-parts    its parts, each with what starts it and what pi then does; ticks of the form in `p-wsrc-where`
 *   p-wsrc-where    the repository or folder, and the most a day, with a typical day drawn on it
 *   p-wsrc-needs    what is there already, and a button for what is not
 *   p-wsrc-mine     added: its automations with their week, its project and Undo
 *   p-wsrc-new      added: a newer one is out, or what else an upgrade is for
 *   p-wsrc-other    added: a machine whose copy of its folder is another one
 *   p-wsrc-back     added: one step back, after an upgrade
 *   p-wsrc-out      added, from outside: a newer commit, typed by a person
 *   p-wsrc-rest     the ways on: its README, its files, the page it keeps
 *   p-wsrc-up       the upgrade: what changes, and what is a person's to choose
 *   p-wsrc-lines    the same, line by line
 *   p-wsrc-readme, p-wsrc-files
 *
 * A viewer reads what happens and never an operator's words: no text of a file, no entry (issue #1324). Every string is text, a README too.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { hrefOf } from "../addresses.mjs";
import { diffHtmlOf, textHtml } from "../confirm-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { automationsOf } from "./automation.mjs";
import { canAct, hostOperation, plural } from "./common.mjs";
import { acts, list, note, operatorOf } from "./fleet-parts.mjs";
import { forgeFound } from "../../doctor-view.mjs";
import { FORGE_WORDS, STARTERS_WORDS, agentCounts, dollars, forgeAsked, listed, money, placeFields, sinceHtml, stateOf, viewOf } from "./starters.mjs";
import { pageDoes, partDoes, partStarts, starterCard } from "./starter-words.mjs";

export const STARTER_WORDS = Object.freeze({
  parts: "What it sets up",
  partsHelp: "Each part becomes an automation of its own, which you can change or switch off later. One that is not ticked is left out. A time is on the clock of the machine that runs it.",
  where: "Where, and how much",
  needs: "What it needs",
  capHelp: "The most all its runs may cost in a day, in a project of its own. You can lower it here. A run that would go over it waits for the next day.",
  undoHelp: "Undo takes out what the starter added and is still as it was added. What you changed since stays, and so does what something else uses.",
});
const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;
const FORM = "wsrc-add";
const h3 = (text) => html`<h3 class="wf-h3">${text}</h3>`;
const wrong = (words) => html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${words}</span></p>`;
const plain = (words) => html`<p class="ask1__t">${words}</p>`;
const formError = html`<p class="field__err" data-form-error hidden role="alert"></p>`;

/** The README's text as the card's few block shapes: headings, paragraphs, lists, tables and fenced code. No link is followed. */
export function readmeHtml(text) {
  const out = [];
  const lines = String(text ?? "").split("\n");
  const inline = (s) => {
    const parts = [];
    const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\([^)]*\)/g;
    let at = 0;
    for (let m = re.exec(s); m !== null; m = re.exec(s)) {
      if (m.index > at) parts.push(s.slice(at, m.index));
      parts.push(m[1] !== undefined ? html`<code>${m[1]}</code>` : m[2] !== undefined ? html`<b>${m[2]}</b>` : m[3]);
      at = m.index + m[0].length;
    }
    if (at < s.length) parts.push(s.slice(at));
    return parts;
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (line.trim() === "") { i += 1; continue; }
    if (line.startsWith("```")) {
      const body = [];
      for (i += 1; i < lines.length && !lines[i].startsWith("```"); i += 1) body.push(lines[i]);
      i += 1;
      out.push(textHtml(body.join("\n")));
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      out.push(html`<h4 class="wf-h4">${inline(h[2])}</h4>`);
      i += 1;
      continue;
    }
    if (line.startsWith("| ")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i += 1) if (!/^\|[-| ]+\|$/.test(lines[i])) rows.push(lines[i].slice(1, -1).split(" | ").map((c) => c.trim()));
      const [head, ...body] = rows;
      out.push(html`<div class="wt-wrap" role="region" aria-label="A table of its README" tabindex="0"><table class="wt"><thead><tr>${(head ?? []).map((c) => html`<th scope="col">${inline(c)}</th>`)}</tr></thead><tbody>${body.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`);
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const items = [];
      for (; i < lines.length && (/^(- |\d+\. )/.test(lines[i]) || /^ {2,}\S/.test(lines[i])); i += 1) {
        if (/^ {2,}\S/.test(lines[i]) && items.length > 0) items[items.length - 1] += ` ${lines[i].trim()}`;
        else items.push(lines[i].replace(/^(- |\d+\. )/, ""));
      }
      out.push(html`<ul class="wf-list">${items.map((it) => html`<li>${inline(it)}</li>`)}</ul>`);
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() !== "" && !/^(#|\||- |\d+\. |```)/.test(lines[i]); i += 1) para.push(lines[i]);
    out.push(html`<p>${inline(para.join(" "))}</p>`);
  }
  return html`${out}`;
}

// ---- a plan, line by line (#1324) -------------------------------------------------------------------------------------

/** A file's row, closed until a person opens it. */
const fold = (title, body, { sub = null } = {}) => html`<details class="wf-fold" data-live-fold><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const FILE_WORDS = Object.freeze({ replace: "replaced", add: "new", remove: "removed", keep: "kept" });
const KEPT_FILE = Object.freeze({ edited: "kept: you edited it", "not-known": "kept: it differs, and whether you edited it is not known", yours: "kept: yours, not one of its files", used: "kept: an entry you changed runs it" });
// A viewer's words: what happens, never whose edit it is, and nothing to tick (issue #1324).
const KEPT_FILE_VIEWER = Object.freeze({ edited: "kept: edited here", "not-known": "kept: it differs, and whether it was edited here is not known", yours: "kept: not one of its files", used: "kept: a rule changed here runs it" });

/** One file row of a plan: a fold, open where the person has something to decide or read first. A viewer's has no text. */
function fileFold(f, { to, viewer }) {
  if (viewer) {
    const why = f.act === "keep" ? KEPT_FILE_VIEWER[f.why] ?? "kept" : FILE_WORDS[f.act];
    return fold(f.path, html`<p>${why}. An operator reads what changes in it.</p>`, { sub: why });
  }
  const mine = f.act === "keep" && f.after !== null && (f.why === "edited" || f.why === "not-known");
  const body = f.act === "replace"
    ? diffHtmlOf(f.before, f.after, { file: f.mine ? "Your edit, replaced by what it has" : "What changes" })
    : f.act === "add" ? html`<p>The whole file, as it is written.</p>${textHtml(f.after)}`
      : f.act === "remove" ? html`<p>The whole file, as it is now.</p>${textHtml(f.before)}`
        : mine ? html`${diffHtmlOf(f.before, f.after, { file: `Yours, and what ${to} has` })}` : html`<p>${KEPT_FILE[f.why] ?? "kept"}.</p>`;
  return fold(f.path, body, { sub: f.act === "keep" ? KEPT_FILE[f.why] ?? "kept" : f.mine ? "replaced: your edit" : FILE_WORDS[f.act] });
}

/** What happens to one part or page in a plan, in the card's words; a viewer's say what happens, never whose change it is. */
function partSentence(p, to, viewer = false) {
  const was = Number(p.before?.run?.maxCostUsd);
  const now = Number(p.after?.run?.maxCostUsd);
  const page = p.kind === "desk";
  // Issue #1626: what it measures, and the rule that keeps an issue for it. Neither runs a model.
  if (p.kind === "source") {
    const says = p.after?.health ? `: ${listed(p.after.health.targets.map((x) => x.id))}, every ${p.after.health.intervalMinutes} minutes, without a model` : "";
    if (p.act === "add") return `added, since ${to} measures it${says}`;
    if (p.act === "replace") return `replaced${says}`;
    if (p.act === "keep" && p.why === "used") return "kept as it is: an automation that stays still asks for its target";
  }
  if (p.act === "add" && p.after?.run?.mode === "issue") return `added: it keeps an issue${viewer ? "" : ` in ${p.after.run.issue.repo}`} for each target that is off`;
  if (viewer && p.act === "offer") return `offered: optional in ${to}${p.part?.maxCostUsd ? `, up to ${money(p.part.maxCostUsd)} a run` : ""}. An operator may add it`;
  if (viewer && p.act === "keep") return p.why === "changed" ? "kept: changed here" : p.why === "changed-dropped" ? `kept: changed here, and ${to} drops it` : p.why === "removed" ? "kept as it was left: removed here, so it is not added again" : "kept: not one of its parts";
  switch (p.act) {
    case "replace": return page ? `replaced${Number(p.after?.dayHoldUsd) !== Number(p.before?.dayHoldUsd) ? `. Its day may cost ${money(p.after.dayHoldUsd)}, was ${money(p.before.dayHoldUsd)}` : ""}` : `replaced${Number.isFinite(was) && Number.isFinite(now) && was !== now ? `. Its cap goes from ${money(was)} to ${money(now)}` : ""}`;
    case "add": return page ? `added, since ${to} has it: a page it keeps all day, holding ${money(p.after?.dayHoldUsd ?? 0)}` : p.optional ? "added, as you chose it" : `added, since ${to} needs it${p.after?.on?.type === "cron" ? `: on the schedule ${p.after.on.pattern}` : ""}`;
    case "offer": return `offered: optional in ${to}${p.part?.maxCostUsd ? `, up to ${money(p.part.maxCostUsd)} a run` : ""}`;
    case "remove": return `removed: ${to} drops it, and it is as it was written`;
    case "left-out": return `left out: ${p.why}`;
    case "keep":
      if (p.why === "changed") return page ? "kept: you changed it. The new version is below, to copy from" : `kept: you changed it${Number.isFinite(was) && Number.isFinite(now) && was !== now ? `, its cap to ${money(was)}` : ""}. The new version is below, to copy from`;
      if (p.why === "changed-dropped") return `kept: you changed it, and ${to} drops it`;
      if (p.why === "removed") return "kept as you left it: you removed it, so it is not added again";
      return "kept: not one of its parts";
    default: return p.act;
  }
}

/** A part's row: its key and where it is in the triggers file, or that it is new. */
function partCell(p) {
  const where = p.index !== null ? `rule ${p.index + 1}` : p.act === "offer" ? "new, optional" : p.act === "add" ? "new" : p.kind === "desk" ? "a page it keeps" : p.kind === "source" ? "what it measures" : null;
  return html`<span class="wt__r"><b>${p.key}</b>${where === null ? null : html`<small>${where}</small>`}</span>`;
}

/**
 * The plan of an upgrade or a roll back as the card draws it: the files, then the parts, then what a person changed beside the new.
 * A viewer's draws what happens to each, and no entry's or file's text: those hold an operator's words (issue #1324).
 */
function planHtml(plan, { to, viewer = false }) {
  const files = plan.files ?? [];
  const parts = (plan.parts ?? []).filter((p) => p.key !== null);
  const kept = viewer ? [] : parts.filter((p) => p.act === "keep" && p.why === "changed" && p.before && p.after);
  const pretty = (v) => `${JSON.stringify(v, null, 2)}\n`;
  const filesHead = files.length === 0 ? html`<h4 class="wf-h4">Its files: ${plan.same === 1 ? "its one file is" : `all ${plan.same} are`} the same</h4>` : html`<h4 class="wf-h4">Its files, ${files.length}${plan.same > 0 ? html` <span class="muted">and ${plural(plan.same, "file")} the same</span>` : null}</h4>`;
  const limit = plan.limit
    ? plan.limit.act === "replace"
      ? viewer ? note(`Its day cap goes from ${money(plan.limit.before?.dayUsd)} to ${money(plan.limit.after?.dayUsd)}.`) : diffHtmlOf(pretty(plan.limit.before), pretty(plan.limit.after), { file: "scoped-limits.json: its day cap" })
      : note(`Its day cap ${plan.limit.why === "shared" ? `stays as it is: ${listed(plan.limit.siblings ?? [])} share${(plan.limit.siblings ?? []).length === 1 ? "s" : ""} the project` : viewer ? "stays as it was changed here" : "stays as you changed it"}.`)
    : null;
  return html`${filesHead}${files.map((f) => fileFold(f, { to, viewer }))}${parts.length > 0 ? html`<h4 class="wf-h4">Its parts, ${parts.length}</h4><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Part</th><th scope="col">What happens</th></tr></thead><tbody>${parts.map((p) => html`<tr><td>${partCell(p)}</td><td>${partSentence(p, to, viewer)}</td></tr>`)}</tbody></table></div>` : null}${kept.map((p) => diffHtmlOf(pretty(p.before), pretty(p.after), { file: `${p.key}${p.index !== null ? `, rule ${p.index + 1}` : ""}: yours, and what ${to} has` }))}${limit}`;
}


// ---- what the page is of ----------------------------------------------------------------------------------------------

/**
 * The starter this page is of: for one applied here, its own copy (what runs, whatever this release ships, and the one way an
 * outside starter's page has a README and parts at all); else this release's built-in one.
 */
export const starterOf = (view) => {
  const v = viewOf(view), name = view?.query?.name ?? null;
  return (v?.appliedView?.name === name ? v.appliedView.card ?? null : null) ?? list(v?.builtins).find((b) => b.name === name) ?? null;
};
const appliedOf = (view) => list(viewOf(view)?.applied).find((r) => r.name === (view?.query?.name ?? null)) ?? null;
const labelHere = (view) => starterOf(view)?.label ?? appliedOf(view)?.name ?? "it";
export const starterTitle = (view) => starterOf(view)?.label ?? "Starter";
export const starterLead = (view) => { const b = starterOf(view); return b === null ? null : starterCard(b.name)?.lead ?? b.summary; };

// ---- before it is added -----------------------------------------------------------------------------------------------

/** A line that is a choice: its tick, what starts it and what then happens, and the most it may cost. */
const tick = ({ name, title, small, value = null, on = false, form = null }) => html`<li><label class="nd-t"><input type="checkbox" name="${name}"${on ? html` checked` : null}${form === null ? null : html` form="${form}" data-enable disabled`}><span><b>${title}</b><small>${small}</small></span>${value === null ? null : html`<span class="nd-v">${value}</span>`}</label></li>`;

/** Every part of a starter as a line says it. One that would be refused here is not ticked, and says why. */
function partsOf(view, b) {
  // Once it is added its own automations are the ones that hold its labels, and nothing is asked any more.
  const here = appliedOf(view) === null ? viewOf(view)?.here ?? null : null, both = b.where.length > 1, forge = forgeAsked(view);
  return [
    ...b.parts.map((p) => {
      // On the forge the form begins with, as the planner keeps them apart.
      const taken = p.on?.type === "comment" && list(here?.comments).includes(forge) ? `one automation answers comments on ${FORGE_WORDS[forge]} already`
        : p.on?.type === "label" ? (list(p.on.any).filter((l) => list(here?.labels).includes(`${forge}:${l}`)).map((l) => `${l} starts another automation on ${FORGE_WORDS[forge]} already`)[0] ?? null) : null;
      const more = [p.forges ? `on ${p.forges.map((f) => FORGE_WORDS[f] ?? f).join(" or ")} alone` : null, both && p.where === "folder" ? "in the folder" : null, p.optional ? "if you want it" : null].filter(Boolean);
      return { key: p.key, title: partStarts(p.on), small: taken ?? html`${partDoes(b.name, p.key, p.flow)}${more.map((m) => `, ${m}`)}`, value: money(p.maxCostUsd), optional: p.optional, on: !p.optional && taken === null };
    }),
    ...b.residents.map((r) => ({ key: r.key, title: "All day", small: pageDoes(b.name), value: `${money(r.dayHoldUsd)} a day`, optional: false, on: true })),
    ...(b.health ? [{ key: "health", title: `Every ${b.health.intervalMinutes} minutes`, small: starterCard(b.name)?.parts.health ?? `it measures ${listed(b.health.targets)}. No model`, value: "$0", optional: false, on: true }] : []),
  ];
}

/** `p-wsrc-parts`: what it sets up, a tick each where a person may add it. */
export function starterParts(view) {
  const v = viewOf(view), b = starterOf(view);
  if (v?.agent === true) return agentCounts(v);
  if (v === null) return wfCard({ title: STARTER_WORDS.parts, body: wrong(STARTERS_WORDS.unread) });
  if (b === null && appliedOf(view) !== null) return wfCard({ title: STARTER_WORDS.parts, body: wrong("Its copy here could not be read.") });
  if (b === null) return wfCard({ title: "No starter has that name", body: acts([ui.btn({ href: hrefOf("starters"), kind: ["sm"], label: "All starters" })]) });
  const rows = partsOf(view, b), add = appliedOf(view) === null && canAct(view);
  const body = add ? html`<input type="hidden" name="parts" form="${FORM}" value="${JSON.stringify({ required: rows.filter((p) => !p.optional).map((p) => p.key), optional: rows.filter((p) => p.optional).map((p) => p.key) })}" data-type="json"><ul class="nd-l">${rows.map((p) => tick({ ...p, name: `part:${p.key}`, form: FORM }))}</ul>`
    : html`<ul class="nd-l">${rows.map((p) => html`<li><span class="nd-t nd-t--say"><span><b>${p.title}</b><small>${p.small}</small></span><span class="nd-v">${p.value}</span></span></li>`)}</ul>`;
  return wfCard({ title: STARTER_WORDS.parts, sub: "the most each run may cost", help: { what: STARTER_WORDS.parts, body: STARTER_WORDS.partsHelp, docs: "docs/starters.md#applying-one" }, body });
}

/** A typical day, on the most it may be. Both numbers stand beside it. */
function dayBar(b) {
  const day = Number(b.typicalDayUsd), cap = Number(b.cap.dayUsd), share = cap > 0 ? Math.min(100, (day / cap) * 100) : 0;
  return html`<svg class="nd-bar" height="10" width="100%" role="img" aria-label="${`About ${dollars(day)} of ${dollars(cap)} on a typical day`}"><rect class="nd-b0" width="100%" height="10" rx="5"/><rect class="nd-b1" width="${ui.svgNum(share, 0, 100, 0)}%" height="10" rx="5"/></svg><p class="sp-n"><span><b>${dollars(day)}</b> on a typical day</span></p>`;
}
/** `p-wsrc-where`: the form of an apply. Without a person who may add it, what it costs alone. */
export function starterWhere(view) {
  const b = starterOf(view);
  if (b === null || appliedOf(view) !== null) return html``;
  if (!canAct(view)) return wfCard({ title: "How much", body: html`${dayBar(b)}${ui.setLines([{ name: "A day at most", value: dollars(b.cap.dayUsd) }])}` });
  const cap = ui.field({ id: `${FORM}-cap`, label: "A day at most, in dollars", hint: "lower is fine, higher is not", control: ui.input({ id: `${FORM}-cap`, name: "capUsd", type: "number", value: String(Number(b.cap.dayUsd)) }) });
  return wfCard({ title: STARTER_WORDS.where, help: { what: "A day at most", body: STARTER_WORDS.capHelp, docs: "docs/starters.md#applying-one" }, body: html`<form class="act" id="${FORM}" data-action="starter-apply" data-structured="starter" autocomplete="off"><fieldset data-config-controls disabled><input type="hidden" name="name" value="${b.name}">${placeFields(view, FORM, { needs: b.where, host: viewOf(view)?.here?.host ?? null })}${cap}${dayBar(b)}${acts([ui.btn({ label: "See what it adds", type: "submit", kind: ["primary"], icon: "eye" })])}</fieldset><noscript><p>Adding a starter needs JavaScript.</p></noscript>${formError}</form>` });
}

/** `p-wsrc-needs`: what this deployment has of it already, and a button for what it has not. */
export function starterNeeds(view) {
  const b = starterOf(view);
  if (b === null || appliedOf(view) !== null) return html``;
  const here = viewOf(view)?.here ?? null, may = canAct(view), own = starterCard(b.name);
  const go = (label, href) => (may ? ui.btn({ kind: ["sm"], label, href }) : null);
  const s = view.data?.snapshot ?? null, forge = b.where.includes("repo") ? (s === null ? null : forgeFound(s)) : undefined;
  // `explorer` takes the cheap one's model where it has none, so it is never what is missing.
  const roles = b.roles.filter((r) => r !== "explorer"), lacks = here === null ? null : roles.filter((r) => here.roles?.[r] !== true);
  const tiles = [
    forge === undefined ? null : { ok: forge === true, title: "pi may work on your repository", small: forge === null ? "whether a forge is connected is not known" : forge ? "a forge is connected" : "no forge answered doctor yet", button: forge === true ? null : go("Connect GitHub", `${hrefOf("setup")}#su-github`) },
    roles.length === 0 ? null : { ok: lacks !== null && lacks.length === 0, title: `A ${listed(roles).replace(" and ", " and a ")} model`, small: lacks === null ? "whether you have them is not known" : lacks.length === 0 ? "you have them, on Models" : `none is set for ${listed(lacks)}`, button: go(lacks !== null && lacks.length === 0 ? "Change" : "Choose", hrefOf("models-edit")) },
    !b.where.includes("folder") ? null : { ok: null, title: `A folder on ${here?.host ?? "this computer"}`, small: own?.folder ?? "a git repository", button: null },
    b.name !== "research" ? null : { ok: null, title: "Your sources may be reached", small: "each host in the list of what jobs may reach", button: go("Open the list", hrefOf("network")) },
    ...(own === null ? list(b.needs).map((text) => ({ ok: null, title: "It says it needs", small: text, button: null })) : []),
  ].filter((t) => t !== null);
  const known = tiles.filter((t) => t.ok !== null), ready = known.filter((t) => t.ok).length;
  return wfCard({ title: STARTER_WORDS.needs, sub: known.length > 0 ? `${ready} of ${known.length} ready` : null, body: html`<ul class="nd-q">${tiles.map((t) => html`<li><div>${t.ok ? ui.wellMark("Ready") : ui.icon(t.ok === null ? "folder" : "info", { size: "sm" })}<span><b>${t.title}</b><small>${t.small}</small></span></div>${t.button}</li>`)}</ul>` });
}

// ---- once it is added --------------------------------------------------------------------------------------------------

const undoForm = (r) => html`<form class="act" data-action="starter-undo" autocomplete="off"><input type="hidden" name="names" value="${JSON.stringify([r.name])}" data-type="json">${ui.btn({ type: "submit", kind: ["sm", "ghost"], icon: "rerun", label: "Undo" })}${formError}</form>`;

/** `p-wsrc-mine`: its automations with their week, the project it made, and Undo. */
export function starterMine(view) {
  const r = appliedOf(view);
  if (r === null) return html``;
  const state = stateOf(r), m = automationsOf(view), holds = r.holds ?? null;
  const rows = m === null || holds === null ? null : [
    ...holds.rules.map((i) => m.rows.find((row) => row.kind !== "resident" && row.index === i) ?? null),
    ...holds.residents.map((n) => m.rows.find((row) => row.kind === "resident" && row.r?.name === n) ?? null),
  ].filter((row) => row !== null);
  const line = (row) => ({ mark: { schedule: "clock", always: "eye" }[row.kind === "resident" ? "always" : row.group] ?? (row.t?.type === "comment" ? "comment" : row.t?.type === "pull_request" ? "pr" : "issue"), title: row.name, small: row.kind === "resident" ? row.state?.word ?? null : row.week, href: row.href });
  const half = state === "partial" ? wrong(`A file could not be written. ${r.previous ? "Undo, or Back, finishes it" : "Undo takes out the rest"}.`) : state === "applying" ? plain("It is being written now.") : null;
  const lines = rows === null ? note("What its automations did could not be read.") : rows.length === 0 ? note("None of its automations is in the triggers file any more.") : ui.lineList(rows.map(line));
  const project = holds?.project && list(view.data?.snapshot?.projects?.projects).some((p) => p?.id === holds.project) ? ui.btn({ kind: ["sm"], icon: "folder", label: "Open its project", href: hrefOf("project", { id: holds.project }) }) : null;
  return wfCard({ title: "In 7 days", sub: sinceHtml(r, view), help: { what: "Undo", body: STARTER_WORDS.undoHelp, docs: "docs/starters.md#undoing-one" }, body: html`${half}${lines}${acts([project, canAct(view) ? undoForm(r) : null])}` });
}

/** `p-wsrc-new`: why it could be upgraded, or that it need not be. */
export function starterNew(view) {
  const r = appliedOf(view), a = viewOf(view)?.appliedView ?? null;
  if (r === null || a === null || (r.source !== "builtin" && r.source !== null)) return html``;
  const up = a.upgrade ?? null, edited = list(a.edited), mine = operatorOf(view) ? "you" : "someone";
  const stays = edited.length === 0 ? null : plain(`${edited.length === 1 ? "The one thing" : `The ${edited.length} things`} ${mine} changed ${edited.length === 1 ? "stays" : "stay"} as ${edited.length === 1 ? "it is" : "they are"}.`);
  const see = (label, icon) => acts([ui.btn({ kind: ["sm"], icon, label, href: "#p-wsrc-up" })]);
  if (up?.refusal) return wfCard({ title: "It can't be upgraded now", body: wrong(up.refusal) });
  if (up === null || up.unchanged) return edited.length === 0 ? html`` : wfCard({ title: "Up to date", body: html`${stays}<ul class="wf-list">${edited.map((e) => html`<li>${e}</li>`)}</ul>` });
  if (up.recordOnly) return wfCard({ title: "Its files are not written down", body: html`${plain("It is from an older pi-dispatch. Write them down once, and an upgrade knows what you changed.")}${see("Record it", "done")}` });
  if (list(a.states).includes("unknown")) return wfCard({ title: `${up.to} is out`, body: html`${plain("What it wrote was not kept, so what you changed is not known. The upgrade keeps all that differs.")}${see("See the upgrade", "eye")}` });
  return wfCard({ title: `${up.to} is out`, body: html`${stays}${see("See the upgrade", "eye")}` });
}

/** `p-wsrc-other`: a machine that runs another copy of its folder. */
export function starterOther(view) {
  const r = appliedOf(view), on = list(r?.copy?.differsOn);
  if (on.length === 0) return html``;
  const all = listed(on);
  return wfCard({ title: `Another copy on ${all}`, body: html`${wrong(html`Copy <code>starters/${r.name}</code> from ${viewOf(view)?.here?.host ?? "this computer"} to ${all}. Then check ${on.length === 1 ? "it" : "each"} again.`)}${on.slice(0, 3).map((host) => hostOperation(view, { action: "host-doctor", host, label: `Check ${host} again`, icon: "doctor", kind: ["sm"], argv: ["pi-dispatch", "doctor"], cls: "wf-sys__l" }))}` });
}

/** `p-wsrc-back`: one step back, while what the last upgrade replaced is kept. */
export function starterBack(view) {
  const r = appliedOf(view), back = viewOf(view)?.appliedView?.rollback ?? null;
  if (r === null || back === null) return html``;
  if (back.refusal || back.unchanged) return wfCard({ title: "One step back", body: plain(back.refusal ?? back.unchanged) });
  const form = canAct(view) ? html`<form class="act" data-action="starter-rollback" autocomplete="off" data-slot-here><input type="hidden" name="name" value="${r.name}">${acts([ui.btn({ label: `Back to ${back.to}`, type: "submit", kind: ["sm"], icon: "rerun" })])}${formError}</form>` : null;
  return wfCard({ title: "One step back", body: html`${plain("Until the next upgrade.")}${form}` });
}

/** `p-wsrc-out`: one from outside. Nothing looks for a newer one: a person types where it is. */
export function starterOutside(view) {
  const r = appliedOf(view);
  if (r === null || !["github", "folder"].includes(r.source)) return html``;
  const folder = r.source === "folder", id = "wsrc-o";
  const now = ui.setLines([{ name: "From", value: folder ? "a folder on this computer" : `a GitHub repository, at ${r.commit ? r.commit.slice(0, 7) : "a commit"}` }, { name: "Its digest", value: r.filesDigest === null || r.filesDigest === undefined ? "not known" : html`<code title="${r.filesDigest}">${r.filesDigest.slice(0, 19)}</code>` }]);
  const form = !canAct(view) ? null : html`<form class="act" data-action="starter-upgrade" data-structured="starter-upgrade" autocomplete="off" data-slot-here><fieldset data-config-controls disabled><input type="hidden" name="name" value="${r.name}">${ui.field({ id, label: folder ? "Read it again from" : "A newer commit of it", hint: folder ? "folder:/absolute/path" : "the same repository, and the whole commit", control: ui.input({ id, name: "source", required: true, maxlength: 400, placeholder: folder ? "folder:/srv/starters/nightly" : "github:acme/starters@ and 40 characters" }) })}<ul class="nd-l">${tick({ name: "replaceAll", title: "Take its version of what I changed", small: "else mine stays, and is named" })}${tick({ name: "includeAll", title: "Add the parts it offers", small: "else each is named, and left out" })}</ul>${acts([ui.btn({ label: "Read it", type: "submit", kind: ["sm"], icon: "eye" })])}</fieldset><noscript><p>Upgrading a starter needs JavaScript.</p></noscript>${formError}</form>`;
  const unknown = list(viewOf(view)?.appliedView?.states).includes("unknown") ? plain("What it wrote was not kept. Its upgrade writes that down first.") : null;
  return wfCard({ title: "From outside pi-dispatch", body: html`${unknown}${now}${form}` });
}

// ---- its upgrade ------------------------------------------------------------------------------------------------------

/** The upgrade there is to see: null where there is none, or where it can't be planned. */
const upgradeOf = (view) => { const up = appliedOf(view) === null ? null : viewOf(view)?.appliedView?.upgrade ?? null; return up === null || up.refusal || up.unchanged ? null : up; };
const partTitle = (p) => (p.kind === "desk" ? "The page it keeps" : p.kind === "source" ? "What it measures" : automationName(p.after ?? p.before, p.index ?? 0, () => { const on = (p.after ?? p.before)?.on ?? p.part?.on; return on ? partStarts(on) : p.key; }));
const ACT_MARKS = Object.freeze({ replace: "rerun", add: "plus", remove: "minus", keep: "edit", "left-out": "info", offer: "plus" });
const mineOf = (up) => list(up.files).filter((f) => f.act === "keep" && f.after !== null && (f.why === "edited" || f.why === "not-known"));

/** What happens to one part, as short as a line has it: the whole of it stands under Every change. */
function upWords(p, to, viewer) {
  const was = Number((p.before?.run?.maxCostUsd ?? p.before?.dayHoldUsd) || NaN), now = Number((p.after?.run?.maxCostUsd ?? p.after?.dayHoldUsd) || NaN);
  const per = p.kind === "desk" ? "a day" : "a run", costs = Number.isFinite(was) && Number.isFinite(now) && was !== now;
  if (p.kind === "source" || p.after?.run?.mode === "issue") return partSentence(p, to, viewer);
  switch (p.act) {
    case "replace": return costs ? `may cost ${money(now)} ${per}, was ${money(was)}` : "gets the new version";
    case "add": return `new${Number.isFinite(now) ? `, ${money(now)} ${per} at most` : ""}`;
    case "remove": return `goes: ${to} has none`;
    case "keep": return p.why === "changed" ? `stays as ${viewer ? "it was changed here" : "you changed it"}${costs ? `, at ${money(was)}. ${to} has ${money(now)}` : ""}` : partSentence(p, to, viewer);
    default: return partSentence(p, to, viewer);
  }
}
/** `p-wsrc-up`: what changes, and what is a person's to choose. Its button opens the preview; nothing is written before that is confirmed. */
export function starterUp(view) {
  const up = upgradeOf(view), r = appliedOf(view);
  if (up === null) return html``;
  const viewer = up.viewer === true || !operatorOf(view), may = canAct(view) && !viewer;
  const parts = list(up.parts).filter((p) => p.key !== null), files = list(up.files).filter((f) => f.act !== "keep");
  const limit = up.limit ? { mark: "spend", title: "Its most a day", small: limitWords(up.limit, viewer) } : null;
  const changes = ui.lineList([
    ...parts.filter((p) => p.act !== "offer" || !may).map((p) => ({ mark: ACT_MARKS[p.act] ?? "info", title: partTitle(p), small: upWords(p, up.to, viewer) })),
    limit,
    files.length === 0 ? null : { mark: "skill", title: `${files.length === 1 ? "One file" : `${files.length} files`} of it`, small: listed(files.map((f) => f.path)), href: "#p-wsrc-lines" },
  ], { say: true });
  const ticks = !may ? [] : [
    ...mineOf(up).map((f) => tick({ name: `replace:${f.path}`, title: html`Take ${up.to}'s <code>${f.path}</code>`, small: f.why === "edited" ? "you changed it, and yours stays unless you tick this" : "it differs, and whether you changed it is not known" })),
    ...parts.filter((p) => p.act === "offer").map((p) => tick({ name: `include:${p.key}`, title: `Add ${partDoesWords(r.name, p)}`, small: "new, and only if you want it", value: p.part?.maxCostUsd ? money(p.part.maxCostUsd) : null })),
  ];
  const inner = html`${changes === null ? null : html`${h3("What changes")}${changes}`}${ticks.length === 0 ? null : html`${h3("Yours to choose")}<ul class="nd-l">${ticks}</ul>`}`;
  const all = html`<a class="cl-more" href="#p-wsrc-lines">Every change, line by line</a>`;
  if (!may) return wfCard({ title: up.recordOnly ? "Its files, written down" : `The upgrade to ${up.to}`, body: html`${inner}${all}` });
  return wfCard({ title: up.recordOnly ? "Write down its files" : `The upgrade to ${up.to}`, body: html`${up.recordOnly ? plain("They are this release's own. Nothing else changes.") : null}<form class="act" data-action="starter-upgrade" data-structured="starter-upgrade" autocomplete="off" data-slot-here><fieldset data-config-controls disabled><input type="hidden" name="name" value="${r.name}">${inner}${acts([ui.btn({ label: up.recordOnly ? "Record it" : "Upgrade", type: "submit", kind: ["primary"], icon: "done" }), all])}</fieldset><noscript><p>Upgrading a starter needs JavaScript.</p></noscript>${formError}</form>` });
}
const partDoesWords = (name, p) => { const says = p.part?.on ? partStarts(p.part.on) : null; return says === null ? p.key : `${p.key}: ${says.charAt(0).toLowerCase()}${says.slice(1)}`; };
const limitWords = (limit, viewer) => (limit.act === "replace" ? `from ${money(limit.before?.dayUsd)} to ${money(limit.after?.dayUsd)}` : limit.why === "shared" ? `stays: ${listed(limit.siblings ?? [])} share${(limit.siblings ?? []).length === 1 ? "s" : ""} its project` : viewer ? "stays as it was changed here" : "stays as you changed it");

/** `p-wsrc-lines`: each file and part of the upgrade in full, for who may read them. */
export function starterLines(view) {
  const up = upgradeOf(view);
  if (up === null) return html``;
  const viewer = up.viewer === true || !operatorOf(view);
  return wfCard({ title: "Every change", sub: `to ${up.to}`, end: html`<a class="link" href="#p-wsrc-up">The upgrade</a>`, body: planHtml(up, { to: up.to, viewer }) });
}

// ---- the rest of it ---------------------------------------------------------------------------------------------------

/** `p-wsrc-rest`: the ways on. */
export function starterRest(view) {
  const b = starterOf(view), r = appliedOf(view);
  if (b === null) return html``;
  const pages = b.residents.map((d) => `${b.name}-${d.key}`), named = r === null ? [] : list(r.holds?.residents);
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    r === null ? null : { icon: "bolt", title: STARTER_WORDS.parts, small: `${plural(b.parts.length + b.residents.length, "part")}, and what each may cost`, href: "#p-wsrc-parts" },
    b.readme ? { icon: "audit", title: "All of its README", small: kb(new TextEncoder().encode(b.readme).length), href: "#p-wsrc-readme" } : null,
    { icon: "skill", title: "Its skills and files", small: `${b.files.length}, ${r === null ? "each in full before you add it" : `in starters/${b.name}`}`, href: "#p-wsrc-files" },
    ...pages.map((name) => ({ icon: "eye", title: "The page it keeps", small: name, href: named.includes(name) ? hrefOf("resident", { name }) : null })),
  ]) });
}
/** `p-wsrc-readme`: its own words, and what it says it needs. */
export function starterReadme(view) {
  const b = starterOf(view);
  if (b === null || !b.readme) return html``;
  const needs = list(b.needs);
  return wfCard({ title: "Its README", sub: b.name, body: html`<div class="pg-read">${readmeHtml(b.readme)}${needs.length === 0 ? null : html`<h4 class="wf-h4">It needs</h4><ul class="wf-list">${needs.map((n) => html`<li>${n}</li>`)}</ul>`}</div>` });
}
/** `p-wsrc-files`: what an apply writes, by path and size. */
export function starterFiles(view) {
  const b = starterOf(view);
  if (b === null) return html``;
  return wfCard({ title: "Its skills and files", sub: `in starters/${b.name}`, body: ui.setLines(b.files.map((f) => ({ name: html`<code>${f.path}</code>`, value: kb(f.bytes) }))) });
}

export const STARTER_PANELS = Object.freeze([
  ["p-wsrc-other", starterOther], ["p-wsrc-mine", starterMine], ["p-wsrc-new", starterNew], ["p-wsrc-back", starterBack], ["p-wsrc-out", starterOutside],
  ["p-wsrc-parts", starterParts], ["p-wsrc-where", starterWhere], ["p-wsrc-needs", starterNeeds], ["p-wsrc-rest", starterRest],
  ["p-wsrc-up", starterUp], ["p-wsrc-lines", starterLines], ["p-wsrc-readme", starterReadme], ["p-wsrc-files", starterFiles],
]);
const cols = (left, right) => ({ cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: left }, { cls: "nt-l", items: right }] });
/** Before it is added its parts lead, beside where and how much. The preview opens under both, as wide as the page. */
export const STARTER_LAYOUT = Object.freeze([{ cls: "calm", items: [cols(["p-wsrc-parts"], ["p-wsrc-where"]), "p-wsrc-needs", "p-wsrc-rest", { cls: "rg-part", items: ["p-wsrc-readme", "p-wsrc-files"] }, "p-wsrc-other", "p-wsrc-mine", "p-wsrc-new", "p-wsrc-back", "p-wsrc-out", "p-wsrc-up", "p-wsrc-lines"] }]);
/** Once it is, what its automations did leads, beside what may be done with it. */
export const STARTER_APPLIED_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wsrc-other", cols(["p-wsrc-mine"], ["p-wsrc-new", "p-wsrc-back", "p-wsrc-out"]), "p-wsrc-rest", { cls: "rg-part", items: ["p-wsrc-up", "p-wsrc-lines", "p-wsrc-parts", "p-wsrc-readme", "p-wsrc-files"] }, "p-wsrc-where", "p-wsrc-needs"] }]);
export const starterLayoutOf = (view) => (appliedOf(view) !== null ? STARTER_APPLIED_LAYOUT : STARTER_LAYOUT);
