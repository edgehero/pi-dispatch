import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";
import { questionContinuationJobId } from "../src/question-runtime.mjs";
import { hostQueueName } from "../src/queue.mjs";
import { REQUEST_EFFECT_MAX, REQUEST_TODO_COST_NOTE_MAX, REQUEST_TODO_EFFECTS, REQUEST_TODO_FOR_MAX, REQUEST_TODO_KEYS, REQUEST_TODO_REPORT, REQUEST_TODO_REPORT_NAME_MAX, REQUEST_TODO_REPORT_NAMED, REQUEST_TODO_STEP_MAX, REQUEST_TODO_STEPS_MAX, REQUEST_WHY_MAX } from "../src/request-contract.mjs";
import { parseTodoInput, TODO_COMMANDS, TODO_HOLD_MAX_MS } from "../src/question-todo.mjs";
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
		steps: [`1 to ${REQUEST_TODO_STEPS_MAX} lines, each at most ${REQUEST_TODO_STEP_MAX} characters`],
		neededBy: [`at most ${REQUEST_WHY_MAX}`],
		outsideCost: [`at most ${REQUEST_TODO_COST_NOTE_MAX}`],
		report: [...REQUEST_TODO_REPORT.map((part) => `\`${part}\``), `For ${REQUEST_TODO_REPORT_NAMED.map((part) => `\`${part}\``).join(" and ")} it may be the name`, `at most ${REQUEST_TODO_REPORT_NAME_MAX}`],
		for: [`at most ${REQUEST_TODO_FOR_MAX}`],
		effects: [...REQUEST_TODO_EFFECTS.map((outcome) => `\`${outcome}\``), `at most ${REQUEST_EFFECT_MAX}`],
	};
	for (const [field, bounds] of rows) {
		const text = field === "effects" ? tableUnder(page, "## A To do").find(([name]) => name === "`effects`").join(" ") : bounds;
		for (const part of says[field]) assert.ok(text.includes(part), `${field}: ${part}`);
		// No number stands there that the contract does not give.
		for (const [, n] of text.matchAll(/at most (\d+)/g)) assert.ok(says[field].some((part) => part.includes(`at most ${n}`)), `${field}: at most ${n}`);
	}
	assert.match(page, new RegExp(`at\\s+most ${TODO_HOLD_MAX_MS / 86_400_000} days ahead`));
});

test("issue #1470: the rollback's delete takes an id out of every index an earlier release reads, and its answers' jobs out of the queue, before its record", async () => {
	const { questionKeys } = await import("../src/question-record.mjs");
	const notes = readFileSync(new URL("../../docs/upgrading.md", import.meta.url), "utf8");
	const step = /The rollback's delete[^]*?```bash\n([^]*?)```/.exec(notes)[1];
	const { prefix, recordPrefix, residentOpen, ...rest } = questionKeys();
	const indexes = Object.values(rest).filter((key) => typeof key === "string").map((key) => key.slice(prefix.length));
	assert.ok(indexes.length >= 3, indexes.join(" "));
	assert.ok(residentOpen.startsWith(prefix), "the 5.7.3 rollback removes v3; a resident's To do first ships at v4, removed from its page before rolling back");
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
	const taken = [...new Set([...source.slice(source.indexOf("export function parseTodoInput")).matchAll(/name === "([a-z]+)"/g)].map((m) => m[1]))].sort();
	assert.ok(taken.length >= 8, taken.join(" "));
	assert.deepEqual([...new Set(rows.flatMap((row) => named(row.join(" "))))].sort(), taken, "docs/chat.md");
	assert.deepEqual([...new Set(named(TODO_COMMANDS.join(" ")))].sort(), taken, "the screen");
	for (const name of taken) assert.doesNotMatch(parseTodoInput(`/${name}`, todo).refusal ?? "", /reported with a command/, `/${name} is one`);
});
