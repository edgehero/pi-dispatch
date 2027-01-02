/**
 * Give a task something (issue #1895, `DES-GIVEN-THINGS`, the WorkGiveCalm card): `task-give` keeps what a person has for pi, words, pictures and any file,
 * from themselves or from somebody else, and may start the task's comment automation on it. `task-given-away` deletes one.
 *
 * IT STANDS IN PI-DISPATCH ALONE, and each later run of the task gets it. Only where the person ticks it does the text go on the issue too: then the
 * preview shows the comment whole, and no file and no address goes along.
 *
 * WHAT IT MAY START is what Add this to it may (same-task-actions.mjs, `CONST-TRIGGER-AUTHOR-GATE`, "AN OPERATOR START"): the one comment automation the
 * reviewed triggers file has for that repository. Its worker checks the task again, and one that works or waits for an answer starts nothing. The thing
 * is kept first, so whatever becomes of the run, it is there for the next.
 *
 * SOMEBODY ELSE'S WORDS ARE THEIRS. They are named as that in the preview and to pi, and give the run no right it did not have.
 */
import { randomBytes } from "node:crypto";
import { GIVEN_FILES_MAX, GIVEN_THING_MAX_BYTES, givenBytes, isGivenId } from "@edgehero/pi-dispatch/given";
import { GIVEN_TEXT_MAX, cleanGivenText, givenFromOf, givenSecret, givenWriter } from "@edgehero/pi-dispatch/given-text";
import { isOver } from "@edgehero/pi-dispatch/needs-done";
import { NEW_TASKS_IN_HAND_MAX, addedWordsOf, commentAutomationOf } from "@edgehero/pi-dispatch/new-task";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { draftMarks } from "@edgehero/pi-dispatch/task-draft";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { GIVEN_REFUSALS, givenHolds, givenLeftSaid, givenLeftSum, givenReads, givenSize, givenTitle, isGivenPicture } from "../given-view.mjs";
import { FORGE_WORDS, automationName, projectsRead, readTaskTriggers } from "../new-task-view.mjs";
import { turnsText } from "../no-limit-words.mjs";
import { memberIssueOf } from "../same-task-view.mjs";
import { plural, shortRef } from "../words.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { hrefOf } from "./addresses.mjs";
import { byOf } from "./roadmap-actions.mjs";
import { aloneBecause } from "./same-task-actions.mjs";
import { startModels } from "./task-start-actions.mjs";

export const TASK_GIVE_ACTION = "task-give";
export const TASK_GIVEN_AWAY_ACTION = "task-given-away";
const refuse = (refusal, status = 409) => ({ refusal: `${refusal}. Nothing was added`, status });
const valkey = () => ({ ...refuse("the deployment's Valkey did not answer", 503), state: "valkey" });
const bare = (sentence) => sentence.replace(/\.$/, "");

/** Which project has the task `item`, and its issue there: `{ project, at }`, `at` null for a task of a folder; null for none, `{ unread: true }` where that could not be read. */
function placeOf(item, ctx) {
  const projects = projectsRead(ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) }));
  if (projects === null) return { unread: true };
  for (const project of projects) {
    const at = memberIssueOf(item, project);
    if (at !== null) return { project, at };
  }
  return null;
}

/** The files a form names, as their machine has them: `{ files }`, or a refusal. */
async function filesOf(raw, store, by, whole) {
  const ids = raw === undefined ? [] : raw;
  if (!Array.isArray(ids) || !ids.every(isGivenId) || new Set(ids).size !== ids.length) return refuse("files must name files that were added here", 400);
  if (ids.length > GIVEN_FILES_MAX) return refuse(bare(GIVEN_REFUSALS.many));
  const files = [];
  for (const id of ids) {
    const got = await store.fileState(id, by);
    if (got.error) return valkey();
    if (got.file === null) return refuse("one of the files is gone: a file that no task has goes within the hour. Add it again");
    if (got.file.state === "refused") return refuse(`${got.file.shown}: ${bare(GIVEN_REFUSALS[got.file.why] ?? GIVEN_REFUSALS.disk)}`);
    if (got.file.state !== "kept") return refuse(`${got.file.shown} is still on its way: try again in a moment`);
    // A text that became a file was cleaned as its tick said then.
    if (got.file.paste !== null && (got.file.paste === "whole") !== whole) return refuse(`${got.file.shown} was added with another choice of what is left out: take it away and paste the text again`);
    files.push(got.file);
  }
  return givenBytes(files) > GIVEN_THING_MAX_BYTES ? refuse(bare(GIVEN_REFUSALS.together)) : { files };
}

/** What starts on the task for this, or why nothing does: `{ heard, run, models, triggers, unsure }` or `{ why }`, or a refusal. */
async function startFor({ item, place, record }, ctx, snapshotOf) {
  if (item.startsWith("local:")) return { why: "a task on a folder goes on from its own page" };
  if (place === null) return { why: "no project here has its repository" };
  if (record?.type === "pull_request") return { why: "it is a pull request" };
  const triggers = readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs });
  if (triggers.unread) return refuse("the triggers file could not be read, so what may start is not known", 503);
  const { member } = place.at;
  const { kind, repo } = memberRepo(member);
  const heard = commentAutomationOf(triggers.entries, member);
  const snapshot = await snapshotOf(ctx, { work: true });
  const why = aloneBecause(heard, snapshot.snapshot?.work?.byItem?.[item] ?? null, repo);
  if (why !== null) return { why };
  const run = { ...heard.entry.run, kind, repo };
  return { heard, run, models: startModels(heard.entry.run, ctx.a.env, null, { roles: triggers.modelRoles, project: place.project.id }), unsure: snapshot.refusal !== undefined };
}

export const makeGivenActions = ({ snapshotOf }) => Object.freeze([{
  name: TASK_GIVE_ACTION, kind: TASK_GIVE_ACTION, paid: true, bulk: false, mayBeFree: true, movesTask: true, needs: Object.freeze(["rm", "paths", "newTask", "work", "given"]),
  async preview(body, ctx) {
    const { from: rawFrom, text: rawText, files: rawFiles, whole, start, issue, thing: kept } = body ?? {};
    const item = typeof body?.item === "string" ? body.item.toLowerCase() : null;
    if (item === null || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    if (!["yes", "no"].includes(start)) return refuse("start must be yes or no: whether pi goes on with it", 400);
    if (![undefined, true].includes(whole) || ![undefined, true].includes(issue)) return refuse("whole and issue are ticks", 400);
    const by = byOf(ctx);
    const place = placeOf(item, ctx);
    if (place?.unread) return refuse("the projects file could not be read", 503);
    const work = await ctx.a.work.ofItem(item);
    if (work?.unread || work?.error || work?.newer) return valkey();
    const record = work?.record ?? null;
    // A run of it is what reads this, and its page is where the person finds it again. Its record is written as its first run ends, so until then the line has it.
    const inHand = record !== null ? null : await snapshotOf(ctx, { work: true });
    if (inHand?.refusal !== undefined) return refuse(`whether pi works on ${shortRef(item)} could not be read`, 503);
    if (record === null && inHand.snapshot?.work?.byItem?.[item] === undefined) return ["partial", "unreadable"].includes(inHand.snapshot?.work?.read) ? refuse(`whether pi works on ${shortRef(item)} could not be read`, 503) : refuse(`${shortRef(item)} is no task here: pi never worked on it`, 404);
    if (isOver(record)) return refuse(`${shortRef(item)} is finished, so no run would read it: make a new task`);
    const had = await ctx.a.given.listOf(item);
    if (had.error) return valkey();

    let thing = null, left = null;
    if (kept !== undefined) {
      // Issue #1895, Try again: a thing that is there, whose run did not start.
      if ([rawFrom, rawText, rawFiles, whole, issue].some((v) => v !== undefined) || start !== "yes" || !isGivenId(kept)) return refuse("a thing that is there is only started again", 400);
      thing = had.things.find((t) => t.id === kept) ?? null;
      if (thing === null) return refuse("this is not kept any more", 404);
    } else {
      const room = await ctx.a.given.place();
      if (room.blocked !== undefined) return refuse(bare(room.blocked), room.unread ? 503 : 409);
      const { from, refusal } = givenFromOf(rawFrom);
      if (refusal !== undefined) return refuse(refusal, 400);
      if (rawText !== undefined && typeof rawText !== "string") return refuse("text must be text", 400);
      const secret = rawText === undefined ? null : givenSecret(rawText);
      if (secret !== null) return { ...refuse("your text holds a password or a key, so it is not sent: take it out and add it as a secret, and pi can use it without reading it"), refusalHtml: html`Your text holds a password or a key, so it is not sent. Take it out, and <a class="link" href="${hrefOf("secrets")}">add it as a secret</a>: pi can use that without reading it. Nothing was added.` };
      const clean = cleanGivenText(rawText ?? "", { whole: whole === true });
      if ([...clean.text].length > GIVEN_TEXT_MAX) return refuse(`a text is ${GIVEN_TEXT_MAX.toLocaleString("en-US")} characters at most: save it as a file and add that, so nothing of it is cut`);
      const got = await filesOf(rawFiles, ctx.a.given, by, whole === true);
      if (got.refusal) return got;
      if (clean.text === "" && got.files.length === 0) return refuse("write, paste or add what pi should have", 400);
      if (clean.text === "" && issue === true) return refuse("only a text goes on the issue, and there is none", 400);
      const pasted = got.files.filter((f) => f.paste !== null);
      left = givenLeftSum([clean.left, ...pasted.map((f) => { try { return JSON.parse(f.left); } catch { return null; } })]);
      // Whose mail it is, where the person left that open: their own words have no such lines on top, and a mail is never theirs for want of a name.
      // A mail that was added as a file says so itself, where nothing stands beside it.
      const writer = from ?? givenWriter(clean) ?? ((clean.text === "" ? got.files : pasted).map((f) => f.writer).find((w) => w) || null);
      thing = { id: randomBytes(16).toString("hex"), from: writer, text: clean.text === "" ? null : clean.text, files: got.files };
    }

    // The words that everybody who can read the issue reads then: never an address, also where pi gets the text whole.
    let comment = null;
    if (issue === true) {
      if (place === null || record?.type === "pull_request") return refuse(`${shortRef(item)} is no issue of a project, so nothing is written on it from here`);
      const words = addedWordsOf({ title: thing.from === null ? undefined : `From ${thing.from}`, body: cleanGivenText(rawText).text, member: place.at.member });
      if (words.refusal) return refuse(`on the issue: ${words.refusal}`, 400);
      comment = words.body;
    }
    const way = start === "no" ? null : await startFor({ item, place, record }, ctx, snapshotOf);
    if (way?.refusal) return way;
    if (comment !== null) {
      // With a person's own token as pi-dispatch's credential the forge says the comment is theirs, and the phrase would start a run.
      const triggers = readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs });
      if (triggers.unread) return refuse("the triggers file could not be read, so what a comment starts is not known", 503);
      const phrase = commentAutomationOf(triggers.entries, place.at.member)?.phrase;
      if (phrase && comment.includes(phrase)) return refuse(`the text holds ${phrase}, which starts a run wherever it is written: take it out, or do not put it on the issue`, 400);
    }
    const starts = way !== null && way.why === undefined;
    const reserve = starts ? ctx.a.rm.estimateReserve?.(way.run, ctx.reserveInputs()) ?? null : null;
    if (reserve?.invalid) return refuse(reserve.invalid);
    const name = starts ? automationName(way.heard) : null;
    const hosts = [...new Set(thing.files.map((f) => f.host))].sort();
    const mentions = comment === null ? [] : draftMarks({ title: "", body: comment }).mentions;
    const said = left === null ? null : givenLeftSaid(left);
    const lines = [
      thing.from === null ? (thing.text === null ? "pi does not take what stands in a file as your words. Write with it what pi should do" : `pi takes the text as your words${thing.files.length === 0 ? "" : ", and not what stands in a file"}`) : `pi reads it as the words of ${thing.from}: a site, a right or a payment in it still takes your yes`,
      ...(thing.files.length === 0 ? [] : [`${thing.files.length === 1 ? "The file is" : `${thing.files.length} files are`} kept on ${hosts.join(" and ")}: ${thing.files.map((f) => `${f.shown}, ${givenSize(f.size)}`).join("; ")}`]),
      ...(thing.files.every(isGivenPicture) ? [] : ["pi gets a file as a file and never starts it. What it says of its maker stays in it"]),
      ...(said === null ? [] : [`Left out: ${said}`]),
      "Only operators and pi read it. Each later run of this task gets it too",
      ...(record?.type === "pull_request" ? ["A run of a pull request from another repository gets none of it"] : []),
      ...(comment === null ? [] : [`The comment goes on ${shortRef(item)} by pi-dispatch's own ${FORGE_WORDS[memberRepo(place.at.member).kind]} account, where everybody who can read the issue reads it. No file goes along`]),
      ...(mentions.length === 0 ? [] : [`It names ${mentions.join(", ")}, whom ${FORGE_WORDS[memberRepo(place.at.member).kind]} tells`]),
      starts ? `Then ${name} starts on it: ${way.models}; ${way.run.maxTurns === undefined ? "the deployment's turns" : turnsText(way.run.maxTurns)}` : way === null ? "Nothing starts: it is kept, and the next run of this task reads it" : `Nothing starts from it: ${way.why}. It is kept, and the next run of this task reads it`,
      ...(starts && way.unsure ? ["What runs now could not be read: where something works on it already, it is only kept"] : []),
      ...(starts ? ["A machine that holds this project takes it up within 5 minutes, or it is only kept"] : []),
    ];
    const ask = !starts && comment === null ? null : {
      mode: "add", project: place.project.id, member: place.at.member, ref: place.at.ref, given: thing.id, ...(comment !== null && { body: comment }),
      ...(starts && { automation: { index: way.heard.index, ...(way.heard.name !== undefined && { name: way.heard.name }), digest: way.heard.digest, flow: way.heard.flow } }),
    };
    return {
      target: item,
      payload: { item, give: kept === undefined ? { id: thing.id, text: thing.text, from: thing.from, files: thing.files.map((f) => f.id) } : null, ask },
      plan: { item, automation: name, models: starts ? way.models : null, from: thing.from, issue: comment !== null, holds: givenHolds(thing), files: thing.files.length, hosts, left: said, again: kept !== undefined, ...(way?.why !== undefined && { alone: way.why }) },
      free: !starts,
      reserve,
      ...(starts ? { holds: [{ data: way.run, reserve }] } : {}),
      summary: [`${kept === undefined ? "Give this to" : "Start pi again on what was given to"} ${shortRef(item)}`, ...lines],
      look: html`${thing.text === null ? null : html`<h3 class="wf-h3">What pi reads</h3>${textHtml(thing.text)}`}${comment === null ? null : html`<h3 class="wf-h3">The comment on the issue</h3>${textHtml(comment)}`}`,
    };
  },
  async apply(entry, ctx) {
    const { item, give, ask } = entry.payload;
    const by = byOf(ctx);
    // Asked again: an older worker that came up since the preview takes an ask with a comment, and would run it without what was given.
    const place = await ctx.a.given.place();
    if (place.blocked !== undefined) return { invalid: `${bare(place.blocked)}. Nothing was added` };
    // Finished since the preview: no run would read it, and none is paid for.
    const work = await ctx.a.work.ofItem(item);
    if (work?.unread || work?.error || work?.newer) return { invalid: `whether ${shortRef(item)} is finished could not be read. Nothing was added` };
    if (work?.record && isOver(work.record)) return { invalid: `${shortRef(item)} was finished meanwhile, so ${give === null ? "pi does not start on it again. Nothing was started" : "no run would read it. Nothing was added"}` };
    if (give !== null) {
      const got = await ctx.a.given.give({ subject: item, ...give, by });
      if (got.error) return { invalid: `Valkey did not answer keeping this, so it may or may not be there: look at ${shortRef(item)} before you add it again`, partial: true };
      if (got.refused) return { invalid: { file: "one of its files is not kept any more, or was given already: add it again", "thing-full": bare(GIVEN_REFUSALS.together), many: "this task was given the most things it takes: take one away first", full: "what this task was given is full: take something away first" }[got.refused] ?? "this was not kept" };
    }
    if (ask === null) return { ok: true };
    const out = await ctx.a.newTask.ask({ ...ask, by });
    if (out?.outcome === "added") return { ok: true };
    const kept = give === null ? "It is kept" : "It was kept";
    if (out?.outcome === "same") return { invalid: `${kept}, and its run was asked for a moment ago already` };
    if (out?.outcome === "full") return { invalid: `${kept}, and nothing was started: ${NEW_TASKS_IN_HAND_MAX} tasks wait for a machine already. Press Try again on the task once some are taken`, partial: true };
    return { invalid: `${kept}, and whether its run was asked for is not known, since Valkey did not answer: look at ${shortRef(item)}`, partial: true };
  },
}, {
  name: TASK_GIVEN_AWAY_ACTION, kind: TASK_GIVEN_AWAY_ACTION, paid: false, bulk: false, needs: Object.freeze(["given"]),
  async preview(body, ctx) {
    const item = typeof body?.item === "string" ? body.item.toLowerCase() : null;
    const id = body?.thing;
    if (item === null || !WORK_ITEM_RE.test(item) || !isGivenId(id)) return { refusal: "name a task and one thing it was given. Nothing was deleted", status: 400 };
    const got = await ctx.a.given.listOf(item);
    if (got.error) return { refusal: "the deployment's Valkey did not answer. Nothing was deleted", status: 503, state: "valkey" };
    const thing = got.things.find((t) => t.id === id);
    if (thing === undefined) return { refusal: "this is not there any more. Nothing was deleted", status: 404 };
    const hosts = [...new Set(thing.files.map((f) => f.host))].sort();
    return {
      target: item,
      payload: { item, id: thing.id },
      plan: { item, reads: thing.reads, holds: givenHolds(thing) },
      summary: [
        `Take ${thing.from !== null ? `what came from ${thing.from}` : thing.text !== null ? "these words" : givenTitle(thing)} away from ${shortRef(item)}`,
        `${givenHolds(thing)} ${thing.text !== null && thing.files.length === 0 ? "is" : thing.files.length + (thing.text === null ? 0 : 1) === 1 ? "is" : "are"} deleted here${hosts.length === 0 ? "" : `, and on ${hosts.join(" and ")}`}`,
        thing.reads === 0 ? "No run read it" : `${givenReads(thing)}${thing.runs.length === 0 ? "" : `: ${thing.runs.join(", ")}`}. What they made of it stays`,
        "A comment on the issue stays there. A run that was asked for with it and that no machine took yet does not start",
      ],
    };
  },
  async apply(entry, ctx) {
    const got = await ctx.a.given.takeAway({ subject: entry.payload.item, id: entry.payload.id });
    if (got.error) return { invalid: "Valkey did not answer, so whether it is gone is not known: reload the page", partial: true };
    return got.thing === null ? { invalid: "this was taken away already" } : { ok: true };
  },
}]);

export const givenWriteRules = (paidLabel) => Object.freeze({
  [TASK_GIVE_ACTION]: {
    fields: ["item", "from", "text", "files", "whole", "start", "issue", "thing"], danger: false,
    undo: (out) => (out.plan.again ? (out.free ? "Nothing changed." : "Cancel its run on its task.") : out.plan.issue ? "Take it away on the task's page. The comment stays on its forge." : out.free ? "Take it away" : "Take it away. Its run goes on until you stop it"),
    inverse: (out) => (out.plan.again || out.plan.issue ? null : { action: TASK_GIVEN_AWAY_ACTION, body: { item: out.payload.item, thing: out.payload.give.id } }),
    confirmLabel: (out) => (out.free ? (out.plan.issue ? "Keep it and add the comment" : "Keep it") : paidLabel("Add it, pi goes on", out.reserve)),
    done: (out) => `${out.free ? "Kept it" : out.plan.again ? "Asked a machine" : "Kept it, and asked a machine"}${out.free ? ` for ${shortRef(out.plan.item)}` : ` to start ${out.plan.automation} on ${shortRef(out.plan.item)}`}`,
  },
  [TASK_GIVEN_AWAY_ACTION]: {
    fields: ["item", "thing"], danger: true,
    undo: () => "It is deleted. Give it again if the task needs it.",
    inverse: () => null,
    confirmLabel: () => "Take it away",
    done: (out) => `Took it away from ${shortRef(out.plan.item)}`,
  },
});
