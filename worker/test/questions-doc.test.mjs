import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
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
