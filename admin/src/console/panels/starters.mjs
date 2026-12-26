/**
 * Starters (issue #1193; since #1359 and #1324 the WorkAutomations card's starters): `/automation/starters`, the nine built-in
 * starters, the ones applied on this computer with their state, Upgrade, Roll back and Undo, and a starter from a folder or a
 * pinned repository; `/automation/starters/<name>`, one starter's page: its README, its parts, the form that previews
 * `starter-apply` and its files, and for one that is applied its upgrade and its roll back.
 *
 *   p-wau-applied        what is applied here: its state (the five, first first), when, from where, Upgrade, Roll back and Undo
 *   p-wau-gallery        each built-in starter: what it does, its day cap and typical day, where it works, its roles
 *   p-wau-outside        a starter from a folder or GitHub at a commit, with the digest of what was read and the refusals; a
 *                        newer commit of one applied (an operator's alone)
 *   p-wau-proposal       the Assistant proposes a built-in starter, or its upgrade, for a person to confirm
 *   p-wau-readme         its README: what it does, a typical day, its cap and what it needs, the rest folded
 *   p-wau-parts          its parts and desks: when each runs, its skill, its role and its cap per run
 *   p-wau-apply          the form: where the work lives, the parts, a lower day cap (an operator's, not once it is applied)
 *   p-wau-files          the files its Confirm writes, by path and size
 *   p-wau-upgrade        one applied: its upgrade, file by file and part by part, before its Confirm (#1324)
 *   p-wau-back           one applied: Roll back, one step, after an upgrade (#1324)
 *
 * An upgrade's and a roll back's form says the slot stands right under it (`data-slot-here`), inside its card, as the card draws
 * their bars; in the two-up row it would otherwise be a cell of the grid.
 *
 * Every string is text: a README is escaped line by line into the card's few block shapes, and an outside starter shows
 * nothing here until its preview, which shows every file in full and the digest of what was read.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, timeHtml } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { docsHref } from "../../words.mjs";
import { STARTER_ICONS } from "./automation.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { diffHtmlOf, textHtml } from "../confirm-view.mjs";

export const STARTERS_EMPTY_WORDS = "No starter is applied on this computer yet. Choose one below, or ask the Assistant what fits.";
export const STARTERS_VIEWER_WORDS = "A viewer reads the starters; an operator applies, upgrades, rolls back and undoes them.";
export const STARTER_OUTSIDE_WORDS = "A starter from outside this release. Its preview shows every file it would write. Only a person applies one; the Assistant proposes built-in ones only.";
/** Issue #1359, #1324: the words of the WorkAutomations card's starters pages that a test and the ledger hold. */
export const STARTERS_WORDS = Object.freeze({
  applied: "Applied here",
  gallery: "Starters",
  galleryFoot: "Each sets up one kind of work in one Confirm, with your own models. Its name opens its page.",
  outside: "From a folder or GitHub",
  proposal: "In the Assistant",
  proposalSay: "Ask it what fits, and it answers with a card that opens the starter's own preview. The Confirm is yours.",
  proposalFoot: "It proposes applying a built-in starter, and upgrading one. Never one from a folder or a repository.",
  proposalNone: "This deployment has no Assistant, so nothing proposes a starter: choose one above.",
  ask: "Which starter fits this deployment?",
  statesTitle: "The five states",
  statesFoot: "When several are true, the first from the top stands in the row and the next under it.",
  undoTitle: "Undo",
  undo: "Removes only what the starter added and is still as it added it: an entry you changed since stays and is named, and so does a folder a kept rule uses. Its preview lists each.",
  partialTitle: "After a partial write",
  partial: "Partial: a later write was refused, and an earlier one could not be taken back. Roll back or Undo finishes it.",
  digestTitle: "Its digest",
  digest: "The preview names the digest of what it read: the same digest means the same files, so a second reader can hold it to that. Add #sha256: and the digest to the source, and a read of other files is refused.",
  commitTitle: "A newer commit",
  commitNone: "Once a starter from a repository is applied, a newer commit of it is typed here: never a branch or a tag, and nothing here looks for one.",
  upgradeSay: "What is still as it was written is replaced. What you changed is kept and named, with the new version beside it.",
  upgradeViewerSay: "What is still as it was written is replaced; what was changed here is kept. An operator upgrades it, and reads each change first.",
  upgradeSub: "preview, nothing is written yet",
  backSay: "Offered after an upgrade, beside Undo. It restores what the last upgrade replaced, through the same preview.",
  oneStepTitle: "One step only",
  oneStep: "A second upgrade replaces what is kept. After a roll back there is nothing older to go back to.",
  neverTitle: "Never upgraded",
  never: "Roll back is not offered: nothing is kept yet.",
  unknownSay: "Not known: it was applied before pi-dispatch kept what it wrote. Its upgrade records it first.",
  recordSay: "Its ledger is from before version 2, which kept no list of its files. They are this release's, so its record writes that list and changes nothing else.",
  outsideUpgradeSay: "A starter from outside this release: its upgrade is a newer commit you type, read once at the preview.",
});
/** The five states of an applied starter (`APPLIED_STARTER_STATES`), as the badge says each: tone, glyph, word; and the card's table. */
export const APPLIED_STATE_WORDS = Object.freeze({
  differs: ["attention", "attention", "Differs on"],
  newer: ["running", "layers", "A newer copy"],
  edited: ["idle", "edit", "Edited here"],
  current: ["ok", "done", "Up to date"],
  unknown: ["idle", "info", "Not known"],
});
export const APPLIED_STATE_TABLE = Object.freeze([
  ["differs", "a machine's doctor read other files in its copy of the starter's folder", "copy the folder from this computer to that machine, then run doctor there to check again"],
  ["newer", "this release's copy differs from the one applied", "Upgrade, after its preview"],
  ["edited", "a file or an entry is not what was written", "nothing: an upgrade keeps your edit and names it"],
  ["current", "its files and its entries are this release's, or its commit's", "nothing"],
  ["unknown", "it was applied before pi-dispatch kept what it wrote", "Upgrade records it first"],
]);
/** A ledger's own states while it is written or after a refused write, beside the five. */
const LEDGER_STATES = Object.freeze({ partial: ["attention", "attention", "Partial"], applying: ["running", "running", "Applying"], upgrading: ["attention", "attention", "Partial"] });

const wfCard = ({ title, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const tile = (title, text, mark = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b><p>${text}</p></div></article>`;
const say = (text) => html`<p class="wf-say"><span>${text}</span></p>`;
const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const fold = (title, body, { open = false, sub = null } = {}) => html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub === null ? null : html`<span>${sub}</span>`}</summary><div class="wf-fold__b">${body}</div></details>`;
const badge = (state, extra = "") => {
  const [tone, glyph, word] = APPLIED_STATE_WORDS[state] ?? ["idle", "info", state];
  return html`<span class="badge tone-${tone}">${ui.icon(glyph)}${word}${extra}</span>`;
};
/** Where a starter works, in words: "On a repository or a folder, or both". */
const whereWords = (where) => `On ${where.map((w) => (w === "repo" ? "a repository" : "a folder")).join(" or ")}${where.length > 1 ? ", or both" : ""}`;
const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;

export const STARTER_ROLES_WORDS = Object.freeze({ strong: "writes code and final text", cheap: "reads, sorts and drafts", explorer: "sizes and searches; uses cheap unless mapped" });

const viewOf = (view) => view?.data?.starters ?? null;
const starterHref = (name) => hrefOf("starter", { name });
const operator = (view) => view?.role === "operator";
// Its forms (Apply, Upgrade, Roll back, Undo, an outside starter) only for an operator on a console that takes changes (#1226's read).
const acts = (view) => canAct(view);
const dollars = (s) => `$${Number(s).toFixed(Number(s) % 1 === 0 ? 0 : 2)}`;
const money = (s) => `$${Number(s).toFixed(2)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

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
      out.push(html`<div class="wt-wrap"><table class="wt"><thead><tr>${(head ?? []).map((c) => html`<th scope="col">${inline(c)}</th>`)}</tr></thead><tbody>${body.map((r) => html`<tr>${r.map((c) => html`<td>${inline(c)}</td>`)}</tr>`)}</tbody></table></div>`);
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

// ---- /automation/starters --------------------------------------------------------------------------------------------

/** One applied starter's state cell: the first state, the machines it differs on, and the next one under it. */
function stateCell(r) {
  const ledger = LEDGER_STATES[r.state];
  if (ledger) return html`<span class="wt__r"><span class="badge tone-${ledger[0]}">${ui.icon(ledger[1])}${ledger[2]}</span><small>${r.state === "applying" ? "its writes are under way" : "Roll back or Undo finishes it"}</small></span>`;
  const states = r.copy?.states ?? [];
  if (states.length === 0) return html`<span class="badge tone-idle">${ui.icon("info")}Not known</span>`;
  const first = states[0];
  const on = first === "differs" ? ` ${listed(r.copy.differsOn)}` : "";
  const next = states[1];
  const under = next === undefined ? null : next === "differs" ? `also differs on ${listed(r.copy.differsOn)}` : `also ${APPLIED_STATE_WORDS[next][2].toLowerCase()}`;
  return html`<span class="wt__r">${badge(first, on)}${under === null ? null : html`<small>${under}</small>`}</span>`;
}

/** "2 Dec, in 5.6.0": when, and the copy it came from. */
function appliedCell(r, view) {
  const at = r.at ? timeHtml(Date.parse(r.at), view.now) : html`<span class="muted">not known</span>`;
  const from = r.release ? `in ${r.release}` : r.commit ? `at ${r.commit.slice(0, 7)}` : null;
  return from === null ? at : html`${at}<small class="muted"> ${from}</small>`;
}

/** An agent token's copy (`agentStarters`): how many are applied, and how many are in each state, never which. */
function agentCounts(v) {
  const c = v.counts ?? {};
  const words = Object.entries(APPLIED_STATE_WORDS).filter(([state]) => c[state] > 0).map(([state, [, , word]]) => `${c[state]} ${word.toLowerCase()}${state === "differs" ? " a machine" : ""}`);
  return wfCard({ title: STARTERS_WORDS.applied, sub: plural(c.applied ?? 0, "starter"), body: say(`An agent token reads counts only: ${plural(c.applied ?? 0, "starter")} applied here of ${c.builtins ?? 0} built in${words.length > 0 ? `; ${listed(words)}` : ""}${c.partial > 0 ? `; ${c.partial} partial` : ""}.`) });
}

function startersApplied(view) {
  const v = viewOf(view);
  if (v?.agent === true) return agentCounts(v);
  if (v === null) return wfCard({ title: STARTERS_WORDS.applied, body: html`<div class="stts">${tile("Starters could not be read", "Reload to try again.")}</div>` });
  const rows = v.applied ?? [];
  if (rows.length === 0) return wfCard({ title: STARTERS_WORDS.applied, body: html`<p class="wf-say">${STARTERS_EMPTY_WORDS}</p>` });
  const label = (name) => (v.builtins ?? []).find((b) => b.name === name)?.label ?? name;
  const undo = (r) => html`<form class="act" data-action="starter-undo" autocomplete="off"><input type="hidden" name="names" value="${JSON.stringify([r.name])}" data-type="json">${ui.btn({ type: "submit", kind: ["sm", "ghost"], icon: "rerun", label: "Undo" })}<p class="field__err" data-form-error hidden role="alert"></p></form>`;
  const offers = (r) => {
    const s = r.copy?.states ?? [];
    // A built-in starter's ledger from before version 2 with nothing newer is offered its record (issue #1324).
    const record = r.source === "builtin" && !s.includes("newer") && Number.isSafeInteger(r.version) && r.version < 2;
    return [
      ...(s.includes("newer") || s.includes("unknown") || record || (r.source !== "builtin" && r.source !== null) ? [ui.btn({ href: `${starterHref(r.name)}#p-wau-upgrade`, kind: ["sm"], label: record ? "Record" : "Upgrade" })] : []),
      ...(r.previous ? [ui.btn({ href: `${starterHref(r.name)}#p-wau-back`, kind: ["sm", "ghost"], label: "Roll back" })] : []),
    ];
  };
  const body = rows.map((r) => html`<tr><td>${ui.mark(r.state === "partial" || r.state === "upgrading" || (r.copy?.states ?? [])[0] === "differs" ? "fix" : null, { you: operator(view) })}</td><td><span class="wt__r"><b><a class="link" href="${starterHref(r.name)}">${label(r.name)}</a></b><small>${r.name}</small></span></td><td>${stateCell(r)}</td><td>${appliedCell(r, view)}</td><td>${r.source === "builtin" ? "built in" : r.source ?? "not known"}</td><td>${acts(view) ? html`<span class="tk__acts">${offers(r)}${undo(r)}</span>` : null}</td></tr>`);
  const table = html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">State</th><th scope="col">When it says so</th><th scope="col">What you can do</th></tr></thead><tbody>${APPLIED_STATE_TABLE.map(([state, when, what]) => html`<tr><td>${badge(state, state === "differs" ? " a machine" : "")}</td><td>${when}</td><td>${what}</td></tr>`)}</tbody></table></div>`;
  return wfCard({
    title: STARTERS_WORDS.applied,
    sub: plural(rows.length, "starter"),
    body: html`<div class="wt-wrap" role="region" aria-label="${STARTERS_WORDS.applied}" tabindex="0" data-slot-above><table class="wt wt--slot"><thead><tr><th scope="col" aria-label="What waits"></th><th scope="col">Starter</th><th scope="col">State</th><th scope="col">Applied</th><th scope="col">From</th><th scope="col" aria-label="What you can do"></th></tr></thead><tbody>${body}</tbody></table></div>${fold(STARTERS_WORDS.statesTitle, html`${table}${note(STARTERS_WORDS.statesFoot)}`)}<div class="stts stts--2">${tile(STARTERS_WORDS.undoTitle, STARTERS_WORDS.undo)}${tile(STARTERS_WORDS.partialTitle, STARTERS_WORDS.partial)}</div>`,
  });
}

function startersGallery(view) {
  const v = viewOf(view);
  if (v?.agent === true) return null;
  const builtins = v?.builtins ?? [];
  const applied = new Set((v?.applied ?? []).map((r) => r.name));
  return wfCard({
    title: STARTERS_WORDS.gallery,
    sub: String(builtins.length),
    body: html`${operator(view) ? null : html`<p class="wf-say">${STARTERS_VIEWER_WORDS}</p>`}<ul class="wf-tpls wf-tpls--rows">${builtins.map((b) => html`<li class="wf-tpl wf-tpl--row"><span class="wf-tpl__i">${ui.icon(STARTER_ICONS[b.name] ?? "skill")}</span><div><p class="wf-tpl__t"><a href="${starterHref(b.name)}">${b.label}</a>${applied.has(b.name) ? html`<span class="chip tone-ok">${ui.icon("done")}Applied</span>` : null}</p><small>${b.summary}</small><span class="wf-tpl__c">At most ${dollars(b.cap.dayUsd)} a day, about ${dollars(b.typicalDayUsd)}</span><small>${whereWords(b.where)} · ${b.roles.join(", ")}</small></div></li>`)}</ul>${note(STARTERS_WORDS.galleryFoot)}`,
  });
}

/** The commit field of one applied outside starter: typed by a person, read once at the preview. */
function newCommitForm(r, id) {
  const field = r.source === "folder"
    ? ui.field({ id, label: `Read ${r.name} again from`, hint: "folder:/absolute/path, as it was applied or another", control: ui.input({ id, name: "source", code: true, required: true }) })
    : ui.field({ id, label: `New commit of ${r.name}`, hint: "github:owner/repo@ and all 40 characters, the same repository; never a branch or a tag", control: ui.input({ id, name: "source", code: true, required: true, placeholder: "40 characters, never a branch or a tag" }) });
  return html`<form class="act wf-cardform" data-action="starter-upgrade" data-structured="starter-upgrade" autocomplete="off" data-slot-here><fieldset data-config-controls disabled><input type="hidden" name="name" value="${r.name}"><div class="wf-fields"><div class="wf-fields__w">${field}</div></div><label class="wf-check"><input type="checkbox" name="replaceAll"> Replace my edits <span class="muted">every file you edited, else each is kept and named</span></label><label class="wf-check"><input type="checkbox" name="includeAll"> Add the parts it offers <span class="muted">else each is named, and left out</span></label><div class="tk__acts">${ui.btn({ label: "Preview the upgrade", type: "submit", kind: ["sm"], icon: "eye" })}</div></fieldset><noscript><p>Upgrading a starter requires JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}

function startersOutside(view) {
  if (!acts(view)) return null;
  const id = "st-out";
  const outside = (viewOf(view)?.applied ?? []).filter((r) => r.source === "github" || r.source === "folder");
  const refused = html`<div class="stts">${tile("The digest differs", "Refused when the files read are not the digest the source names after #sha256:. Nothing is written.", "fix")}${tile("A branch or a tag", "Refused: name all 40 characters of a commit, so what you read is what runs.", "fix")}${tile("Not a starter", "Refused when it names a field a starter may not set. A starter carries instructions, roles and caps, never authority.", "fix")}</div>`;
  const commits = outside.length === 0 ? note(STARTERS_WORDS.commitNone) : outside.map((r, i) => html`<h4 class="wf-h4">${r.name}, applied here: a newer ${r.source === "folder" ? "read of its folder" : "commit"}</h4>${newCommitForm(r, `st-up-${i}`)}`);
  return wfCard({
    title: STARTERS_WORDS.outside,
    body: html`${say(STARTER_OUTSIDE_WORDS)}${applyForm({ id, name: null, parts: [], residents: [], outside: true })}${tile(STARTERS_WORDS.digestTitle, STARTERS_WORDS.digest)}${refused}${commits}`,
  });
}

/** `p-wau-proposal`: the Assistant proposes a built-in starter, or its upgrade, as a card a person opens and confirms. */
function startersProposal(view) {
  if (!acts(view)) return null;
  const chat = listedResidentsOf(view)?.fleetChat ?? null;
  if (chat === null) return wfCard({ title: STARTERS_WORDS.proposal, body: html`<p class="wf-say"><span>${STARTERS_WORDS.proposalNone}</span></p><p class="wf-sys__l">${ui.outLink({ href: docsHref("docs/fleet-chat.md"), label: "Set up the Assistant" })}</p>` });
  return wfCard({ title: STARTERS_WORDS.proposal, body: html`<p class="wf-say"><span>${STARTERS_WORDS.proposalSay}</span></p><div class="tk__acts">${ui.btn({ href: hrefOf("chat"), kind: ["sm", "primary"], icon: "comment", label: "Ask it", say: STARTERS_WORDS.ask })}</div><p class="wf-sys__l">${STARTERS_WORDS.proposalFoot}</p>` });
}

// ---- /automation/starters/<name> ---------------------------------------------------------------------------------------

function partRows(b) {
  return [
    ...b.parts.map((p) => ({ key: p.key, when: p.when, flow: p.flow, role: p.role, cost: p.maxCostUsd, note: [p.optional ? "optional" : null, p.forges ? `${p.forges.join(", ")} only` : null, p.where === "folder" ? "needs a folder" : null].filter(Boolean).join(", ") })),
    ...b.residents.map((r) => ({ key: r.key, when: "all day", flow: r.skill, role: r.role, cost: r.dayHoldUsd, note: "a page it keeps, for the day" })),
    ...(b.health ? [{ key: "health", when: `every ${b.health.intervalMinutes} minutes`, flow: null, role: null, cost: null, note: `measures ${listed(b.health.targets)}, without a model; ${b.health.forges.join(", ")} only` }] : []),
  ];
}

/**
 * The apply form: where, the parts, a lower day cap; `data-structured="starter"` builds the action's body. Each part is a box,
 * ticked where it is applied: a required one unticked is left out, an optional one ticked is added (the card's Parts).
 */
function applyForm({ id, name, parts: parts_, residents, outside = false, cap = null }) {
  const forges = [{ value: "", label: "No forge" }, { value: "github", label: "GitHub" }, { value: "gitlab", label: "GitLab" }, { value: "forgejo", label: "Forgejo" }, { value: "azure", label: "Azure DevOps" }];
  const named = outside ? html`<div class="wf-fields">${ui.field({ id: `${id}-name`, label: "Its name", hint: "as its starter.json names it", control: ui.input({ id: `${id}-name`, name: "name", code: true, required: true }) })}<div class="wf-fields__w">${ui.field({ id: `${id}-source`, label: "Source", hint: "folder:/absolute/path, or github:owner/repo@ and the whole commit; add :folder, and #sha256: with the digest to hold it to", control: ui.input({ id: `${id}-source`, name: "source", code: true, required: true }) })}</div></div>` : html`<input type="hidden" name="name" value="${name}">`;
  const where = html`<div class="wf-fields">${ui.field({ id: `${id}-forge`, label: "Forge", hint: "leave it at No forge for a folder alone", control: ui.select({ id: `${id}-forge`, name: "forge", value: "", options: forges }) })}${ui.field({ id: `${id}-repo`, label: "Repository", hint: "owner/name on that forge", control: ui.input({ id: `${id}-repo`, name: "repo", code: true, placeholder: "acme/site" }) })}${ui.field({ id: `${id}-folder`, label: "Folder on this computer", hint: "a git repository with a commit", control: ui.input({ id: `${id}-folder`, name: "folder", code: true, placeholder: "/srv/site" }) })}${ui.field({ id: `${id}-cap`, label: "Day cap", hint: "in dollars; you may lower it, never raise it", control: ui.input({ id: `${id}-cap`, name: "capUsd", type: "number", ...(cap === null ? { placeholder: "the starter's" } : { value: String(Number(cap)) }) }) })}</div>`;
  const all = [...parts_, ...residents];
  const parts = all.length > 0 ? html`<fieldset class="wf-fields__set"><legend class="wf-h4">Parts</legend><input type="hidden" name="parts" value="${JSON.stringify({ required: all.filter((p) => !p.optional).map((p) => p.key), optional: all.filter((p) => p.optional).map((p) => p.key) })}" data-type="json">${all.map((p) => html`<label class="wf-check"><input type="checkbox" name="part:${p.key}"${p.optional ? null : html` checked`}> ${p.key}${p.optional ? html` <span class="muted">optional${p.where === "repo" ? ", needs a repository" : p.where === "folder" ? ", needs a folder" : ""}</span>` : p.skill ? html` <span class="muted">its page</span>` : null}</label>`)}</fieldset>` : null;
  // An outside starter's preview opens under its own form, inside its card, where the card draws what was read.
  return html`<form class="act wf-cardform" data-action="starter-apply" data-structured="starter" autocomplete="off"${outside ? html` data-slot-here` : null}><fieldset data-config-controls disabled>${named}${where}${parts}<div class="tk__acts">${ui.btn({ label: outside ? "Read it" : "Preview", type: "submit", kind: ["sm", "primary"], icon: "eye" })}</div></fieldset><noscript><p>Applying a starter requires JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}

/**
 * The starter this page is of: for one applied here, its own copy (what runs, whatever this release ships, and the one way an
 * outside starter's page has a README and parts at all); else this release's built-in one.
 */
const starterOf = (view) => {
  const v = viewOf(view);
  const name = view?.query?.name ?? null;
  return (v?.appliedView?.name === name ? v.appliedView.card ?? null : null) ?? (v?.builtins ?? []).find((b) => b.name === name) ?? null;
};
/** A part's when, its backticked words as code: "an item gets `pi:fix`". */
const whenHtml = (text) => String(text ?? "").split(/`([^`]*)`/).map((part, i) => (i % 2 === 1 ? html`<code>${part}</code>` : part));
const appliedOf = (view) => {
  const v = viewOf(view);
  const name = view?.query?.name ?? null;
  return (v?.applied ?? []).find((r) => r.name === name) ?? null;
};

function starterReadme(view) {
  if (viewOf(view)?.agent === true) return agentCounts(viewOf(view));
  const b = starterOf(view);
  if (b === null) return wfCard({ title: "Starter", body: ui.empty({ status: "idle", title: "No starter has that name here", body: html`<a class="link" href="${hrefOf("starters")}">All starters</a>` }) });
  const readmeBytes = new TextEncoder().encode(b.readme ?? "").length;
  return wfCard({
    title: b.label,
    sub: b.name,
    body: html`${say(b.summary)}${(b.does ?? []).length > 0 ? html`<ul class="wf-list">${b.does.map((d) => html`<li>${d}</li>`)}</ul>` : null}${props([["A typical day", `about ${dollars(b.typicalDayUsd)}`], ["At most", `${dollars(b.cap.dayUsd)} a day, for the project it adds`], ["Needs", (b.needs ?? []).length > 0 ? b.needs.join("; ") : whereWords(b.where).replace(/^On /, "")]])}${b.readme ? fold("The rest of its README", readmeHtml(b.readme), { sub: kb(readmeBytes) }) : null}`,
  });
}

function starterParts(view) {
  const b = starterOf(view);
  if (b === null) return null;
  const rows = partRows(b);
  const automations = b.parts.length;
  return wfCard({
    title: "What it sets up",
    sub: `${plural(automations, "automation")}${b.residents.length > 0 ? `, and ${b.residents.length === 1 ? "a page it keeps" : `${b.residents.length} pages it keeps`}` : ""}`,
    body: html`<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Part</th><th scope="col">When</th><th scope="col">Skill</th><th scope="col">Role</th><th scope="col" class="num">At most</th><th scope="col" aria-label="Note"></th></tr></thead><tbody>${rows.map((r) => html`<tr><td><b>${r.key}</b></td><td>${whenHtml(r.when)}</td><td>${r.flow === null ? "none" : html`<code>${r.flow}</code>`}</td><td>${r.role ?? "none"}</td><td class="num">${r.cost === null ? "$0" : money(r.cost)}</td><td><span class="muted">${r.note}</span></td></tr>`)}</tbody></table></div>${note(`strong ${STARTER_ROLES_WORDS.strong}; cheap ${STARTER_ROLES_WORDS.cheap}; explorer ${STARTER_ROLES_WORDS.explorer}.`)}`,
  });
}

function starterApply(view) {
  const b = starterOf(view);
  if (b === null || appliedOf(view) !== null) return null;
  if (!acts(view)) return wfCard({ title: "Apply it", body: say(STARTERS_VIEWER_WORDS) });
  return wfCard({ title: "Apply it", body: applyForm({ id: `st-${b.name}`, name: b.name, parts: [...b.parts, ...(b.health ? [{ key: "health", optional: false, when: `every ${b.health.intervalMinutes} minutes` }] : [])], residents: b.residents.map((r) => ({ ...r, optional: false })), cap: b.cap.dayUsd }) });
}

function starterFiles(view) {
  const b = starterOf(view);
  if (b === null) return null;
  return wfCard({ title: "Its files", sub: `${b.files.length}, written to starters/${b.name}/`, body: html`<ul class="wf-autos__more">${b.files.map((f) => html`<li><code>${f.path}</code><span class="muted">${kb(f.bytes)}</span></li>`)}</ul>` });
}

// ---- its upgrade and its roll back (#1324) ---------------------------------------------------------------------------

const FILE_WORDS = Object.freeze({ replace: "replaced", add: "new", remove: "removed", keep: "kept" });
const KEPT_FILE = Object.freeze({ edited: "kept: you edited it", "not-known": "kept: it differs, and whether you edited it is not known", yours: "kept: yours, not one of its files", used: "kept: an entry you changed runs it" });
// A viewer's words: what happens, never whose edit it is, and nothing to tick (issue #1324).
const KEPT_FILE_VIEWER = Object.freeze({ edited: "kept: edited here", "not-known": "kept: it differs, and whether it was edited here is not known", yours: "kept: not one of its files", used: "kept: a rule changed here runs it" });

/** One file row of a plan: a fold, open where the person has something to decide or read first. A viewer's has no text. */
function fileFold(f, { to, tick, viewer }) {
  if (viewer) {
    const why = f.act === "keep" ? KEPT_FILE_VIEWER[f.why] ?? "kept" : FILE_WORDS[f.act];
    return fold(f.path, html`<p>${why}. An operator reads what changes in it.</p>`, { sub: why });
  }
  const mine = f.act === "keep" && f.after !== null && (f.why === "edited" || f.why === "not-known");
  const body = f.act === "replace"
    ? diffHtmlOf(f.before, f.after, { file: f.mine ? "Your edit, replaced by what it has" : "What changes" })
    : f.act === "add" ? html`<p>The whole file, as it is written.</p>${textHtml(f.after)}`
      : f.act === "remove" ? html`<p>The whole file, as it is now.</p>${textHtml(f.before)}`
        : mine ? html`${diffHtmlOf(f.before, f.after, { file: `Yours, and what ${to} has` })}${tick ? html`<label class="wf-check"><input type="checkbox" name="replace:${f.path}"> Replace my edit with ${to}'s</label>` : null}` : html`<p>${KEPT_FILE[f.why] ?? "kept"}.</p>`;
  // Open where there is something to read or decide first (the card's): a flow that changes, and an edit of yours. starter.json and
  // the README stay closed; their parts are the table below.
  const flow = /^(skills|desk)\//.test(f.path);
  return fold(f.path, body, { open: (f.act === "replace" && flow) || mine, sub: f.act === "keep" ? KEPT_FILE[f.why] ?? "kept" : f.mine ? "replaced: your edit" : FILE_WORDS[f.act] });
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
    case "offer": return `offered: optional in ${to}${p.part?.maxCostUsd ? `, up to ${money(p.part.maxCostUsd)} a run` : ""}. Tick it to add it`;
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
function planHtml(plan, { to, tick, viewer = false }) {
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
  return html`${filesHead}${files.map((f) => fileFold(f, { to, tick, viewer }))}${parts.length > 0 ? html`<h4 class="wf-h4">Its parts, ${parts.length}</h4><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">Part</th><th scope="col">What happens</th><th scope="col" aria-label="Choose"></th></tr></thead><tbody>${parts.map((p) => html`<tr><td>${partCell(p)}</td><td>${partSentence(p, to, viewer)}</td><td>${p.act === "offer" && tick ? html`<label class="wf-check"><input type="checkbox" name="include:${p.key}"> Add it</label>` : null}</td></tr>`)}</tbody></table></div>` : null}${kept.map((p) => diffHtmlOf(pretty(p.before), pretty(p.after), { file: `${p.key}${p.index !== null ? `, rule ${p.index + 1}` : ""}: yours, and what ${to} has` }))}${limit}`;
}

function starterUpgrade(view) {
  const v = viewOf(view);
  const r = appliedOf(view);
  const a = v?.appliedView ?? null;
  if (r === null || a === null) return null;
  const label = starterOf(view)?.label ?? r.name;
  const may = acts(view);
  const form = (inner, button) => (may ? html`<form class="act wf-cardform" data-action="starter-upgrade" data-structured="starter-upgrade" autocomplete="off" data-slot-here><fieldset data-config-controls disabled><input type="hidden" name="name" value="${r.name}">${inner}<div class="tk__acts">${ui.btn({ label: button, type: "submit", kind: ["sm", "primary"], icon: "eye" })}</div></fieldset><noscript><p>Upgrading a starter requires JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>` : inner);
  if (r.source === "github" || r.source === "folder") {
    return wfCard({ title: `Upgrade ${label}`, sub: r.commit ? `at ${r.commit.slice(0, 7)}` : "from a folder", body: html`${say(STARTERS_WORDS.outsideUpgradeSay)}${(a.states ?? []).includes("unknown") ? say(STARTERS_WORDS.unknownSay) : null}${props([["Its digest", html`<code>${r.filesDigest ?? "not known"}</code>`], ["Applied from", r.source === "github" ? `a GitHub repository, at ${r.commit ? r.commit.slice(0, 7) : "a commit"}` : "a folder on this computer"]])}${may ? newCommitForm(r, "st-up-own") : say(STARTERS_VIEWER_WORDS)}` });
  }
  const up = a.upgrade;
  if (up === null || up === undefined) {
    const states = a.states ?? [];
    return wfCard({ title: `Upgrade ${label}`, body: html`${say(`Up to date with ${a.ledger?.release ?? "this release"}: its files and its entries are this release's${states.includes("edited") ? `, but for what ${operator(view) ? "you changed" : "was changed"} here` : ""}.`)}${states.includes("edited") ? note(`Edited here: ${listed(a.edited ?? [])}. An upgrade keeps each and names it.`) : null}` });
  }
  if (up.refusal) return wfCard({ title: `Upgrade ${label}`, body: html`<div class="stts">${tile("Not now", up.refusal, "fix")}</div>` });
  if (up.unchanged) return wfCard({ title: `Upgrade ${label}`, body: say(up.unchanged) });
  const unknown = (a.states ?? []).includes("unknown");
  const viewer = up.viewer === true || !operator(view);
  const title = up.recordOnly ? `Record what ${label} wrote` : `Upgrade ${label}, ${up.from ?? a.from} to ${up.to}`;
  return wfCard({
    title,
    sub: STARTERS_WORDS.upgradeSub,
    body: form(html`${say(viewer ? STARTERS_WORDS.upgradeViewerSay : up.recordOnly ? STARTERS_WORDS.recordSay : unknown ? STARTERS_WORDS.unknownSay : STARTERS_WORDS.upgradeSay)}${planHtml(up, { to: up.to, tick: may && !viewer, viewer })}`, up.recordOnly ? "Preview the record" : "Preview the upgrade"),
  });
}

function starterBack(view) {
  const v = viewOf(view);
  const r = appliedOf(view);
  const a = v?.appliedView ?? null;
  if (r === null || a === null) return null;
  const label = starterOf(view)?.label ?? r.name;
  const back = a.rollback;
  const tiles = html`<div class="stts stts--2">${tile(STARTERS_WORDS.oneStepTitle, STARTERS_WORDS.oneStep)}${tile(STARTERS_WORDS.neverTitle, STARTERS_WORDS.never)}</div>`;
  if (back === null || back === undefined) return wfCard({ title: "Roll back, one step", body: html`${say(STARTERS_WORDS.backSay)}${tiles}` });
  if (back.refusal || back.unchanged) return wfCard({ title: "Roll back, one step", body: html`${say(back.refusal ?? back.unchanged)}${tiles}` });
  const lines = (back.summary ?? []).slice(1).filter((l) => !/^Audited as /.test(l));
  const button = acts(view) ? html`<form class="act" data-action="starter-rollback" autocomplete="off" data-slot-here><input type="hidden" name="name" value="${r.name}"><div class="tk__acts">${ui.btn({ label: `Roll back ${label}`, type: "submit", kind: ["sm"], icon: "rerun" })}</div><p class="field__err" data-form-error hidden role="alert"></p></form>` : null;
  return wfCard({ title: "Roll back, one step", sub: `to ${back.to}`, body: html`${say(STARTERS_WORDS.backSay)}<ul class="wf-list">${lines.map((l) => html`<li>${l}</li>`)}</ul>${button}${tiles}` });
}

export const STARTERS_PANELS = Object.freeze([
  ["p-wau-applied", startersApplied],
  ["p-wau-gallery", startersGallery],
  ["p-wau-outside", startersOutside],
  ["p-wau-proposal", startersProposal],
]);

export const STARTER_PANELS = Object.freeze([
  ["p-wau-upgrade", starterUpgrade],
  ["p-wau-back", starterBack],
  ["p-wau-readme", starterReadme],
  ["p-wau-parts", starterParts],
  ["p-wau-apply", starterApply],
  ["p-wau-files", starterFiles],
]);

/**
 * The starter page's layout: the card's two columns, README and parts beside the form and its files; for one that is applied,
 * its upgrade beside its roll back above them (the card's `wf-two wf-two--wide`).
 */
// The apply's preview is as wide as the page, under both columns, as the card draws it (`slotAfter`).
export const STARTER_LAYOUT = Object.freeze([{ cls: "wf-cols", slotAfter: true, items: [{ cls: "wf-stack", items: ["p-wau-readme", "p-wau-parts"] }, { cls: "wf-stack", items: ["p-wau-apply", "p-wau-files"] }] }, { cls: "wf-stack", items: ["p-wau-upgrade", "p-wau-back"] }]);
export const STARTER_APPLIED_LAYOUT = Object.freeze([{ cls: "wf-two wf-two--wide", items: ["p-wau-upgrade", { cls: "wf-stack", items: ["p-wau-back"] }] }, { cls: "wf-cols", slotAfter: true, items: [{ cls: "wf-stack", items: ["p-wau-readme", "p-wau-parts"] }, { cls: "wf-stack", items: ["p-wau-files", "p-wau-apply"] }] }]);
export const starterLayoutOf = (view) => (appliedOf(view) !== null && viewOf(view)?.appliedView ? STARTER_APPLIED_LAYOUT : STARTER_LAYOUT);
