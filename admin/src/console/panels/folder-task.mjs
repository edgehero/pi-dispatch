/**
 * A task with no forge on the pages (issue #1358, the WorkNewTask card's `p-wn-folder` and `p-wn-applied`): New task on a folder, and on the
 * task's own page what its run changed, with every way on from there.
 *
 * NEW TASK ON A FOLDER is the same dialog with the folder's own rows: no automation starts it, so a person picks one of the skills the folder's
 * last commit has and that may be started from here, and may have the work there that is not committed copied in. What the folder is comes from
 * the machine that has it, read as the page is opened (`look`); where no machine answered, the skill is written by its name and the
 * machine that takes the task judges it.
 *
 * WHAT A ROLE SEES. An operator alone sees a title, pi's words, the folder's name and the names of files. A viewer's and an agent's page have
 * the task's number, its project, where it stands and since when, and nothing else of it.
 */
import { FOLDER_KEPT_MS, FOLDER_TASK_ASK_MS, changeSetAside, folderAskedEnd, folderRunEnd, folderTaskAsks } from "@edgehero/pi-dispatch/folder-tasks";
import { localShort } from "@edgehero/pi-dispatch/local-item";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { AS_COMMITTED, BLOCKED_WORDS, MISFIT_WORDS, WORK_LEFT_WORDS, changeUnseen, folderLookRefusal, folderTaskState, keptPlace, keptUntil, leftWhat, misfitWay, sizeSaid, workLeft } from "../../folder-task-view.mjs";
import { html, linesOf } from "../html.mjs";
import { NEED_WHY } from "../needs-you.mjs";
import * as ui from "../kit.mjs";
import { turnsText } from "../../no-limit-words.mjs";
import { canAct, moneyHtml, plural } from "./common.mjs";
import { hrefTo } from "./overview.mjs";
import { TASK_DRAFT_WORDS, draftFields, draftNotes, draftOffer, draftShown, tile } from "./task-draft.mjs";
import { NEW_TASK_WORDS, box, closeHref, code, flow, keptHtml, limitHtml, limitOf, placePick, projectPick, props, ptag, step, whenHtml } from "./new-task.mjs";

/** The pages' words for a task with no forge, the card's, for the ledger and the tests. */
export const FOLDER_TASK_WORDS = Object.freeze({
  runsOn: "a copy of the folder, from its last commit",
  // Issue #1474: how long the sandbox of a run that asks waits, and what stands where its question was settled a moment ago.
  pause: "If pi asks",
  pauseLabel: "Hours its sandbox waits for your answer",
  pauseHint: "hours its sandbox waits, from 1 to 24; 0 closes it at once",
  pauseDoes: "If pi asks something, its sandbox waits that many hours for you, 0 to 24, and holds no slot. After that your answer starts one more run on its changes.",
  settled: "Waits for an answer, or for its machine to go on with it",
  settledDoes: "What pi asked was answered or withdrawn a moment ago, or could not be read just now. Its machine goes on within seconds of an answer, and this page follows by itself.",
  never: "The run never changes your folder: it works on the copy, and what it changed is kept for you to apply.",
  clean: "Everything in the folder is committed, so the copy holds all of it.",
  allStays: "What is not committed in the folder stays out of the copy.",
  unknown: "What is not committed in the folder could not be listed, so none of it can go along: the copy holds the last commit. Look at git's settings and ignore files there.",
  silent: "What is not committed there cannot be shown now, so none of it can go along: the copy holds the last commit.",
  over: "What is not committed in the folder is more than a copy takes (5,000 files, 512 MB), so none of it can go along. Commit it, or have git ignore what does not belong.",
  later: `No machine that has the folder answered just now. Write the skill by its name: the task waits ${FOLDER_TASK_ASK_MS / 60_000} minutes for one, and it says whether it may start.`,
  noRepo: "Not a git folder",
  waits: "Its change waits for you",
  along: "What goes along",
  back: "Put them back",
  putting: "They are being put back. This page says how that ended.",
  apply: "Apply to the folder",
  see: "See the change",
  hide: "Close the change",
  drop: "Drop it",
  again: "Run it again",
  note: "What you say to pi for this run",
  asLeft: "Your folder is as you left it.",
  applying: "It is being applied to the folder. This page says how that ended.",
  lost: (host) => `${host} began the Apply and was not heard of since. Once it is back it puts the folder as it was, or says here that all of it is in. What it copied of your files first stays there for 7 days.`,
});

const LOOK_TITLES = Object.freeze({ "no-repo": FOLDER_TASK_WORDS.noRepo, "no-commit": "No commit yet", "run-roots": "No run starts in that folder", allowance: "No run starts from here" });
/** Why no task can be made on the folder, as its tile, or null. */
function lookTile(look, name) {
  const why = folderLookRefusal(look, { name });
  return why === null ? null : tile(LOOK_TITLES[look.git === "ok" ? look.starts : look.git] ?? "No skill may be started there", `${why.charAt(0).toUpperCase()}${why.slice(1)}.`, { fix: true });
}

/**
 * pi's word on the skill, under it: the one it suggested, which the list then stands on, or that it found none. The browser script says it again
 * as the person picks another (`data-nt-skill`).
 */
function skillSaid(d, may) {
  if (d === null) return null;
  if (d.skill === undefined) return html`<p class="wf-hint">pi found ${may.length === 1 ? "that it does not fit, or was not sure" : "none that fits: pick one"}.</p>`;
  if (!may.some((s) => s.name === d.skill)) return html`<p class="wf-hint">pi suggested ${d.skill}, which does not let itself be started from here any more: pick one.</p>`;
  return html`<p class="wf-hint" data-nt-skill="${d.skill}"><span data-nt-skill-is="same">pi suggested this skill.</span><span data-nt-skill-is="other" hidden>You picked this one. pi suggested ${d.skill}.</span></p>`;
}
/** The skill: one of those the folder has that may be started from here, or its name where no machine said. `d` the draft the form is filled with. */
function skillRow(look, d) {
  if (look?.error) return html`${box({ name: "flow", label: "Skill", placeholder: "its name", value: d?.skill ?? null })}<p class="wf-hint">${FOLDER_TASK_WORDS.later}</p>`;
  const may = look.skills.filter((s) => s.may);
  const not = look.skills.length - may.length;
  return html`${may.length === 1 ? html`<span>the skill ${code(may[0].name)}</span><input type="hidden" name="flow" value="${may[0].name}">` : html`<select class="select" name="flow" aria-label="Skill">${d === null || may.some((s) => s.name === d.skill) ? null : html`<option value="" selected>pick one</option>`}${may.map((s) => html`<option value="${s.name}"${s.name === d?.skill ? html` selected` : null}>${s.name}</option>`)}</select>`}${skillSaid(d, may)}${not === 0 ? null : html`<p class="wf-hint">${plural(not, "more skill")} there ${not === 1 ? "does" : "do"} not let ${not === 1 ? "itself" : "themselves"} be started from here.</p>`}`;
}

/** Names in a row, each as code, and how many more there are. */
const namesHtml = (rows, more, of = (row) => html`<span class="code">${row.path}</span>`) => html`${rows.map((row, i) => html`${i === 0 ? null : ", "}${of(row)}`)}${more > 0 ? `, and ${more} more` : null}`;
/** What of the folder's uncommitted work a copy would have and what stays out of it, by name, under its tick; null where there is nothing to say. */
function workHtml(work) {
  const left = work.left.length + work.leftMore;
  if (work.count === 0 && left === 0) return null;
  const { out, outMore, as, asMore } = workLeft(work);
  const why = (l) => html`<span class="code">${l.path}</span> ${WORK_LEFT_WORDS[l.why]}`;
  const go = work.count === 0 ? null : html`<p class="wf-hint">${namesHtml(work.files, work.filesMore, (f) => html`<span class="code">${f.path}</span>${f.gone ? " (deleted)" : null}`)}.</p>`;
  return html`<details class="wf-fold"${work.count + left <= WORK_OPEN ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${FOLDER_TASK_WORDS.along}</b><span>${plural(work.count, "file")}${left === 0 ? null : `, and ${left} that ${left === 1 ? "stays" : "stay"}`}</span></summary><div class="wf-fold__b">${go}${out.length === 0 ? null : html`<p class="wf-hint"><b>Stays out:</b> ${namesHtml(out, outMore, why)}.</p>`}${as.length === 0 ? null : html`<p class="wf-hint"><b>What you changed stays out:</b> ${namesHtml(as, asMore, why)}. ${AS_COMMITTED}.</p>`}<p class="wf-hint">What git ignores stays out too.</p></div></details>`;
}
/** More names than this and the list is folded. */
const WORK_OPEN = 12;

/** The right side of the dialog on a folder. */
function folderSection(nt, view) {
  const { folder, look } = nt;
  const no = lookTile(look, folder.name);
  const work = look?.work ?? null;
  const d = draftShown(nt);
  const fields = draftFields(nt);
  const rows = [
    ["Title", html`<textarea class="wf-box wf-title" name="title" rows="1" aria-label="Title" required maxlength="255" autocomplete="off" placeholder="One line that says what is then different">${ui.textareaText(fields.title)}</textarea>`],
    ["Project", html`${ptag(view, nt.project.id)} ${nt.repositories.length + nt.project.folders.length > 1 ? placePick(nt) : html`<span>the folder ${folder.name}${look?.host ? `, on ${look.host}` : ""}</span>`}`],
    ["Kept as", `the next number of ${nt.project.id}, in pi-dispatch`],
    ...(no === null ? [["Picked up by", skillRow(look, d)]] : []),
    ["Runs on", FOLDER_TASK_WORDS.runsOn],
    ["Limit", limitHtml(limitOf({}, view))],
  ];
  const tick = (said) => html`<label class="wf-check"><input type="checkbox" name="uncommitted"> Copy its uncommitted work in too${said}</label>`;
  const uncommitted = no !== null ? null
    : look?.error ? html`<p class="wf-hint">${FOLDER_TASK_WORDS.silent}</p>`
      : work === null ? html`<p class="wf-hint">${FOLDER_TASK_WORDS.unknown}</p>`
        : work.over ? html`<p class="wf-hint">${FOLDER_TASK_WORDS.over}</p>${workHtml(work)}`
          : work.count === 0 ? html`<p class="wf-hint">${work.left.length === 0 ? FOLDER_TASK_WORDS.clean : FOLDER_TASK_WORDS.allStays}</p>${workHtml(work)}`
            : html`${tick(`: ${plural(work.count, "changed file")}`)}${workHtml(work)}`;
  const options = no !== null ? null : html`<details class="wf-fold" open><summary>${ui.icon("chev-r", { size: "sm" })}<b>${NEW_TASK_WORDS.options}</b><span>model, turns, image, waiting</span></summary><div class="wf-fold__b">${props([
    ["Model", box({ name: "model", label: "Model, as provider/model", placeholder: "the deployment's" })],
    ["Turns at most", box({ name: "maxTurns", label: "Turns at most", placeholder: "the deployment's", type: "turns", says: "Turns at most" })],
    ["Image", box({ name: "image", label: "Image", placeholder: "the deployment's", mono: true })],
    [FOLDER_TASK_WORDS.pause, box({ name: "pauseHours", label: FOLDER_TASK_WORDS.pauseLabel, value: "1", type: "int", says: FOLDER_TASK_WORDS.pauseLabel })],
  ])}<p class="wf-hint">An empty one is the deployment's own. A model needs a known price, and an image its pinned name.</p><p class="wf-hint">${FOLDER_TASK_WORDS.pauseDoes}</p></div></details>`;
  return html`<section class="wf-dlg__draft" id="p-wn-draft" aria-label="${d === null ? "The task" : "pi's draft"}"><h3 class="wf-h3">${d === null ? NEW_TASK_WORDS.task : html`${TASK_DRAFT_WORDS.heading} <span class="wf-pi wf-pi--sm" aria-hidden="true">pi</span>`}</h3>${props(rows)}${no}${d === null ? null : html`<div><h4 class="wf-h4">${TASK_DRAFT_WORDS.text}</h4><textarea class="wf-compose__t wf-box wf-grow wf-grow--4" name="body" rows="4" aria-label="${TASK_DRAFT_WORDS.text}">${ui.textareaText(fields.body)}</textarea></div>`}<div><h4 class="wf-h4">${NEW_TASK_WORDS.doneWhen}</h4><textarea class="wf-compose__t wf-box wf-grow wf-grow--3" name="doneWhen" rows="3" aria-label="${NEW_TASK_WORDS.doneWhen}" placeholder="${NEW_TASK_WORDS.doneWhenFor}">${ui.textareaText(fields.doneWhen)}</textarea></div>${draftNotes(nt)}${uncommitted}${options}<p class="wf-hint">${FOLDER_TASK_WORDS.never}</p></section>`;
}

/** New task's form on a folder of a project. */
export function folderForm(nt, view, next) {
  const { holds } = limitOf({}, view);
  const no = lookTile(nt.look, nt.folder.name) !== null;
  const draft = draftShown(nt);
  const hidden = html`<input type="hidden" name="project" value="${nt.project.id}"><input type="hidden" name="folder" value="${String(nt.folder.at)}" data-type="int">`;
  const foot = html`<div class="wf-dlg__f">${no ? null : html`<span class="muted">Creating it starts pi; its run ${holds === null ? "has no limit of its own" : html`holds up to ${moneyHtml(holds)}`}.</span>`}<a class="btn btn--sm btn--ghost" href="${closeHref(view)}" data-new-task-drop>Cancel</a>${no ? null : ui.btn({ type: "submit", kind: "primary", icon: "plus", label: NEW_TASK_WORDS.create })}</div>`;
  return html`<form class="wf-dlg__form" data-action="folder-task-create" data-new-task${draft === null ? null : html` data-nt-draft="${draft.id}"`} autocomplete="off">${hidden}<div class="wf-dlg__cols${draft === null ? "" : " wf-dlg__cols--drafted"}"><section class="wf-dlg__in" aria-label="Your words"><h3 class="wf-h3">${NEW_TASK_WORDS.words}</h3><textarea class="wf-compose__t wf-box"${draft === null ? html` name="body"` : null} rows="5" aria-label="${draft === null ? "The task" : "Your words"}" placeholder="${NEW_TASK_WORDS.wordsFor}" data-nt-words>${ui.textareaText(draftFields(nt).words)}</textarea>${projectPick(nt)}${draftOffer(nt, view)}${keptHtml(nt, view)}</section>${folderSection(nt, view)}</div>${next}${foot}</form>`;
}

/** What happens when it is created, on a folder. */
export function folderBefore(nt, view) {
  if (lookTile(nt.look, nt.folder.name) !== null) return html``;
  const on = nt.look?.host ?? "its machine";
  return html`<div class="wf-next2"><h3 class="wf-h3">${NEW_TASK_WORDS.next}</h3>${flow(html`${step(1, "folder", html`pi-dispatch keeps <b>the task</b>, as the next number of ${nt.project.id}. No forge is asked anything.`)}${step(2, "bolt", html`Your Create task starts pi on <b>a copy</b> of the folder, on ${on}. ${whenHtml(view)}`)}${step(3, "running", html`You see it under <b>Working</b>, with what pi does in words.`)}${step(4, "pr", html`What it changed lands in <b>In review</b>. You apply it to the folder, or drop it.`)}`)}</div>`;
}

// ---- on the board --------------------------------------------------------------------------------------------------------------------------

/** Why a run of such a task never started, or is over with nobody to say how (`FOLDER_TASK_WHY`), each a whole sentence for an operator. */
export const FOLDER_WHY_WORDS = Object.freeze({
  "no-host": `No machine that has the folder took it within ${FOLDER_TASK_ASK_MS / 60_000} minutes, so nothing started.`,
  "run-roots": "The machine that has the folder starts no run in it: add it, or a folder above it, to PI_DISPATCH_RUN_ROOTS there.",
  allowance: "The starts of this hour are used there (PI_DISPATCH_RUN_PER_HOUR): run it again in the next hour.",
  "no-repo": "The folder is not a git folder, or has no commit yet, so there was nothing to copy.",
  "no-skill": "The folder's last commit does not have that skill.",
  "not-allowed": "The skill does not let itself be started from here: its committed SKILL.md needs ai-trigger: allow.",
  settings: "An option of it is not one its machine takes.",
  login: "No machine that has the folder keeps the login this run is held to, so nothing started: a login stays on its machine. Put the folder on that machine too.",
  change: `The machine that keeps what this run goes on from did not take it within ${FOLDER_TASK_ASK_MS / 60_000} minutes, so nothing started. Run it again once that machine is back, or from the folder as it is.`,
  "change-login": "The machine that keeps what this run goes on from does not keep the login the run is held to, so nothing started: a login and a change stay on their machine. Run it again from the folder as it is, or use a login that machine has.",
  gone: "Its job was taken out of the line before it ended.",
});
/** Why an Apply left the folder as it was (`FOLDER_UNDONE_WHY`), after the file's name where one is known. */
const undoneSaid = ({ why, path }) => ({
  "write-failed": `${path ?? "A file"} could not be written, so all of it was put back and the folder is as it was.`,
  "host-stopped": "Its machine stopped in the middle of it, so all of it was put back and the folder is as it was.",
  changed: `${path ?? "A file"} changed in the folder after the preview, so nothing was written.`,
  "in-use": "A job was working in the folder itself, so nothing was written.",
  "folder-gone": "The folder is not there any more, or is in this project no longer, so nothing was written.",
  "run-roots": "Its machine lets no run start in the folder any more (PI_DISPATCH_RUN_ROOTS), so nothing was written.",
  "not-kept": "What the folder holds could not be copied first, so nothing was written: its machine has no room for it, or your uncommitted files are larger than it keeps (512 MB).",
  "no-answer": "Its machine did not begin in time, so nothing was written, and nothing will be unless you ask again.",
  "host-lost": "Its machine began and was not heard of since. Once it is back it puts the folder as it was, or says here that all of it is in.",
})[why];
/** The same of a putting back. */
const backSaid = (undone) => (undone.why === "changed" ? `${undone.path ?? "A file"} changed in the folder after the preview, so nothing was written over it.` : undoneSaid(undone));

/** How its last run ended, the same on its page, on its card and in Needs you (`folderRunEnd`). */
export const FOLDER_END_WORDS = Object.freeze({ unchanged: "pi changed nothing", unkept: "What pi changed was not kept", unfinished: "Its run did not finish", unstarted: "Its run did not start" });

/** What a card of such a task says now, from the facts every role may read: `{ icon, text }`, or null where its lane's own words hold. */
export function folderSaid(card) {
  const f = card?.folder ?? null;
  if (f === null || card.lane === "work" || card.asks.length > 0) return null;
  if (f.state === "closed") return null;
  if (f.state === "asked") return { icon: "hourglass", text: "Waits for the machine that has its folder" };
  if (f.state === "queued") return card.waits.length === 0 ? { icon: "hourglass", text: "In line" } : null;
  if (f.state === "change") return { icon: "pr", text: f.change.state !== "waiting" ? "Its change is being applied" : f.change.undone ? "Its change was not applied, and waits" : f.change.blocked ? "Its change cannot be applied from here" : f.change.partial ? "What it had changed when it stopped waits" : "Its change waits to be applied" };
  if (f.state === "question") return { icon: "hourglass", text: FOLDER_TASK_WORDS.settled };
  return { icon: "attention", text: FOLDER_END_WORDS[f.end] };
}
/** Why a run ended as it did, for an operator: its machine's own word, or the run record's, as their pages say it; null for none. */
function endedWhy(why, reason) {
  if (FOLDER_WHY_WORDS[why] !== undefined) return FOLDER_WHY_WORDS[why];
  if (typeof reason !== "string") return null;
  const said = explainReason(reason);
  return said.known ? `${said.sentence} ${said.next ?? ""}`.trim() : `Its run record says ${reason}.`;
}

/** Why such a task is in Needs you with nobody asked, as a Needs you item, for the board, its panel and Tasks' list. */
export function folderNeed(card, view, href, solid = true) {
  const { text } = folderSaid(card);
  // The run record's own reason, where the card's last run is this one; its machine's word otherwise. An operator's, as on a run's page.
  const why = operatorOf(view) && card.folder.end !== "unchanged" ? endedWhy(card.folder.why, card.last?.runId === card.folder.jobId ? card.last?.reason : undefined) : null;
  return { kind: "folder-ended", lead: `${text}.`, detail: why === null ? null : ui.withCode(why), why: NEED_WHY["folder-ended"], acts: href === null || !canAct(view) ? null : ui.btn({ href, kind: solid ? ["sm", "primary"] : ["sm"], icon: "chev-r", label: "Open the task" }) };
}
/** How it ended, in a word: one whose files a person had put back is as if it had not been applied. */
export const folderEnded = (card) => (card?.folder?.back ? "applied, then put back" : { applied: "applied to its folder", dropped: "dropped" }[card?.folder?.closed?.how] ?? null);

// ---- on its own page -----------------------------------------------------------------------------------------------------------------------------

const operatorOf = (view) => view?.role === "operator";
const sizeText = (bytes) => (bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`);
/** pi's words for the person, as text with its line breaks. */
const piSays = (said) => (said === undefined ? null : html`<p class="wf-say"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span> <span class="ny__body">${linesOf(said)}</span></p>`);
const actForm = (action, t, label, { kind = ["sm"], icon } = {}) => ui.actForm({ action, hidden: [["item", t.item]], label, kind, ...(icon && { icon }) });

/**
 * Another run of the task: what the person says for it, and where it starts. Where the change does not fit because of work in the folder that is not
 * committed, a run from the last commit meets the same file again: the form says so, and which tick leads out of it.
 */
function againForm(t) {
  const on = html`${t.change === null ? null : html`<label class="wf-check"><input type="checkbox" name="on" checked> Go on from what the last run changed</label>`}<label class="wf-check"><input type="checkbox" name="uncommitted"${t.uncommitted ? html` checked` : null}> Copy the folder's uncommitted work in too</label><p class="wf-hint">${t.change === null ? "Without it" : "Without the first"}, pi starts from the folder's last commit.${t.change === null ? null : " Where the change does not fit any more because of work that is not committed, take the first off and tick the second: pi then starts from the folder as it is."}</p>`;
  // Drawn closed: an open form holds the page still, as someone may be about to fill it in.
  return html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${FOLDER_TASK_WORDS.again}</b><span>with what you say to pi</span></summary><div class="wf-fold__b"><form class="wf-stack" data-action="folder-task-again" autocomplete="off"><input type="hidden" name="item" value="${t.item}"><input type="hidden" name="n" value="${String(t.run.n)}" data-type="int"><textarea class="wf-compose__t wf-box wf-grow wf-grow--3" name="note" rows="3" aria-label="${FOLDER_TASK_WORDS.note}" placeholder="Say what should be different."></textarea>${on}<label class="wf-check">${FOLDER_TASK_WORDS.pause}: ${box({ name: "pauseHours", label: FOLDER_TASK_WORDS.pauseLabel, value: String(t.pauseHours ?? 0), type: "int", says: FOLDER_TASK_WORDS.pauseLabel })} ${FOLDER_TASK_WORDS.pauseHint}</label><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], icon: "rerun", label: FOLDER_TASK_WORDS.again })}</div></form></div></details>`;
}

/** What an Apply or a putting back left to the person, kept and named: what a file held before something newer took its place, or what was written in one that was replaced already. */
const leftHtml = (t) => (t.left ?? []).map((l) => (l.gone ? html`<p class="wf-sys__l">${leftWhat(l)} was kept until ${dayHtml(l.at)}.</p>` : tile(l.late ? `${plural(l.files, "file")} of yours ${l.files === 1 ? "was" : "were"} saved at the last moment` : `Something newer stands in the place of ${plural(l.files, "file")} of yours`, html`${l.late ? `${l.files === 1 ? "It was" : "They were"} still open in a program, which wrote after ${l.files === 1 ? "it was" : "they were"} replaced. The folder has the new ${l.files === 1 ? "one" : "ones"}. What the program wrote` : `What you saved there meanwhile, or put there, was not touched. What ${l.files === 1 ? "it" : "they"} held before`} is kept on ${t.change?.host ?? t.host}, until ${dayHtml(l.at)}: ${l.paths.slice(0, 5).map((path, i) => html`${i === 0 ? null : ", "}<span class="code">${path}</span>`)}${l.files > 5 ? ` and ${l.files - 5} more` : null}. ${l.files === 1 ? "It is" : "They are"} in <span class="code">${keptPlace(t, l.id)}</span>, where <span class="code">kept.json</span> says which is which.`, { fix: true })));
/** What an Apply that did not go in had copied of the folder first, where that is much: it takes its room on the machine until its day. */
const copiesHtml = (t) => (t.copies ?? []).map((c) => html`<p class="wf-sys__l">${t.change?.host ?? t.host} copied ${plural(c.files, "file")}${sizeSaid(c.bytes)} before the Apply that did not go in. The copies stay until ${dayHtml(c.at)}, in <span class="code">${keptPlace(t, c.id)}</span>.</p>`);
/** Where a machine began an Apply and said nothing since: what becomes of it, and of what it copied first, whatever becomes of the task. */
const lostHtml = (t) => (t.change?.undone?.why !== "host-lost" ? null : tile("Not known how the folder stands", FOLDER_TASK_WORDS.lost(t.change.host), { fix: true }));
/** The day something kept since `at` goes. */
const dayHtml = (at) => {
  const till = new Date(Date.parse(at) + FOLDER_KEPT_MS);
  // A day and no clock: no time element, which the page's script writes out to the minute.
  return html`<span title="${`${till.toISOString().slice(0, 16).replace("T", " ")} UTC`}">${keptUntil(at)}</span>`;
};

/** `p-wn-back`, on its task once it is applied: what of the person's was kept, and the way back while it is. */
function keptHtmlOf(t, view) {
  const k = t.kept;
  if (k === undefined) return null;
  const files = `${plural(k.files, "file")} of yours`;
  const host = t.change.host;
  if (k.state === "back") return html`<p class="wf-say"><b>The folder is what it was before the Apply</b>: ${files} ${k.files === 1 ? "was" : "were"} put back, by ${k.by ?? "a person"}.</p>${k.stays === undefined ? null : html`<p class="wf-say"><b>${plural(k.stays.files, "new file")} of it ${k.stays.files === 1 ? "stays" : "stay"}</b>, since you went on in ${k.stays.files === 1 ? "it" : "them"}: ${namesHtml(k.stays.paths.slice(0, 5).map((path) => ({ path })), k.stays.files - Math.min(5, k.stays.paths.length))}.</p>`}`;
  if (k.state === "gone") return html`<p class="wf-sys__l">${files} ${k.files === 1 ? "was" : "were"} kept until ${dayHtml(k.at)}.</p>`;
  const added = k.added === undefined ? "" : `, and takes away the ${plural(k.added, "new file")} it added. One you went on in stays, and is named`;
  const named = k.paths ?? [];
  return html`<p class="wf-say"><b>${files} ${k.files === 1 ? "was" : "were"} kept</b> on ${host}${sizeSaid(k.bytes)}, until ${dayHtml(k.at)}, with the work in ${k.files === 1 ? "it" : "them"} that was not committed${named.length === 0 ? null : html`: ${namesHtml(named.map((path) => ({ path })), k.files - named.length)}`}.</p>${k.undone ? tile("They were not put back", html`${backSaid(k.undone)} Your files stay kept, in <span class="code">${keptPlace(t, k.id)}</span>, where <span class="code">kept.json</span> says which is which.`, { fix: true }) : null}${k.state !== "kept" ? html`<p class="wf-sys__l">${FOLDER_TASK_WORDS.putting}</p>` : canAct(view) ? html`<div class="tk__acts" data-slot-here>${actForm("folder-task-put-back", t, FOLDER_TASK_WORDS.back)}</div>` : null}<p class="wf-hint">Put them back makes the folder what it was before the Apply${added}. It is refused, and nothing is written, where one of these files changed since. One that is as your last commit has it is written over, and the preview names it: git has it.</p>`;
}

/** `p-wn-applied`, on its task: what pi changed, and what a person does with it. */
function changeHtml(t, view) {
  const c = t.change;
  const act = canAct(view);
  const smaller = c.was - c.bytes;
  const size = smaller === 0 ? "" : ` ${sizeText(Math.abs(smaller))} ${smaller > 0 ? "less" : "more"}.`;
  // With the change open, Apply stands there, where it is known whether it fits; that part is drawn once, so after a try it is here again.
  const open = view.query?.change === true;
  const seeAt = hrefTo(view, "task", { item: t.item, change: open ? null : "1" });
  const blocked = c.blocked.length === 0 ? null : tile("It cannot be applied from here", html`${c.blocked.slice(0, 5).map((b) => html`${b.path === "." ? BLOCKED_WORDS[b.why].replace(/^./, (x) => x.toUpperCase()) : html`<span class="code">${b.path}</span> ${b.why === "too-many" ? "is past the 1,000 files a change may hold" : BLOCKED_WORDS[b.why]}`}. `)}${c.blocked.length > 5 || c.blockedMore > 0 ? `And ${c.blocked.length - Math.min(5, c.blocked.length) + (c.blockedMore ?? 0)} more. ` : null}Run it again and say so.`, { fix: true });
  const waiting = c.state === "waiting";
  return html`<p class="wf-say"><b>${plural(c.files, "file")} changed.</b>${size} ${FOLDER_TASK_WORDS.asLeft}</p>${piSays(t.said)}${c.partial ? tile("Its run did not finish", "This is what it had changed by then. Look at it before you apply it.", { fix: true }) : null}${c.undone ? tile("It was not applied", `${undoneSaid(c.undone)} The change stays kept.`, { fix: true }) : null}${leftHtml(t)}${copiesHtml(t)}${blocked}${waiting ? null : html`<p class="wf-sys__l">${FOLDER_TASK_WORDS.applying}</p>`}<div class="tk__acts" data-slot-here>${act && waiting && blocked === null && (!open || c.undone) ? actForm("folder-task-apply", t, FOLDER_TASK_WORDS.apply, { kind: open || c.undone?.why === "changed" ? ["sm"] : ["sm", "primary"], icon: "done" }) : null}<a class="btn btn--sm" href="${seeAt}${open ? "" : "#p-wt-change"}">${ui.icon("eye", { size: "sm" })}${open ? FOLDER_TASK_WORDS.hide : FOLDER_TASK_WORDS.see}</a>${act && waiting ? actForm("folder-task-drop", t, FOLDER_TASK_WORDS.drop, { kind: ["sm", "ghost"] }) : null}</div><p class="wf-hint">Applying is a person's, after a preview that lists the files. Nothing is written where the folder has changed in the same files since; the change stays kept.</p>${act && waiting ? againForm(t) : null}`;
}

/**
 * What happens on a task pi-dispatch keeps itself, for its page's first part: `{ title, sub, body }`, or null where the page's own words for
 * its lane hold (a run at work, a run in line). An operator reads the task; everyone else its facts.
 */
export function folderAsk(view, card) {
  const got = view.data?.folderTask ?? null;
  const t = operatorOf(view) ? got?.task ?? null : null;
  if (t === null) {
    const said = folderSaid(card);
    const ended = folderEnded(card);
    if (said === null && ended === null) return null;
    return { title: null, sub: null, body: html`<p class="wf-sys__l">${ended === null ? `${said.text}.` : `It was ${ended}.`}${card?.folder?.kept > 0 ? ` ${plural(card.folder.kept, "file")} of a person's ${card.folder.kept === 1 ? "was" : "were"} kept.` : null}${operatorOf(view) && got?.unreadable ? " What pi changed and said could not be read. The next refresh tries again." : null}</p>` };
  }
  const state = folderTaskState(t);
  const act = canAct(view);
  if (state === "asked") return { title: "In line", sub: null, body: html`<p class="wf-sys__l">It waits for the machine that has the folder. One takes it within ${FOLDER_TASK_ASK_MS / 60_000} minutes of your Confirm, or this page says that none did.</p>` };
  if (state === "queued") return null;
  // Issue #1474: its open question is drawn by the page itself (`requestFull`), so this is one that was answered or withdrawn a moment ago.
  if (state === "question") return { title: FOLDER_TASK_WORDS.settled, sub: null, body: html`<p class="wf-sys__l">${FOLDER_TASK_WORDS.settledDoes}</p>` };
  if (state === "change") return { title: FOLDER_TASK_WORDS.waits, sub: null, body: changeHtml(t, view) };
  const drop = act ? html`<div class="tk__acts" data-slot-here>${actForm("folder-task-drop", t, FOLDER_TASK_WORDS.drop, { kind: ["sm", "ghost"] })}</div>` : null;
  // What holds now comes first: its files went back, so the folder has nothing of it but what the person went on in.
  if (t.kept?.state === "back") return { title: "Done", sub: null, body: html`${keptHtmlOf(t, view)}<p class="wf-sys__l">It had been applied before that: ${plural(t.change.files, "file")}, by ${t.closed.by ?? "a person"}.</p>${piSays(t.said)}${leftHtml(t)}${copiesHtml(t)}` };
  if (state === "closed") return { title: "Done", sub: null, body: html`<p class="wf-say"><b>${t.closed.how === "applied" ? `${plural(t.change.files, "file")} applied to the folder` : "Dropped"}</b>, by ${t.closed.by ?? "a person"}.${t.closed.how === "applied" ? " Nothing was committed: that is yours." : t.change?.undone?.why === "host-lost" ? null : " The folder is as it was."}</p>${t.closed.how === "applied" ? null : lostHtml(t)}${piSays(t.said)}${keptHtmlOf(t, view)}${leftHtml(t)}${copiesHtml(t)}` };
  const end = folderRunEnd(t);
  const why = end === "unchanged" ? null : end === "unkept" ? `What it changed could not be kept on ${t.host ?? "its machine"}: look at its disk.` : endedWhy(t.run.why, t.run.reason) ?? `${FOLDER_END_WORDS[end]}.`;
  return {
    title: FOLDER_END_WORDS[end], sub: null,
    body: html`${piSays(t.said)}${why === null ? t.said === undefined ? html`<p class="wf-sys__l">It ended without a change and without a word. Say more, and run it again.</p>` : null : html`<p class="wf-say">${ui.withCode(why)}</p>`}${leftHtml(t)}${copiesHtml(t)}${act ? againForm(t) : null}${drop}`,
  };
}

/**
 * What pi changed so far on a task it asks something on (issue #1474), below the question, for the operator who answers it: whether there is
 * anything to go on from, a look at it, and Drop, the one thing besides an answer that a person may do. Null where the task does not wait on a
 * question, or was not read.
 */
export function folderSoFar(view) {
  const t = operatorOf(view) ? view.data?.folderTask?.task ?? null : null;
  if (t === null || folderTaskAsks(t) === null) return null;
  const c = t.change;
  const open = view.query?.change === true;
  const lost = folderAskedEnd(t);
  const aside = c !== null && changeSetAside(t);
  // While the sandbox waits, a change that is here is an earlier run's: its own is not known yet.
  const earlier = c !== null && (aside || t.run.state !== "ended" || lost !== null);
  const said = t.run.state !== "ended" ? "Its sandbox waits with what it did. That is shown here once the sandbox closes."
    : lost !== null ? `${lost === "unkept" ? `What it changed could not be kept on ${t.host ?? "its machine"}, so no run goes on from it.` : "Its run did not end well, so whether it changed anything is not known."}${c === null ? "" : " What an earlier run changed is still here."}`
    : c === null ? "It changed nothing yet."
      : aside ? "The run that asked began from the folder as it is, and nothing it changed is kept. The next one begins there too, unless you pick another start with your answer." : null;
  const see = c === null ? null : html`<a class="btn btn--sm" href="${hrefTo(view, "task", { item: t.item, change: open ? null : "1" })}${open ? "" : "#p-wt-change"}">${ui.icon("eye", { size: "sm" })}${open ? FOLDER_TASK_WORDS.hide : FOLDER_TASK_WORDS.see}</a>`;
  const drop = canAct(view) ? actForm("folder-task-drop", t, FOLDER_TASK_WORDS.drop, { kind: ["sm", "ghost"] }) : null;
  return {
    title: "What pi did so far", sub: null,
    body: html`${said === null ? null : html`<p class="wf-say">${said}</p>`}${c === null ? null : html`<p class="wf-say"><b>${earlier ? `Run ${c.n} changed ${plural(c.files, "file")}.` : `${plural(c.files, "file")} changed.`}</b> ${FOLDER_TASK_WORDS.asLeft} ${aside ? "It stays kept until a later run has something in its place. To apply it, withdraw the question first." : "You can apply it once the question is answered or withdrawn."}</p>`}${piSays(t.said)}${see === null && drop === null ? null : html`<div class="tk__acts" data-slot-here>${see}${drop}</div>`}`,
  };
}

/** The facts of such a task that a forge's item has otherwise: `[[term, value]]`. */
export function folderFacts(view) {
  const t = operatorOf(view) ? view.data?.folderTask?.task ?? null : null;
  if (t === null) return [];
  const own = t.options ?? {};
  return [
    ["Folder", html`${t.folder.split("/").filter(Boolean).at(-1) ?? t.folder}${t.host ? `, on ${t.host}` : ""}`],
    ["Runs on", `${FOLDER_TASK_WORDS.runsOn}${t.uncommitted ? ", with its uncommitted work" : ""}`],
    ["Skill", code(t.flow)],
    ...(Object.keys(own).length === 0 ? [] : [["Its own options", [own.model === undefined ? null : `${own.provider}/${own.model}`, own.maxTurns === undefined ? null : turnsText(own.maxTurns), own.image === undefined ? null : `image ${own.image}`].filter((x) => x !== null).join("; ")]]),
  ];
}

/** What the person wrote, folded: a task with no forge has no other place to read it. */
export function folderWords(view) {
  const t = operatorOf(view) ? view.data?.folderTask?.task ?? null : null;
  if (t === null || (t.body === undefined && t.run.note === undefined)) return null;
  return html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>The task in your words</b><span>what pi gets</span></summary><div class="wf-fold__b">${t.body === undefined ? null : html`<p class="ny__body">${linesOf(t.body)}</p>`}${t.run.note === undefined ? null : html`<h4 class="wf-h4">For run ${String(t.run.n)}</h4><p class="ny__body">${linesOf(t.run.note)}</p>`}</div></details>`;
}

const LINE_KINDS = Object.freeze({ at: "d-gap", add: "d-add", del: "d-del", same: "d-ctx" });
const LINE_WORDS = Object.freeze({ add: "added: ", del: "removed: " });
/** One file of a change, folded: its name, what happened to it, how it stands to the folder now, and its lines. */
function fileHtml(f, misfit, open) {
  const how = { added: "new", changed: "changed", deleted: "deleted", mode: f.exec === true ? "may be run now" : "may not be run any more" }[f.how];
  const sizes = `${f.was === null ? "" : `${sizeText(f.was)} before, `}${f.now === null ? "gone now" : `${sizeText(f.now)} now`}`;
  const none = f.how === "mode" ? "Its text is the same."
    : f.unkept ? `Too large to keep: ${sizes}. It is not here to look at, and another run starts without it.`
      : f.binary ? `No text: ${sizes}.`
        : f.large || (f.cut && f.lines.length === 0) ? `Not shown: too much to show here, ${sizes}.`
          : f.gone ? `What it was is not at hand any more: ${sizes}.`
            : f.lines.length === 0 ? "It is empty." : null;
  return html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b class="code">${f.path}</b><span>${how}${f.lines.length === 0 ? null : `, ${f.added} in, ${f.removed} out`}${misfit === null ? null : html`, <b>${MISFIT_WORDS[misfit] ?? "does not fit any more"}</b>`}</span></summary><div class="wf-fold__b">${none === null ? html`<div class="diff" role="region" tabindex="0" aria-label="${f.path}"><div class="diff__b">${f.lines.map(([kind, text]) => html`<span class="${LINE_KINDS[kind]}">${LINE_WORDS[kind] === undefined ? null : html`<i class="sr">${LINE_WORDS[kind]}</i>`}${text}</span>`)}</div></div>${f.cut ? html`<p class="wf-hint">Only its first part is shown.</p>` : null}` : html`<p class="wf-hint">${none}</p>`}</div></details>`;
}

/** `p-wt-change`: every file of a change, line by line, as its machine read it when the page was opened. Drawn once, and never by the stream. */
export function folderChange(view) {
  if (!operatorOf(view) || view.query?.change !== true) return null;
  const got = view.data?.folderChange ?? null;
  const t = view.data?.folderTask?.task ?? null;
  if (t?.change === null || t === null || t.closed) return null;
  const body = got === null || got.error ? tile("The change cannot be shown now", `It is kept on its machine: ${changeUnseen(got?.error ?? "folder-unread", t.change.host)}. Reload to try again.`, { fix: true })
    : got.change.files === null ? tile("Too much to show here", `${plural(t.change.files, "file")}: more than one page holds.`)
    : html`${got.change.misfits.length === 0 ? html`<p class="wf-hint">It fits the folder as it was when this page was opened. Lines are shown as they are; a character that cannot be seen is written as its number.</p>` : tile("It does not fit the folder any more", `${plural(got.change.misfits.length + got.change.misfitsMore, "file")} ${got.change.misfits.length + got.change.misfitsMore === 1 ? "is" : "are"} not as pi found ${got.change.misfits.length + got.change.misfitsMore === 1 ? "it" : "them"}. Nothing is written until it fits. ${got.change.misfits[0]?.why === "case" ? `${misfitWay(got.change)}.` : "Run the task again with the folder's uncommitted work, and not on from the last change: pi then starts from the folder as it is. A run from the last commit would meet the same file."}`, { fix: true })}${canAct(view) && t.change.state === "waiting" && !t.change.undone && t.change.blocked.length === 0 ? html`<div class="tk__acts" data-slot-here>${actForm("folder-task-apply", t, FOLDER_TASK_WORDS.apply, { kind: got.change.misfits.length === 0 ? ["sm", "primary"] : ["sm"], icon: "done" })}</div>` : null}${got.change.files.map((f, i) => fileHtml(f, got.change.misfits.find((m) => m.path === f.path)?.why ?? null, i < 3))}`;
  return html`<section id="p-wt-change" aria-label="The change"><div class="wf-card"><div class="wf-card__h"><h2>The change</h2><span class="wf-card__sub">what pi changed, against the folder as it found it</span></div>${body}</div></section>`;
}

