import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { signedLine, wokenFault } from "../../.github/scripts/question-pause-smoke.mjs";

/** Issue #1567: what the conformance case accepts. The case itself runs on a real image (verify-image.sh, podman-conformance.mjs). */
const key = "ab".repeat(32);
const line = (body, by = key) => {
	const text = JSON.stringify(body);
	return `${text.slice(0, -1)},"auth":"${createHmac("sha256", by).update(text).digest("hex")}"}\n`;
};
const exit = (over = {}) => ({ event: "exit", jobId: "j", code: 0, reason: "stop", tokens: { costUnanswered: 0 }, ...over });
const said = 'model-told "The person answered: go left."\nmodel-beat "still-beating\\n"\n';

test("issue #1567: a line counts only under this run's own key, whole and unaltered", () => {
	assert.equal(signedLine(`x\n${line(exit())}`, "exit", key).reason, "stop");
	assert.equal(signedLine(line(exit(), "cd".repeat(32)), "exit", key), null);
	assert.equal(signedLine(line(exit()).replace('"stop"', '"else"'), "exit", key), null);
	assert.equal(signedLine(`${JSON.stringify(exit())}\n`, "exit", key), null);
	assert.equal(signedLine(line(exit()), "waiting", key), null);
});

test("issue #1567: a run went on only when it ended by itself, was told the answer, lost no call and kept its processes", () => {
	const ran = (over = {}) => ({ code: 0, out: said + line(exit()), key, beats: true, ...over });
	assert.equal(wokenFault(ran()), null);
	assert.match(wokenFault(ran({ out: said })), /no exit line/);
	assert.match(wokenFault(ran({ code: 2 })), /ended 2/);
	assert.match(wokenFault(ran({ out: said + line(exit({ reason: "awaiting-input" })) })), /awaiting-input/);
	assert.match(wokenFault(ran({ out: line(exit()) })), /not told the answer/);
	assert.match(wokenFault(ran({ out: said + line(exit({ tokens: { costUnanswered: 1 } })) })), /1 provider call/);
	assert.match(wokenFault(ran({ out: said + line(exit({ tokens: null })) })), /unknown number/);
	assert.match(wokenFault(ran({ out: said.replace("still-beating", "no-beat") + line(exit()) })), /process it started/);
	assert.equal(wokenFault(ran({ out: said.replace("still-beating", "no-beat") + line(exit()), beats: false })), null, "a new container has none of its processes");
});
