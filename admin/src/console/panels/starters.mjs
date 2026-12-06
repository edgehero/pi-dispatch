/**
 * Starters (issue #1193, the StarterGallery and StarterApply cards): `/automation/starters`, the nine built-in starters, the ones
 * applied on this computer with their Undo, and a starter from a folder or a pinned repository; `/automation/starters/<name>`,
 * one starter's README, its parts, its files and the form that previews `starter-apply`.
 *
 *   p-starters-applied   what is applied here: state, when, from where, and Undo (an operator's);
 *   p-starters-gallery   each built-in starter: what it does, its day cap and typical day, its roles, a link to its page;
 *   p-starters-outside   a starter from a folder or GitHub at a commit (an operator's alone);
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

export const STARTERS_EMPTY_WORDS = "No starter is applied on this computer yet. Choose one below, or ask the fleet chat what fits.";
export const STARTERS_VIEWER_WORDS = "A viewer reads the starters; an operator applies and undoes them.";
export const STARTER_OUTSIDE_WORDS = "A starter from outside this release: a folder on this computer, or a GitHub repository at one full commit. Its preview shows every file it would write; read them before you confirm.";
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
  if (v === null) return ui.card({ title: "Applied here", body: ui.empty({ status: "idle", title: "Starters could not be read", body: "Reload to try again." }) });
  const rows = v.applied ?? [];
  if (rows.length === 0) return ui.card({ title: "Applied here", body: html`<p class="collapsed">${STARTERS_EMPTY_WORDS}</p>` });
  const label = (name) => (v.builtins ?? []).find((b) => b.name === name)?.label ?? name;
  return ui.card({
    title: "Applied here",
    sub: `${rows.length} starter${rows.length === 1 ? "" : "s"}`,
    flush: true,
    body: html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Starter</th><th>State</th><th>Applied</th><th>From</th>${acts(view) ? html`<th></th>` : null}</tr></thead><tbody>${rows.map((r) => html`<tr><td>${label(r.name)} <code>${r.name}</code></td><td>${ui.chip(r.state, { status: r.state === "applied" ? "ok" : "attention" })}</td><td>${r.at ? timeHtml(Date.parse(r.at)) : html`<span class="muted">unknown</span>`}</td><td>${r.source === "builtin" ? "this release" : r.source ?? "unknown"}</td>${acts(view) ? html`<td><form class="act" data-action="starter-undo" autocomplete="off"><input type="hidden" name="names" value="${JSON.stringify([r.name])}" data-type="json">${ui.btn({ type: "submit", kind: ["sm", "ghost"], label: "Undo" })}<p class="field__err" data-form-error hidden role="alert"></p></form></td>` : null}</tr>`)}</tbody></table></div>`,
  });
}

function startersGallery(view) {
  const v = viewOf(view);
  const builtins = v?.builtins ?? [];
  const applied = new Set((v?.applied ?? []).map((r) => r.name));
  return ui.card({
    title: "Starters",
    sub: "each sets up one kind of work in one Confirm",
    body: html`${operator(view) ? null : html`<p class="collapsed">${STARTERS_VIEWER_WORDS}</p>`}<div class="st-grid">${builtins.map((b) => html`<article class="st-card"><h3><a class="link" href="${starterHref(b.name)}">${b.label}</a>${applied.has(b.name) ? html` ${ui.chip("applied", { status: "ok" })}` : null}</h3><p>${b.summary}</p><p class="st-money">Day cap ${dollars(b.cap.dayUsd)}, a typical day about ${dollars(b.typicalDayUsd)}</p><p class="muted">Roles ${b.roles.join(", ")}. On ${b.where.map((w) => (w === "repo" ? "a repository" : "a folder")).join(" or ")}.</p></article>`)}</div>`,
  });
}

function startersOutside(view) {
  if (!acts(view)) return null;
  const id = "st-out";
  return ui.card({
    title: "From a folder or GitHub",
    body: html`<p>${STARTER_OUTSIDE_WORDS}</p>${applyForm({ id, name: null, parts: [], residents: [], outside: true })}`,
  });
}

function partRows(b) {
  return [
    ...b.parts.map((p) => ({ key: p.key, when: p.when, flow: p.flow, role: p.role, cost: p.maxCostUsd, note: [p.optional ? "optional" : null, p.forges ? `${p.forges.join(", ")} only` : null, p.where === "folder" ? "needs a folder" : null].filter(Boolean).join(", ") })),
    ...b.residents.map((r) => ({ key: r.key, when: "a desk, all day", flow: r.skill, role: r.role, cost: r.dayHoldUsd, note: "its day hold" })),
  ];
}

/** The apply form: where, what to leave out or add, a lower cap; `data-structured="starter"` builds the action's body. */
function applyForm({ id, name, parts, residents, outside = false }) {
  const forges = [{ value: "", label: "No forge" }, { value: "github", label: "GitHub" }, { value: "gitlab", label: "GitLab" }, { value: "forgejo", label: "Forgejo" }, { value: "azure", label: "Azure DevOps" }];
  return html`<form class="act st-form" data-action="starter-apply" data-structured="starter" autocomplete="off"><fieldset data-config-controls disabled>${outside ? html`${ui.field({ id: `${id}-name`, label: "Its name", hint: "As its starter.json names it.", control: ui.input({ id: `${id}-name`, name: "name", code: true, required: true }) })}${ui.field({ id: `${id}-source`, label: "Source", hint: "folder:/absolute/path, or github:owner/repo@<40 character commit>, with :folder when the starter is in one.", control: ui.input({ id: `${id}-source`, name: "source", code: true, required: true }) })}` : html`<input type="hidden" name="name" value="${name}">`}${ui.field({ id: `${id}-forge`, label: "Forge", hint: "Where its repository is. Leave it at No forge for a folder alone.", control: ui.select({ id: `${id}-forge`, name: "forge", value: "", options: forges }) })}${ui.field({ id: `${id}-repo`, label: "Repository", hint: "owner/name on that forge.", control: ui.input({ id: `${id}-repo`, name: "repo", code: true, placeholder: "acme/web" }) })}${ui.field({ id: `${id}-folder`, label: "Folder on this computer", hint: "A git repository with a commit, for the parts that run on a schedule. A clone of the repository will do.", control: ui.input({ id: `${id}-folder`, name: "folder", code: true, placeholder: "/srv/web" }) })}${parts.length + residents.length > 0 ? html`<fieldset class="st-parts"><legend>Parts</legend>${[...parts, ...residents].map((p) => p.optional ? html`<label class="check"><input type="checkbox" name="include:${p.key}"> Add ${p.key}</label>` : html`<label class="check"><input type="checkbox" name="leave:${p.key}"> Leave out ${p.key}</label>`)}</fieldset>` : null}${ui.field({ id: `${id}-cap`, label: "A lower day cap", hint: "Dollars; blank keeps the starter's.", control: ui.input({ id: `${id}-cap`, name: "capUsd", code: true, placeholder: "blank: the starter's" }) })}${ui.btn({ label: "Preview the starter", type: "submit", kind: "primary" })}</fieldset><noscript><p>Applying a starter requires JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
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
  ["p-starters-applied", startersApplied],
  ["p-starters-gallery", startersGallery],
  ["p-starters-outside", startersOutside],
]);

export const STARTER_PANELS = Object.freeze([
  ["p-starter-readme", starterReadme],
  ["p-starter-parts", starterParts],
  ["p-starter-apply", starterApply],
  ["p-starter-files", starterFiles],
]);
