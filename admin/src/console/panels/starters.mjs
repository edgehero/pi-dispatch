/**
 * Starters (issue #1193, the StarterGallery and StarterApply cards): `/automation/starters`, the nine built-in starters, the ones
 * applied on this computer with their Undo, and a starter from a folder or a pinned repository; `/automation/starters/<name>`,
 * one starter's README, its parts, its files and the form that previews `starter-apply`.
 *
 *   p-wau-applied        what is applied here: state, when, from where, and Undo (an operator's); the states an upgrade
 *                        needs wait for #1324 (issue #1359, the WorkAutomations card, as every panel of this page);
 *   p-wau-gallery        each built-in starter: what it does, its day cap and typical day, where it works, its roles;
 *   p-wau-outside        a starter from a folder or GitHub at a commit (an operator's alone);
 *   p-wau-proposal       the Assistant proposes a built-in starter, for a person to confirm;
 *   p-starter-readme     its README, drawn as text with no link followed;
 *   p-starter-parts      its parts and desks: when each runs, its flow, its role and its cap per run;
 *   p-starter-apply      the form: where the work lives, what to leave out or add, a lower cap (an operator's);
 *   p-starter-files      the files its Confirm writes, by path and size.
 *
 * Every string is text: a README is escaped line by line into a few block shapes, and an outside starter shows nothing
 * here until its preview, which shows every file in full.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, timeHtml } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { docsHref } from "../../words.mjs";
import { STARTER_ICONS } from "./automation.mjs";
import { listedResidentsOf } from "./residents.mjs";

export const STARTERS_EMPTY_WORDS = "No starter is applied on this computer yet. Choose one below, or ask the fleet chat what fits.";
export const STARTERS_VIEWER_WORDS = "A viewer reads the starters; an operator applies and undoes them.";
export const STARTER_OUTSIDE_WORDS = "A starter from outside this release: a folder on this computer, or a GitHub repository at one full commit. Its preview shows every file it would write; read them before you confirm.";
/** Issue #1359: the words of the WorkAutomations card's starters page that a test and the ledger hold. */
export const STARTERS_WORDS = Object.freeze({
  applied: "Applied here",
  gallery: "Starters",
  galleryFoot: "Each sets up one kind of work in one Confirm, with your own models. Its name opens its page.",
  outside: "From a folder or GitHub",
  proposal: "In the Assistant",
  proposalSay: "Ask it what fits, and it answers with a card that opens the starter's own preview. The Confirm is yours.",
  proposalFoot: "It proposes applying a built-in starter. Never one from a folder or a repository.",
  proposalNone: "This deployment has no Assistant, so nothing proposes a starter: choose one above.",
  ask: "Which starter fits this deployment?",
  statesTitle: "The five states",
  statesWait: "Waits for #1324",
  states: "Whether its files are this release's, a newer copy, an edit made here, and what each machine holds of it, with Upgrade and Roll back.",
  undoTitle: "Undo",
  undo: "Removes only what the starter added and is still as it added it: an entry you changed since stays and is named, and so does a folder a kept rule uses. Its preview lists each.",
  partialTitle: "After a partial write",
  partial: "Partial: a later write was refused, and an earlier one could not be taken back. Undo finishes it.",
  digestTitle: "Its digest, and a newer commit",
  digest: "Waits for #1324: the digest of what was read, which a second reader can hold it to, and a newer commit of one you applied.",
});

const wfCard = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const tile = (title, text, mark = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${text}</p></div></article>`;
/** Where a starter works, in words: "On a repository or a folder, or both". */
const whereWords = (where) => `On ${where.map((w) => (w === "repo" ? "a repository" : "a folder")).join(" or ")}${where.length > 1 ? ", or both" : ""}`;
/** An applied starter's state, as a badge: applied, or a partial write Undo finishes. */
const APPLIED_STATES = Object.freeze({ applied: ["ok", "done", "Applied"], partial: ["attention", "attention", "Partial"], applying: ["running", "running", "Applying"] });

export const STARTER_ROLES_WORDS = Object.freeze({ strong: "writes code and final text", cheap: "reads, sorts and drafts", explorer: "sizes and searches; uses cheap unless mapped" });

const viewOf = (view) => view?.data?.starters ?? null;
const starterHref = (name) => hrefOf("starter", { name });
const operator = (view) => view?.role === "operator";
// Its forms (Apply, Undo, an outside starter) only for an operator on a console that takes changes (#1226's read).
const acts = (view) => canAct(view);
const dollars = (s) => `$${Number(s).toFixed(Number(s) % 1 === 0 ? 0 : 2)}`;

/** The README's text as a few escaped block shapes: headings, paragraphs, lists, tables and fenced code. No link. */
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
      out.push(html`<pre class="st-pre">${body.join("\n")}</pre>`);
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      out.push(h[1].length === 1 ? html`<h3 class="st-h">${inline(h[2])}</h3>` : html`<h4 class="st-h">${inline(h[2])}</h4>`);
      i += 1;
      continue;
    }
    if (line.startsWith("| ")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i += 1) if (!/^\|[-| ]+\|$/.test(lines[i])) rows.push(lines[i].slice(1, -1).split(" | ").map((c) => c.trim()));
      const [head, ...body] = rows;
      out.push(html`<div class="tbl-wrap"><table class="tbl st-tbl"><thead><tr>${(head ?? []).map((c) => html`<th>${inline(c)}</th>`)}</tr></thead><tbody>${body.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`);
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const items = [];
      for (; i < lines.length && (/^(- |\d+\. )/.test(lines[i]) || /^ {2,}\S/.test(lines[i])); i += 1) {
        if (/^ {2,}\S/.test(lines[i]) && items.length > 0) items[items.length - 1] += ` ${lines[i].trim()}`;
        else items.push(lines[i].replace(/^(- |\d+\. )/, ""));
      }
      out.push(html`<ul class="st-list">${items.map((it) => html`<li>${inline(it)}</li>`)}</ul>`);
      continue;
    }
    const para = [];
    for (; i < lines.length && lines[i].trim() !== "" && !/^(#|\||- |\d+\. |```)/.test(lines[i]); i += 1) para.push(lines[i]);
    out.push(html`<p>${inline(para.join(" "))}</p>`);
  }
  return html`<div class="st-readme">${out}</div>`;
}

function startersApplied(view) {
  const v = viewOf(view);
  if (v === null) return wfCard({ title: STARTERS_WORDS.applied, body: html`<div class="stts">${tile("Starters could not be read", "Reload to try again.")}</div>` });
  const rows = v.applied ?? [];
  const states = html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${STARTERS_WORDS.statesTitle}</b></summary><div class="wf-fold__b"><div class="stts">${tile(STARTERS_WORDS.statesWait, STARTERS_WORDS.states)}</div></div></details>`;
  if (rows.length === 0) return wfCard({ title: STARTERS_WORDS.applied, body: html`<p class="wf-say">${STARTERS_EMPTY_WORDS}</p>` });
  const label = (name) => (v.builtins ?? []).find((b) => b.name === name)?.label ?? name;
  const undo = (r) => html`<form class="act" data-action="starter-undo" autocomplete="off"><input type="hidden" name="names" value="${JSON.stringify([r.name])}" data-type="json">${ui.btn({ type: "submit", kind: ["sm", "ghost"], icon: "rerun", label: "Undo" })}<p class="field__err" data-form-error hidden role="alert"></p></form>`;
  const body = rows.map((r) => {
    const [tone, icon, word] = APPLIED_STATES[r.state] ?? ["idle", "info", r.state ?? "Not known"];
    return html`<tr><td>${ui.mark(r.state === "partial" ? "fix" : null, { you: operator(view) })}</td><td><span class="wt__r"><b>${label(r.name)}</b><small>${r.name}</small></span></td><td><span class="badge tone-${tone}">${ui.icon(icon)}${word}</span></td><td>${r.at ? timeHtml(Date.parse(r.at), view.now) : html`<span class="muted">not known</span>`}</td><td>${r.source === "builtin" ? "built in" : r.source ?? "not known"}</td><td>${acts(view) ? html`<span class="tk__acts">${undo(r)}</span>` : null}</td></tr>`;
  });
  return wfCard({
    title: STARTERS_WORDS.applied,
    sub: `${rows.length} starter${rows.length === 1 ? "" : "s"}`,
    body: html`<div class="wt-wrap" role="region" aria-label="${STARTERS_WORDS.applied}" tabindex="0" data-slot-above><table class="wt wt--slot"><thead><tr><th scope="col" aria-label="What waits"></th><th scope="col">Starter</th><th scope="col">State</th><th scope="col">Applied</th><th scope="col">From</th><th scope="col" aria-label="What you can do"></th></tr></thead><tbody>${body}</tbody></table></div>${states}<div class="stts stts--2">${tile(STARTERS_WORDS.undoTitle, STARTERS_WORDS.undo)}${tile(STARTERS_WORDS.partialTitle, STARTERS_WORDS.partial)}</div>`,
  });
}

function startersGallery(view) {
  const v = viewOf(view);
  const builtins = v?.builtins ?? [];
  const applied = new Set((v?.applied ?? []).map((r) => r.name));
  return wfCard({
    title: STARTERS_WORDS.gallery,
    sub: String(builtins.length),
    body: html`${operator(view) ? null : html`<p class="wf-say">${STARTERS_VIEWER_WORDS}</p>`}<ul class="wf-tpls wf-tpls--rows">${builtins.map((b) => html`<li class="wf-tpl wf-tpl--row"><span class="wf-tpl__i">${ui.icon(STARTER_ICONS[b.name] ?? "skill")}</span><div><p class="wf-tpl__t"><a href="${starterHref(b.name)}">${b.label}</a>${applied.has(b.name) ? html`<span class="chip tone-ok">${ui.icon("done")}Applied</span>` : null}</p><small>${b.summary}</small><span class="wf-tpl__c">At most ${dollars(b.cap.dayUsd)} a day, about ${dollars(b.typicalDayUsd)}</span><small>${whereWords(b.where)} · ${b.roles.join(", ")}</small></div></li>`)}</ul><p class="wf-sys__l">${STARTERS_WORDS.galleryFoot}</p>`,
  });
}

function startersOutside(view) {
  if (!acts(view)) return null;
  const id = "st-out";
  return wfCard({
    title: STARTERS_WORDS.outside,
    body: html`<p class="wf-say"><span>${STARTER_OUTSIDE_WORDS}</span></p>${applyForm({ id, name: null, parts: [], residents: [], outside: true })}${tile(STARTERS_WORDS.digestTitle, STARTERS_WORDS.digest)}`,
  });
}

/** `p-wau-proposal`: the Assistant proposes a built-in starter, as a card a person opens and confirms; asked from here. */
function startersProposal(view) {
  if (!acts(view)) return null;
  const chat = listedResidentsOf(view)?.fleetChat ?? null;
  if (chat === null) return wfCard({ title: STARTERS_WORDS.proposal, body: html`<p class="wf-say"><span>${STARTERS_WORDS.proposalNone}</span></p><p class="wf-sys__l">${ui.outLink({ href: docsHref("docs/fleet-chat.md"), label: "Set up the Assistant" })}</p>` });
  return wfCard({ title: STARTERS_WORDS.proposal, body: html`<p class="wf-say"><span>${STARTERS_WORDS.proposalSay}</span></p><div class="tk__acts">${ui.btn({ href: hrefOf("chat"), kind: ["sm", "primary"], icon: "comment", label: "Ask it", say: STARTERS_WORDS.ask })}</div><p class="wf-sys__l">${STARTERS_WORDS.proposalFoot}</p>` });
}

function partRows(b) {
  return [
    ...b.parts.map((p) => ({ key: p.key, when: p.when, flow: p.flow, role: p.role, cost: p.maxCostUsd, note: [p.optional ? "optional" : null, p.forges ? `${p.forges.join(", ")} only` : null, p.where === "folder" ? "needs a folder" : null].filter(Boolean).join(", ") })),
    ...b.residents.map((r) => ({ key: r.key, when: "a desk, all day", flow: r.skill, role: r.role, cost: r.dayHoldUsd, note: "its day hold" })),
  ];
}

/** The apply form: where, what to leave out or add, a lower cap; `data-structured="starter"` builds the action's body. */
function applyForm({ id, name, parts: parts_, residents, outside = false }) {
  const forges = [{ value: "", label: "No forge" }, { value: "github", label: "GitHub" }, { value: "gitlab", label: "GitLab" }, { value: "forgejo", label: "Forgejo" }, { value: "azure", label: "Azure DevOps" }];
  // Issue #1359: in the card's two-up fields (`wf-fields`), the source across both; a smaller button with what it does.
  const named = outside ? html`<div class="wf-fields">${ui.field({ id: `${id}-name`, label: "Its name", hint: "As its starter.json names it.", control: ui.input({ id: `${id}-name`, name: "name", code: true, required: true }) })}<div class="wf-fields__w">${ui.field({ id: `${id}-source`, label: "Source", hint: "folder:/absolute/path, or github:owner/repo@<40 character commit>, with :folder when the starter is in one.", control: ui.input({ id: `${id}-source`, name: "source", code: true, required: true }) })}</div></div>` : html`<input type="hidden" name="name" value="${name}">`;
  const where = html`<div class="wf-fields">${ui.field({ id: `${id}-forge`, label: "Forge", hint: "Where its repository is. Leave it at No forge for a folder alone.", control: ui.select({ id: `${id}-forge`, name: "forge", value: "", options: forges }) })}${ui.field({ id: `${id}-repo`, label: "Repository", hint: "owner/name on that forge.", control: ui.input({ id: `${id}-repo`, name: "repo", code: true, placeholder: "acme/web" }) })}${ui.field({ id: `${id}-folder`, label: "Folder on this computer", hint: "A git repository with a commit, for the parts that run on a schedule. A clone of the repository will do.", control: ui.input({ id: `${id}-folder`, name: "folder", code: true, placeholder: "/srv/web" }) })}${ui.field({ id: `${id}-cap`, label: "A lower day cap", hint: "Dollars; blank keeps the starter's.", control: ui.input({ id: `${id}-cap`, name: "capUsd", code: true, placeholder: "blank: the starter's" }) })}</div>`;
  const parts = parts_.length + residents.length > 0 ? html`<fieldset class="st-parts"><legend>Parts</legend>${[...parts_, ...residents].map((p) => p.optional ? html`<label class="check"><input type="checkbox" name="include:${p.key}"> Add ${p.key}</label>` : html`<label class="check"><input type="checkbox" name="leave:${p.key}"> Leave out ${p.key}</label>`)}</fieldset>` : null;
  return html`<form class="act st-form" data-action="starter-apply" data-structured="starter" autocomplete="off"><fieldset data-config-controls disabled>${named}${where}${parts}<div class="tk__acts">${ui.btn({ label: outside ? "Read it" : "Preview the starter", type: "submit", kind: ["sm", "primary"], icon: "eye" })}</div></fieldset><noscript><p>Applying a starter requires JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}

const starterOf = (view) => {
  const v = viewOf(view);
  const name = view?.query?.name ?? null;
  return (v?.builtins ?? []).find((b) => b.name === name) ?? null;
};

function starterReadme(view) {
  const b = starterOf(view);
  if (b === null) return ui.card({ title: "Starter", body: ui.empty({ status: "idle", title: "No built-in starter has that name", body: html`<a class="link" href="${hrefOf("starters")}">All starters</a>` }) });
  return ui.card({ title: b.label, sub: html`<code>${b.name}</code>`, body: readmeHtml(b.readme) });
}

function starterParts(view) {
  const b = starterOf(view);
  if (b === null) return null;
  return ui.card({
    title: "What it sets up",
    flush: true,
    body: html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Part</th><th>When</th><th>Flow</th><th>Role</th><th>At most</th><th></th></tr></thead><tbody>${partRows(b).map((r) => html`<tr><td><code>${r.key}</code></td><td>${r.when}</td><td><code>${r.flow}</code></td><td>${r.role} <span class="muted">${STARTER_ROLES_WORDS[r.role] ?? ""}</span></td><td>${dollars(r.cost)}</td><td class="muted">${r.note}</td></tr>`)}</tbody></table></div>`,
  });
}

function starterApply(view) {
  const b = starterOf(view);
  if (b === null) return null;
  if (!acts(view)) return ui.card({ title: "Apply it", body: html`<p class="collapsed">${STARTERS_VIEWER_WORDS}</p>` });
  const applied = (viewOf(view)?.applied ?? []).some((r) => r.name === b.name);
  if (applied) return ui.card({ title: "Apply it", body: html`<p>${b.label} is applied on this computer. Undo it on <a class="link" href="${hrefOf("starters")}">Starters</a> to apply it again.</p>` });
  return ui.card({ title: "Apply it", body: applyForm({ id: `st-${b.name}`, name: b.name, parts: b.parts, residents: b.residents }) });
}

function starterFiles(view) {
  const b = starterOf(view);
  if (b === null) return null;
  return ui.card({ title: "Its files", sub: `${b.files.length} written to starters/${b.name}/`, body: html`<ul class="st-files">${b.files.map((f) => html`<li><code>${f.path}</code> <span class="muted">${f.bytes} bytes</span></li>`)}</ul>` });
}

export const STARTERS_PANELS = Object.freeze([
  ["p-wau-applied", startersApplied],
  ["p-wau-gallery", startersGallery],
  ["p-wau-outside", startersOutside],
  ["p-wau-proposal", startersProposal],
]);

export const STARTER_PANELS = Object.freeze([
  ["p-starter-readme", starterReadme],
  ["p-starter-parts", starterParts],
  ["p-starter-apply", starterApply],
  ["p-starter-files", starterFiles],
]);
