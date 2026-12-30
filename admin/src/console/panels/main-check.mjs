/**
 * Whether main works, on a page (issue #1581, the WorkAfterMergeCalm card).
 *
 *   mainWay      main's line on a project's Overview, which opens the page about it (`project-main.mjs`).
 *   p-wam-main   on the automation's own page, its repository whole: works or fails and since
 *                when, what fixes it, the merges that wait, and the newest merges with what their test said. No automation, no card.
 *   Home         one line while main fails somewhere (`homeMainLine`), and none while it works.
 *
 * `main-check-view.mjs` decides what a reader may hold: a viewer's and an agent's facts have no name of a test, no title and no person.
 *
 * NEVER "WORKS" FROM SILENCE. Only a test that answered says it, with its commit and its time. What was not read, or gave no answer, says so.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { mainGaveUp, mainRowsFor, mainTests } from "../../main-check-view.mjs";
import { listed, shortRef } from "../../words.mjs";
import { testComes } from "@edgehero/pi-dispatch/main-check";
import { ageText, changesOffered, clockHtml, count, durText, exactTimeHtml, plural, runLink } from "./common.mjs";
import { card, line, operatorOf, youOf } from "./project-list-parts.mjs";

export const MAIN_CARD_WORDS = Object.freeze({
  title: "main",
  unread: "Whether main works could not be read, so nothing here says that it does. The next refresh tries again.",
  notSeen: "The worker has not looked at it yet. It looks once a minute while it runs.",
  first: "Not tested yet. The next merge that changes a file it names asks for the first test.",
  gaveUp: "Its last test gave no answer and is not tried again, so whether it works is not known. The next merge asks for one.",
  quiet: "Its last test gave no answer. That says nothing of main, and it is tried again.",
  off: "This automation is off, so nothing tests main and no merge waits for it.",
  noFix: "Its automation names nothing that fixes main, so a person does.",
  noHold: "Its automation holds no merge back.",
  oneTask: "One task, however often main is tested.",
  foot: "You are asked only if its rounds do not fix it.",
  footViewer: "A person is asked only if its rounds do not fix it.",
  lacks: "The word on open pull requests could not be written: pi-dispatch lacks the right to write a commit status there.",
});
const W = MAIN_CARD_WORDS;

/** Why no task fixes main, and what follows. */
const NOT_FIXED = Object.freeze({
  "no-project": "The repository is in no project, which a task needs. It is asked for again at every look.",
  "no-automation": "No automation starts on the label it names. Add one, or name another.",
  "automation-off": "The automation that would fix it is off, or cannot take a task. Switch it on, or name another.",
  "too-many": "Too many tasks wait to be opened. It is asked for again at every look.",
});
/** What a person is asked, by why. */
const ASKED = Object.freeze({
  rounds: "its rounds did not fix it", "no-word": "the fix is merged, and its test gave no answer", stopped: "the work to fix it was stopped", "not-started": "no run started to fix it",
  refused: "that merge could not be taken out by itself", taken: "it still fails with that merge taken out", "take-closed": "the pull request that takes the merge out was closed", fault: "each run to fix it was stopped by a fault", closed: "it still fails, though a merge or a commit closed its task",
});
const LEFT = Object.freeze({ closed: "Its task was closed by a person", withdrawn: "Its question was taken back", "let-go": "A person let merges go on" });
/** A merge's test: its tone and its word. */
const TESTS = Object.freeze({ passed: ["ok", "Works"], failed: ["failed", "Fails"], mended: ["ok", "Works again"], "not-needed": ["idle", "Not needed"], waiting: ["idle", "Not tested yet"] });

const short = (sha) => (typeof sha === "string" ? html`<span class="code">${sha.slice(0, 7)}</span>` : "a commit");
const pill = (tone, words) => html`<span class="wq-pill tone-${tone}">${words}</span>`;
const li = (tone, word, title, small, act = null) => html`<li>${pill(tone, word)}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span>${act}</li>`;
export const mainBranchOf = (r) => r.branch ?? "main";
export const taskRef = (r) => `${r.forge}:${r.repo}#${r.fix.number}`;
const open = (href, label = "Open") => ui.btn({ href, kind: ["sm", "ghost"], icon: "chev-r", label });
const orText = (list) => { const names = list.map((n) => `#${n}`); return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`; };
const numbersText = (list) => listed(list.map((n) => `#${n}`));

/** The row of a job in the page's own snapshot: `{ running, since }`, or null where it neither waits nor runs there. */
function jobOf(view, id) {
  const s = view.data?.snapshot;
  if (id === null) return null;
  const run = (Array.isArray(s?.active) ? s.active : []).find((row) => row?.jobId === id);
  if (run !== undefined) return { running: true, since: Number.isSafeInteger(run.startedAt) ? run.startedAt : Date.parse(run.startedAt ?? "") || null };
  return (Array.isArray(s?.waiting?.rows) ? s.waiting.rows : []).some((row) => row?.jobId === id) ? { running: false, since: null } : null;
}

/** What tests it now, or null: the one that runs, the one in line, or the one that is owed. */
export function testing(r, view) {
  if (r.run !== null) {
    const link = r.run.jobId === null ? "Its test" : html`<a class="link" href="${hrefOf("run", { id: r.run.jobId })}">Its test</a>`;
    // How long it runs is its job's to say: what is kept here is when it was asked for.
    const job = jobOf(view, r.run.jobId);
    const since = job?.since ?? null;
    // One that began and waits again, for a fault or a pause, says why on its own page.
    if (r.run.began && job?.running === false) return html`${link} waits in line.`;
    if (r.run.began) return html`${link} of ${short(r.run.sha)} runs${since !== null ? ` for ${ageText(view.now - since)}` : ""}.`;
    return html`${link} is in line. Merges go on meanwhile: only a failed test holds them.`;
  }
  if (!r.wanted) return null;
  if (r.proof === "checks") return "Its checks are read once a minute, until they are done.";
  return r.notBefore !== null && r.notBefore > view.now ? html`Its last test gave no answer. It is tested again at ${clockHtml(r.notBefore, view.now)}.` : "A test of its newest commit is asked for.";
}

/** The button that asks for a test of main, or null where a test comes already or none can. A goal that waits for its proof has it too (issue #1723). */
export const testNow = (r, view, label = r.proof === "checks" ? "Read its checks again" : "Test main now", kind = ["sm", "ghost"]) => (!changesOffered(view) || r.off || r.seen === null || testComes({ run: r.run, want: r.wanted ? true : null, notBefore: r.notBefore }, view.now) ? null : ui.actForm({ action: "main-test", hidden: [["id", r.id]], label, kind, icon: r.proof === "checks" ? "rerun" : "play" }));
export const goOn = (r, view, on, label = on ? "Let them go on" : "Hold them again") => (changesOffered(view) ? ui.actForm({ action: "main-let-go", hidden: [["id", r.id], ["on", on, "json"]], label, kind: on ? ["sm"] : ["sm", "ghost"] }) : null);

/** Who fixes main while it fails, as one line. */
export function fixLine(r, view) {
  const f = r.fix;
  if (!r.fixes) return li("idle", "Nobody asked", "What fixes main", W.noFix);
  if (f === null || f.word === "opening") {
    const again = f?.why == null ? null : f.unsure ? "The forge did not answer whether its task was opened. It is asked for again." : html`Its task could not be opened (<span class="code">${f.why}</span>). It is asked for again within an hour.`;
    return li(again === null ? "running" : "attention", again === null ? "pi fixes it" : "No task yet", `A task to fix ${mainBranchOf(r)}`, again ?? "It is being opened, and goes first in line.");
  }
  if (f.word === "not") return li("attention", "Nobody fixes it", `No task to fix ${mainBranchOf(r)}`, NOT_FIXED[f.why] ?? "Its task could not be opened. It is asked for again at every look.");
  const ref = taskRef(r);
  const task = open(hrefOf("task", { item: ref }));
  const title = shortRef(ref);
  if (f.word === "take-out") return li("attention", `Waits for ${youOf(view)}`, html`${f.pullRequest === null ? "A pull request" : `#${f.pullRequest}`} takes ${f.takes === null ? "a merge" : `#${f.takes}`} out again`, "Merge it to undo that change. pi-dispatch merges nothing itself.", task);
  if (f.word === "asks") return li("attention", `Waits for ${youOf(view)}`, html`${title} asks what should happen`, `${capital(ASKED[f.why] ?? "it goes no further by itself")}.`, task);
  if (f.word === "left") return li("idle", "Nobody fixes it", LEFT[f.why] ?? LEFT.closed, `Nothing more is opened or asked until ${mainBranchOf(r)} works again.`, task);
  if (f.retest) return li("running", "Tested again", title, "A person asked for one more test before anything else follows.", task);
  const job = jobOf(view, f.jobId);
  const round = f.round === null || f.of === null ? "" : `round ${f.round} of ${f.of}`;
  const at = job === null ? null : job.running ? `running${job.since === null ? "" : ` ${durText(view.now - job.since)}`}` : "first in line";
  const fault = f.fault === null || f.fault.reason === null ? null : `A fault stopped its last run (${f.fault.reason}), which used no round.`;
  const pull = job === null && f.pullRequest !== null ? `#${f.pullRequest} is its pull request` : null;
  return li("running", "pi fixes it", title, `${capital([at, round, pull].filter((w) => w !== null && w !== "").join(", "))}. ${fault ?? W.oneTask}`, task);
}
const capital = (text) => (text === "" ? "" : `${text.charAt(0).toUpperCase()}${text.slice(1)}`);

/** The merges it holds back, and everything that goes on, as lines. */
export function holdLines(r, view) {
  if (!r.hold) return [li("ok", "Goes on", "Every merge", W.noHold)];
  const numbers = r.waits.map((w) => w.number).filter((n) => n !== null);
  const more = r.waiting - numbers.length;
  const named = numbers.length === 0 ? "" : `: ${numbersText(numbers)}${more > 0 ? ` and ${count(more)} more` : ""}`;
  const rest = li("ok", "Goes on", "Everything else", "Merges of other files, and all work on tasks. What a person merges on the forge is never held.");
  if (r.letGo) return [li("attention", "Goes on", "Merges of the same files", `A person let them. They wait again after its next good test.`, goOn(r, view, false)), rest];
  return [li("attention", "Waits", r.waiting === 0 ? "Merges of the same files" : `${plural(r.waiting, "merge")}${named}`, r.waiting === 0 ? "None waits now. One that comes waits until main works." : `They change files the test looks at. ${r.waiting === 1 ? "It goes" : "They go"} on${r.waiting === 1 ? "" : " in this order"} once main works.`, goOn(r, view, true)), rest];
}

/** One merge and what its test said. A live load is one for everybody, so its title and who opened it are an operator's to read here too. */
export function mergeLi(r, m, view) {
  const { title, by } = operatorOf(view) ? m : { title: null, by: null };
  const running = m.test === "waiting" && mainTests(r, m.number);
  const [tone, word] = running ? ["running", "Testing"] : m.test === "waiting" && mainGaveUp(r) ? ["idle", "Not known"] : TESTS[m.test];
  const said = m.test === "not-needed" ? " It changed no file the test looks at." : m.test === "mended" ? ` ${capital(mainBranchOf(r))} failed with it, and a later test passed.` : "";
  return li(tone, word, html`#${String(m.number)}${title === null ? null : ` ${title}`}`, html`${by === null ? "Merged" : `Opened by ${by}, merged`} ${m.at === null ? "at a time that is not known" : clockHtml(m.at, view.now)}.${said}`);
}
function mergesHtml(r, view) {
  if (r.merges.length === 0) return null;
  return html`<ul class="wq-lines">${r.merges.map((m) => mergeLi(r, m, view))}</ul>${r.more > 0 ? line(`${count(r.more)} older ${r.more === 1 ? "merge is" : "merges are"} kept and not listed.`) : null}`;
}

/** `main fails since 14:51`, what does not work, and what it may have come in with. What does not work is told an operator, and counted for everyone else. */
export function failsBanner(r, view) {
  const n = r.tested?.count ?? 0, told = operatorOf(view) && r.failed !== null ? r.failed : [];
  const from = [...r.came].sort((a, b) => b - a);
  const what = told.length > 0 ? `${told.slice(0, 3).join("; ")}${told.length > 3 || r.tested?.more ? `; and ${r.tested?.more ? "more" : `${count(told.length - 3)} more`}` : ""}.` : n > 0 ? `${r.tested?.more ? "At least " : ""}${plural(n, "thing")} ${n === 1 ? "does" : "do"} not work.` : "Its test failed.";
  const came = from.length === 0 ? "" : ` It came in with ${orText(from.slice(0, 4))}${from.length > 4 ? ` or one of ${count(from.length - 4)} more` : ""}.`;
  const failed = html`${what}${came}${r.tested?.runId ? html` ${runLink(r.tested.runId)}` : null}`;
  return ui.banner({ status: "failed", title: html`${mainBranchOf(r)} fails since ${r.since === null ? "a time that is not known" : exactTimeHtml(r.since)}`, body: failed });
}

/** How one stands that does not fail: with which commit it works, or why that is not known. */
export function standsHtml(r, view) {
  const say = (words) => html`<p class="wdk-n">${words}</p>`;
  const stands = r.word === "works" ? html`<b>Works</b> with ${short(r.tested?.sha)}, tested at ${r.tested?.at === null || r.tested === null ? "a time that is not known" : clockHtml(r.tested.at, view.now)}` : mainGaveUp(r) ? W.gaveUp : r.tries > 0 ? W.quiet : W.first;
  const later = r.word === "works" && r.tries > 0 ? line(mainGaveUp(r) ? "The test of a later commit gave no answer and is not tried again, so whether that one works is not known." : "The test of a later commit gave no answer, and it is tried again.") : null;
  return html`${say(stands)}${later}`;
}

/** One repository whole, as its automation's own page has it. */
function block(r, view) {
  const lacks = r.lacks === true && r.status ? line(W.lacks) : null;
  const acts = (form) => (form === null ? null : html`<div class="tk__acts">${form}</div>`);
  if (r.off) return html`${line(W.off)}`;
  if (r.word === "unread") return html`${line(W.unread)}`;
  if (r.word === "new") return html`${line(W.notSeen)}`;
  const now = testing(r, view);
  if (r.word === "fails") {
    const quiet = r.fixes && (r.fix === null || (["opening", "works"].includes(r.fix.word) && r.fix.why === null));
    return html`${failsBanner(r, view)}<ul class="wq-lines">${fixLine(r, view)}${holdLines(r, view)}</ul>${now === null ? null : line(now)}${quiet ? line(`Nothing here needs ${youOf(view)}. ${operatorOf(view) ? W.foot : W.footViewer}`) : null}${lacks}${acts(testNow(r, view, r.proof === "checks" ? undefined : "Test it again"))}${r.merges.length === 0 ? null : foldHtml("Its newest merges", mergesHtml(r, view), { sub: plural(r.merges.length, "merge") })}`;
  }
  return html`${standsHtml(r, view)}${now === null ? null : line(now)}${lacks}${mergesHtml(r, view)}${acts(testNow(r, view))}`;
}

/** What stands beside a card's title: how its merges are listed, where it lists them. */
const subOf = (r) => (r.off || r.word === "fails" || ["unread", "new"].includes(r.word) || r.merges.length === 0 ? null : "newest merge first");
/** The facts of the page, or null where this console reads none. */
export const mainFactsOf = (view) => view?.data?.mainChecks ?? null;

/** How one stands, in a few words: `main fails since 14:51`. */
export function standsText(r, view) {
  if (r.off) return "is not tested: its automation is off";
  if (r.word === "fails") return html`fails${r.since === null ? null : html` since ${clockHtml(r.since, view.now)}`}`;
  if (r.word === "works") return html`works${r.tested?.at ? html`, tested at ${clockHtml(r.tested.at, view.now)}` : null}`;
  return r.word === "unread" ? "could not be read" : r.tries > 0 ? "gave no answer when it was tested" : "was not tested yet";
}
/** Its mark in a list: works, fails, not known, or not tested. */
export function standsMark(r) {
  const [tone, icon] = r.off || ["new", "untested"].includes(r.word) ? ["idle", "minus"] : r.word === "works" ? ["ok", "done"] : r.word === "fails" ? ["failed", "attention"] : ["attention", "minus"];
  return html`<i class="gl-m tone-${tone}" aria-hidden="true">${ui.icon(icon, { size: "sm" })}</i>`;
}

/**
 * Main's line under The rest of a project's Overview (issue #1719), a row for `ui.ways` that opens the page about it (`project-main.mjs`): how it stands where
 * one repository is tested, and in how many it fails or works where several are; null where no After a merge automation is of one of them.
 */
export function mainWay(view, members, project) {
  const facts = mainFactsOf(view);
  if (facts === null) return null;
  const way = (icon, title, small) => ({ icon, title, small, href: hrefOf("project-main", { id: project }) });
  if (facts.state !== "read") return way("attention", W.title, "could not be read");
  const rows = mainRowsFor(facts, members);
  if (rows.length === 0) return null;
  const of = (word) => rows.filter((r) => !r.off && r.word === word).length;
  // Whatever neither works nor fails is not known: could not be read, gave no answer, was never tested, or is off.
  const fails = of("fails"), works = of("works"), unread = of("unread"), dark = rows.length - works - fails;
  const icon = fails > 0 ? ui.mark("fix") : unread > 0 ? "attention" : works === rows.length ? ui.mark("ready") : "clock";
  if (rows.length === 1) {
    const [r] = rows;
    const waits = fails === 0 ? null : ["asks", "take-out"].includes(r.fix?.word) ? `, waits for ${youOf(view)}` : r.waiting > 0 && !r.letGo && r.hold ? `, ${plural(r.waiting, "merge waits", "merges wait")}` : null;
    // Beside a repository nothing tests, the line names the one it is about.
    return way(icon, `${mainBranchOf(r)}${members.length > 1 ? ` of ${r.repo}` : ""}`, html`${standsText(r, view)}${waits}`);
  }
  const all = plural(rows.length, "repository", "repositories");
  const said = fails > 0 ? `fails in ${count(fails)} of ${all}${dark > 0 ? `, not known for ${count(dark)}` : ""}`
    : works === 0 ? `not known for any of ${all}`
      : unread > 0 ? `not known for ${count(dark)} of ${all}`
        : dark > 0 ? `works in ${count(works)} of ${all}, not known for ${dark === 1 ? "the other" : `the other ${count(dark)}`}`
          : members.length > rows.length ? `works in the ${all} that are tested` : `works in all ${all}`;
  return way(icon, W.title, said);
}

/** What of main waits for a person in these repositories, for the card that lists what waits: a list of lines, empty where nothing does. A question stands there itself. */
export function mainWaits(view, members) {
  const facts = mainFactsOf(view);
  if (facts === null || facts.state !== "read") return [];
  return mainRowsFor(facts, members).filter((r) => r.word === "fails" && r.fix?.word === "take-out")
    .map((r) => html`${r.fix.pullRequest === null ? "A pull request" : `#${r.fix.pullRequest}`} that takes ${r.fix.takes === null ? "a merge" : `#${r.fix.takes}`} out of ${mainBranchOf(r)} waits for a person to merge it.`);
}

/** `p-wam-main` on the automation's own page: its one block, whatever project it is in. */
export function mainAutomationCard(view, id) {
  const facts = mainFactsOf(view);
  if (facts === null) return null;
  const row = facts.rows.find((r) => r.id === id) ?? null;
  if (facts.state !== "read" || row === null) return card({ title: W.title, body: line(W.unread) });
  return card({ title: mainBranchOf(row), sub: subOf(row), body: block(row, view) });
}

/** Who has a main that fails, in a few words after it. */
export function mainWho(r, viewer) {
  return r.fix?.word === "asks" || r.fix?.word === "take-out" ? `it waits for ${viewer ? "a person" : "you"}` : !r.fixes ? "nobody fixes it" : r.fix === null || r.fix.word === "works" || (r.fix.word === "opening" && r.fix.why === null) ? "pi fixes it" : r.fix.word === "opening" ? "its task could not be opened yet" : "nobody fixes it";
}

/** Home's line: where main fails, since when and who has it. `projectOf(row)` a project's id for its link, or null. Null where it fails nowhere. */
export function homeMainLine(facts, { now, viewer = false, projectOf = () => null } = {}) {
  if (facts === null || facts === undefined) return null;
  const say = (tone, words) => html`<p class="fl__h tone-${tone}"><span class="dot"></span><span>${words}</span></p>`;
  if (facts.state !== "read") return say("attention", "main after a merge: not read this time, so one that fails may be missing.");
  const rows = facts.rows.filter((r) => !r.off && r.word === "fails").sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  const dark = facts.rows.filter((r) => !r.off && r.word === "unread").length;
  const link = (r) => { const id = projectOf(r); const href = id !== null ? hrefOf("project-main", { id, of: r.id }) : r.index !== null ? hrefOf("trigger", { index: r.index }) : null; const words = `${mainBranchOf(r)} of ${r.repo}`; return href === null ? words : html`<a class="link" href="${href}">${words}</a>`; };
  const lines = [
    rows.length === 0 ? null : say("failed", html`${rows.slice(0, 3).map((r, i) => html`${i > 0 ? "; " : null}<b>${link(r)} fails</b>${r.since === null ? null : ` for ${ageText(now - r.since)}`}, ${mainWho(r, viewer)}`)}${rows.length > 3 ? `; and ${count(rows.length - 3)} more` : null}`),
    dark === 0 ? null : say("attention", `Whether main works is not known for ${plural(dark, "repository", "repositories")}: Valkey did not answer.`),
  ].filter((l) => l !== null);
  return lines.length === 0 ? null : html`${lines}`;
}
