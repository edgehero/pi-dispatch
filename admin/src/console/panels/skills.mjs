/**
 * A project's Skills page (issues #1355 and #1708, the WorkSkillsCalm card): what is broken, with the button that opens the line; each skill
 * with what it does in words, a dot for each step it declares and what starts it; one skill step by step beside the list; and the
 * rest of it, a line each. What it draws is `projectSkillsView`'s (skills-view.mjs), which says what was read and what was not.
 *
 * EVERY NAME, STEP AND LINE OF TEXT IS A REPOSITORY'S, so each goes through `html`'s escaping as any value does, and a link
 * out is drawn only where `forgeFileLinkOf` builds one. A viewer reads the names and the steps; the frontmatter's text, what
 * a skill says it does among it, and the name of the commit's author are an operator's; an agent's copy holds neither a step's name nor any text (`skillsForAgent`).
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
import { foldHtml } from "../needs-you.mjs";
import { NEXT_REFRESH_TEXT, REGISTRY_PART_TEXT, RELOAD_TEXT, plural, registryPartText, snapshotMissingText, timeHtml } from "./common.mjs";
import { fileTrouble } from "./config.mjs";
import { preText } from "../transcript.mjs";

const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** How many lines stand open of what needs a look and of the list; the rest folds under them. */
const FIXES_SHOWN = 4;
const SKILLS_SHOWN = 8;
const NOTES_SHOWN = 2;

/** The page's own words, for its tests and its ledger. */
export const SKILLS_WORDS = Object.freeze({
  order: "Read where a job loads them: the repository at its default branch, a folder at its HEAD, a trigger's skills folder, the overlay, staged packages.",
  none: "pi finds no skill here. A skill is a folder under .pi/skills with a SKILL.md, on the default branch.",
  nothing: "nothing starts it",
  noProjects: "The projects file could not be read, so which repositories and folders are this project's is not known.",
  unkept: "The last read of these repositories could not be opened (is Valkey reachable?), so what they hold is not known.",
  busy: "the machine was too busy to read every file there. It is read again after a minute.",
  viewer: "The file's own text is shown to operators only.",
  task: "\"step 3 of 5: Change the code\" on the Tasks board and on the task's own page, to viewers too, with the whole list on that page and in the task open beside the board",
  shut: "It did not open, is larger than 1 MiB, or holds more frontmatter than is read here, so what pi does with it is not said.",
  skippedWhy: "Its first lines can't be read, or say nothing about what it does.",
  skippedCost: "A tab, or an unquoted colon in a value, costs the whole skill and not only its steps.",
  rest: "Where each one lives",
  steps: "Where its steps show",
  cannot: "What steps cannot do",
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
const card = ({ title, help = null, sub = null, end = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}${end === null ? null : html`<span class="wf-card__end">${end}</span>`}</div>${body}</div>`;
const line = (text) => html`<p class="wf-sys__l">${text}</p>`;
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

/** Whose own skill of this name a job there loads in its place, or null. */
const behindText = (row) => ((row.behind ?? []).length === 0 ? null : `after ${list(row.behind.map((label) => `${label}'s`))} own`);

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
  if (t?.type === "after_merge" && typeof t.id === "string") return `${t.id}, after a merge`;
  if (t?.type === "label" && said(t.any, t.all) !== "") return `label ${said(t.any, t.all)}`;
  if (t?.type === "comment" && typeof t.phrase === "string") return `comment ${t.phrase}`;
  if (t?.type === "issue") return `issue ${said(t.action) || "event"}`;
  if (t?.type === "pull_request") return `pull request ${said(t.action) || "event"}`;
  return `trigger ${index + 1}`;
}

/** What starts a skill, as words: an automation, a merge grant's review, or another skill's step. */
const starterText = (view, s) => (s.kind === "step" ? `${s.skill}, step ${s.step}` : `${s.kind === "review" ? "review on " : ""}${triggerWords(view, s.index)}${s.off === true ? " (switched off)" : ""}`);

/** What starts it, in the few words a line has room for: the first, and how many more there are. */
function startersText(view, row) {
  const [first] = row.startedBy;
  if (first === undefined) return row.startsKnown ? SKILLS_WORDS.nothing : "not known";
  const said = first.kind === "step" ? `a step of ${first.skill}` : `${first.kind === "review" ? "the review of " : ""}${triggerWords(view, first.index).replace(/, (?:on a schedule|after a merge)$/, "")}${first.off === true ? ", switched off" : ""}`;
  return `${said}${row.startedBy.length > 1 ? ` and ${row.startedBy.length - 1} more` : ""}`;
}

/** Its steps as the list has them: a dot for each, or in words why there is none. */
function stepsCell(skill) {
  const word = { busy: "still to come", skipped: "pi skips it", shut: "not opened", taken: "name taken", odd: "no skill's name" }[skill.state] ?? (skill.unreadable === undefined ? null : "steps are wrong");
  const n = stepCount(skill);
  if (word !== null || n === 0) return html`<small>${word ?? "no steps"}</small>`;
  return html`<span class="skt" role="img" aria-label="${plural(n, "step")}">${Array.from({ length: n }, () => html`<i></i>`)}</span>`;
}

/** The address of one skill beside the list: by its name, and by its row too where another has the name. */
function rowHref(view, row, rows) {
  const twin = rows.some((other) => other !== row && other.skill.name === row.skill.name);
  return hrefOf("project-skills", { id: projectOf(view), skill: row.skill.name, ...(twin ? { of: row.id } : {}) });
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
const noteLine = ({ text, fix }) => (fix ? html`<p class="wf-say">${ui.mark("fix")} <span>${text}</span></p>` : line(text));

/** Its first `shown` lines, and the rest in a line that opens under them. `wrap` draws a list of them. */
function folded(rows, shown, wrap, open = false) {
  const more = rows.length - shown;
  if (more <= 0) return wrap(rows);
  return html`${wrap(rows.slice(0, shown))}${foldHtml(`${more} more`, wrap(rows.slice(shown)), { open })}`;
}

/** `p-wskc-list`: each skill pi can run in the project, with what it does. */
export function skillsList(view) {
  const v = viewOf(view);
  const title = `What pi can do in ${projectOf(view)}`;
  if (v === null) {
    const file = view.data?.snapshot?.projects;
    return card({ title, body: line(file?.unreadable ? `${SKILLS_WORDS.noProjects} ${NEXT_REFRESH_TEXT}` : fileTrouble(file, "projects file", view.data?.snapshot) ?? snapshotMissingText(view)) });
  }
  const chosen = chosenSkill(v, view.query);
  const twice = new Set(v.rows.map((r) => r.skill.name).filter((name, i, all) => all.indexOf(name) !== i));
  const rows = v.rows.map((row) => {
    // Two of one name are told apart by where they live, which stands on the line for them alone.
    const where = twice.has(row.skill.name) ? [`in ${placeText(row)}`, behindText(row)].filter((x) => x !== null).join(", ") : null;
    const what = [view.role === "operator" ? row.skill.what ?? null : null, where].filter((x) => x !== null).join(", ");
    return html`<li><a class="skl${row === chosen ? " skl--on" : ""}" href="${rowHref(view, row, v.rows)}"${row === chosen ? html` aria-current="true"` : null}><span><b>${row.skill.name}</b>${what === "" ? null : html`<small>${what}</small>`}</span>${stepsCell(row.skill)}<span class="skl-b">${startersText(view, row)}</span></a></li>`;
  });
  const said = notes(view, v).filter((n) => !n.fix).map(noteLine);
  const skills = rows.length > 0 ? folded(rows, SKILLS_SHOWN, (some) => html`<ul class="skls">${some}</ul>`, v.rows.indexOf(chosen) >= SKILLS_SHOWN) : v.whole ? line(SKILLS_WORDS.none) : null;
  return card({ title, body: html`${skills}${said.length === 0 ? null : folded(said, NOTES_SHOWN, (some) => html`${some}`)}${skills === null && said.length === 0 ? line(html`Nothing is listed: see <a class="link" href="#p-wskc-look">Needs a look</a>.`) : null}` });
}

/** A fault's sentence, the field names in it in the code face where they are a step's fields. */
function faultHtml(fault) {
  const text = STEP_FAULTS[fault] ?? "its steps do not read";
  if (!["no-id", "no-name", "not-a-step", "not-a-field", "unknown-field"].includes(fault)) return text;
  return html`${text.split(/\b(id|name|uses)\b/).map((part, i) => (i % 2 === 1 ? html`<code class="wf-mono">${part}</code>` : part))}`;
}

/** One file that needs a fix, as a line: what is wrong and where, what it costs, and the button that opens the line of it. */
function fixLine(view, row) {
  const { skill } = row;
  const at = skill.unreadable?.line;
  const said = {
    loads: [`${skill.name} names its steps wrong`, html`Line ${at}: ${faultHtml(skill.unreadable?.fault)}. It still runs, and shows no steps.`],
    skipped: [`pi skips ${skill.name}`, html`${SKILLS_WORDS.skippedWhy}${at === undefined ? null : html` Line ${at}: ${faultHtml(skill.unreadable.fault)}.`}`],
    shut: [`${skill.name} did not open`, SKILLS_WORDS.shut],
    taken: [`Two skills are called ${skill.name}`, html`pi loads the first it meets, and never ${code(pathText(row))}. Give it a name of its own, or take one of the two out.`],
    odd: [`${skill.name} has a name nothing can start`, "A skill's name is a to z, 0 to 9, dashes and underscores, up to 64 characters."],
  }[skill.state];
  const href = fileLink(row, view, at ?? null);
  return { mark: ui.mark("fix"), title: html`<b>${said[0]}</b>`, small: said[1], href: rowHref(view, row, viewOf(view).rows), button: href === null ? null : ui.outLink({ href, label: at === undefined ? "Open it" : `Open line ${at}`, btn: [] }) };
}

/** `p-wskc-look`: what a person has to mend, a file or a place that cannot be read; nothing where there is none. */
export function skillsToFix(view) {
  const v = viewOf(view);
  if (v === null) return html``;
  const places = notes(view, v).filter((n) => n.fix).map(({ text }) => ({ mark: ui.mark("fix"), title: text }));
  const rows = [...v.rows.filter((row) => needsFix(row.skill)).map((row) => fixLine(view, row)), ...places];
  return rows.length === 0 ? html`` : card({ title: "Needs a look", body: folded(rows, FIXES_SHOWN, (some) => ui.lineList(some, { say: true })) });
}

/** The places a project's skills come from, each with when it was read and which it holds. */
function placesHtml(view, v) {
  const at = (place, row) => {
    const names = v.rows.filter((r) => r.place === place).map((r) => (behindText(r) === null ? r.skill.name : `${r.skill.name} (${behindText(r)})`));
    const when = Date.parse(place.at ?? "");
    const read = `${place.branch ? `${place.branch} ` : ""}${place.commit ? `at ${place.commit.slice(0, 7)}` : ""}`.trim();
    return html`<div><dt>${placeText({ place, hosts: row?.hosts ?? [] })}</dt><dd>${names.length === 0 ? "no skill" : list(names)}${read === "" && !Number.isFinite(when) ? null : html`<small>${read}${read !== "" && Number.isFinite(when) ? ", " : ""}${Number.isFinite(when) ? html`read ${timeHtml(when, view.now)}` : null}</small>`}</dd></div>`;
  };
  // A repository or folder that was read and holds none is named too: it is no gap.
  const places = [...new Set([...v.rows.map((r) => r.place), ...v.places.filter((p) => p.state === "read" && !p.list?.unknown && !v.rows.some((r) => r.place === p))])].map((place) => at(place, v.rows.find((r) => r.place === place)));
  return html`${places.length === 0 ? null : html`<dl class="wf-props">${places}</dl>`}${line(SKILLS_WORDS.order)}`;
}
/** The kinds of place there are, in few words. */
function placesText(v) {
  const kinds = new Set(v.rows.map((r) => r.place.kind));
  const own = [...new Set(v.rows.filter((r) => ["repository", "folder"].includes(r.place.kind)).map((r) => r.place.label.split("/").at(-1)))];
  return [...(own.length > 2 ? [`${own.length} places of its own`] : own), ...(kinds.has("overlay") || kinds.has("trigger") ? ["the machines"] : []), ...(kinds.has("package") ? ["a package"] : [])].join(", ");
}

/** `p-wskc-rest`: where each one lives, where its steps show, and what steps cannot do. */
export function skillsRest(view) {
  const v = viewOf(view);
  const facts = (rows) => html`<ul class="wf-next">${rows.map(([icon, title, text]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`)}</ul>`;
  return card({ title: ui.REST_TITLE, body: ui.ways([
    v === null ? null : { icon: "folder", title: SKILLS_WORDS.rest, small: placesText(v) || null, body: placesHtml(view, v) },
    { icon: "eye", title: SKILLS_WORDS.steps, small: "a task, a run, the map", body: facts([
      ["bolt", "An automation's page", "the steps its skill declares, before any run"],
      ["issue", "A task", SKILLS_WORDS.task],
      ["runs", "A run", "done, now and not reached, against the list it pinned"],
      ["chain", "The Flows map", "a step's uses is a declared edge, not a guess from the text"],
    ]) },
    { icon: "info", title: SKILLS_WORDS.cannot, body: html`${facts([
      ["shield", "Change what a job may do", "they add no tool, stage, permission or gate"],
      ["git", "Change during a run", "read at the commit the job pins, before pi runs"],
      ["info", "Decide anything", "pi may skip or repeat one; progress stays advisory"],
    ])}<p class="wf-hint">At most 12 steps. An <code class="wf-mono">id</code> is a-z, 0-9 and dashes, up to 32; a name up to 64 characters; <code class="wf-mono">uses</code> names a skill.</p>` },
  ]) });
}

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

/** Its steps, one under the other as they run. */
function stepsHtml(skill) {
  const { steps } = skill;
  if (!Array.isArray(steps)) return line(stepCount(skill) > 0 ? `${plural(stepCount(skill), "step")} declared.` : { busy: `Its steps are still to come: ${SKILLS_WORDS.busy}`, loads: skill.unreadable === undefined ? "It declares no steps, so a run shows the phases pi names." : "Its steps can't be read, so a run shows the phases pi names." }[skill.state] ?? "No job runs this file as a skill.");
  return html`<ol class="nt-s">${steps.map((s, i) => html`<li><i class="st-i">${i + 1}</i><span><b>${s.name}</b>${s.uses ? html`<small>with ${s.uses}</small>` : null}</span></li>`)}</ol>`;
}

/** Whether a job or an agent may start a skill, `{ said, why }`: the gate reads one file, committed with the work, whatever another says. */
function aiText(row) {
  const { place, skill } = row;
  if (place.kind !== "repository" && place.kind !== "folder") return { said: "no", why: "A job or an agent starts only a skill committed with the work." };
  if (skill.ai) return { said: "yes", why: html`Its first lines say ${code("ai-trigger: allow")}.` };
  if (skill.file !== `${skill.name}/SKILL.md`) return { said: "no", why: html`A job or an agent starts only the file at ${code(`.pi/skills/${skill.name}/SKILL.md`)}.` };
  if (skill.state === "busy") return { said: "not known", why: "The machine was too busy to read the file." };
  return skill.state === "shut" ? { said: "not known", why: "The file did not open." } : { said: "no", why: html`Its first lines have no ${code("ai-trigger: allow")}.` };
}

/** How many of what starts the open skill stand beside its file. */
const OPENED_STARTERS = 8;

/** The id of the line that holds the open skill's file, which the link in its head leads to. */
const FILE_LINE = "skill-file";

/** `p-wskc-one`: one skill step by step, what starts it, who changed it last, and its file. */
export function skillOpened(view) {
  const v = viewOf(view);
  if (v === null) return html``;
  const row = chosenSkill(v, view.query);
  if (row === null) {
    const asked = view.query?.skill ?? null;
    return asked === null ? html`` : card({ title: asked, body: line(v.whole ? "No skill of that name is here." : "No skill of that name is in what was read so far.") });
  }
  const { place, skill } = row;
  const operator = view.role === "operator";
  const href = fileLink(row, view);
  const made = Date.parse(place.committedAt ?? "");
  const committed = place.kind === "repository" || place.kind === "folder";
  const sha = (place.commit ?? "").slice(0, 7);
  const commit = place.kind === "folder" ? `${sha} at its HEAD` : html`${sha}${place.branch ? ` on ${place.branch}` : ""}`;
  const changed = [Number.isFinite(made) ? timeHtml(made, view.now) : null, operator && place.author ? `by ${place.author}` : null].filter((x) => x !== null);
  const starters = row.startedBy.slice(0, OPENED_STARTERS).map((s) => {
    const called = s.kind === "step" ? v.rows.find((r) => r.skill.name === s.skill) : null;
    const to = s.kind === "step" ? (called ? rowHref(view, called, v.rows) : null) : hrefOf("trigger", { index: s.index });
    // Each on its own line: two links side by side read as one.
    return html`<div>${to === null ? starterText(view, s) : html`<a class="link" href="${to}">${starterText(view, s)}</a>`}</div>`;
  });
  const ai = aiText(row);
  return card({ title: skill.name, end: html`<a class="link" href="#${FILE_LINE}">Its file</a>`, body: html`${stepsHtml(skill)}${ui.setLines([
    { name: "Started by", value: startersText(view, row), strong: row.startedBy.length > 0, body: starters.length === 0 ? null : html`${starters}${row.startedBy.length > starters.length ? html`<div>and ${row.startedBy.length - starters.length} more</div>` : null}` },
    behindText(row) === null ? null : { name: "Where a job loads another", value: list(row.behind), body: line("The repository has its own skill of this name, and a job there loads that one.") },
    row.calls.length === 0 ? null : { name: "Uses", value: list(row.calls.slice(0, 2)) + (row.calls.length > 2 ? ` and ${row.calls.length - 2} more` : ""), body: html`${row.calls.map((name) => { const called = v.rows.find((r) => r.skill.name === name); return html`<div>${called === undefined ? name : html`<a class="link" href="${rowHref(view, called, v.rows)}">${name}</a>`}</div>`; })}` },
    { name: "pi may start it itself", value: ai.said, body: line(ai.why) },
    committed && changed.length > 0 ? { name: "Changed", value: changed.length === 2 ? html`${changed[0]}, ${changed[1]}` : changed[0], body: line(html`The newest commit that was read: ${commit}.`) } : null,
    { name: "Its file", value: skill.file === "?" ? "path not shown" : skill.file.split("/").at(-1), id: FILE_LINE, body: html`<p>${code(pathText(row))} in ${placeText(row)}</p>${operator ? frontHtml(row) : line(SKILLS_WORDS.viewer)}${href === null ? null : ui.outLink({ href, label: `Open in ${place.label}`, btn: ["sm"] })}` },
  ])}` });
}

/** How many places one trigger's page draws its skill's steps for; the rest are counted, and each project's Skills page has them. */
export const TRIGGER_STEPS_PLACES = 5;

/** The steps of one place's skill, as the WorkAutomation card opens Build to them (issue #1359, `automationChain`). */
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
 * What a trigger's skill declares in each place its jobs run (issue #1355), with the file and the commit, before any run: since
 * issue #1359 the WorkAutomation card's Inside Build, folded in an automation's chain (`automationChain`). Where the skill
 * declares none, does not read or is not found, that place says so in a line. `{ flow, steps, skill, body }`, `steps` the count
 * of the first place's steps where one declares them, or null for an agent's page, which draws none.
 */
export function triggerStepsParts(view) {
  const t = view?.data?.triggerSkills ?? null;
  if (t === null || view.role === "agent") return null;
  if (t.view === null) return { flow: t.flow, steps: null, skill: null, body: line("No project names a repository this trigger runs in, so its skill's steps are read only as a job starts.") };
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
  const declared = rows.filter((r) => r.skill.state === "loads" && r.skill.steps);
  return {
    flow: t.flow,
    steps: declared[0]?.skill.steps.length ?? null,
    skill: declared[0]?.skill.name ?? null,
    body: html`<div class="wf-stack">${declared.map((row) => insideHtml(view, row, t.projects))}${said.map(line)}${notes(view, v, { members: v.starts.every((s) => s.found !== null || v.places.some((p) => p.id === s.place && p.list === null)), again: RELOAD_TEXT }).map(noteLine)}${[...waiting, ...more].map(line)}</div>`,
  };
}
