/**
 * A project's Skills page (issue #1355, the WorkSkills card): every skill pi can run there with the steps it declares, what it
 * calls, what starts it and where it lives; the files that need a fix; where declared steps show; and one skill's file beside
 * the list. What it draws is `projectSkillsView`'s (skills-view.mjs), which says what was read and what was not.
 *
 * EVERY NAME, STEP AND LINE OF TEXT IS A REPOSITORY'S, so each goes through `html`'s escaping as any value does, and a link
 * out is drawn only where `forgeFileLinkOf` builds one. A viewer reads the names and the steps; the frontmatter's text and the
 * name of the commit's author are an operator's; an agent's copy holds neither a step's name nor any text (`skillsForAgent`).
 *
 * WHAT WAS NOT READ IS OF THE REPOSITORY, NOT OF THIS PAGE, where a forge gave no answer: the page's own read answered, and the
 * live pill says so. Only Valkey's silence is the page's, and is said in the words the pill's rule knows.
 */
import { SKILL_ASK_MS } from "@edgehero/pi-dispatch/skill-asks";
import { STEP_FAULTS } from "@edgehero/pi-dispatch/flow-gate";
import { forgeFileLinkOf } from "../../read-model.mjs";
import { chosenSkill } from "../../skills-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEXT_REFRESH_TEXT, REGISTRY_PART_TEXT, RELOAD_TEXT, plural, registryPartText, snapshotMissingText, timeHtml } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { preText } from "../transcript.mjs";
import { projectSlot } from "./overview.mjs";

const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** How many files that need a fix are drawn as cards, and how many starters one row names. */
const FIXES_SHOWN = 5;
const STARTERS_SHOWN = 3;

/** The page's own words, for its tests and its ledger. */
export const SKILLS_WORDS = Object.freeze({
  order: "Read where a job loads them: the repository at its default branch, a folder at its HEAD, a trigger's skills folder, the overlay, staged packages.",
  none: "pi finds no skill here. A skill is a folder under .pi/skills with a SKILL.md, on the default branch.",
  nothing: "nothing starts it",
  noProjects: "The projects file could not be read, so which repositories and folders are this project's is not known.",
  unkept: "The last read of these repositories could not be opened (is Valkey reachable?).",
  busy: "the machine was too busy to read every file there. It is read again after a minute.",
  viewer: "The file's own text is shown to operators only.",
  task: "\"step 3 of 5: Change the code\" on the Tasks board and on the task's own page, to viewers too, with the whole list on that page and in the task open beside the board",
  shut: "It did not open, is larger than 1 MiB, or holds more frontmatter than is read here, so what pi does with it is not said.",
  skippedWhy: "its frontmatter is not valid YAML, or it has no description",
  skippedCost: "A tab, or an unquoted colon in a value, costs the whole skill and not only its steps.",
  operatorReads: "A machine reads it when an operator opens this page.",
});

/**
 * Why a repository is not in the list: `said` after "<repository> is not listed: ", `short` in the line under the title where
 * it is the only place, and `todo`, what a person does about it, for a reason that no other try mends.
 */
const CONNECTIONS = "Settings, Connections";
const WHY = Object.freeze({
  "no-credential": { short: () => "no credential for it", said: () => "no machine here holds a credential for it.", todo: (forge) => `Connect ${forge} on a machine (${CONNECTIONS}).` },
  refused: { short: (forge) => `${forge} refused the credential`, said: (forge) => `${forge} refused the credential.`, todo: () => `Renew it, or let it read this repository (${CONNECTIONS}).` },
  "not-found": { short: (forge) => `${forge} knows no such repository`, said: (forge) => `${forge} knows no such repository, or the credential may not see it.`, todo: () => "Check its name in the projects file, and what the credential may read." },
  redirected: { short: () => "it was renamed or moved", said: (forge) => `${forge} sends its address on to another, and the credential goes to no address but the one asked for. Its jobs still run.`, todo: () => "It was renamed or moved: write its new name in the projects file." },
  "too-large": { short: () => "more than this read takes", said: () => "it sends more than this read takes. Its jobs are not held to that." },
  "no-answer": { short: (forge) => `${forge} gave no answer`, said: (forge) => `${forge} gave no answer. It is tried again in a minute.` },
  timeout: { short: () => "the read took too long", said: () => "the read took too long. It is tried again in a minute." },
  failed: { short: () => "git gave up on it", said: () => "git gave up on it. It is tried again in a minute." },
});
/** Why a repository's or a folder's jobs are refused, the materialiser's caps, after "its .pi/ ". */
const OVER = Object.freeze({
  "pi-too-many-files": { said: "holds more files than a job may carry", todo: "Take files out of it: at most 256, and 64 in one skill." },
  "pi-file-too-large": { said: "holds a file larger than a job may carry", todo: "Take it out, or bring it under 1 MiB." },
  "pi-too-large": { said: "holds more than a job may carry", todo: "Bring it under 8 MiB." },
  "pi-path-collision": { said: "holds two paths that differ only in letter case", todo: "Rename one of the two." },
});
/** Why a place may hold more than is listed. */
const MAY_HOLD_MORE = Object.freeze({
  "ignore-file": "an ignore file there may leave some out",
  patterns: "it lists its skills by pattern, which only a job follows",
});

/** The card's own frame (`wf-card`), as Home draws it. */
const card = ({ title, help = null, sub = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
const line = (text) => html`<p class="wf-sys__l">${text}</p>`;
const FIX_MARK = ui.mark("fix");
const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

const viewOf = (view) => view?.data?.projectSkills ?? null;
const projectOf = (view) => view?.query?.id ?? "";
const stepCount = (skill) => (Array.isArray(skill.steps) ? skill.steps.length : Number.isSafeInteger(skill.stepCount) ? skill.stepCount : 0);
/** Whether a person has to mend the file; one a busy machine did not get to is read again as it is. */
const needsFix = (skill) => !["loads", "busy"].includes(skill.state) || skill.unreadable !== undefined;

/** A place by its name in a sentence: the repository, the folder, or which of the machines' own. */
function placeText(row) {
  const { place, hosts = [] } = row;
  const on = ` on ${list(hosts)}`;
  if (place.kind === "repository") return place.label;
  if (place.kind === "folder") return `the folder ${place.label}`;
  if (place.kind === "overlay") return `the overlay${on}`;
  if (place.kind === "trigger") return `the skills folder ${place.label}${on}`;
  return `package ${place.package}${place.version ? ` ${place.version}` : ""}${hosts.length === place.hosts.length && hosts.length > 1 ? "" : on}`;
}

/** A file as it is asked for: its path in the repository or folder, or under the place that holds it. */
const pathText = (row) => (row.skill.file === "?" ? "a file whose path is not shown" : row.place.kind === "repository" || row.place.kind === "folder" ? `.pi/skills/${row.skill.file}` : row.skill.file);

/** The file on its forge at the commit that was read, or null. */
function fileLink(row, view, at = null) {
  const { place, skill } = row;
  if (place.kind !== "repository" || skill.file === "?") return null;
  return forgeFileLinkOf({ kind: place.forge, repo: place.repo, commit: place.commit, path: `.pi/skills/${skill.file}`, line: at }, view?.env ?? {});
}

/** A trigger in a few words, from the triggers file as the page holds it. */
export function triggerWords(view, index) {
  const t = (Array.isArray(view?.data?.snapshot?.triggers?.triggers) ? view.data.snapshot.triggers.triggers : []).find((row) => row?.index === index) ?? null;
  const said = (...lists) => lists.flatMap((v) => (Array.isArray(v) ? v : [])).filter((v) => typeof v === "string").join(", ");
  // Its own name first (issue #1359), as everywhere a person reads of it.
  if (typeof t?.name === "string") return t.name;
  if (t?.type === "cron" && typeof t.id === "string") return `${t.id}, on a schedule`;
  if (t?.type === "label" && said(t.any, t.all) !== "") return `label ${said(t.any, t.all)}`;
  if (t?.type === "comment" && typeof t.phrase === "string") return `comment ${t.phrase}`;
  if (t?.type === "issue") return `issue ${said(t.action) || "event"}`;
  if (t?.type === "pull_request") return `pull request ${said(t.action) || "event"}`;
  return `trigger ${index + 1}`;
}

/** What starts a skill, as words: an automation, a merge grant's review, or another skill's step. */
const starterText = (view, s) => (s.kind === "step" ? `${s.skill}, step ${s.step}` : `${s.kind === "review" ? "review on " : ""}${triggerWords(view, s.index)}${s.off === true ? " (switched off)" : ""}`);

function startersText(view, row) {
  if (row.startedBy.length === 0) return row.startsKnown ? SKILLS_WORDS.nothing : "not known";
  const shown = row.startedBy.slice(0, STARTERS_SHOWN).map((s) => starterText(view, s));
  return `${shown.join("; ")}${row.startedBy.length > shown.length ? ` and ${row.startedBy.length - shown.length} more` : ""}`;
}

/** The Steps cell: the card's three answers, and a word for a file no job runs as a skill. */
function stepsCell(skill) {
  if (skill.unreadable?.line !== undefined) return html`<span class="sk-bad">unreadable, line ${skill.unreadable.line}</span>`;
  if (skill.state === "busy") return html`<span class="sk-none">too busy to read</span>`;
  const word = { skipped: "skipped by pi", shut: "not opened", taken: "name taken", odd: "no skill's name" }[skill.state];
  if (word !== undefined) return html`<span class="sk-bad">${word}</span>`;
  const n = stepCount(skill);
  return n > 0 ? html`<span>${n} declared</span>` : html`<span class="sk-none">none declared</span>`;
}

/** The address of one skill beside the list: by its name, and by its row too where another has the name. */
function rowHref(view, row, rows) {
  const twin = rows.some((other) => other !== row && other.skill.name === row.skill.name);
  return hrefOf("project-skills", { id: projectOf(view), skill: row.skill.name, ...(twin ? { of: row.id } : {}) });
}

/** A repository and what was read of it: "acme/web main at 9c1e2f4". */
const tipText = (place) => `${place.label}${place.branch ? ` ${place.branch}` : ""}${place.commit ? ` at ${place.commit.slice(0, 7)}` : ""}`;

/** Why a project with no skill on the page has none, in a few words: what stands in the way, or that the read is under way. */
function notListed(v) {
  if (v.unkept) return "its skills are not known";
  const shut = v.places.filter((p) => ["unread", "over", "absent", "empty"].includes(p.state));
  if (shut.length === 0 || shut.length < v.places.length) return "no skill read yet";
  if (shut.length > 1) return `none of its ${v.places.length} places could be listed`;
  const [p] = shut;
  return p.state === "empty" ? "no commit yet" : p.state === "over" ? `not listed: its .pi/ ${OVER[p.reason].said}` : p.state === "absent" ? "not on this console's machine" : `not listed: ${WHY[p.why].short(FORGE_NAMES[p.forge] ?? "its forge")}`;
}

/** The line under the title: the project's tag, where its work is, and how many of its skills say their steps. */
export function skillsHeadline(view) {
  const v = viewOf(view);
  const id = projectOf(view);
  const slot = projectSlot(id, view?.data?.snapshot);
  const tag = html`<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${id}</span>`;
  if (v === null) return tag;
  const where = v.places.slice(0, 3).map((p) => (p.kind === "folder" ? `the folder ${p.label}` : p.label));
  const members = v.places.length > 3 ? `${where.join(", ")} and ${v.places.length - 3} more` : list(where);
  const total = v.total + v.more;
  const counted = total > 0 ? `${v.whole ? "" : "at least "}${plural(total, "skill")}, ${v.declared} ${v.declared === 1 ? "declares its" : "declare their"} steps` : v.whole ? "no skills" : notListed(v);
  return html`${tag} ${members}${members ? " · " : ""}${counted}`;
}

const inOrder = (a, b) => Number(b.fix) - Number(a.fix);

/**
 * What is not in the list, or may not be, one line each: `{ text, fix }`, `fix` where a person has to do something, and those
 * come first. The skills that were read stand whatever this says. `members` is the project's own places alone, for a page that
 * has its answer from them; `again` how that page is read again.
 */
function notes(view, v, { members = false, again = NEXT_REFRESH_TEXT } = {}) {
  const out = [];
  const add = (text, fix = false) => out.push({ text, fix });
  const now = view.now;
  const reads = view.role === "operator" ? "" : ` ${SKILLS_WORDS.operatorReads}`;
  if (v.unkept) add(`${SKILLS_WORDS.unkept} ${again}`);
  for (const p of v.places) {
    const forge = FORGE_NAMES[p.forge] ?? "its forge";
    const name = p.kind === "folder" ? `The folder ${p.label}` : p.label;
    const why = WHY[p.why];
    if (p.state === "reading") {
      if (p.askedMs > SKILL_ASK_MS && !p.taken) add(`${name} is not listed yet: no machine took the read. The ones that could are stopped, hold no ${forge} credential, or run an earlier release.`, true);
      else add(`Reading ${name} now.`);
    } else if (p.state === "unasked" && !v.unkept) add(v.askFailed ? `${name} is not listed: Valkey refused this console's ask for it.` : `${name} is not listed: no machine read it in the last half hour.${reads}`);
    else if (p.state === "unread") add(`${name} is not listed: ${why.said(forge)}${why.todo ? ` ${why.todo(forge)}` : ""}`, why.todo !== undefined);
    else if (p.state === "over") add(`${name} is not listed: its .pi/ ${OVER[p.reason].said}, so every job on it is refused. ${OVER[p.reason].todo}`, true);
    else if (p.state === "empty") add(`${name} has no commit yet.`);
    else if (p.state === "absent") add(`${name} is not listed: this console's machine holds no git folder there.`);
    if (p.lastTry) {
      const last = WHY[p.lastTry.why];
      add(html`${name}: the last try, ${timeHtml(Date.parse(p.lastTry.at), now)}, brought nothing: ${last.said(forge)}${last.todo ? ` ${last.todo(forge)}` : ""} What is ${p.state === "over" ? "said" : "listed"} was read ${timeHtml(Date.parse(p.at), now)}.`, last.todo !== undefined);
    }
    if (p.list?.unknown === "busy") add(`${name}: ${SKILLS_WORDS.busy}`);
    else if (p.list?.unknown) add(`${name} may hold more than is listed: ${MAY_HOLD_MORE[p.list.unknown] ?? "a part of it did not open"}.`);
  }
  if (members) return out.sort(inOrder);
  for (const p of v.shared) for (const { host, why } of p.unknown) add(`${p.kind === "overlay" ? "The overlay" : p.kind === "trigger" ? `The skills folder ${p.label}` : `Package ${p.package}`} on ${host}${why === "busy" ? `: ${SKILLS_WORDS.busy}` : ` may hold more than is listed: ${MAY_HOLD_MORE[why] ?? "a part of it did not open"}.`}`);
  if (v.silent.length > 0 && !v.unkept) add(v.hostsAsked ? `${list(v.silent)} ${v.silent.length === 1 ? "is" : "are"} reading what ${v.silent.length === 1 ? "its" : "their"} overlay and packages hold.` : `${list(v.silent)} ${v.silent.length === 1 ? "has" : "have"} not said what ${v.silent.length === 1 ? "its" : "their"} overlay and packages hold.${reads}`);
  for (const host of v.cut) add(`${host} holds more skills than one answer takes, so some of its places are not listed.`);
  if (v.hostsPart) add(registryPartText(view.data?.snapshot) ?? REGISTRY_PART_TEXT);
  if (v.hostsUnread) add("The hosts could not be read, so what their overlays and packages hold is not listed.");
  for (const index of v.untold) add(`The skills folder of ${triggerWords(view, index)}: no machine has said what it holds.`);
  if (v.triggersUnread) add("What starts them is not known: the triggers file could not be read.");
  if (v.more > 0) add(`${plural(v.more, "more skill")} ${v.more === 1 ? "is" : "are"} not listed.`);
  if (v.unnamed > 0) add(`${plural(v.unnamed, "file")} ${v.unnamed === 1 ? "has" : "have"} no name this page can show.`);
  if (v.moreRepositories + v.moreFolders > 0) add(`${plural(v.moreRepositories + v.moreFolders, "more member")} of ${v.id} ${v.moreRepositories + v.moreFolders === 1 ? "is" : "are"} past what one page reads.`);
  return out.sort(inOrder);
}
const noteLine = ({ text, fix }) => (fix ? html`<p class="wf-say">${FIX_MARK} <span>${text}</span></p>` : line(text));

/** `p-wsk-list`: every skill pi can run in the project. */
export function skillsList(view) {
  const v = viewOf(view);
  const title = `Skills pi can run in ${projectOf(view)}`;
  if (v === null) {
    const file = view.data?.snapshot?.projects;
    return card({ title, body: line(file?.unreadable ? `${SKILLS_WORDS.noProjects} ${NEXT_REFRESH_TEXT}` : fileTrouble(file, "projects file", view.data?.snapshot) ?? snapshotMissingText(view)) });
  }
  const chosen = chosenSkill(v, view.query);
  const read = v.places.filter((p) => p.state === "read");
  const oldest = Math.min(...read.map((p) => Date.parse(p.at ?? "")).filter(Number.isFinite));
  const sub = read.length === 0 ? null : html`${read.slice(0, 2).map(tipText).join(", ")}${read.length > 2 ? ` and ${read.length - 2} more` : ""}${Number.isFinite(oldest) ? html` · read ${timeHtml(oldest, view.now)}` : ""}`;
  const rows = v.rows.map((row) => html`<tr${row === chosen ? html` class="sk-sel" aria-current="true"` : null}><td>${needsFix(row.skill) ? FIX_MARK : ui.mark()}</td><td><a class="sk-name" href="${rowHref(view, row, v.rows)}"><b class="wf-mono">${row.skill.name}</b></a></td><td>${stepsCell(row.skill)}</td><td>${row.calls.join(", ")}</td><td>${row.skill.state === "taken" ? "" : startersText(view, row)}</td><td>${placeText(row)}${row.behind.length > 0 ? `, after ${list(row.behind)}'s own` : ""}</td></tr>`);
  const heads = ["", "Skill", "Steps", "Calls", "Started by", "Where it lives"];
  const table = rows.length === 0 ? (v.whole ? line(SKILLS_WORDS.none) : null) : html`<div class="wt-wrap"><table class="wt"><thead><tr>${heads.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const said = notes(view, v).map(noteLine);
  // With nothing to list, why comes before where it would have been looked for.
  return card({ title, sub, body: rows.length === 0 ? html`${table}${said}${line(SKILLS_WORDS.order)}` : html`${table}${line(SKILLS_WORDS.order)}${said}` });
}

/** A fault's sentence, the field names in it in the code face where they are a step's fields. */
function faultHtml(fault) {
  const text = STEP_FAULTS[fault] ?? "its steps do not read";
  if (!["no-id", "no-name", "not-a-step", "not-a-field", "unknown-field"].includes(fault)) return text;
  return html`${text.split(/\b(id|name|uses)\b/).map((part, i) => (i % 2 === 1 ? html`<code class="wf-mono">${part}</code>` : part))}`;
}

function fixCard(view, row) {
  const { skill, place } = row;
  const where = place.kind === "repository" ? `in ${place.label}` : `in ${placeText(row)}`;
  const at = skill.unreadable?.line;
  const path = html`<code class="wf-mono">${pathText(row)}</code>`;
  const runs = row.startedBy.filter((s) => s.kind === "trigger").map((s) => starterText(view, s));
  const said = {
    loads: ["steps unreadable", html`Line ${at} of ${path}: ${faultHtml(skill.unreadable?.fault)}.`, `Until it is fixed ${where}, runs ${runs.length > 0 ? `started by ${list(runs)}` : `of ${skill.name}`} show the phases pi names, as a skill with no steps does. pi still loads the skill, so nothing else changes.`],
    skipped: ["pi skips this file", at === undefined ? html`${path}: ${SKILLS_WORDS.skippedWhy}.` : html`${path}: ${SKILLS_WORDS.skippedWhy}. Line ${at} of it: ${faultHtml(skill.unreadable.fault)}.`, `${runs.length > 0 ? `Runs started by ${list(runs)} work` : `A run that names ${skill.name} works`} without it, or with the next skill of that name in the order under the list.`, SKILLS_WORDS.skippedCost],
    shut: ["did not open", html`${path}`, SKILLS_WORDS.shut],
    taken: ["name taken", html`${path}: another file here has the name ${skill.name}, and pi loads the first it meets.`, "Give it a name of its own in its frontmatter, or take one of the two out."],
    odd: ["no skill's name", html`${path}: its frontmatter gives a name no automation can start.`, "A skill's name is a to z, 0 to 9, dashes and underscores, up to 64 characters."],
  }[skill.state];
  const href = fileLink(row, view, at ?? null);
  const open = href === null ? null : html`<div class="tk__acts">${ui.outLink({ href, label: html`${ui.icon("git", { size: "sm" })}${at === undefined ? "Open it" : `Open line ${at}`} in ${place.label}`, btn: "sm" })}</div>`;
  // What a fault in the steps changes (the phases a run shows, and nothing else) is behind the ? of the head (issue #1325). What a
  // skipped file costs is a job that runs without its skill, so it stays on the page with what is wrong and where.
  const help = skill.state === "loads" ? { what: "A fault in the steps", body: said[2], docs: "docs/console.md#a-projects-skills" } : null;
  return card({ title: `${skill.name}: ${said[0]}`, help, body: html`<p class="wf-say">${FIX_MARK} <span>${said[1]}</span></p>${help === null ? said.slice(2).map(line) : null}${open}` });
}

/** `p-wsk-bad`: each file that needs a fix, with its line and its fault; nothing where none does. */
export function skillsToFix(view) {
  const v = viewOf(view);
  const bad = v === null ? [] : v.rows.filter((row) => needsFix(row.skill));
  if (bad.length === 0) return html``;
  const more = bad.length - FIXES_SHOWN;
  return html`<div class="wf-stack">${bad.slice(0, FIXES_SHOWN).map((row) => fixCard(view, row))}${more > 0 ? line(`${plural(more, "more file")} ${more === 1 ? "needs" : "need"} a fix: open each from the list.`) : null}</div>`;
}

/** `p-wsk-where`: where declared steps show. */
export function skillsWhere() {
  const item = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  return card({ title: "Where declared steps show", body: html`<ul class="wf-next">${[
    item("bolt", "An automation's page", "the steps its skill declares, before any run"),
    item("issue", "A task", SKILLS_WORDS.task),
    item("runs", "A run", "done, now and not reached, against the list it pinned"),
    item("chain", "The Flows map", "a step's uses is a declared edge, not a guess from the text"),
  ]}</ul>` });
}

const props = (pairs) => html`<dl class="wf-props">${pairs.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const code = (text) => html`<span class="code">${text}</span>`;

/** The frontmatter as it stands, its steps marked. The dashes are the file's first and last line, which the list does not keep. */
function frontHtml(row) {
  const { front, name } = row.skill;
  if (front === undefined) return null;
  const lines = front.text.split("\n");
  const [from, to] = front.steps ?? [lines.length, lines.length];
  const join = (part) => (part.length === 0 ? "" : `${part.join("\n")}\n`);
  const cut = front.more ? `(${plural(front.more, "more line")} in the file)\n` : "";
  // `preText`: the template scrubs a newline as it does any control, so each is written between the lines' own pieces.
  return html`<pre class="sk-yaml" aria-label="${`The frontmatter of ${name}'s SKILL.md`}"><code>${preText(`---\n${join(lines.slice(0, from))}`)}${from === to ? null : html`<span class="sk-hl">${preText(lines.slice(from, to).join("\n"))}</span>`}${preText(`${join(lines.slice(to))}${cut}---`)}</code></pre>`;
}

/** The steps as a list, for a reader who is not shown the file's text. */
function stepsHtml(view, row) {
  const { steps } = row.skill;
  if (!Array.isArray(steps)) return stepCount(row.skill) > 0 ? line(`${plural(stepCount(row.skill), "step")} declared.`) : null;
  return html`<ol class="wf-next">${steps.map((s, i) => html`<li><span class="wf-n">${i + 1}</span><span><b>${s.name}</b>${s.uses ? html`<small>calls ${code(s.uses)}</small>` : null}</span></li>`)}</ol>${line(SKILLS_WORDS.viewer)}`;
}

/** Whether a job or an agent may start a skill: the gate reads one file, committed with the work, whatever another says. */
function aiText(row) {
  const { place, skill } = row;
  if (place.kind !== "repository" && place.kind !== "folder") return "no, a job or an agent starts only a skill committed with the work";
  if (skill.ai) return html`yes, ${code("ai-trigger: allow")}`;
  if (skill.file !== `${skill.name}/SKILL.md`) return html`no, a job or an agent starts only the file at ${code(`.pi/skills/${skill.name}/SKILL.md`)}`;
  if (skill.state === "busy") return "not known, the machine was too busy to read the file";
  return skill.state === "shut" ? "not known, the file did not open" : html`no, its frontmatter has no ${code("ai-trigger: allow")}`;
}

/** How many of what starts the open skill stand beside its file. */
const OPENED_STARTERS = 8;

/** `p-wsk-skill`: one skill beside the list, and what steps cannot do. */
export function skillOpened(view) {
  const v = viewOf(view);
  if (v === null) return html``;
  const row = chosenSkill(v, view.query);
  const cannot = html`<h3 class="wf-h3">What steps cannot do</h3><ul class="wf-next">${[
    ["shield", "Change what a job may do", "they add no tool, stage, permission or gate"],
    ["git", "Change during a run", "read at the commit the job pins, before pi runs"],
    ["info", "Decide anything", "pi may skip or repeat one; progress stays advisory"],
  ].map(([icon, title, text]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`)}</ul>`;
  const bounds = html`<p class="wf-hint">At most 12 steps. An <code class="wf-mono">id</code> is a-z, 0-9 and dashes, up to 32; a name up to 64 characters; <code class="wf-mono">uses</code> names a skill.</p>`;
  if (row === null) {
    const asked = view.query?.skill ?? null;
    return html`<aside class="wf-card wf-side2" aria-label="One skill">${asked === null ? null : html`<div class="wf-panel__top"><b class="wf-mono">${asked}</b></div>${line(v.whole ? "No skill of that name is here." : "No skill of that name is in what was read so far.")}`}${bounds}${cannot}</aside>`;
  }
  const { place, skill } = row;
  const operator = view.role === "operator";
  const href = fileLink(row, view);
  const made = Date.parse(place.committedAt ?? "");
  const commit = place.kind === "folder" ? `${(place.commit ?? "").slice(0, 7)} at its HEAD` : html`${(place.commit ?? "").slice(0, 7)}${place.branch ? ` on ${place.branch}` : ""}${operator && place.author ? `, by ${place.author}` : ""}${Number.isFinite(made) ? html`, ${timeHtml(made, view.now)}` : ""}`;
  const committed = place.kind === "repository" || place.kind === "folder";
  const starters = row.startedBy.slice(0, OPENED_STARTERS).map((s) => {
    const called = s.kind === "step" ? v.rows.find((r) => r.skill.name === s.skill) : null;
    const to = s.kind === "step" ? (called ? rowHref(view, called, v.rows) : null) : hrefOf("trigger", { index: s.index });
    // Each on its own line: two links side by side read as one.
    return html`<div>${to === null ? starterText(view, s) : html`<a class="link" href="${to}">${starterText(view, s)}</a>`}</div>`;
  });
  return html`<aside class="wf-card wf-side2" aria-label="${`Skill ${skill.name}`}">
<div class="wf-panel__top"><b class="wf-mono">${skill.name}</b>${href === null ? null : ui.outLink({ href, label: html`Open in ${place.label}${ui.icon("chev-r", { size: "sm" })}`, btn: ["sm", "ghost"] })}</div>
<div class="sk-one">${props([
    // What the list says of it, wherever that is not the steps themselves, which stand below.
    ...(stepCount(skill) > 0 && !needsFix(skill) ? [] : [["Steps", stepsCell(skill)]]),
    ["File", code(pathText(row))],
    committed ? ["Commit", commit] : ["Where it lives", placeText(row)],
    ["AI may start it", aiText(row)],
    ["Started by", starters.length > 0 ? html`${starters}${row.startedBy.length > starters.length ? html`<div>and ${row.startedBy.length - starters.length} more</div>` : null}` : startersText(view, row)],
  ])}</div>
${operator ? frontHtml(row) : stepsHtml(view, row)}
${bounds}${cannot}</aside>`;
}

/** What a declared step is, behind the ? of the card that lists them on a trigger's page (issue #1325). */
const STEPS_HELP = Object.freeze({ what: "Steps", body: "Each job reads them before pi runs, at the commit it pins where its skill is in a repository or a folder. They are labels: they add no tool, stage or permission.", docs: "docs/console.md#what-a-triggers-skill-does" });

/** How many places one trigger's page draws its skill's steps for; the rest are counted, and each project's Skills page has them. */
export const TRIGGER_STEPS_PLACES = 5;

/** The steps of one place's skill, as the WorkAutomation card opens Build to them; there is no Build on a page until #1359 draws one. */
function insideHtml(view, row, projects) {
  const { place, skill, hosts } = row;
  const project = projects[place.id] ?? null;
  const from = html`<code class="wf-mono">${pathText(row)}</code>`;
  const at = place.kind === "repository" ? `${place.label}${place.branch ? `'s ${place.branch}` : ""} at ${place.commit.slice(0, 7)}` : place.kind === "folder" ? `the folder ${place.label} at its HEAD, ${place.commit.slice(0, 7)}` : placeText({ place, hosts });
  const link = project === null ? null : html`<a class="link" href="${hrefOf("project-skills", { id: project, skill: skill.name })}">Skills in ${project}</a>`;
  return html`<div class="ins"><div class="ins__h">${ui.icon("skill", { size: "sm" })}<b>The ${skill.steps.length === 1 ? "one step" : plural(skill.steps.length, "step")} ${skill.name} declares</b>${link}</div>
<ol class="ins__s">${skill.steps.map((s, i) => html`<li><span class="wf-n">${i + 1}</span><span class="ins__t"><span>${s.name}</span><code class="wf-mono">${s.id}</code>${s.uses ? html`<small>calls <code class="wf-mono">${s.uses}</code></small>` : null}</span></li>`)}</ol>
<p class="wf-sys__l">From <code class="wf-mono">steps:</code> in ${from}, ${at}.</p></div>`;
}

/**
 * `p-trigger-steps` on a trigger's page (issue #1355): what its skill declares in each place its jobs run, with the file and
 * the commit, before any run. Where the skill declares none, does not read or is not found, that place says so in a line.
 */
export function triggerSteps(view) {
  const t = view?.data?.triggerSkills ?? null;
  if (t === null || view.role === "agent") return html``;
  const title = `What ${t.flow} does`;
  if (t.view === null) return ui.card({ title, body: line("No project names a repository this trigger runs in, so its skill's steps are read only as a job starts.") });
  const v = t.view;
  const rows = v.rows.filter((row) => row.startedBy.some((s) => s.kind === "trigger" && s.index === t.index));
  const said = [];
  for (const row of rows.filter((r) => !(r.skill.state === "loads" && r.skill.steps))) {
    const where = row.place.kind === "repository" ? row.place.label : placeText(row);
    const at = row.skill.unreadable?.line;
    const path = html`<code class="wf-mono">${pathText(row)}</code>`;
    if (row.skill.state === "busy") said.push(html`${where}: the machine was too busy to read ${path}.`);
    else if (row.skill.state === "shut") said.push(html`${where}: ${path} did not open, or is past what is read here, so what a run does with it is not said.`);
    else if (row.skill.state !== "loads") said.push(html`${where}: pi skips ${path}${at === undefined ? "" : html`, whose steps are unreadable, line ${at}`}. A run works without it, or with the next skill of that name.`);
    else if (at !== undefined) said.push(html`${where}: steps unreadable, line ${at} of ${path}: ${faultHtml(row.skill.unreadable.fault)}. Its runs show the phases pi names.`);
    else said.push(`${where}: ${row.skill.name} declares no steps, so its runs show the phases pi names.`);
  }
  // In none of the places a job here loads from, each of them read whole.
  for (const p of v.places) if (v.starts.some((s) => s.place === p.id && s.found === false) && !rows.some((row) => row.place === p)) said.push(`${p.kind === "folder" ? `The folder ${p.label}` : p.label}: pi finds no skill named ${t.flow} here, so a run starts without one.`);
  const waiting = v.places.some((p) => p.state === "reading") || (!v.known && v.hostsAsked) ? ["Reload in a few seconds to read them."] : [];
  const more = t.more > 0 ? [`${plural(t.more, "more place")} this trigger runs in ${t.more === 1 ? "is" : "are"} on the Skills page of ${t.more === 1 ? "its project" : "their projects"}.`] : [];
  return ui.card({ title, help: STEPS_HELP, sub: "the steps its skill declares", body: html`<div class="wf-stack">${rows.filter((r) => r.skill.state === "loads" && r.skill.steps).map((row) => insideHtml(view, row, t.projects))}${said.map(line)}${notes(view, v, { members: v.starts.every((s) => s.found !== null || v.places.some((p) => p.id === s.place && p.list === null)), again: RELOAD_TEXT }).map(noteLine)}${[...waiting, ...more].map(line)}</div>` });
}
