import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { groupTriggers, withAskedLogins } from "../src/trigger-groups.mjs";

// Issue #1605: the receiver puts the logins an automation names on its jobs, in one step for every way in.

const entry = (logins, type = { type: "label", any: ["pi"] }) => ({ on: type, run: { kind: "github", flow: "fix", ...(logins && { logins }) } });
const grouped = (triggers) => groupTriggers(parseTriggers(JSON.stringify({ version: 24, triggers }), "triggers.json"));
const job = (index) => ({ kind: "github", repo: "org/repo", trigger: { deliveryId: "d", matched: { index, type: "label" } } });

test("a job carries the logins of the automation it matched, by its place in the file", () => {
	const cfg = grouped([entry(), entry({ openai: "two" }), entry({ anthropic: "one" }, { type: "comment", phrase: "/pi" })]);
	assert.equal(Object.hasOwn(withAskedLogins(cfg, job(0)), "loginsAsked"), false);
	assert.deepEqual(withAskedLogins(cfg, job(1)).loginsAsked, { openai: "two" });
	assert.deepEqual(withAskedLogins(cfg, job(2)).loginsAsked, { anthropic: "one" });
	const plain = grouped([entry()]);
	assert.equal(Object.hasOwn(plain, "logins"), false, "groups without the field are what they were");
	for (const [cfgs, one] of [[plain, job(0)], [cfg, job(9)], [cfg, {}], [null, job(1)]]) assert.equal(withAskedLogins(cfgs, one), one);
});

test("every way in puts them on: the four forges' hooks and the poller", () => {
	const text = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
	const receiver = text("receiver.mjs");
	assert.equal(receiver.match(/await fanout\(withAskedLogins\(cfg\.triggers, job\), /g)?.length, 4);
	assert.equal(receiver.match(/await fanout\(/g).length, 4, "and no other arm queues a job");
	const poller = text("poller.mjs");
	assert.equal(poller.match(/ctx\.enqueue\(/g).length, poller.match(/ctx\.enqueue\(withAskedLogins\(/g).length);
});
