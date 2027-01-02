/**
 * The worker's side of New task (issue #1358, `DES-NEW-TASK`): a host that serves an ask's repository opens the issue, queues
 * its automation's job and puts the label on. What may be asked and how it is stored is new-task.mjs's, which the console
 * shares; this is apart from it, so the console's bundle holds no forge client.
 *
 * THE ISSUE IS MADE AT MOST ONCE. The ask is claimed in one compare and set before the forge is called, and the call is made
 * once: an answer that does not say the forge refused it (a timeout, a server error, a body without a number, a host that
 * stopped) ends the ask `unknown`, and a person looks. Nobody asks a forge again whether it would make the same issue.
 *
 * THE JOB IS QUEUED EXACTLY ONCE, and for that three things hold. Its id is the ask's, so a host that adds it again, not
 * knowing whether the first add landed, adds nothing; and the queue it goes on is written to the ask before the first add, so
 * a later try looks and adds where the first one did, whatever the fleet is by then. It takes the window an ordinary label job of
 * this automation takes (`enqueueForgeJob`), so a person who puts the label on by hand meanwhile joins it, or it joins theirs.
 *
 * THE ITEM'S RECORD DECIDES WHETHER IT RUNS, and nothing else: not what the queue answers, and not which host woke last. Its one
 * key says the run is given up (`taskGivenUp`) or that it stands (`taskBegun`: a host saw its job in line, or a worker picked it
 * up), each in one compare and set that the other bars, and neither is ever taken back by a host that comes late. So a page
 * that says "not started" is right whatever add lands after it, and one that says "in line" is right however late another host
 * gives up (`makeTaskStartCheck` is the pickup's side of it).
 *
 * THE LABEL GOES ON LAST, once the job is there: pi-dispatch's own label event starts nothing where the receiver signs in as the same account
 * (its self rule), and where it does not, the event still finds the window taken, or is refused at its pickup by the item's
 * own record (`ownLabelStart`). Queued the other way round, a receiver faster than this host would start the automation with
 * its own options, and the person's choices for this one task would be lost with no word.
 *
 * BETWEEN THE TWO ANY HOST MAY FINISH IT. The reference is written to the ask, and the item's record says who it is for, before
 * the job is queued, so a host that dies there leaves an issue another host queues the job for, for `NEW_TASK_FINISH_MS`. Past
 * that the ask ends `unstarted`: the issue is there, with no label, and starting it is a person's again.
 */
import { SKILL_ASKS_TICK_MS } from "./skill-ask-taker.mjs";
import { NEW_TASK_AGREE_MS, NEW_TASK_FINISH_MS, NEW_TASK_LEASE_MS, NEW_TASK_SETTLED, askStands, automationWith, commentAutomationOf, itemStartDeliveryId, labelsHold, newTaskDeliveryId, taskAutomationsOf, wordless, workedOn } from "./new-task.mjs";
import { COMMENT_DELIVERY, NEW_TASK_OPTIONS, NEW_TASK_STARTED_BY, isTaskStart, taskBegun, taskGivenUp, taskStartStands } from "./new-task-job.mjs";
import { labelDeferredStart } from "./deferred-start.mjs";
import { ADDED_LATER } from "./finish-line.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { makeRefused, newItemRef } from "./roadmap-asks.mjs";
import { LABEL_EVENT, driveRunFields, driveScopeOf } from "./roadmap-drive-start.mjs";
import { asHtml } from "./roadmap-items-azure.mjs";
import { memberRepo, workNamesOf } from "./roadmap-items.mjs";
import { isForgeTriggerOf, queuedByOf } from "./trigger-identity.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { hasParkedLabel } from "./parked.mjs";
import { withPicturesNote } from "./task-pictures.mjs";
import { workItemOf } from "./work-record.mjs";

/** How long an issue whose job could not be queued waits before this host tries once more. */
export const NEW_TASK_RETRY_MS = 10_000;

const iso = (ms) => new Date(ms).toISOString();
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/**
 * The job a task is: the automation's own label job on the new issue, as `driveJobFields` builds drive's, with what the
 * person chose for this one task. `entry` the automation with those choices in it (`automationWith`), `base` as the file has
 * it.
 *
 * NO `mayMerge` WITH A CHOICE OF THE PERSON'S OWN. That permission was reviewed for the run the file describes; another skill,
 * model, image or number of turns is another run, so it opens its pull request and leaves the merge to a person.
 */
export function newTaskJobFields({ ask, entry, base, scope, number }) {
	const { mayMerge, mayMergePolicy, ...run } = driveRunFields(entry.run, base.on, scope.repo);
	const options = NEW_TASK_OPTIONS.filter((name) => ask.options[name] !== undefined);
	return {
		repo: scope.repo,
		...(scope.projectId !== undefined && { projectId: scope.projectId }),
		...(scope.azure !== undefined && { azure: scope.azure }),
		target: { type: "issue", number, title: ask.title, body: ask.body ?? "" },
		...run,
		...(mayMerge === true && options.length === 0 && { mayMerge, mayMergePolicy }),
		queuedBy: queuedByOf(base),
		trigger: { event: LABEL_EVENT[scope.kind], action: NEW_TASK_STARTED_BY, deliveryId: newTaskDeliveryId(ask.id), sender: {}, matched: { index: ask.automation.index, type: "label", label: ask.automation.labels[0] } },
		startedBy: NEW_TASK_STARTED_BY,
		newTask: { project: ask.project, by: ask.by, ...(options.length > 0 && { options }), ...(ask.options.flow !== undefined && { flow: base.run.flow }), ...(ask.pictures !== undefined && { pictures: ask.pictures.length }) },
	};
}

/**
 * The job a label asks for that joined a task's given-up one, `(data) => queued` or null where the triggers file starts nothing
 * on that label now: the automation's own label job, as THIS MOMENT's file has it and with none of the choices the given-up one
 * was confirmed with. Its id follows from the given-up job's, so a second try adds nothing.
 */
export const makeLabelJob = ({ readTriggers, queueFor, enqueue }) => async (data) => {
	const file = readTriggers();
	const { matched, event, deliveryId } = data.trigger;
	const entries = parseTriggersDocument(file.text, file.path).triggers;
	const found = taskAutomationsOf(entries, `${data.kind}:${data.repo}`).find((a) => a.not === null && isForgeTriggerOf(entries, a.entry, data));
	if (found === undefined) return null;
	const fields = {
		repo: data.repo,
		...(data.projectId !== undefined && { projectId: data.projectId }),
		...(data.azure !== undefined && { azure: data.azure }),
		target: data.target,
		...driveRunFields(found.entry.run, found.entry.on, data.repo),
		queuedBy: queuedByOf(found.entry),
		trigger: { event, action: "labeled", deliveryId: `${deliveryId}-label`, sender: {}, matched: { index: found.index, type: "label", label: matched.label } },
	};
	return enqueue(data.kind, fields, await queueFor(data.kind, fields));
};

/**
 * The job Start it queues (issue #1724): the automation's own label job on an issue that is there, `item` its title, text and labels as the forge has them
 * now. It is marked by its delivery alone, as Run again is: the issue is somebody's on the forge, so nothing says the console opened it.
 */
export function itemStartJobFields({ ask, base, scope, number, item }) {
	const deferredStart = labelDeferredStart(item.labels ?? [], { any: base.on?.any, all: base.on?.all, none: base.on?.none });
	return {
		repo: scope.repo,
		...(scope.projectId !== undefined && { projectId: scope.projectId }),
		...(scope.azure !== undefined && { azure: scope.azure }),
		target: { type: "issue", number, title: item.title, body: item.body },
		...driveRunFields(base.run, base.on, scope.repo),
		...(deferredStart !== undefined && { deferredStart }),
		queuedBy: queuedByOf(base),
		trigger: { event: LABEL_EVENT[scope.kind], action: "labeled", deliveryId: itemStartDeliveryId(ask.id), sender: {}, matched: { index: ask.automation.index, type: "label", label: ask.automation.labels[0] } },
	};
}

/**
 * The job Add this to it queues (issue #1698): the comment automation's own, as the receiver builds it for a comment with its phrase, on the issue as its forge has
 * it now. IT CARRIES NO COMMENT. A job with one is a reply wherever something waits when it is picked up, and may be taken for an answer or a yes; these words
 * are neither, and by then somebody may have been asked something their writer never saw. So they stand under the issue's own text, where every run reads what
 * was asked, as the data it is. Without any (issue #1895) the run's words are the issue's alone, and it gets what the person gave as every run of the task does.
 */
export function itemAddJobFields({ ask, base, scope, number, item }) {
	const { event, action } = COMMENT_DELIVERY[scope.kind];
	return {
		repo: scope.repo,
		...(scope.projectId !== undefined && { projectId: scope.projectId }),
		...(scope.azure !== undefined && { azure: scope.azure }),
		target: { type: "issue", number, title: item.title, body: ask.body === undefined ? item.body : `${item.body ? `${item.body}\n\n` : ""}${ADDED_LATER}\n\n${ask.body}` },
		...driveRunFields(base.run, base.on, scope.repo),
		queuedBy: queuedByOf(base),
		trigger: { event, action, deliveryId: itemStartDeliveryId(ask.id), sender: {}, matched: { index: ask.automation.index, type: "comment", phrase: base.on.phrase }, ...(ask.given !== undefined && { given: ask.given }) },
	};
}

/**
 * What writes a person's words on an issue that is there (issue #1698), `(scope, number, text)`, by the account pi-dispatch comments with. `authFor(job)` answers
 * `{ forge, auth }`, or null. What was not sent says so (`notSent`), and what the forge refused has its status: a comment that may be there is never written again.
 */
export const makeItemComment = ({ authFor }) => async (scope, number, text) => {
	const job = { ...scope, target: { type: "issue", number } };
	let ready;
	let token;
	try {
		ready = await authFor(job);
		token = await ready.auth.mintToken(job);
	} catch (error) {
		throw Object.assign(new Error("no credential to comment with"), { notSent: true, code: error?.code });
	}
	await ready.forge.host.postStatusComment(job, job.target, scope.kind === "azure" ? asHtml(text) : text, token);
};

/** How often a pickup looks again at who joined a given-up job before it is tried again later. */
const LEAVE_TRIES = 5;

/**
 * The pickup's check of a task's own job, `(data) => boolean` (processor.mjs `checkTaskStart`): whether it is the run its item's
 * record says is started. One compare and set reads that and marks the run as begun, so it is never given up after. A throw is
 * a record that was not read or written, or a label's job that was not added, which is tried again.
 *
 * A RUN THAT WAS GIVEN UP NEVER STARTS, AND MAY STILL CARRY SOMEONE'S REQUEST. Its page said to put the label on; one put on
 * while the late job waits in line joins it (the window every label job takes), and makes no job of its own. The late job was
 * built before the task was given up, with that day's cap, model and choices, so it is not what the label asks for: it ends,
 * and a job of the label's own is added in its place (`labelJob`). That this is owed is on the item's record before the window
 * is let go (`again`), so a worker that dies between the two leaves it to the next try.
 */
export const makeTaskStartCheck = ({ store, asks, labelJob, log = () => {} }) => async (data) => {
	if (!isTaskStart(data)) return true;
	const item = workItemOf(data.kind, data.repo, data.target);
	if (item === null) return false;
	const jobId = forgeDeliveryJobId(data.kind, data.trigger.deliveryId);
	const write = async (change, opts) => {
		const written = await store.update(item, change, opts);
		if (!["ok", "unchanged", "gone"].includes(written)) throw Object.assign(new Error("the item's work record was not written"), { code: typeof written === "string" ? written : written?.error });
	};
	let stands = false;
	let again = false;
	await write((current) => {
		stands = taskStartStands(data, current);
		again = current.openedFor?.again === jobId;
		return !stands || taskBegun(current) ? current : { ...current, openedFor: { ...current.openedFor, begun: true } };
	});
	if (stands) return true;
	for (let tries = 0; tries < LEAVE_TRIES; tries++) {
		const joined = await asks.read(jobId);
		if (joined.at !== null && !again) {
			await write((current) => ({ ...current, type: current.type ?? "issue", openedFor: { ...current.openedFor, again: jobId } }), { create: true });
			again = true;
		}
		if (!(await asks.leave(jobId, joined.raw))) continue;
		if (again) log("new_task_label_again", { jobId, queued: (await labelJob(data))?.id ?? null });
		return false;
	}
	throw new Error("who joined a given-up job could not be settled");
};

/** What `automationNow` says of an automation the ask may no longer start, as the ask's end says it. */
const AUTOMATION_WHY = Object.freeze({ changed: "automation-changed", off: "automation-off" });

/** An issue as its forge has it now, `({ member, ref }) => { scope, item }`, or `{ why }` nothing is written on it or started. Throws as `readItem` does. */
export const makeOpenNow = ({ readItem, projectIdOf }) => async ({ member, ref }, base = null) => {
	const scope = await driveScopeOf({ member, ref, trigger: base ?? { run: {} }, projectIdOf });
	if (scope === null) return { why: "unread" };
	const item = await readItem(scope, Number(/#([1-9][0-9]*)$/.exec(ref)[1]));
	if (item === null || item === undefined) return { why: "unread" };
	if (item.moved === true) return { why: "moved" };
	return item.isPullRequest === true || !(item.state === "open" || (scope.kind === "azure" && item.state === null)) ? { why: "not-open" } : { scope, item };
};

/**
 * The taker. `tasks` is `makeNewTasks`'s; `projects()` this host's projects.json; `readTriggers()` its triggers file as
 * `{ text, path }` (a throw is a file that cannot be read: another host may take the ask); `serves(kind)` whether it holds
 * that forge's credential; `makeItem(member, { title, body })` `{ number, actor }` and `labelItem(member, number, labels)`,
 * both throwing as new-task-forges.mjs says; `projectIdOf(path)` GitLab's; `work` the work store;
 * `queueFor(kind, fields)` job-placement.mjs `taskQueueOf`'s; `enqueue(kind, fields, queue)` `enqueueForgeJob`'s answer on that queue;
 * `hasJob(jobId, queue)` whether it holds a job; `asks` ask-time.mjs' times. `readItem(scope, number)` an issue as the forge has it now and `busyRefs()` what
 * is being worked, for Start it: without them this host takes no such ask. `pictures` `makeTaskPictures`'s and `consoleUrl` the console's address as its readers
 * reach it, or null (issue #1697): without the first this host takes no task that has any. `addComment(scope, number, text)` writes one comment, throwing as `makeItem`
 * does, and `asked({ kind, repo, number, pullRequest })` says whether something on the issue or its pull request waits for a person
 * (`makeItemAsked`), both for Add this to it. `cameBack` is `makeCameBack`'s, which keeps what a task that came back was before. `givenThere(item, id)` says whether a task
 * still has a thing it was given (issue #1895), and throws where Valkey does not say. One look at a time, and `tick`
 * never throws.
 */
export function makeNewTaskTaker({ tasks, host = "worker", projects, readTriggers, serves, makeItem, labelItem, projectIdOf, work, queueFor, enqueue, hasJob, asks, giveGoal = null, pictures = null, consoleUrl = null, readItem = null, busyRefs = null, addComment = null, asked = null, cameBack = null, todoTasks = null, givenThere = null, now = Date.now, log = () => {} }) {
	let timer = null;
	// When each issue that still waits for its job was last tried, so a forge or a queue that answers nothing is asked every
	// ten seconds and not at every look.
	const tried = new Map();
	let looking = false;
	let stopped = false;
	let failing = false;

	/**
	 * What this host's own triggers file says of the ask's automation: `{ entry, base }`, `"changed"`, `"off"` where a person
	 * switched it off since (issue #1359), or null where it could not be read.
	 */
	function automationNow(ask) {
		let file;
		let entries;
		try {
			file = readTriggers();
			entries = parseTriggersDocument(file.text, file.path).triggers;
		} catch {
			return null;
		}
		const { index, digest } = ask.automation;
		if (ask.mode === "add") {
			const heard = commentAutomationOf(entries, ask.member);
			return heard?.index !== index || heard.digest !== digest ? "changed" : heard.not === null ? { base: heard.entry } : heard.not === "off" ? "off" : "changed";
		}
		const found = taskAutomationsOf(entries, ask.member).find((a) => a.index === index);
		if (found === undefined || found.digest !== digest) return "changed";
		if (found.not !== null) return found.not === "off" ? "off" : "changed";
		const own = automationWith(file.text, file.path, index, ask.options);
		return own.refusal === undefined ? { entry: own.entry, base: found.entry, entries } : "changed";
	}

	async function settle(row, state, more = {}) {
		tried.delete(row.id);
		const next = { ...wordless(row.ask), state, settledAt: iso(await tasks.now()), ...more };
		const written = await tasks.swap(row, next);
		log(written ? "new_task_settled" : "new_task_unsettled", { ask: row.id, state, ...(more.why && { why: more.why }), ...(Number.isSafeInteger(more.status) && { status: more.status }) });
		return next;
	}

	/** Take the ask for this host, or null where another got there first. */
	async function claim(row, more) {
		const ask = { ...row.ask, host, takenAt: iso(await tasks.now()), ...more };
		const raw = JSON.stringify(ask);
		return (await tasks.swap(row, ask)) ? { id: row.id, raw, ask } : null;
	}

	/** Open the issue: the row with its reference, or null once the ask has ended. */
	async function open(row) {
		let got;
		try {
			got = await makeItem(row.ask.member, { title: row.ask.title, body: withPicturesNote(row.ask.body, row.ask.pictures ?? [], consoleUrl) });
		} catch (error) {
			const status = Number.isSafeInteger(error?.status) ? { status: error.status } : {};
			if (error?.notSent === true) return void (await settle(row, "refused", { why: "no-credential" }));
			if (makeRefused(error)) return void (await settle(row, "refused", { why: "forge-refused", ...status }));
			return void (await settle(row, "unknown", { why: "no-answer", ...status }));
		}
		const ref = newItemRef(row.ask.member, Number(got?.number));
		if (ref === null) return void (await settle(row, "unknown", { why: "no-answer" }));
		const made = { ref, madeAt: iso(await tasks.now()), ...(typeof got.actor === "string" && { actor: got.actor }) };
		log("new_task_made", { ask: row.id, item: ref });
		const next = await claim(row, { state: "made", ...made });
		if (next === null) {
			// The forge took so long that this ask was said to be not known meanwhile. It is known now, and nothing starts: the
			// person was told to look, and may have started it. Whose issue it is stays true, so its follow-ups know it.
			const late = (await tasks.rows()).find((r) => r.id === row.id);
			if (late?.ask?.state === "unknown") {
				await settle(late, row.ask.mode === "open" ? "opened" : "unstarted", { ...made, ...(row.ask.mode === "start" && { why: "not-finished" }) });
				await notePictures({ ...row.ask, ...made }).catch((error) => log("new_task_pictures_unwritten", { ask: row.id, code: codeOf(error) }));
				await noteCameBack({ ...row.ask, ...made });
				await noteTodo({ ...row.ask, ...made }, "made");
				await noteOpened({ ...row.ask, ...made }, null);
			}
		}
		return next;
	}

	const numberOf = (ask) => Number(/#([1-9][0-9]*)$/.exec(ask.ref)[1]);

	/**
	 * Say on the item's record who opened it and for whom, and, with `jobId`, which run is started for it and what the person
	 * chose for that run; with null, that none is. Before anything starts on it: the run's own pickup asks for it
	 * (`makeTaskStartCheck`), and so does the merge gate (`ownOptionsOf`). True once the record says so; false where it says the
	 * other for good: a run that was given up is not named again, and one that `begun` says is in line is not given up. Throws
	 * where it was not written.
	 */
	async function noteOpened(ask, jobId, { begun = false } = {}) {
		const m = memberRepo(ask.member);
		const item = workItemOf(m.kind, m.repo, { type: "issue", number: numberOf(ask) });
		const options = NEW_TASK_OPTIONS.filter((name) => ask.options?.[name] !== undefined);
		const openedFor = { by: ask.by, at: Date.parse(ask.madeAt), actor: ask.actor ?? null, ...(jobId !== null && { labels: ask.automation.labels, jobId, ...(options.length > 0 && { options }) }) };
		let stands = false;
		const written = await work.update(item, (current) => {
			stands = jobId === null ? !taskBegun(current) : !taskGivenUp(current);
			// Its mark stays: a later try of the same run has nothing to take back.
			const next = { ...openedFor, ...((begun || (current.openedFor?.jobId === jobId && taskBegun(current))) && { begun: true }) };
			return !stands || JSON.stringify(current.openedFor) === JSON.stringify(next) ? current : { ...current, type: current.type ?? "issue", openedFor: next };
		}, { create: true });
		if (written !== "ok" && written !== "unchanged") throw Object.assign(new Error("the item's record was not written"), { code: typeof written === "string" ? written : written?.error });
		// Its title for the board, which shows a task before its first run ends. Never what the rest waits for.
		if (ask.title !== undefined) await Promise.resolve(work.noteTitle?.(item, ask.title)).catch(() => {});
		return stands;
	}

	/**
	 * An add that came back after its run was given up: the job in line will not start, so it lets go of the window at once, and
	 * the label its page asked for makes a job of its own. One that a label joined already is the pickup's (`makeTaskStartCheck`).
	 */
	async function leaveLate(ask, jobId) {
		const m = memberRepo(ask.member);
		const { record } = await work.read(workItemOf(m.kind, m.repo, { type: "issue", number: numberOf(ask) }));
		if (!taskGivenUp(record)) return;
		const { raw, at } = await asks.read(jobId);
		if (at === null) await asks.leave(jobId, raw);
	}

	/** Issue #1697: its pictures are the task's from here on. Before anything starts on it, and tried again where it was not written: a run without them says nothing of it. */
	async function notePictures(ask) {
		if (ask.pictures === undefined) return;
		const m = memberRepo(ask.member);
		const got = await pictures.attach(workItemOf(m.kind, m.repo, { type: "issue", number: numberOf(ask) }), ask.pictures);
		if (got.error !== undefined) throw Object.assign(new Error("the task's pictures were not written"), { code: got.error });
		if (got.gone.length > 0) log("new_task_pictures_gone", { ask: ask.id, gone: got.gone.length });
	}

	/** Issue #1698: what it was before, which its text says too, so nothing waits for this: one that was not written is only not counted the next time. */
	async function noteCameBack(ask) {
		if (ask.back === undefined || cameBack === null) return;
		const m = memberRepo(ask.member);
		const got = await cameBack.note(workItemOf(m.kind, m.repo, { type: "issue", number: numberOf(ask) }), ask.back);
		if (got !== "ok") log("new_task_came_back_unwritten", { ask: ask.id, code: got.error });
	}

	/** Issue #1860: the To do it came from names it from here on. Nothing waits for this: a To do that could not be told says nothing. */
	async function noteTodo(ask, how) {
		if (ask.todo === undefined || todoTasks === null) return;
		const m = memberRepo(ask.member);
		const got = await todoTasks.note(ask.todo, { how, item: workItemOf(m.kind, m.repo, { type: "issue", number: numberOf(ask) }) });
		if (got !== "ok") log("new_task_todo_unwritten", { ask: ask.id, code: got.error ?? got });
	}

	/** Issue #1674: the goal the person picked for it. What the goals say never holds up a task: one that could not be written is said in the log, and the task has none until somebody gives it one. */
	async function noteGoal({ id, ask }) {
		if (ask.goal === undefined || giveGoal === null) return;
		try {
			const got = await giveGoal({ ref: ask.ref, goal: ask.goal, by: ask.by });
			if (got === "gone") log("new_task_goal_gone", { ask: id });
		} catch (error) {
			log("new_task_goal_unwritten", { ask: id, code: codeOf(error) });
		}
	}

	/**
	 * An issue that is there: its job queued, its label put on, the ask ended. `serving` is false for a host that may only end
	 * one that every host that could go on with it has left (`consider`).
	 */
	async function finish(held, serving = true) {
		let row = held;
		const { ask } = row;
		await notePictures(ask);
		await noteCameBack(ask);
		await noteTodo(ask, "made");
		await noteGoal(row);
		if (ask.mode === "open") {
			await noteOpened(ask, null);
			return settle(row, "opened");
		}
		const { kind } = memberRepo(ask.member);
		const jobId = forgeDeliveryJobId(kind, newTaskDeliveryId(ask.id));
		let started = { jobId };
		const unstarted = (why) => settle(row, "unstarted", { why });
		// No queue on the ask is no add yet, by any host. A job that is there is the run only while the record says so.
		const there = ask.queue !== undefined && (await hasJob(jobId, ask.queue));
		if (there) {
			if (!(await noteOpened(ask, jobId, { begun: true }))) return unstarted("not-finished");
		} else {
			const found = (await tasks.now()) - Date.parse(ask.madeAt) > NEW_TASK_FINISH_MS ? "not-finished" : serving ? automationNow(ask) : null;
			if (found === null) return null;
			if (typeof found === "string") {
				// Whatever the queue holds by now. A worker that took the run up meanwhile is the one that keeps it.
				if (await noteOpened(ask, null)) return unstarted(AUTOMATION_WHY[found] ?? found);
			} else {
				const scope = await driveScopeOf({ member: ask.member, ref: ask.ref, trigger: found.base, projectIdOf });
				if (scope === null) return null;
				if (!(await noteOpened(ask, jobId))) return unstarted("not-finished");
				const fields = newTaskJobFields({ ask, ...found, scope, number: numberOf(ask) });
				// Claimed once more on every try, between the note and the add: writing the note may have taken minutes, and an ask another
				// host ended by then is added to by nobody.
				row = await claim(row, ask.queue === undefined ? { queue: await queueFor(kind, fields) } : {});
				if (row === null) return null;
				const queued = await enqueue(kind, fields, row.ask.queue, { first: ask.first === true });
				// An add that took minutes may come back to an ask another host has ended by then: nothing more is done for it here,
				// and no label goes on an issue whose page says to put it there.
				row = await claim(row, {});
				if (row === null) {
					if (queued?.deduplicated !== true) await leaveLate(ask, jobId);
					return null;
				}
				// A job someone else started on the issue in the seconds it exists: it took the window, so it is the one run, as the
				// automation is, and the item says so.
				if (queued?.deduplicated === true) started = { jobId: queued.survivingJobId, theirs: true };
				// In line, which the record says before the label does: no host that stalled on its way to giving the run up can now.
				if (!(await noteOpened({ ...ask, ...(started.theirs && { options: {} }) }, started.jobId, { begun: true }))) return unstarted("not-finished");
				log("new_task_queued", { ask: row.id, jobId: started.jobId, ...(started.theirs && { theirs: true }) });
			}
		}
		return settle(row, "started", { ...started, ...(await labelled(ask, serving)) });
	}

	/** The label, last: null once it is on, or why it is not. The run is there either way. */
	async function labelled(ask, serving) {
		try {
			if (!serving) throw new Error("no credential for it here");
			await labelItem(ask.member, numberOf(ask), ask.automation.labels);
			return {};
		} catch (error) {
			return { why: "label-failed", ...(Number.isSafeInteger(error?.status) && { status: error.status }) };
		}
	}

	/**
	 * An issue's facts for a start, `{ scope, item }`, or why it starts nothing. Nothing is written yet, so each of these is certain. A page that was
	 * drawn before a run of it began offers the button still, so what ran on it is read here, by the page's own rule.
	 */
	async function startable(ask, { base, entries }) {
		try {
			const scope = await driveScopeOf({ member: ask.member, ref: ask.ref, trigger: base, projectIdOf });
			if (scope === null) return { why: "unread" };
			const item = await readItem(scope, numberOf(ask));
			// An Azure work item's state is its process's own word, which the reader leaves unread: the person who pressed saw it.
			if (item?.isPullRequest === true || !(item?.state === "open" || (scope.kind === "azure" && item?.state === null))) return { why: item === null || item === undefined ? "unread" : "not-open" };
			const members = (projects() ?? []).find((p) => p?.id === ask.project)?.members ?? [];
			for (const name of workNamesOf(ask.ref, [...members, ask.member, `${scope.kind}:${scope.repo}`])) {
				const kept = await work.read(name);
				if (kept.error !== undefined || kept.newer === true) return { why: "unread" };
				if (workedOn(kept.record)) return { why: "ran" };
			}
			const held = labelsHold(entries, { kind: scope.kind, index: ask.automation.index, carried: item.labels, added: ask.automation.labels });
			if (held !== null) return { why: held };
			// Just before the claim: a run somebody else started since the page was drawn is never doubled.
			return [...(await busyRefs())].some((ref) => ref.toLowerCase() === ask.ref.toLowerCase()) ? { why: "busy" } : { scope, item };
		} catch (error) {
			log("new_task_failed", { ask: ask.id, code: codeOf(error) });
			return { why: "unread" };
		}
	}

	/**
	 * Start it on an issue that is there (issue #1724). THE QUEUE IS ON THE ASK BEFORE THE FIRST ADD, as a new task's is, and the job's id is the ask's, so
	 * one press is one run whichever host goes on with it. Before that write everything it ends in is certain. After it a host that finds no job
	 * cannot know that none is on its way, so the ask ends `unknown` and the page says to look at the task.
	 */
	async function startItem(held, serving = true) {
		let row = held;
		const { ask } = row;
		const { kind } = memberRepo(ask.member);
		const jobId = forgeDeliveryJobId(kind, itemStartDeliveryId(ask.id));
		let started = { jobId };
		if (ask.state === "taken" || !(await hasJob(jobId, ask.queue))) {
			const late = ask.state === "made" && (await tasks.now()) - Date.parse(ask.madeAt) > NEW_TASK_FINISH_MS;
			const found = late ? "late" : serving ? automationNow(ask) : null;
			if (found === null) return ask.state === "taken" ? settle(row, "refused", { why: "unread" }) : null;
			if (typeof found === "string") return ask.state === "taken" ? settle(row, "refused", { why: AUTOMATION_WHY[found] }) : settle(row, "unknown", { why: "not-finished" });
			const got = await startable(ask, found);
			if (got.why !== undefined) return ask.state === "taken" ? settle(row, "refused", { why: got.why }) : null;
			const fields = itemStartJobFields({ ask, base: found.base, ...got, number: numberOf(ask) });
			row = await claim(row, ask.state === "taken" ? { state: "made", madeAt: iso(await tasks.now()), queue: await queueFor(kind, fields) } : {});
			if (row === null) return null;
			const queued = await enqueue(kind, fields, row.ask.queue);
			// The window its label's job takes. One that runs is the run somebody started a moment ago; one that has ended would make this press do
			// nothing, so the page says when it may be pressed again.
			if (queued?.deduplicated === true) {
				if (queued.survivor === "ended") return settle(row, "refused", { why: "just-ended", ...(Number.isSafeInteger(queued.windowEndsAt) && { until: queued.windowEndsAt }) });
				started = { jobId: queued.survivingJobId, theirs: true };
			}
			log("new_task_queued", { ask: row.id, jobId: started.jobId, ...(started.theirs && { theirs: true }) });
		}
		return settle(row, "started", { ...started, ...(await labelled(ask, serving)) });
	}

	const openNow = makeOpenNow({ readItem, projectIdOf });
	const isGiven = async (ask) => givenThere === null || (await givenThere(workItemOf(memberRepo(ask.member).kind, memberRepo(ask.member).repo, { type: "issue", number: numberOf(ask) }), ask.given));

	/**
	 * Add this to it (issue #1698). THE COMMENT IS WRITTEN AT MOST ONCE, as an issue is made once: the ask is claimed first, the forge is asked once, and an answer
	 * that does not say it refused ends the ask `unknown`. What the issue is, is read before that, so every other end that wrote nothing is certain.
	 *
	 * ITS RUN STARTS ONLY WHERE THE ISSUE IS AT REST: nothing works on it, and nobody was asked anything about it. The comment is there either way, and the next
	 * run on the issue finds it. As with Start it, the queue is on the ask before the first add, and the job's id is the ask's.
	 */
	async function addTo(held, serving = true) {
		let row = held;
		const { ask } = row;
		const { kind, repo } = memberRepo(ask.member);
		if (ask.state === "taken") {
			let there;
			try {
				// Issue #1895: what it is for was taken away again meanwhile, so neither its text nor a run is wanted.
				there = ask.given !== undefined && !(await isGiven(ask)) ? { why: "taken-away" } : await openNow(ask);
			} catch (error) {
				log("new_task_failed", { ask: ask.id, code: codeOf(error) });
				there = { why: "unread" };
			}
			if (there.why !== undefined) return settle(row, "refused", { why: there.why });
			try {
				// Issue #1895: without words nothing is written there, and what the person gave stays in pi-dispatch.
				if (ask.body !== undefined) await addComment(there.scope, numberOf(ask), withPicturesNote(ask.body, ask.pictures ?? [], consoleUrl));
			} catch (error) {
				const status = Number.isSafeInteger(error?.status) ? { status: error.status } : {};
				if (error?.notSent === true) return settle(row, "refused", { why: "no-credential" });
				return makeRefused(error) ? settle(row, "refused", { why: "forge-refused", ...status }) : settle(row, "unknown", { why: "no-answer", ...status });
			}
			const madeAt = iso(await tasks.now());
			log("new_task_added", { ask: row.id, item: ask.ref });
			row = await claim(row, { state: "made", madeAt });
			if (row === null) {
				// It was said to be not known meanwhile, and it is known now. Nothing starts: the person was told to look.
				const late = (await tasks.rows()).find((r) => r.id === held.id);
				if (late?.ask?.state === "unknown") await settle(late, ask.automation === undefined ? "opened" : "unstarted", { madeAt, ...(ask.automation !== undefined && { why: "not-finished" }) });
				await noteTodo(ask, "added");
				return null;
			}
		}
		await noteTodo(ask, "added");
		const item = workItemOf(kind, repo, { type: "issue", number: numberOf(ask) });
		if (ask.pictures !== undefined) {
			const got = await pictures.attachMore(item, ask.pictures);
			// They did not fit any more, or a later release keeps the list: the comment says how many there are, and the log why they are not there.
			if (["full", "newer"].includes(got.error)) log("new_task_pictures_unwritten", { ask: row.id, code: got.error });
			else if (got.error !== undefined) throw Object.assign(new Error("the task's pictures were not written"), { code: got.error });
		}
		if (ask.automation === undefined) return settle(row, "opened");
		// With the queue on the ask from an earlier look, an add may be on its way from a machine that stalled: then nobody can say that no run started.
		const sure = row.ask.queue === undefined;
		const unstarted = (why, more = {}) => (sure ? settle(row, "unstarted", { why, ...more }) : settle(row, "unknown", { why: "not-finished" }));
		const jobId = forgeDeliveryJobId(kind, itemStartDeliveryId(ask.id));
		let started = { jobId };
		if (row.ask.queue === undefined || !(await hasJob(jobId, row.ask.queue))) {
			if ((await tasks.now()) - Date.parse(row.ask.madeAt) > NEW_TASK_FINISH_MS) return unstarted("not-finished");
			const found = serving ? automationNow(ask) : null;
			if (found === null) return null;
			if (typeof found === "string") return unstarted(AUTOMATION_WHY[found]);
			const there = await openNow(ask, found.base);
			if (there.why === "unread") return null;
			if (there.why !== undefined) return unstarted(there.why);
			// Its pull request counts with it: what is asked or worked on there is about the same work. A record that was not read, or is a newer release's, may name one.
			const kept = await work.read(item);
			if (kept.error !== undefined || kept.newer === true) throw Object.assign(new Error("the issue's work record could not be read"), { code: kept.error ?? "newer" });
			const pullRequest = kept.record?.pr?.number ?? null;
			if (hasParkedLabel((there.item.labels ?? []).map((name) => ({ name }))) || (await asked({ kind, repo, number: numberOf(ask), pullRequest })) !== false) return unstarted("asked");
			const works = [item, pullRequest === null ? null : workItemOf(kind, repo, { type: "pull_request", number: pullRequest })].filter((ref) => ref !== null).map((ref) => ref.toLowerCase());
			if ([...(await busyRefs())].some((ref) => works.includes(ref.toLowerCase()))) return unstarted("busy");
			const fields = itemAddJobFields({ ask, base: found.base, ...there, number: numberOf(ask) });
			row = await claim(row, row.ask.queue === undefined ? { queue: await queueFor(kind, fields) } : {});
			if (row === null) return null;
			const queued = await enqueue(kind, fields, row.ask.queue);
			if (queued?.deduplicated === true) {
				if (queued.survivor === "ended") return unstarted("just-ended", Number.isSafeInteger(queued.windowEndsAt) ? { until: queued.windowEndsAt } : {});
				started = { jobId: queued.survivingJobId, theirs: true };
			}
			log("new_task_queued", { ask: row.id, jobId: started.jobId, ...(started.theirs && { theirs: true }) });
		}
		return settle(row, "started", started);
	}

	/** Whether this host may act on the ask: its project holds the repository here, and it can reach the forge as itself. */
	function mine(ask) {
		const entry = (projects() ?? []).find((p) => p?.id === ask.project);
		if (!serves(memberRepo(ask.member).kind)) return false;
		return entry === undefined ? false : (entry.members ?? []).includes(ask.member) ? true : "member-gone";
	}

	async function consider(row, at) {
		const ask = row.ask;
		const onItem = ask.mode === "item";
		const adds = ask.mode === "add";
		if ((onItem && (readItem === null || busyRefs === null)) || (adds && [readItem, busyRefs, addComment, asked].includes(null)) || (ask.pictures !== undefined && pictures === null)) return;
		if (ask.state === "made") {
			// Its own host goes on at once; another leaves it to that host for a while. Past the time a run is still started for it, any
			// host may end it: one whose project or credential is gone everywhere would otherwise be said to be on its way for a day.
			const serving = mine(ask) === true;
			if (ask.host !== host && at - Date.parse(ask.takenAt) < NEW_TASK_LEASE_MS) return;
			if (!serving && at - Date.parse(ask.madeAt) <= NEW_TASK_FINISH_MS + NEW_TASK_LEASE_MS) return;
			if (now() - (tried.get(row.id) ?? -Infinity) < NEW_TASK_RETRY_MS) return;
			tried.set(row.id, now());
			const held = await claim(row, {});
			return held === null ? undefined : void (await (adds ? addTo : onItem ? startItem : finish)(held, serving));
		}
		const may = mine(ask);
		if (may === false) return;
		const now0 = ask.automation !== undefined && may === true ? automationNow(ask) : undefined;
		if (now0 === null) return;
		const no = may === "member-gone" ? may : AUTOMATION_WHY[now0] ?? null;
		// Hosts' files may differ for a moment after an edit: one that does not agree leaves the ask to one that does, then says no.
		if (no !== null) return at - Date.parse(ask.at) < NEW_TASK_AGREE_MS ? undefined : void (await settle(row, "refused", { why: no }));
		const held = await claim(row, { state: "taken" });
		if (held === null) return;
		log("new_task_taken", { ask: row.id, mode: ask.mode });
		if (onItem) {
			tried.set(row.id, now());
			return void (await startItem(held));
		}
		if (adds) {
			tried.set(row.id, now());
			return void (await addTo(held));
		}
		const made = await open(held);
		if (!made) return;
		tried.set(row.id, now());
		await finish(made);
	}

	const taker = {
		start() {
			if (timer === null && tasks.ready) {
				timer = setInterval(() => void taker.tick(), SKILL_ASKS_TICK_MS);
				timer.unref?.();
			}
			return taker;
		},
		close() {
			stopped = true;
			clearInterval(timer);
		},
		async tick() {
			if (looking || stopped) return;
			looking = true;
			try {
				const rows = await tasks.rows();
				failing = false;
				const at = rows.length > 0 ? await tasks.now() : 0;
				for (const row of rows) {
					if (stopped) break;
					if (row.ask === null) continue;
					try {
						const stands = askStands(row.ask, at);
						// An ask past its time is ended by a host that could have taken it, and by no other: what one host cannot serve is not
						// its to call over. The console ends one that no host serves, when it is read or before another is kept.
						if (stands !== row.ask) {
							if (stands === null || mine(row.ask) === true) await tasks.swap(row, stands);
							continue;
						}
						if (NEW_TASK_SETTLED.includes(row.ask.state) || row.ask.state === "taken") continue;
						await consider(row, at);
					} catch (error) {
						// The ask stays where it was written last: one that was made is gone on with, one that was taken ends `unknown`.
						log("new_task_failed", { ask: row.id, code: codeOf(error) });
					}
				}
			} catch (error) {
				// Once for a fault that lasts, since this looks every two seconds.
				if (!failing && !stopped) log("new_tasks_unread", { code: codeOf(error) });
				failing = true;
			} finally {
				looking = false;
			}
		},
	};
	return taker;
}
