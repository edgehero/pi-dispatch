import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";
import { questionContinuationJobId } from "../src/question-runtime.mjs";
import { hostQueueName } from "../src/queue.mjs";
import {
	REQUEST_STEP_COMMAND_LINES, REQUEST_STEP_COMMAND_MAX, REQUEST_STEP_FILES_MAX, REQUEST_STEP_KEYS, REQUEST_STEP_KINDS, REQUEST_STEP_MESSAGE_MAX, REQUEST_STEP_NOTE_MAX, REQUEST_STEP_OPEN_LABEL_MAX,
	REQUEST_STEP_OVER_MAX, REQUEST_STEP_PART_MAX, REQUEST_STEP_PARTS_MAX, REQUEST_STEP_THEN_MAX, REQUEST_STEP_VALUE_MAX, REQUEST_STEP_WHERE_MAX, REQUEST_TODO_STEPS_TOTAL,
} from "../src/request-contract.mjs";
import { STEPS_DRAFT_FILE_BYTES, STEPS_DRAFT_FILES, STEPS_DRAFTS_DAY, STEPS_DRAFTS_IN_HAND } from "../src/steps-draft.mjs";
import { stepsDraftCap } from "../src/task-draft-cap.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { SETTLED_MAX, SETTLED_MAX_BYTES, settledEntries, settledForRun } from "../src/settled.mjs";
import { REQUEST_CHANGED_MAX, REQUEST_CHOICE_LABEL_MAX, REQUEST_CHOICE_WHY_MAX, REQUEST_EFFECT_MAX, REQUEST_IMAGES_MAX, REQUEST_NOTE_MAX, REQUEST_QUESTION_KEYS, REQUEST_QUESTION_LINE_MAX, REQUEST_QUESTION_NAME_MAX, REQUEST_QUESTION_TEXT_MAX, REQUEST_QUESTIONS_MAX, REQUEST_SET_CHOICE_KEYS, REQUEST_SET_CHOICES_MAX, REQUEST_SET_DETAIL_BODY_MAX, REQUEST_SET_DETAILS_MAX, REQUEST_UNDO_MAX, REQUEST_TODO_COST_NOTE_MAX, REQUEST_TODO_EFFECTS, REQUEST_TRIED_DID_MAX, REQUEST_TRIED_ENDED_MAX, REQUEST_TRIED_KEYS, REQUEST_TRIED_MAX, REQUEST_TODO_FOR_MAX, REQUEST_TODO_KEYS, REQUEST_TODO_REPORT, REQUEST_TODO_REPORT_NAME_MAX, REQUEST_TODO_REPORT_NAMED, REQUEST_TODO_STEP_MAX, REQUEST_TODO_STEPS_MAX, REQUEST_WHY_MAX } from "../src/request-contract.mjs";
import { parseSetInput, SET_COMMANDS, setAnswerOf } from "../src/question-set.mjs";
import { parseTodoInput, TODO_COMMANDS, TODO_HOLD_MAX_MS, TODO_WAYS } from "../src/question-todo.mjs";
import { isFreshAskRun, parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

/**
 * Issue #917: docs/questions.md's worked example is a triggers file an operator can paste. It loads as written (the
 * review trigger asks in fresh mode beside its secret, the comment trigger takes the answers), and it says the version
 * it needs: without `"version": 13` the loader refuses it, which is why the page shows it.
 */

const page = readFileSync(new URL("../../docs/questions.md", import.meta.url), "utf8");
const example = () => {
	const section = page.slice(page.indexOf("## Worked example"));
	const block = /```json\n([\s\S]*?)\n```/.exec(section);
	assert.ok(block, "the worked example has a JSON block");
	return block[1];
};

test("the worked example loads as written: a fresh-mode review beside its secret, and the comment trigger the answer comes through", () => {
	const text = example();
	const doc = JSON.parse(text);
	assert.equal(doc.version, 13);
	assert.ok(doc.version <= TRIGGERS_FILE_VERSION);
	const entries = parseTriggers(text, "/triggers.json");
	assert.equal(entries.length, 2);
	const review = entries.find((e) => e.run.flow === "review");
	assert.equal(isFreshAskRun(review.run), true, "fresh mode: awaitInput without resume");
	assert.ok(review.run.secrets?.REVIEW_TOKEN, "beside a secret, which resume mode would refuse");
	assert.ok(entries.some((e) => e.on.type === "comment"));
});

test("without the version the page shows, the same file is refused, naming version 13", () => {
	const doc = JSON.parse(example());
	delete doc.version;
	assert.throws(() => parseTriggers(JSON.stringify(doc), "/triggers.json"), /version 13/);
	assert.match(page, /declares `"version": 13`/, "and the page says a file written by hand declares it");
});

test("the page says only a true race is refused as already answered, a later forge reply runs as an ordinary job, and a console answer is quoted on the item", () => {
	assert.match(page, /Only a true race gets the fixed comment\s+`question-already-answered`/);
	assert.match(page, /a later reply on the item answers nothing:\s+it runs as the ordinary comment job it is/);
	assert.doesNotMatch(page, /A later answer to the same question gets one fixed comment/);
	assert.match(page, /A console answer is also posted on the item, quoted under the operator's token name/);
	// Issue #1436: a cancel holds, on both pages, and the way to answer again instead is named.
	assert.match(page, /\*\*A cancel holds\.\*\* Cancelling that run while it waits ends the question with it/);
	assert.match(page, /to answer again instead, withdraw the answer, which leaves the question open/);
	const consoleDoc = readFileSync(new URL("../../docs/console.md", import.meta.url), "utf8");
	assert.match(consoleDoc, /To stop it, cancel\s+that run while it waits, or withdraw the question/);
	for (const text of [page, consoleDoc]) assert.doesNotMatch(text, /cancelling [^.]* does not hold|is queued again by the worker/i);
	const backup = readFileSync(new URL("../../docs/backup.md", import.meta.url), "utf8");
	assert.match(backup, /`run:question:decision:<sha>`/);
	const reasons = readFileSync(new URL("../../docs/reasons.md", import.meta.url), "utf8");
	const already = reasons.slice(reasons.indexOf("### question-already-answered"), reasons.indexOf("### question-superseded"));
	assert.match(already, /A forge reply written after the question was answered is not refused/);
});

test("the upgrade notes do not claim a receiver change the release does not make", () => {
	const notes = readFileSync(new URL("../../docs/upgrading.md", import.meta.url), "utf8");
	const block = notes.slice(notes.indexOf("#### Questions a skill can ask"), notes.indexOf("#### Dated requests"));
	assert.ok(block.length > 0);
	assert.doesNotMatch(block, /the receiver \(its package floor\)|then the receiver and the poller \(package floor\)/);
	assert.match(block, /The receiver and the poller have no change of their own/);
	assert.match(block, /then the console, then reinstall the receiver and the poller/, "the receiver is in the order");
	assert.match(block, /Add a fresh-mode trigger only after the image, every worker and the console run this release and the receiver and the poller were reinstalled/);
	assert.match(block, /`run:question:decision:<sha>`/, "the decision keys are named");
});

/** A table's rows under `heading` of a page, each its cells. */
const tableUnder = (text, heading) => {
	const section = text.slice(text.indexOf(heading));
	const lines = section.slice(section.indexOf("\n| ") + 1).split("\n");
	return lines.slice(2, lines.findIndex((line) => !line.startsWith("|"))).map((line) => line.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, "")));
};

test("issue #1470: the To do's fields and bounds on the page are the contract's", () => {
	const rows = new Map(tableUnder(page, "## A To do").map(([field, , bounds]) => [field.replaceAll("`", ""), bounds]));
	assert.deepEqual([...rows.keys()].sort(), [...REQUEST_TODO_KEYS].sort());
	const says = {
		steps: [`1 to ${REQUEST_TODO_STEPS_MAX} steps, each a line of at most ${REQUEST_TODO_STEP_MAX} characters`],
		neededBy: [`at most ${REQUEST_WHY_MAX}`],
		outsideCost: [`at most ${REQUEST_TODO_COST_NOTE_MAX}`],
		report: [...REQUEST_TODO_REPORT.map((part) => `\`${part}\``), `For ${new Intl.ListFormat("en-GB").format(REQUEST_TODO_REPORT_NAMED.map((part) => `\`${part}\``))} it may be the name`, `at most ${REQUEST_TODO_REPORT_NAME_MAX}`],
		for: [`at most ${REQUEST_TODO_FOR_MAX}`],
		effects: [...REQUEST_TODO_EFFECTS.map((outcome) => `\`${outcome}\``), `at most ${REQUEST_EFFECT_MAX}`],
		tried: [`1 to ${REQUEST_TRIED_MAX}`, ...REQUEST_TRIED_KEYS.map((key) => `\`${key}\``), `at most ${REQUEST_TRIED_DID_MAX}`, `at most ${REQUEST_TRIED_ENDED_MAX}`],
	};
	for (const [field, bounds] of rows) {
		const text = field === "effects" ? tableUnder(page, "## A To do").find(([name]) => name === "`effects`").join(" ") : bounds;
		for (const part of says[field]) assert.ok(text.includes(part), `${field}: ${part}`);
		// No number stands there that the contract does not give.
		for (const [, n] of text.matchAll(/at most (\d+)/g)) assert.ok(says[field].some((part) => part.includes(`at most ${n}`)), `${field}: at most ${n}`);
	}
	assert.match(page, new RegExp(`at\\s+most ${TODO_HOLD_MAX_MS / 86_400_000} days ahead`));
});

test("issue #1743: a step's fields and bounds on the page are the contract's, and so are those of Ask pi for the steps", () => {
	const rows = tableUnder(page, "### A step holds the thing itself");
	const says = {
		do: [REQUEST_TODO_STEP_MAX], where: [REQUEST_STEP_WHERE_MAX], command: [REQUEST_STEP_COMMAND_LINES, REQUEST_STEP_COMMAND_MAX], open: [REQUEST_STEP_OPEN_LABEL_MAX], message: [REQUEST_STEP_MESSAGE_MAX, REQUEST_STEP_FILES_MAX],
		parts: [REQUEST_STEP_PARTS_MAX, REQUEST_STEP_PART_MAX], value: [24, REQUEST_STEP_VALUE_MAX], over: [REQUEST_STEP_OVER_MAX], deletes: [REQUEST_STEP_NOTE_MAX], changes: [REQUEST_STEP_NOTE_MAX], then: [REQUEST_STEP_THEN_MAX],
	};
	const seen = new Set();
	for (const [names, , bounds] of rows) for (const [, field] of names.matchAll(/`(\w+)`/g)) {
		seen.add(field);
		// The bounds of the row, each a number of the contract's and none left out.
		const said = [...bounds.replaceAll(",", "").matchAll(/\d+/g)].map(([n]) => Number(n)).filter((n) => !(field === "parts" && n === 1));
		assert.deepEqual(said.sort((a, b) => a - b), [...says[field]].sort((a, b) => a - b), field);
	}
	assert.deepEqual([...seen].sort(), [...REQUEST_STEP_KEYS].sort());
	for (const kind of REQUEST_STEP_KINDS) assert.ok(rows.find(([name]) => name === "`where`")[1].includes("`" + kind + "`"), kind);
	assert.ok(page.includes(`at most ${REQUEST_TODO_STEPS_TOTAL.toLocaleString("en-US")} characters`));
	const ask = page.slice(page.indexOf("### Ask pi for the steps"), page.indexOf("### What pi never asks"));
	for (const part of [`up to ${STEPS_DRAFT_FILES} files`, `at most ${STEPS_DRAFT_FILE_BYTES / 1024} KB each`, `at most $${(stepsDraftCap({}) / 1e6).toFixed(2)}`, `at most ${STEPS_DRAFTS_IN_HAND} at once and ${STEPS_DRAFTS_DAY} a day`]) assert.ok(ask.includes(part), part);
});

test("issue #1470: the rollback's delete takes an id out of every index an earlier release reads, and its answers' jobs out of the queue, before its record", async () => {
	const { questionKeys } = await import("../src/question-record.mjs");
	const notes = readFileSync(new URL("../../docs/upgrading.md", import.meta.url), "utf8");
	const step = /The rollback's delete[^]*?```bash\n([^]*?)```/.exec(notes)[1];
	// The photos (issue #1475) are of a later release than the one this step goes back from, whose own step takes them (below).
	const { prefix, recordPrefix, residentOpen, photos: _photos, ...rest } = questionKeys();
	const indexes = Object.values(rest).filter((key) => typeof key === "string").map((key) => key.slice(prefix.length));
	assert.ok(indexes.length >= 3, indexes.join(" "));
	assert.ok(residentOpen.startsWith(prefix), "a resident asks for no To do, and its questions are of version 2");
	assert.deepEqual(/for index in ([a-z ]+);/.exec(step)[1].split(" ").sort(), indexes.sort(), "an index left out keeps the id for good");
	assert.ok(step.includes(`--pattern '${recordPrefix}*'`) && step.includes(`ZREM "${prefix}$index" "$id"`));
	const last = step.lastIndexOf('vk DEL "$key"');
	assert.ok(step.indexOf("ZREM") < last && step.indexOf('vk DEL "$job"') < last && last > 0);
	// The pattern finds every job an answer to the question can have, and the lists are all a queue keeps a job's id in.
	const pattern = /--pattern "(bull:[^"]+)"/.exec(step)[1];
	const id = "0123456789ab".padEnd(64, "c");
	const finds = new RegExp(`^${pattern.replace("${id:0:12}", id.slice(0, 12)).replaceAll("*", ".*")}$`);
	for (const kind of FORGE_KINDS) for (const sends of [undefined, 2]) {
		const job = questionContinuationJobId({ kind, id, generation: 1, sends });
		for (const key of [job, `${job}.r1`, `${job}:logs`]) for (const queue of ["pi-jobs", hostQueueName("mini1")]) assert.match(queueKey(queue, key), finds);
	}
	assert.doesNotMatch(queueKey("pi-jobs", questionContinuationJobId({ kind: "github", id: "f".repeat(64), generation: 1 })), finds);
	const lists = [...step.matchAll(/for list in ([a-z ]+);/g)].flatMap(([, names]) => names.split(" ")).sort();
	assert.deepEqual(lists, ["active", "completed", "delayed", "failed", "paused", "prioritized", "wait"]);
});

test("issue #1470: the commands on the chat page and on its screen are the ones it takes, each typed as the page shows it", () => {
	const chat = readFileSync(new URL("../../docs/chat.md", import.meta.url), "utf8");
	const todo = { id: "a".repeat(64), generation: 1, last: { outcome: "done" } };
	const named = (text) => [...text.matchAll(/(?<![\w`/])`?\/([a-z]+)/g)].map((m) => m[1]);
	const rows = tableUnder(chat, "### A To do");
	for (const [typed] of rows) {
		const got = parseTodoInput(typed.replaceAll("`", ""), todo);
		assert.equal(got.refusal, undefined, typed);
	}
	const source = readFileSync(new URL("../src/question-todo.mjs", import.meta.url), "utf8");
	const taken = [...new Set([...source.slice(source.indexOf("export function parseTodoInput")).matchAll(/name === "([a-z]+)"/g)].map((m) => m[1]).concat(TODO_WAYS))].sort();
	assert.ok(taken.length >= 12, taken.join(" "));
	assert.deepEqual([...new Set(rows.flatMap((row) => named(row.join(" "))))].sort(), taken, "docs/chat.md");
	assert.deepEqual([...new Set(named(TODO_COMMANDS.join(" ")))].sort(), taken, "the screen");
	for (const name of taken) assert.doesNotMatch(parseTodoInput(`/${name}`, todo).refusal ?? "", /reported with a command/, `/${name} is one`);
});

test("issue #1566: a set's fields and bounds on the page are the contract's, and its example is an answer as it is written", () => {
	const rows = new Map(tableUnder(page, "## A set of questions").map(([field, what, bounds]) => [field.replaceAll("`", ""), `${what} ${bounds}`]));
	assert.deepEqual([...rows.keys()].sort(), [...REQUEST_QUESTION_KEYS].sort());
	const says = {
		key: ["24 at most"],
		name: [`at most ${REQUEST_QUESTION_NAME_MAX} characters`],
		question: [`at most ${REQUEST_QUESTION_LINE_MAX}`],
		text: [`at most ${REQUEST_QUESTION_TEXT_MAX}`],
		details: [`up to ${REQUEST_SET_DETAILS_MAX}`, `at most ${REQUEST_SET_DETAIL_BODY_MAX.toLocaleString("en-US")}`],
		choices: [`up to ${REQUEST_SET_CHOICES_MAX}`, ...REQUEST_SET_CHOICE_KEYS.map((key) => `\`${key}\``), ...[["label", REQUEST_CHOICE_LABEL_MAX], ["note", REQUEST_NOTE_MAX], ["why", REQUEST_CHOICE_WHY_MAX], ["effect", REQUEST_EFFECT_MAX], ["undo", REQUEST_UNDO_MAX]].map(([key, max]) => `\`${key}\` at most ${max}`)],
		suggested: ["one of this question's choices"],
		changed: [`at most ${REQUEST_CHANGED_MAX}`],
	};
	for (const [field, text] of rows) for (const part of says[field]) assert.ok(text.includes(part), `${field}: ${part}`);
	assert.match(page, new RegExp(`a set\\]\\(#a-set-of-questions\\) of 1 to ${REQUEST_QUESTIONS_MAX} questions`));
	assert.match(page, new RegExp(`A set holds at most ${REQUEST_IMAGES_MAX} images in all`));
	const section = page.slice(page.indexOf("## A set of questions"), page.indexOf("## A To do"));
	const shown = /```text\n([\s\S]*?)\n```/.exec(section)[1];
	const set = [
		{ key: "limit", name: "Limit", question: "What does it count?", choices: [{ key: "per-key", label: "Per API key" }] },
		{ key: "at-limit", name: "At the limit", question: "What happens?", choices: [{ key: "refuse", label: "Refuse and say when" }] },
		{ key: "start", name: "Start", question: "When?" },
	];
	assert.equal(setAnswerOf(set, [{ key: "limit", choice: "per-key" }, { key: "at-limit", choice: "refuse" }, { key: "start", words: "On 1 February, so billing can tell the customers first." }]).text, shown);
});

test("issue #1568: the bounds of what is settled on the page are the ones the worker and the contract hold, and its example is what a run reads", () => {
	const section = page.slice(page.indexOf("## What is settled"), page.indexOf("## A To do")).replace(/\s+/g, " ");
	for (const said of [`one line of at most ${REQUEST_CHANGED_MAX} characters`, `at most ${SETTLED_MAX} a task and ${SETTLED_MAX_BYTES / 1024} KB in all`, `kept for ${WORK_KEPT_MS / 86_400_000} days`]) assert.ok(section.includes(said), said);
	const shown = JSON.parse(`{${/```json\n([\s\S]*?)\n```/.exec(page.slice(page.indexOf("## What is settled")))[1]}}`);
	const entries = settledEntries({ id: "ab".repeat(32), generation: 1, flow: "fix", key: "limit", options: "choice", text: "What does the export limit count?" }, { choice: { key: "per-key", label: "Per API key" }, at: Date.parse("2026-12-22T10:00:00Z"), by: "forge" });
	assert.deepEqual(shown, { settled: settledForRun(entries, "fix") });
});

test("issue #1566: the commands of a set on the chat page and on its screen are the ones it takes, each typed as the page shows it", () => {
	const chat = readFileSync(new URL("../../docs/chat.md", import.meta.url), "utf8");
	const set = [{ key: "limit", name: "Limit", question: "?", choices: [{ key: "per-key", label: "Per API key" }], suggested: "per-key" }, { key: "at-limit", name: "At the limit", question: "?" }, { key: "start", name: "Start", question: "?" }];
	const named = (text) => [...text.matchAll(/(?<![\w`/])`?\/([a-z]+)/g)].map((m) => m[1]);
	const rows = tableUnder(chat, "### A set of questions");
	for (const [typed] of rows) assert.equal(parseSetInput(typed.replaceAll("`", ""), set, {}).refusal, undefined, typed);
	const taken = ["ask", "clear", "pick", "say", "send", "take"];
	for (const name of taken) assert.doesNotMatch(parseSetInput(`/${name}`, set, {}).refusal ?? "", /answered with commands/, `/${name} is one`);
	assert.deepEqual([...new Set(rows.flatMap((row) => named(row[0])))].sort(), taken, "docs/chat.md");
	assert.deepEqual([...new Set(named(SET_COMMANDS.join(" ")))].sort(), taken, "the screen");
});
