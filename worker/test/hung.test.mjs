import assert from "node:assert/strict";
import { test } from "node:test";
import { endedCallText, HUNG_PROGRAMS, HUNG_TOOLS, HUNG_WAITS, hungText, recordedHung } from "../src/hung.mjs";
import { recordedLimits } from "../src/run-history.mjs";

// Issue #1850: what a run waited on as its limit ended it, rebuilt from closed words and said in a sentence.

const LIMITS = { idleMinutes: 20, stallMinutes: 0, maxMinutes: null, basis: "activity" };

test("a record keeps the closed words alone: a name it does not know is other, and no string of a job's is copied", () => {
	const hung = { tools: ["bash", "acme_secret", "bash", "constructor"], openS: 1200, programs: [["cat", "pipe"], ["acme-secret", "a word of its own"], ["cat", "pipe"]], note: "x" };
	assert.deepEqual(recordedHung(hung), { tools: ["bash", "other"], openS: 1200, programs: [["cat", "pipe"], ["other", "sleeping"]] });
	assert.deepEqual(recordedLimits({ ...LIMITS, hung }).hung, recordedHung(hung));
	assert.doesNotMatch(JSON.stringify(recordedLimits({ ...LIMITS, hung })), /secret|own|note/);
});

test("what is not the shape is not kept, and a record without it is what it always was", () => {
	for (const bad of [null, undefined, "bash", [], {}, { tools: "bash", openS: 1, programs: [] }, { tools: [], openS: -1, programs: [] }, { tools: [], openS: 1.5, programs: [] }, { tools: [], openS: 1e12, programs: [] }, { tools: [], openS: 1, programs: ["cat"] }]) {
		assert.equal(recordedHung(bad), null, JSON.stringify(bad));
		assert.deepEqual(recordedLimits({ ...LIMITS, hung: bad }), LIMITS);
		assert.equal(hungText(bad), null);
	}
	assert.equal(recordedHung({ tools: HUNG_TOOLS, openS: 1, programs: HUNG_PROGRAMS.map((name) => [name, "pipe"]) }).programs.length, 6, "bounded");
});

test("it is said in words, the programs that did the same together", () => {
	const say = (tools, openS, programs) => hungText({ tools, openS, programs });
	assert.equal(say(["bash"], 1205, [["bash", "fifo"]]), "The open tool was `bash`, for 20 min. `bash` waited on a named pipe with nothing at its other end.");
	assert.equal(say(["bash", "other"], 5400, [["cat", "pipe"], ["node", "pipe"], ["sleep", "timer"]]), "The open tools were `bash` and another tool, for 1 h 30 min. `cat` and `node` waited on a pipe for another program, and `sleep` slept.");
	assert.equal(say(["read"], 7200, []), "The open tool was `read`, for 2 h.");
	assert.equal(say(["other"], 45, [["other", "running"]]), "The open tool was another tool, for 45 s. Another program was still running.");
	assert.equal(say(["bash"], 60, [["git", "stopped"], ["vim", "stopped"]]), "The open tool was `bash`, for 1 min. `git` and `vim` were paused.");
	assert.equal(say([], 0, []), "No tool was open: it waited for its model, for pi or for an extension.");
	for (const wait of HUNG_WAITS) assert.match(say(["bash"], 60, [["node", wait]]), /`node` [a-z].*\.$/, wait);
});

test("the one call that was ended so that the run could go on is kept and said the same way", () => {
	const ended = { tools: ["bash"], openS: 1210, programs: [["cat", "fifo"], ["acme-secret", "fifo"]] };
	assert.deepEqual(recordedLimits({ ...LIMITS, ended }).ended, { ...ended, programs: [["cat", "fifo"], ["other", "fifo"]] });
	assert.deepEqual(endedCallText(ended), { short: "`cat` and another program waited on a named pipe with nothing at its other end", text: "One time nothing happened for the idle limit, so `bash` was stopped after 20 min and the run went on. `cat` and another program waited on a named pipe with nothing at its other end." });
	assert.match(endedCallText({ tools: ["bash", "read"], openS: 900, programs: [] }).text, /so `bash` and `read` were stopped after 15 min/);
	assert.deepEqual(endedCallText({ tools: ["read"], openS: 60, programs: [] }), { short: "`read` hung for 1 min", text: "One time nothing happened for the idle limit, so `read` was stopped after 1 min and the run went on." });
	assert.equal(endedCallText({ tools: [], openS: 0, programs: [] }), null);
	assert.equal(endedCallText(undefined), null);
});
