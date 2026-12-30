import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as runner from "../../image/runner/src/request-contract.mjs";
import * as worker from "../src/request-contract.mjs";
import { forgeRefKind, pickRequestFields, questionSetText, REQUEST_FORGE_KINDS, requestCounts, requestDetailsOf, requestFieldProblems, requestForge, requestWireProblems } from "../src/request-contract.mjs";
import { normalizeAsk, parseQuestionFile, QUESTION_TEXT_MAX, questionFileText } from "../src/question-contract.mjs";

/**
 * Issue #1238: the request contract. Its two copies are one file, every bound an agent can break has the one sentence
 * the agent reads for it, a call that breaks several is refused with every sentence at once, and a ref or a link is
 * judged against the forge the job serves.
 */

const GITHUB = { kind: "github", base: "https://github.com", repo: "acme/web" };
const GITLAB = { kind: "gitlab", base: "https://gitlab.example.com", repo: "acme/platform/api" };
const FORGEJO = { kind: "forgejo", base: "http://forge.lan:3000", repo: "acme/web" };
const AZURE = { kind: "azure", base: "https://dev.azure.com/acme", repo: "Web/web" };
const approval = (args, forge = GITHUB) => requestFieldProblems(args, { kind: "approval", forge });
const question = (args, options = "free-text", forge = GITHUB) => requestFieldProblems(args, { kind: "question", options, forge });

test("the runner's copy of the request contract is the worker's, byte for byte, and the package exports it", () => {
	const a = readFileSync(new URL("../src/request-contract.mjs", import.meta.url));
	const b = readFileSync(new URL("../../image/runner/src/request-contract.mjs", import.meta.url));
	assert.ok(a.equals(b), "worker/src/request-contract.mjs and image/runner/src/request-contract.mjs differ");
	assert.deepEqual(Object.keys(runner).sort(), Object.keys(worker).sort());
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(pkg.exports["./request-contract"], "./src/request-contract.mjs");
	// A leaf: it imports nothing, so both trees and the console carry it as it is.
	assert.doesNotMatch(a.toString("utf8"), /^import /m);
	// The text rules are escapes, never the characters themselves (a literal line separator ends a regular expression).
	assert.doesNotMatch(a.toString("utf8"), /[^\x00-\x7f]/);
});

test("the bounds are the ones issue #1238 decided, and the choice rule is the question contract's", async () => {
	const q = await import("../src/question-contract.mjs");
	assert.deepEqual([...worker.REQUEST_PRIORITIES], ["blocking", "high", "normal", "low"]);
	assert.equal(worker.REQUEST_DEFAULT_PRIORITY, "normal");
	assert.deepEqual([worker.REQUEST_BLOCKS_MAX, worker.REQUEST_WHY_MAX, worker.REQUEST_EFFECT_MAX, worker.REQUEST_APPROVAL_CHOICES_MAX], [4, 140, 140, 2]);
	assert.deepEqual([...worker.REQUEST_SURE], ["sure", "likely", "unsure"]);
	assert.deepEqual([worker.REQUEST_RECOMMENDATION_WHY_MAX, worker.REQUEST_RECOMMENDATION_CHANGE_MAX], [280, 200]);
	assert.deepEqual([worker.REQUEST_DETAILS_MAX, worker.REQUEST_DETAIL_TITLE_MAX, worker.REQUEST_DETAIL_BODY_MAX], [6, 60, 2000]);
	assert.deepEqual([worker.REQUEST_LINKS_MAX, worker.REQUEST_LINK_LABEL_MAX], [8, 60]);
	assert.equal(worker.REQUEST_CHOICE_KEY_RE.source, q.QUESTION_CHOICE_KEY_RE.source);
	assert.equal(worker.REQUEST_CHOICE_LABEL_MAX, q.QUESTION_CHOICE_LABEL_MAX);
	assert.deepEqual([worker.REQUEST_QUESTION_CHOICES_MIN, worker.REQUEST_QUESTION_CHOICES_MAX], [q.QUESTION_CHOICES_MIN, q.QUESTION_CHOICES_MAX]);
	const forges = await import("../src/forges.mjs");
	assert.deepEqual([...worker.REQUEST_FORGE_KINDS], [...forges.FORGE_KINDS], "a forge added to the table needs its refs here");
});

// One row per bound: the call that breaks it and the one sentence the agent reads.
const BOUNDS = [
	["priority outside the list", { priority: "urgent" }, "priority is one of blocking, high, normal, low."],
	["blocks not a list", { blocks: { ref: "#4", why: "x" } }, "blocks is a list."],
	["more than 4 blocks", { blocks: Array.from({ length: 5 }, (_, i) => ({ ref: `#${i + 1}`, why: "holds it up" })) }, "blocks holds at most 4."],
	["a block of another shape", { blocks: [{ ref: "#4", why: "x", url: "y" }] }, "blocks[0] is { ref, why }."],
	["a ref off this forge", { blocks: [{ ref: "#4", why: "x" }, { ref: "https://example.com/acme/web/issues/4", why: "x" }] }, "blocks[1].ref is not an item on this forge."],
	["a ref over 300 characters", { blocks: [{ ref: `https://github.com/acme/web/issues/${"1".repeat(300)}`, why: "x" }] }, "blocks[0].ref is longer than 300 characters."],
	["a block with no why", { blocks: [{ ref: "#4" }] }, "blocks[0].why is missing."],
	["a block with no ref", { blocks: [{ why: "x" }] }, "blocks[0].ref is missing."],
	["a block whose ref is no text", { blocks: [{ ref: 4, why: "x" }] }, "blocks[0].ref is text."],
	["a why over 140", { blocks: [{ ref: "#4", why: "w".repeat(141) }] }, "blocks[0].why is longer than 140 characters."],
	["a why on two lines", { blocks: [{ ref: "#4", why: "one\ntwo" }] }, "blocks[0].why is one line, with no control characters."],
	["choices not a list", { choices: "ship" }, "choices is a list."],
	["three extra choices on an approval", { choices: ["a", "b", "c"].map((key) => ({ key, label: key })) }, "choices holds at most 2 beside approve and decline."],
	["a choice of another shape", { choices: [{ key: "ship", label: "Ship", note: "x" }] }, "choices[0] is { key, label, effect }."],
	["a choice key outside the pattern", { choices: [{ key: "Ship_it", label: "Ship" }] }, "choices[0].key is lower case letters, digits and dashes, starting with a letter, 24 at most."],
	["an approval choice named approve", { choices: [{ key: "approve", label: "Yes" }] }, "choices[0].key is taken: approve and decline are the gate's own."],
	["a repeated choice key", { choices: [{ key: "ship", label: "Ship" }, { key: "ship", label: "Ship again" }] }, "choices[1].key repeats an earlier key."],
	["a choice label over 40", { choices: [{ key: "ship", label: "l".repeat(41) }] }, "choices[0].label is longer than 40 characters."],
	["a blank choice label", { choices: [{ key: "ship", label: "  " }] }, "choices[0].label is empty."],
	["an effect over 140", { choices: [{ key: "ship", label: "Ship", effect: "e".repeat(141) }] }, "choices[0].effect is longer than 140 characters."],
	["a recommendation of another shape", { recommendation: { choice: "approve", sure: "sure", why: "x", because: "y" } }, "recommendation is { choice, sure, why, change }."],
	["a recommendation naming no choice", { recommendation: { choice: "ship", sure: "sure", why: "x" } }, "recommendation.choice names no choice."],
	["a recommendation's sure outside the list", { recommendation: { choice: "approve", sure: "certain", why: "x" } }, "recommendation.sure is one of sure, likely, unsure."],
	["a recommendation with no why", { recommendation: { choice: "approve", sure: "sure" } }, "recommendation.why is missing."],
	["a recommendation's why over 280", { recommendation: { choice: "approve", sure: "sure", why: "w".repeat(281) } }, "recommendation.why is longer than 280 characters."],
	["a recommendation's change over 200", { recommendation: { choice: "approve", sure: "sure", why: "x", change: "c".repeat(201) } }, "recommendation.change is longer than 200 characters."],
	["details not a list", { details: "x" }, "details is a list."],
	["more than 6 details", { details: Array.from({ length: 7 }, () => ({ title: "t", body: "b" })) }, "details holds at most 6."],
	["a detail of another shape", { details: [{ title: "t", body: "b", html: "<b>" }] }, "details[0] is { title, body, images, table }."],
	["a detail's images not a list", { details: [{ title: "t", body: "b", images: "shot.png" }] }, "details[0].images is a list."],
	["more than 2 images in a detail", { details: [{ title: "t", body: "b", images: ["a", "b", "c"].map((n) => ({ file: `${n}.png`, caption: "x" })) }] }, "details[0].images holds at most 2."],
	["more than 4 images in a request", { details: [2, 2, 1].map((n) => ({ title: "t", body: "b", images: Array.from({ length: n }, (_, i) => ({ file: `${i}.png`, caption: "x" })) })) }, "details hold at most 4 images in all."],
	["an image of another shape", { details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "x", url: "https://example.com/a.png" }] }] }, "details[0].images[0] is { file, caption }."],
	["an image with no file", { details: [{ title: "t", body: "b", images: [{ caption: "x" }] }] }, "details[0].images[0].file is missing."],
	["an image by an address", { details: [{ title: "t", body: "b", images: [{ file: "https://example.com/a.png", caption: "x" }] }] }, "details[0].images[0].file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address."],
	["an image by a path", { details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "x" }, { file: "/artifacts/a.png", caption: "x" }] }] }, "details[0].images[1].file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address."],
	["an image with no caption", { details: [{ title: "t", body: "b", images: [{ file: "a.png" }] }] }, "details[0].images[0].caption is missing."],
	["an image's caption over 140", { details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "c".repeat(141) }] }] }, "details[0].images[0].caption is longer than 140 characters."],
	["an image's caption over two lines", { details: [{ title: "t", body: "b", images: [{ file: "a.png", caption: "one\ntwo" }] }] }, "details[0].images[0].caption is one line, with no control characters."],
	["a detail title over 60", { details: [{ title: "t".repeat(61), body: "b" }] }, "details[0].title is longer than 60 characters."],
	["a detail body over 2,000", { details: [{ title: "a", body: "b" }, { title: "b", body: "b" }, { title: "c", body: "b" }, { title: "d", body: "b".repeat(2001) }] }, "details[3].body is longer than 2,000 characters."],
	["a detail body with a control character", { details: [{ title: "t", body: "a\u0007b" }] }, "details[0].body holds a control character."],
	["links not a list", { links: "https://ci.acme.dev" }, "links is a list."],
	["more than 8 links", { links: Array.from({ length: 9 }, (_, i) => ({ label: `l${i}`, url: "https://ci.acme.dev/" })) }, "links holds at most 8."],
	["a link of another shape", { links: [{ label: "l", url: "https://ci.acme.dev/", title: "x" }] }, "links[0] is { label, url }."],
	["a link label over 60", { links: [{ label: "l".repeat(61), url: "https://ci.acme.dev/" }] }, "links[0].label is longer than 60 characters."],
	["a link that is not https", { links: [{ label: "CI", url: "http://ci.acme.dev/runs/1" }] }, "links[0] is not https."],
	["a link with a user and password", { links: [{ label: "CI", url: "https://me:pw@ci.acme.dev/" }] }, "links[0].url holds a user or password."],
	["a link that is no address", { links: [{ label: "CI", url: "ci.acme.dev/runs/1" }] }, "links[0].url is not an address."],
	["a link with a space", { links: [{ label: "CI", url: "https://ci.acme.dev/a b" }] }, "links[0].url holds a space or control character."],
	["a link over 2,048", { links: [{ label: "CI", url: `https://ci.acme.dev/${"a".repeat(2048)}` }] }, "links[0].url is longer than 2,048 characters."],
];

test("each bound has its one refusal sentence", () => {
	for (const [name, args, sentence] of BOUNDS) assert.deepEqual(approval(args), [sentence], name);
});

test("a call that breaks three bounds at once is refused with all three, in field order", () => {
	const args = {
		priority: "urgent",
		choices: [{ key: "decline", label: "Decline it" }],
		links: [{ label: "Failing job", url: "http://ci.acme.dev/runs/8812" }],
	};
	assert.deepEqual(approval(args), ["priority is one of blocking, high, normal, low.", "choices[0].key is taken: approve and decline are the gate's own.", "links[0] is not https."]);
});

// Issue #1405.
test("a call that breaks several image bounds is refused with every one, beside the other fields'; what holds passes and is handed over by name and caption", () => {
	assert.deepEqual([worker.REQUEST_DETAIL_IMAGES_MAX, worker.REQUEST_IMAGES_MAX, worker.REQUEST_IMAGE_CAPTION_MAX], [2, 4, 140]);
	const image = (file, caption = "The last test run") => ({ file, caption });
	const broken = { details: [{ title: "a".repeat(61), body: "b", images: [image("../a.png"), image(".hidden.png"), image("c.png", " ")] }, { title: "t", body: "b", images: [image("d.png"), image(`${"e".repeat(61)}.png`)] }], links: [{ label: "CI", url: "http://ci.acme.dev/" }] };
	const name = (at) => `${at}.file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address.`;
	const sentences = ["details[0].title is longer than 60 characters.", "details[0].images holds at most 2.", name("details[0].images[0]"), name("details[0].images[1]"), "details[0].images[2].caption is empty.", name("details[1].images[1]"), "details hold at most 4 images in all.", "links[0] is not https."];
	assert.deepEqual(approval(broken), sentences);
	assert.deepEqual(question(broken), sentences, "a question's are judged as an approval's");
	const held = { details: [{ title: "t", body: "b", images: [image("a.png"), image("b.jpeg")] }, { title: "t", body: "b", images: [] }, { title: "t", body: "b" }] };
	assert.deepEqual(approval(held), []);
	const wire = pickRequestFields(held, { kind: "approval" });
	assert.deepEqual(wire, { details: [{ title: "t", body: "b", images: [image("a.png"), image("b.jpeg")] }, { title: "t", body: "b" }, { title: "t", body: "b" }] }, "an empty list is left out");
	assert.deepEqual(requestWireProblems(wire, { kind: "approval", forge: GITHUB }), []);
	assert.deepEqual(requestWireProblems({ details: [{ title: "t", body: "b", images: [] }] }, { kind: "question", forge: GITHUB }), ["request.details[0].images is empty."], "one read back is no runner's");
	assert.deepEqual(requestWireProblems({ details: [{ title: "t", body: "b", images: [{ ...image("a.png"), held: "svg" }] }] }, { kind: "question", forge: GITHUB }), ["details[0].images[0] is { file, caption }."], "what was held back is the worker's word alone");
	assert.equal(requestCounts(wire).images, 2);
	assert.equal("images" in requestCounts({ details: [{ title: "t", body: "b" }] }), false, "a request without images counts as it did");
	// A runner whose worker did not say it reads them: the detail is the shape an earlier worker reads, and the key is refused.
	assert.deepEqual(requestFieldProblems(held, { kind: "approval", forge: GITHUB, images: false, tables: false }), ["details[0] is { title, body }.", "details[1] is { title, body }."]);
	assert.deepEqual(requestFieldProblems({ details: [{ title: "t", body: "b" }] }, { kind: "approval", forge: GITHUB, images: false }), []);
});

test("the card's call passes, and a call with none of the fields is judged as nothing", () => {
	const card = {
		action: "budget-raise",
		summary: "Raise this run's cap from $2.00 to $6.00 to finish the browser tests.",
		priority: "high",
		blocks: [{ ref: "acme/web#415", why: "The fix is half done: 2 commits on pi/issue-415." }],
		choices: [{ key: "ship-what-works", label: "Ship what works", effect: "Opens the pull request with the 2 commits and files checkout on its own." }],
		recommendation: { choice: "approve", sure: "likely", why: "The suite stopped at 3 of 4 browser jobs when the cap ran out.", change: "If checkout is flaky, ship what works and file the flake." },
		details: [{ title: "What ran out", body: "The unit suite passed in 4 minutes.\nThe browser suite stopped at job 3." }],
		links: [{ label: "Failing browser job", url: "https://ci.acme.dev/runs/8812/jobs/4" }],
	};
	assert.deepEqual(approval(card), []);
	assert.deepEqual(approval({ action: "budget-raise", summary: "x" }), []);
	assert.equal(pickRequestFields({ action: "budget-raise", summary: "x" }, { kind: "approval" }), null);
	assert.deepEqual(pickRequestFields(card, { kind: "approval" }), {
		priority: "high",
		blocks: card.blocks,
		choices: card.choices,
		recommendation: card.recommendation,
		details: card.details,
		links: card.links,
	});
	assert.deepEqual(requestCounts(pickRequestFields(card, { kind: "approval" })), { priority: "high", blocks: 1, choices: 1, details: 1, links: 1 });
	assert.deepEqual(requestCounts({}), { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 });
	// An approval's own answers stay what they are: a recommendation may name either, or an extra choice.
	assert.deepEqual(approval({ choices: [{ key: "ship", label: "Ship" }], recommendation: { choice: "ship", sure: "unsure", why: "x" } }), []);
	assert.deepEqual(approval({ recommendation: { choice: "decline", sure: "sure", why: "x" } }), []);
});

test("a question's choices follow its options, and its recommendation names one of its answers", () => {
	const three = [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account", effect: "Counts every key of an account together." }, { key: "both", label: "Both" }];
	assert.deepEqual(question({ choices: three }, "choice"), []);
	assert.deepEqual(question({ choices: three.slice(0, 1) }, "choice"), ["choices holds 2 to 4."]);
	assert.deepEqual(question({}, "choice"), ["choices holds 2 to 4."]);
	assert.deepEqual(question({ choices: three }, "free-text"), ["choices comes with options choice, and only with it."]);
	assert.deepEqual(question({ choices: three, recommendation: { choice: "per-key", sure: "likely", why: "x" } }, "choice"), []);
	assert.deepEqual(question({ choices: three, recommendation: { choice: "approve", sure: "likely", why: "x" } }, "choice"), ["recommendation.choice names no choice."]);
	assert.deepEqual(question({ recommendation: { choice: "approve", sure: "likely", why: "x" } }, "approve-decline"), []);
	assert.deepEqual(question({ recommendation: { choice: "approve", sure: "likely", why: "x" } }, "free-text"), ["recommendation.choice names no choice: a free-text question has none."]);
	// A label is judged trimmed, as the question contract judges one, so a padded label that passed before still passes.
	assert.deepEqual(question({ choices: [{ key: "a", label: ` ${"l".repeat(40)} ` }, { key: "b", label: "B" }] }, "choice"), []);
	assert.deepEqual(pickRequestFields({ choices: [{ key: "a", label: ` ${"l".repeat(40)} ` }] }, { kind: "approval" }).choices[0].label, "l".repeat(40));
	// A question may name approve and decline as its own keys: only an approval's are reserved.
	assert.deepEqual(question({ choices: [{ key: "approve", label: "Go" }, { key: "decline", label: "Stop" }] }, "choice"), []);
	// Its wire form carries only what is new about its choices: the effects, by key.
	assert.deepEqual(pickRequestFields({ choices: three, priority: "blocking" }, { kind: "question" }), { priority: "blocking", effects: { "per-account": "Counts every key of an account together." } });
	assert.equal(pickRequestFields({ choices: three.map(({ key, label }) => ({ key, label })) }, { kind: "question" }), null, "today's choices alone are no request");
});

test("a ref names an issue, a pull or merge request, or a CI run on the job's own forge", () => {
	const yes = [
		[GITHUB, "#415", "item"], [GITHUB, "acme/api#7", "item"], [GITHUB, "https://github.com/acme/web/issues/415", "issue"],
		[GITHUB, "https://github.com/acme/web/pull/416", "pull"], [GITHUB, "https://github.com/acme/web/pull/416/files", "pull"],
		[GITHUB, "https://github.com/acme/web/actions/runs/8812", "run"], [GITHUB, "https://github.com/acme/web/actions/runs/8812/job/4", "run"],
		[GITHUB, "https://github.com/acme/web/issues/415#issuecomment-1", "issue"],
		[GITLAB, "#5", "issue"], [GITLAB, "!5", "pull"], [GITLAB, "acme/platform/api!5", "pull"],
		[GITLAB, "https://gitlab.example.com/acme/platform/api/-/merge_requests/5", "pull"], [GITLAB, "https://gitlab.example.com/acme/platform/api/-/pipelines/90", "run"],
		[GITLAB, "https://gitlab.example.com/acme/platform/api/-/jobs/91", "run"], [GITLAB, "https://gitlab.example.com/acme/api/-/issues/5", "issue"],
		[FORGEJO, "#3", "item"], [FORGEJO, "http://forge.lan:3000/acme/web/pulls/3", "pull"], [FORGEJO, "http://forge.lan:3000/acme/web/actions/runs/12/jobs/1", "run"],
		[AZURE, "#120", "issue"], [AZURE, "!44", "pull"], [AZURE, "Web/web!44", "pull"],
		[AZURE, "https://dev.azure.com/acme/Web/_workitems/edit/120", "issue"], [AZURE, "https://dev.azure.com/acme/Web/_git/web/pullrequest/44", "pull"],
		[AZURE, "https://dev.azure.com/acme/Web/_build/results?buildId=77", "run"], [AZURE, "https://dev.azure.com/acme/Web/_build/results?buildId=77&view=logs", "run"],
	];
	for (const [forge, ref, kind] of yes) assert.equal(forgeRefKind(ref, forge), kind, `${forge.kind} ${ref}`);
	const no = [
		[GITHUB, "!5"], [GITHUB, "415"], [GITHUB, "#0"], [GITHUB, "# 4"], [GITHUB, "acme/web/x#4"], [GITHUB, "https://gitlab.com/acme/web/issues/4"],
		[GITHUB, "https://github.com.evil.example/acme/web/issues/4"], [GITHUB, "http://github.com/acme/web/issues/4"], [GITHUB, "https://github.com/acme/web/wiki"],
		[GITHUB, "https://github.com/acme/web/issues/4?x=1"], [GITHUB, "https://u:p@github.com/acme/web/issues/4"], [GITHUB, "https://github.com/acme"],
		[GITLAB, "https://gitlab.example.com/acme/api/issues/5"], [GITLAB, "https://gitlab.example.com/-/merge_requests/5"],
		[FORGEJO, "https://forge.lan:3000/acme/web/pulls/3"], [FORGEJO, "http://forge.lan:3001/acme/web/pulls/3"],
		[AZURE, "Web/web#120"], [AZURE, "https://dev.azure.com/other/Web/_workitems/edit/120"], [AZURE, "https://dev.azure.com/acme/Web/_build/results"],
		[GITHUB, null], [GITHUB, 4], [GITHUB, ""],
	];
	for (const [forge, ref] of no) assert.equal(forgeRefKind(ref, forge), null, `${forge.kind} ${ref}`);
	// With no forge to judge by, nothing names an item: a block is refused rather than trusted.
	assert.equal(forgeRefKind("#4", null), null);
	assert.deepEqual(approval({ blocks: [{ ref: "#4", why: "x" }] }, null), ["blocks[0].ref is not an item on this forge."]);
});

test("a link is https, or http only on a self hosted forge's own address", () => {
	assert.deepEqual(approval({ links: [{ label: "PR", url: "http://forge.lan:3000/acme/web/pulls/3" }] }, FORGEJO), []);
	assert.deepEqual(approval({ links: [{ label: "CI", url: "http://ci.lan/runs/3" }] }, FORGEJO), ["links[0] is not https."]);
	assert.deepEqual(approval({ links: [{ label: "CI", url: "javascript:alert(1)" }] }), ["links[0] is not https."]);
	assert.deepEqual(approval({ links: [{ label: "Docs", url: "https://docs.acme.dev/limits#per-key" }] }), []);
});

test("the forge context is held to its shape", () => {
	assert.deepEqual(requestForge(GITLAB), GITLAB);
	assert.deepEqual(requestForge({ ...AZURE, base: "https://dev.azure.com/acme/" }), AZURE);
	// An Azure project's or repository's name may hold a space: the repository is the job's name for it, never judged.
	assert.deepEqual(requestForge({ ...AZURE, repo: "Fabrikam Fiber/Fabrikam Web" }), { ...AZURE, repo: "Fabrikam Fiber/Fabrikam Web" });
	assert.equal(forgeRefKind("!44", { ...AZURE, repo: "Fabrikam Fiber/Fabrikam Web" }), "pull");
	for (const bad of [null, {}, { ...GITHUB, kind: "bitbucket" }, { ...GITHUB, repo: "" }, { ...GITHUB, repo: "  " }, { ...GITHUB, repo: "a/b\nc" }, { ...GITHUB, repo: "r".repeat(301) }, { ...GITHUB, base: "ftp://github.com" }, { ...GITHUB, base: "https://x:y@github.com" }, { ...GITHUB, extra: 1 }]) assert.equal(requestForge(bad), null, JSON.stringify(bad));
});

test("a wire form read back is judged again, and a question's effects must name its own choices", () => {
	const choices = [{ key: "a", label: "A" }, { key: "b", label: "B" }];
	assert.deepEqual(requestWireProblems({ priority: "low", effects: { a: "Does A." } }, { kind: "question", options: "choice", choices, forge: GITHUB }), []);
	assert.deepEqual(requestWireProblems({ effects: { c: "Does C." } }, { kind: "question", options: "choice", choices, forge: GITHUB }), ["request.effects names a choice the question does not offer."]);
	assert.deepEqual(requestWireProblems({ choices }, { kind: "question", options: "choice", choices, forge: GITHUB }), ["request is { summary, changed, todo, questions, egressHosts, read, priority, blocks, effects, recommendation, details, links }."]);
	// Issue #1356: a question's summary rides its wire form, judged as the tool judged it; an approval's is its tool's own
	// argument, so its wire form refuses one. A worker of an earlier release refused this key, which is why only a worker
	// that writes PI_REQUEST_SUMMARY is ever sent it (the runner's request-fields test holds that gate).
	assert.deepEqual(requestWireProblems({ summary: "The limit, per key or per account.\nBoth readings fit." }, { kind: "question", options: "free-text", forge: GITHUB }), []);
	assert.deepEqual(requestWireProblems({ summary: " " }, { kind: "question", options: "free-text", forge: GITHUB }), ["summary is empty."]);
	assert.deepEqual(requestWireProblems({ summary: "s".repeat(16385) }, { kind: "question", options: "free-text", forge: GITHUB }), ["summary is longer than 16,384 characters."]);
	assert.deepEqual(requestWireProblems({ summary: "x" }, { kind: "approval", forge: GITHUB }), ["request is { priority, blocks, choices, recommendation, details, links }."]);
	assert.deepEqual(pickRequestFields({ summary: "In short.", priority: "low" }, { kind: "question" }), { summary: "In short.", priority: "low" });
	assert.deepEqual(pickRequestFields({ summary: "The approval's own.", priority: "low" }, { kind: "approval" }), { priority: "low" }, "an approval's summary is never a request field");
	assert.deepEqual(requestWireProblems({}, { kind: "approval", forge: GITHUB }), ["request holds no field."]);
	assert.deepEqual(requestWireProblems({ choices: [{ key: "ship", label: "Ship" }] }, { kind: "approval", forge: GITHUB }), []);
	assert.deepEqual(requestWireProblems({ priority: "urgent" }, { kind: "approval", forge: GITHUB }), ["priority is one of blocking, high, normal, low."]);
	// The wire form leaves an empty list out, so one read back is refused.
	assert.deepEqual(requestWireProblems({ choices: [], details: [] }, { kind: "approval", forge: GITHUB }), ["request.choices is empty.", "request.details is empty."]);
	assert.deepEqual(requestWireProblems({ priority: "low", links: [] }, { kind: "question", options: "free-text", forge: GITHUB }), ["request.links is empty."]);
});

test("an ask carries its request fields only with a forge to judge them by, and the file keeps them", () => {
	const ask = { key: "scope", cue: "decision", options: "choice", choices: [{ key: "a", label: "A" }, { key: "b", label: "B" }], question: "Which scope?", request: { priority: "blocking", blocks: [{ ref: "#131", why: "The fix waits on it." }], effects: { a: "Limits each key." } } };
	assert.deepEqual(normalizeAsk(ask, { forge: GITHUB }), ask);
	assert.equal(normalizeAsk(ask), null, "no forge, no request");
	assert.equal(normalizeAsk({ ...ask, request: { priority: "urgent" } }, { forge: GITHUB }), null);
	const text = questionFileText({ ask });
	assert.deepEqual(parseQuestionFile(text, { forge: GITHUB }).ask, ask);
	assert.equal(parseQuestionFile(text), null, "a worker that judges no forge refuses the whole file");
	assert.equal(parseQuestionFile(text, { forge: GITLAB }).ask.request.blocks[0].ref, "#131", "#131 is an issue on GitLab too");
	assert.equal(parseQuestionFile(questionFileText({ ask: { ...ask, request: { blocks: [{ ref: "!131", why: "x" }] } } }), { forge: GITHUB }), null);
	// An ask without a request reads exactly as before, with or without a forge.
	const plain = { key: "scope", cue: "decision", options: "free-text", question: "Which scope?" };
	assert.deepEqual(parseQuestionFile(questionFileText({ ask: plain })).ask, plain);
});

test("issue #1470: a To do's object: every broken bound at once, and only beside options todo", () => {
	const ctx = { kind: "question", options: "todo", forge: GITHUB };
	const todo = { steps: ["Buy 2 batteries"], neededBy: { date: "2026-12-20", why: "4 minutes on battery" }, outsideCost: { amount: "12.50", currency: "EUR", note: "a month, from batteries.example" }, report: { reference: "the order number", date: true, note: true }, for: "Ada", effects: { done: "It marks the UPS as renewed.", cannot: "It plans a way around it." } };
	assert.deepEqual(requestFieldProblems({ todo }, ctx), []);
	assert.deepEqual(requestFieldProblems({ todo: {} }, ctx), [], "every part is optional");
	assert.deepEqual(requestFieldProblems({ todo: { steps: [...Array(8).fill("x"), "y"], neededBy: { date: "2026-02-30", why: "a\nb" }, outsideCost: { amount: "€ 12", currency: "euro", note: "n".repeat(61) }, report: { reference: "r".repeat(41), date: 3, note: "why" }, for: "x".repeat(61), effects: { done: "e".repeat(141), cannot: "" } }, priority: "now" }, ctx), [
		"todo.steps holds at most 8.", "todo.neededBy.date is a day, written YYYY-MM-DD.", "todo.neededBy.why is one line, with no control characters.",
		"todo.outsideCost.amount is digits with at most two decimals after a dot, such as 38 or 12.50.", "todo.outsideCost.currency is a currency's three letter code, such as EUR.", "todo.outsideCost.note is longer than 60 characters.",
		"todo.report.reference is longer than 40 characters.", "todo.report.date is true, or what it is called.", "todo.report.note is true.", "todo.for is longer than 60 characters.",
		"todo.effects.done is longer than 140 characters.", "todo.effects.cannot is empty.", "priority is one of blocking, high, normal, low.",
	]);
	for (const [bad, sentence] of [[{ steps: "x" }, "todo.steps is a list."], [{ steps: [""] }, "todo.steps[0] is empty."], [{ steps: ["x".repeat(201)] }, "todo.steps[0] is longer than 200 characters."], [{ neededBy: { date: "2026-12-20" } }, "todo.neededBy.why is missing."], [{ card: "4111" }, "todo is { steps, neededBy, outsideCost, report, for, effects, tried }."], [{ outsideCost: { amount: 12, currency: "EUR" } }, "todo.outsideCost.amount is digits with at most two decimals after a dot, such as 38 or 12.50."], [{ report: ["note"] }, "todo.report is { reference, date, photo, note }."], [{ report: { video: true } }, "todo.report is { reference, date, photo, note }."], [{ report: { photo: "p".repeat(41) } }, "todo.report.photo is longer than 40 characters."], [{ effects: { ordered: "x" } }, "todo.effects is { done, cannot }."], [{ outsideCost: { amount: "1", currency: "EUR", basis: "paid" } }, "todo.outsideCost.basis is estimate."]]) assert.deepEqual(requestFieldProblems({ todo: bad }, ctx), [sentence], JSON.stringify(bad));
	for (const options of ["free-text", "approve-decline"]) assert.deepEqual(requestFieldProblems({ todo }, { ...ctx, options }), ["todo comes with options todo, and only with it."], options);
	assert.deepEqual(requestFieldProblems({ todo }, { kind: "approval", forge: GITHUB }), ["todo comes with options todo, and only with it."]);
	assert.deepEqual(requestFieldProblems({ choices: [{ key: "a", label: "A" }, { key: "b", label: "B" }], recommendation: { choice: "a", sure: "sure", why: "x" } }, ctx), ["choices comes with options choice, and only with it.", "recommendation.choice names no choice: a To do has none."]);
	// Handed over, a cost says that it is an estimate; a wire form without the word, or with an empty part, is refused.
	const wire = pickRequestFields({ todo: { ...todo, report: { reference: "the order number", date: false }, effects: {}, extra: 1 } }, { kind: "question" });
	assert.deepEqual(wire, { todo: { steps: ["Buy 2 batteries"], neededBy: todo.neededBy, outsideCost: { amount: "12.50", currency: "EUR", note: "a month, from batteries.example", basis: "estimate" }, report: { reference: "the order number" }, for: "Ada" } }, "what it does not want back, and an empty part, are not sent");
	assert.deepEqual(pickRequestFields({ todo }, { kind: "question" }).todo.effects, todo.effects);
	assert.deepEqual(requestWireProblems(wire, ctx), []);
	assert.equal(pickRequestFields({ todo: {} }, { kind: "question" }), null);
	assert.deepEqual(requestWireProblems({ todo: { outsideCost: { amount: "1", currency: "EUR" } } }, ctx), ["todo.outsideCost.basis is estimate."]);
	assert.deepEqual(requestWireProblems({ todo: { steps: [], report: {}, effects: {} } }, ctx), ["request.todo.steps is empty.", "request.todo.report is empty.", "request.todo.effects is empty."]);
	assert.deepEqual(requestWireProblems({ todo: { report: { date: false } } }, ctx), ["todo.report.date is true, or what it is called."]);
	assert.deepEqual(requestWireProblems({ todo: {} }, ctx), ["request.todo is empty."]);
	assert.deepEqual(requestWireProblems({ todo }, { kind: "approval", forge: GITHUB }), ["request is { priority, blocks, choices, recommendation, details, links }."]);
	// Issue #1475: a photo is asked for by true or by what it is called, and only where the reader takes one.
	for (const photo of [true, "the label on the old battery"]) {
		assert.deepEqual(requestFieldProblems({ todo: { report: { photo } } }, ctx), []);
		assert.deepEqual(requestWireProblems(pickRequestFields({ todo: { report: { photo } } }, { kind: "question" }), ctx), []);
		assert.deepEqual(requestFieldProblems({ todo: { report: { photo } } }, { ...ctx, photo: false }), ["todo.report is { reference, date, note }."], "as an earlier release says it");
	}
});

const computer = (command, over = {}) => ({ do: "Run it", where: { kind: "computer", name: "Terminal" }, command, ...over });
const stepped = (steps, over = {}) => requestFieldProblems({ todo: { steps } }, { kind: "question", options: "todo", forge: GITHUB, steps: true, ...over });

test("issue #1743: a step holds the thing itself, each kind its own, and every broken bound is said at once", () => {
	const page = { do: "See both names", where: { kind: "page", name: "github.com" }, open: { url: "https://github.com/acme/web/settings/secrets/actions", label: "Open the secrets of acme/web" }, then: "Both stand there" };
	const mail = { do: "Send this mail", where: { kind: "message", name: "your own mail" }, message: { to: "service@parcels.example", subject: "Days", text: "Hello,\n\nOn which days?", files: ["our-countries.csv"] } };
	const hand = { do: "Swap the batteries", where: { kind: "place", name: "the UPS beside mini1" }, parts: ["Open the panel", "Pull the tray"], open: { url: "https://ups.example/manual#14", label: "The UPS manual, page 14" } };
	assert.deepEqual(stepped([computer("a\nb\n"), page, mail, hand, "Say they are in"]), []);
	assert.deepEqual(pickRequestFields({ todo: { steps: [computer("a\nb\n\n", { parts: [] }), { ...mail, message: { ...mail.message, files: [] } }] } }, { kind: "question" }).todo.steps, [computer("a\nb"), { ...mail, message: { to: mail.message.to, subject: "Days", text: mail.message.text } }], "the last line break stays out, and an empty list is not sent");
	assert.deepEqual(stepped([{ do: "", where: { kind: "cloud", name: "x" } }, computer("x", { open: page.open, parts: ["a"] }), { do: "Go", where: { kind: "page", name: "n".repeat(61) } }, { ...page, open: { url: "http://x.example/", label: "l".repeat(61) } }, { ...mail, message: { to: "", text: "t".repeat(6001), files: ["../a", "b", "b"] } }, { ...hand, parts: Array(9).fill("p"), value: { name: "A", label: "" }, over: "o".repeat(41), deletes: "d".repeat(141), changes: "a\nb", then: "t".repeat(201) }, { shell: "x" }]), [
		"todo.steps[0].do is empty.", "todo.steps[0].where is { kind, name }, its kind one of computer, page, message, place.",
		"todo.steps[1].open goes with where page or place.", "todo.steps[1].parts goes with where place.",
		"todo.steps[2].where.name is longer than 60 characters.", "todo.steps[2].open is missing: put the exact page and the words on its button in it.",
		"todo.steps[3].open.url is an https address, written with plain characters.", "todo.steps[3].open.label is longer than 60 characters.",
		"todo.steps[4].message.to is empty.", "todo.steps[4].message.text is longer than 6,000 characters.", "todo.steps[4].message.files are names of files in /artifacts, with no path or address.", "todo.steps[4].message.files names a file twice.",
		"todo.steps[5].parts holds at most 8.", "todo.steps[5].value.name is lower case letters, digits and dashes, starting with a letter, 24 at most.", "todo.steps[5].value.label is empty.", "todo.steps[5].over is longer than 40 characters.", "todo.steps[5].deletes is longer than 140 characters.", "todo.steps[5].changes is one line, with no control characters.", "todo.steps[5].then is longer than 200 characters.",
		"todo.steps[6] is a line of text, or { do, where, command, open, message, parts, value, over, deletes, changes, then }.", "todo.steps[6].do is missing.", "todo.steps[6].where is { kind, name }, its kind one of computer, page, message, place.",
	]);
	assert.deepEqual(stepped([computer("x")], { steps: false }), ["todo.steps[0] is text."], "a runner whose worker reads none refuses one");
	assert.deepEqual(stepped([{ ...mail }], { images: false }), ["todo.steps[0].message is { to, subject, text }."], "an asker that keeps no files names none");
	assert.deepEqual(stepped([mail, { ...mail, message: { ...mail.message, text: "t".repeat(6000) } }, computer("c".repeat(4000)), computer("c".repeat(2000))]), ["todo.steps hold at most 12,000 characters together: ask for the first part now, and for the rest once it is done."]);
	assert.deepEqual(requestWireProblems({ todo: { steps: [{ do: "Go", where: { kind: "page", name: "x" } }, { ...hand, parts: [] }] } }, { options: "todo", forge: GITHUB }), ["request.todo.steps[1].parts is empty."]);
	assert.deepEqual(requestWireProblems({ todo: { steps: [{ do: "Go to docs/a.md", where: { kind: "page", name: "x" } }] } }, { options: "todo", forge: GITHUB }), [], "what was asked already is refused for no missing thing");
});

test("issue #1743: a command with a character a person cannot see, or tell from another, is refused", () => {
	const said = "todo.steps[0].command holds a character a person cannot see or tell from another: use plain spaces and line breaks alone.";
	for (const [name, ch] of Object.entries({ "zero width space": "\u200b", "right to left override": "\u202e", "no-break space": "\u00a0", tab: "\t", "line separator": "\u2028", "tag letter": "\u{e0041}", "hangul filler": "\u3164", "variation selector": "\ufe0f", "soft hyphen": "\u00ad", escape: "\u001b", "carriage return": "\r", "braille blank": "\u2800", "em space": "\u2003", private: "\ue000" })) assert.deepEqual(stepped([computer(`rm -r ./a${ch}b`)]), [said], name);
	assert.deepEqual(stepped([computer("a \\ \nb")]), ["todo.steps[0].command ends a line with a space nobody sees."]);
	assert.deepEqual(stepped([computer(Array(31).fill("x").join("\n"))]), ["todo.steps[0].command holds at most 30 lines."]);
	assert.deepEqual(stepped([computer(`${Array(30).fill("x").join("\n")}\n`)]), []);
	assert.deepEqual(stepped([computer("c".repeat(4001))]), ["todo.steps[0].command is longer than 4,000 characters."]);
	assert.deepEqual(stepped([computer("\n")]), ["todo.steps[0].command is empty."]);
	assert.deepEqual(stepped([computer("echo 'één, 漢 ✓'")]), [], "letters of any script are letters");
});

test("issue #1743: a step that names another place and holds nothing to do goes back, for each way to name one", () => {
	const ways = { "a file": ["Run the command from docs/live-test.md", "Send the mail in ./mails/one.eml", "Follow deploy.sh", "See the README", "Copy .env", "Run setup.js", "Run ./install", "Use deploy.sh", "Add the lines, use steps.txt"], "a folder": ["Run what is in scripts/"], "an address": ["Open https://github.com/acme/web/settings"], "an issue or a comment": ["Do what this issue says", "Run the 3 commands in #12", "Use the commands of acme/web#12", "Do what the comment asks", "Run the three commands in issue 1743", "Do what comment 3 says", "Do what is asked in ticket 12", "Do what ticket 12 says"], "another text": ["Follow the runbook", "Do the steps below", "Run the part of the section Sign in"] };
	for (const [what, lines] of Object.entries(ways)) {
		for (const line of lines) {
			const back = [`todo.steps[0] sends a person to ${what} and holds nothing to do: put the command itself in command, or the page and its line in open.`];
			assert.deepEqual(stepped([line]), back, line);
			assert.deepEqual(stepped([{ do: line, where: { kind: "place", name: "the desk" } }]), back, `${line}, as an object`);
			assert.deepEqual(stepped([computer("npm test", { do: line })]), [], `${line}, with its command`);
			assert.deepEqual([stepped([line], { steps: undefined }), stepped([line], { steps: false }), stepped([line], { wire: true })], [[], [], []], "only the tool that offers the rest gives one back");
		}
	}
	for (const line of ["Swap the batteries", "Buy 2 batteries at shop.example", "Install Node.js", "Read about Next.js", "Write 3 comments", "Turn the UPS off and on", "Press 1/2 of the way", "Put it in the box", "Install Moment.js", "Install Discord.js and restart", "Take ticket 12 from the machine at the desk", "Restart the Meraki MR 46 access point"]) assert.deepEqual(stepped([line]), [], line);
});

test("issue #1743: a key it does not know hides none of a step's other problems", () => {
	const got = stepped([{ do: "", where: { kind: "computer", name: "Terminal" }, command: "\n", extra: 1 }]);
	assert.equal(got.length, 3, JSON.stringify(got));
	assert.ok(got[0].startsWith("todo.steps[0] is a line of text, or {") && got.includes("todo.steps[0].do is empty.") && got.includes("todo.steps[0].command is empty."));
});

test("issue #1743: work for a person is a To do, and a question stays a question", () => {
	const asked = (args, over = {}) => requestFieldProblems(args, { kind: "question", options: "free-text", forge: GITHUB, steps: true, ...over });
	const back = "asks a person for work, and nobody can say Done in a field for words: ask for a To do, cue action with options todo.";
	for (const question of ["Run the live test and paste the output", "**Can you send the two mails?**\n\nThey stand below.", "Please buy a battery", "Somebody must rotate the key", "We need you to restart mini1", "Send the two mails", "Run npm install on mini1", "Restart mini1", "Pay the invoice"]) assert.deepEqual(asked({ question }), [`question ${back}`], question);
	for (const question of ["Which limit do you want?", "Add a table, or reuse the old one?", "Should I delete the key?", "What is the shop's address?", "Email address for the invoices", "Order of the columns in the table: by date or by name", "Phone number to show in the footer", "Book title to show", "Copy text for the banner", "Email to use for the invoices", "Email address.", "Email on the invoice", "Order in the list: newest first", "Restart policy for the service: always, on-failure, no", "Install location on the server", "Delete protection: on, off", "Delete the old key or keep it", "Order the items are shown in: newest first, by name", "Delete all old runs: yes, no"]) assert.deepEqual(asked({ question }), [], question);
	const set = (over) => ({ questions: [{ key: "a", name: "Mail", question: "Send the two mails", ...over }] });
	assert.deepEqual(asked(set({})), [`questions[0] ${back}`]);
	assert.deepEqual(asked(set({ choices: [{ key: "x", label: "Now" }, { key: "y", label: "Later" }] })), [], "one with choices is answered by a choice");
	assert.deepEqual([asked({ question: "Run it" }, { steps: undefined }), asked({ question: "Run it" }, { options: "approve-decline" }), asked({ question: "Run it" }, { options: "todo" })], [[], [], []]);
});

test("issue #1743: a value stands in a later command, on its own and outside quotes", () => {
	const value = { value: { name: "role", label: "The name you see" } };
	assert.deepEqual(stepped([computer("list", value), computer("aws --role-name {role} # the one you saw\nshow {role}")]), []);
	// A Mac's own shell reads on inside a quote of a comment: what is filled in after it would run there (measured with zsh -f -i).
	for (const command of ["# don't do this twice\necho {role}\n# that's it", "a {role} # don't\nshow {role}"]) assert.deepEqual(stepped([computer("list", value), computer(command)]), ["todo.steps[1].command has a quote in a # comment before a value's place: a Mac's shell reads on inside that quote, so leave it out of the comment."], command);
	assert.deepEqual(stepped([computer("list", value), computer("a {role} # don't")]), [], "after the last place it takes nothing along");
	// It also takes a !" out of what is pasted, which leaves the quote open.
	const bang = "todo.steps[1].command has a ! or a line that begins with ^ before a value's place: a shell takes it for a command typed before and can leave a quote open, so leave it out.";
	assert.deepEqual(stepped([computer("list", value), computer('echo "Look!"\necho {role}\necho "done"')]), [bang]);
	assert.deepEqual(stepped([computer("list", value), computer('echo "a\nsay !now"\necho {role}\necho "done"')]), [bang], "bash takes the line out");
	for (const line of ["say !(now)", "^b^c"]) assert.deepEqual(stepped([computer("list", value), computer(`echo "a\n${line}"\necho {role}\necho "done"`)]), [bang], `a Mac's own bash does with ${line}`);
	assert.deepEqual(stepped([computer("list", value), computer("grep a^b x && show {role}")]), []);
	assert.deepEqual(stepped([computer("list", value), computer("[ ! -f x ] && [ a != b ] && show {role}")]), []);
	assert.deepEqual(stepped([computer("list", value), computer('echo {role}\necho "Done!"')]), []);
	const quoted = "todo.steps[1].command has a value's place inside quotes: let it stand outside them, since what is filled in is quoted.";
	for (const command of ["a '{role}'", 'a "{role}"', "a # don't\nb '{role}'", 'a "$(b {role})"', "a `b {role}`", "a $'x\\'{role}'", "a \\{role}"]) assert.deepEqual(stepped([computer("list", value), computer(command)]), [quoted], command);
	assert.deepEqual(stepped([computer("list", value), computer("cat <<EOF\n{role}\nEOF")]), ["todo.steps[1].command has a value's place and a here document: use one of the two."]);
	assert.deepEqual(stepped([computer("a {role}"), computer("list", value)]), ["todo.steps[0].command needs a value that only a later step shows."]);
	const unused = "todo.steps[0].value is used by no later command: hold its place there as {role}, or leave it out.";
	assert.deepEqual(stepped([computer("list", value), computer("a ${role}")]), [unused], "a shell's own ${role} is not its place");
	assert.deepEqual(stepped([computer("list", value), computer("other", value), computer("a {role}")]), ["todo.steps give one value name twice."]);
	assert.deepEqual(stepped([computer("awk '{print}' x")]), [], "a brace that names no value is the command's own");
});

test("issue #1474: a folder's project stands in place of a forge: a ref names one of its own tasks, and a link needs https", () => {
	const local = { kind: "local", base: null, repo: "ops" };
	assert.deepEqual(requestForge(local), local);
	for (const bad of [{ ...local, base: "https://github.com" }, { ...local, repo: "acme/web" }, { ...local, repo: "Ops" }, { ...local, extra: 1 }, { kind: "local", repo: "ops" }]) assert.equal(requestForge(bad), null, JSON.stringify(bad));
	assert.equal(REQUEST_FORGE_KINDS.includes("local"), false, "it is no forge");
	assert.equal(forgeRefKind("ops-12", local), "task");
	for (const ref of ["#12", "ops-0", "ops-", "ops-1x", "other-12", "acme/web#1", "https://github.com/acme/web/issues/1", "ops-12345678901"]) assert.equal(forgeRefKind(ref, local), null, ref);
	const ctx = { kind: "question", options: "free-text", forge: local };
	assert.deepEqual(requestFieldProblems({ blocks: [{ ref: "ops-12", why: "it waits" }], links: [{ label: "Shop", url: "https://batteries.example/b12" }] }, ctx), []);
	assert.deepEqual(requestFieldProblems({ blocks: [{ ref: "#12", why: "it waits" }], links: [{ label: "Shop", url: "http://batteries.example" }] }, ctx), ["blocks[0].ref is no task of this project, such as ops-12.", "links[0] is not https."]);
});

// Issue #1566: a set, several questions asked in one call and answered together.
const SET = [
	{ key: "limit", name: "Limit", question: "Who does the limit count for?", text: "The issue asks for a limit and does not say for whom.", details: [{ title: "What the logs say", body: "Two keys make most of the calls." }], choices: [{ key: "per-key", label: " Per API key ", note: "Each key its own", why: "One busy key cannot stop the others.", effect: "I count by key.", undo: "Change one setting." }, { key: "per-account", label: "Per account" }], suggested: "per-key" },
	{ key: "old-keys", name: "Old keys", question: "What happens to keys nobody used this year?", choices: [{ key: "keep", label: "Keep them" }, { key: "end", label: "End them" }] },
	{ key: "start", name: "Start", question: "When may the limit start?" },
];
const SET_CTX = { kind: "question", options: "free-text", forge: GITHUB };

test("issue #1566: a set of questions: each bound at once, and only on a free-text question", () => {
	assert.deepEqual(requestFieldProblems({ questions: SET }, SET_CTX), []);
	assert.deepEqual(requestFieldProblems({ questions: [] }, SET_CTX), ["questions holds 1 to 5."]);
	assert.deepEqual(requestFieldProblems({ questions: "Which?" }, SET_CTX), ["questions is a list."]);
	assert.deepEqual(requestFieldProblems({ questions: Array.from({ length: 6 }, (_, i) => ({ key: `q${i}`, name: `Q${i}`, question: "x" })) }, SET_CTX), ["questions holds 1 to 5."]);
	assert.deepEqual(requestFieldProblems({ questions: SET }, { ...SET_CTX, options: "approve-decline" }), ["questions comes with options free-text, and only with it."]);
	assert.deepEqual(requestFieldProblems({ questions: SET }, { ...SET_CTX, kind: "approval" }), ["questions comes with options free-text, and only with it."]);
	assert.deepEqual(requestFieldProblems({ questions: SET, details: [{ title: "t", body: "b" }] }, SET_CTX), ["details go in each question of a set, not beside it."]);
	const broken = [
		{ key: "A", name: "n".repeat(21), question: "a\nb", text: "t".repeat(601), details: [{ title: "t", body: "b".repeat(1501) }, { title: "t", body: "b" }, { title: "t", body: "b" }], choices: [{ key: "x", label: "l".repeat(41), note: "n".repeat(61), why: "w".repeat(281), effect: "e".repeat(141), undo: "u".repeat(141) }, { key: "x", label: "Again" }], suggested: "y" },
		{ key: "b", question: "Which?", choices: Array.from({ length: 5 }, (_, i) => ({ key: `c${i}`, label: "One" })) },
		{ key: "b", name: "B", question: "Which?", choices: [{ key: "a", label: "A", sure: "yes" }], more: true },
		{ key: "b", name: "B", question: "Which?", choices: [{ key: "a", label: "A", sure: "yes" }] },
	];
	assert.deepEqual(requestFieldProblems({ questions: broken }, SET_CTX), [
		"questions[0].key is lower case letters, digits and dashes, starting with a letter, 24 at most.",
		"questions[0].name is longer than 20 characters.",
		"questions[0].question is one line, with no control characters.",
		"questions[0].text is longer than 600 characters.",
		"questions[0].details holds at most 2.",
		"questions[0].details[0].body is longer than 1,500 characters.",
		"questions[0].choices[0].label is longer than 40 characters.",
		"questions[0].choices[0].note is longer than 60 characters.",
		"questions[0].choices[0].why is longer than 280 characters.",
		"questions[0].choices[0].effect is longer than 140 characters.",
		"questions[0].choices[0].undo is longer than 140 characters.",
		"questions[0].choices[1].key repeats an earlier key.",
		"questions[0].suggested names no choice of this question.",
		"questions[1].name is missing.",
		"questions[1].choices holds at most 4.",
		"questions[2] is { key, name, question, text, details, choices, suggested, changed }.",
		"questions[3].key repeats an earlier key.",
		"questions[3].choices[0] is { key, label, note, why, effect, undo }.",
	]);
	const image = (n) => ({ file: `${n}.png`, caption: "x" });
	const pictured = (counts) => ({ questions: counts.map((n, i) => ({ key: `q${i}`, name: `Q${i}`, question: "x", details: [{ title: "t", body: "b", images: Array.from({ length: n }, (_, k) => image(k)) }] })) });
	assert.deepEqual(requestFieldProblems(pictured([2, 2]), SET_CTX), []);
	assert.deepEqual(requestFieldProblems(pictured([2, 2, 1]), SET_CTX), ["questions show at most 4 images in all."]);
	assert.deepEqual(requestFieldProblems(pictured([1]), { ...SET_CTX, images: false, tables: false }), ["questions[0].details[0] is { title, body }."], "a worker that reads no images is sent none in a set either");
});

test("issue #1566: a set's wire form: what was sent alone, judged again, its counts, and its one text", () => {
	const wire = pickRequestFields({ questions: [SET[0], { ...SET[1], details: [] }, { ...SET[2], choices: [] }], priority: "high" }, { kind: "question" });
	assert.deepEqual(wire, { questions: [{ ...SET[0], choices: [{ ...SET[0].choices[0], label: "Per API key" }, SET[0].choices[1]] }, SET[1], SET[2]], priority: "high" }, "an empty list is one not sent");
	assert.deepEqual(requestWireProblems(wire, SET_CTX), []);
	assert.deepEqual(requestWireProblems({ questions: [{ ...SET[1], details: [] }, { ...SET[2], choices: [] }] }, SET_CTX), ["request.questions[0].details is empty.", "request.questions[1].choices is empty."]);
	assert.equal(pickRequestFields({ questions: SET }, { kind: "approval" }), null, "an approval holds no set");
	assert.deepEqual(requestCounts(wire), { priority: "high", blocks: 0, choices: 0, details: 0, links: 0, questions: 3 }, "counts a reader of an earlier release still takes");
	assert.deepEqual(requestDetailsOf(wire).map((d) => d.title), ["What the logs say"]);
	assert.equal(questionSetText(wire.questions), [
		"3 questions, answered together. Each takes a choice or your own words.",
		"1. Limit: Who does the limit count for?\n   per-key: Per API key (suggested)\n   per-account: Per account",
		"2. Old keys: What happens to keys nobody used this year?\n   keep: Keep them\n   end: End them",
		"3. Start: When may the limit start?",
	].join("\n\n"));
	assert.match(questionSetText([SET[2]]), /^One question, with its choices or in your own words\.\n\n1\. Start: /);
	// The longest set the bounds let through still is a question's text.
	const longest = Array.from({ length: 5 }, () => ({ key: "k".repeat(24), name: "n".repeat(20), question: "q".repeat(200), choices: Array.from({ length: 4 }, (_, i) => ({ key: `${"c".repeat(23)}${i}`, label: "l".repeat(40) })), suggested: `${"c".repeat(23)}0` }));
	assert.ok(questionSetText(longest).length < 3000 && questionSetText(longest).length < QUESTION_TEXT_MAX, String(questionSetText(longest).length));
	const ask = { key: "limit", cue: "decision", options: "free-text", question: questionSetText(wire.questions), request: wire };
	assert.deepEqual(parseQuestionFile(questionFileText({ ask }), { forge: GITHUB }).ask, ask);
});

test("a host a question may ask for is a host an allow list takes, by the lists' own rule (issue #1416)", async () => {
	const { requestHostProblem } = await import("../src/request-contract.mjs");
	const { egressNameProblem } = await import("../src/egress-names.mjs");
	const names = ["registry.example.com", ".example.com", "a_b.example.com", "xn--bcher-kva.example", "a.b", ".a.b", "com", ".com", "", ".", "..a.b", "a..b", "-a.example.com", "a-.example.com", "a.example.com.", "UPPER.Example.COM",
		"10.0.0.7", "0x7f.1", "1.2130706433", "[::1]", "::1", "fe80::1", "a.example.com:443", "https://a.example.com", "a.example.com/x", "u@a.example.com", "*.example.com", "a b.example.com", "b\u00fccher.example", "a.example.com\n", "localhost", "x.localhost", ".localhost",
		"host.docker.internal", ".docker.internal", ".internal", "x.host.docker.internal", "gateway.docker.internal", "host.containers.internal", ".containers.internal", `${"a".repeat(63)}.example`, `${"a".repeat(64)}.example`, `${"a.".repeat(126)}ab`, `${"a.".repeat(127)}ab`, null, 7, {}, []];
	for (const name of names) assert.equal(requestHostProblem(name) === null, egressNameProblem(name) === null, JSON.stringify(name));
});

test("what a question rests on is a short list of files, each with what was found there (issue #1706)", () => {
	const read = [{ path: "logs/refused-1212.csv", found: "214 by one key" }, { path: "web/src/limits.md", found: "Says per customer." }];
	assert.deepEqual([worker.REQUEST_READ_MAX, worker.REQUEST_READ_PATH_MAX, worker.REQUEST_READ_FOUND_MAX], [8, 200, 80]);
	assert.deepEqual(question({ read }), []);
	assert.deepEqual(question({ read, questions: SET }), [], "beside a set too");
	assert.deepEqual(question({ read }, "todo"), ["read comes with a question, and only with one."]);
	assert.deepEqual(approval({ read }), ["read comes with a question, and only with one."]);
	assert.deepEqual(question({ read: "logs" }), ["read is a list."]);
	assert.deepEqual(question({ read: Array.from({ length: 9 }, () => read[0]) }), ["read holds at most 8."]);
	assert.deepEqual(question({ read: [{ ...read[0], line: 4 }, "logs/a.csv"] }), ["read[0] is { path, found }.", "read[1] is { path, found }."]);
	assert.deepEqual(question({ read: [{ path: "p".repeat(201), found: "f".repeat(81) }] }), ["read[0].path is longer than 200 characters.", "read[0].found is longer than 80 characters."]);
	assert.deepEqual(question({ read: [{ path: "a\nb", found: " " }, { found: "x" }] }), ["read[0].path is one line, with no control characters.", "read[0].found is empty.", "read[1].path is missing."]);
	assert.deepEqual(pickRequestFields({ read: [{ path: " logs/a.csv ", found: " 3 lines " }] }, { kind: "question" }), { read: [{ path: "logs/a.csv", found: "3 lines" }] });
	assert.equal(pickRequestFields({ read: [] }, { kind: "question" }), null, "an empty list counts as not sent");
	assert.equal(pickRequestFields({ read }, { kind: "approval" }), null);
	assert.deepEqual(requestWireProblems({ read }, { kind: "question", options: "free-text", forge: GITHUB }), []);
	assert.deepEqual(requestWireProblems({ read: [] }, { kind: "question", options: "free-text", forge: GITHUB }), ["request.read is empty."]);
	assert.doesNotMatch(JSON.stringify(requestCounts({ read })), /read|logs/, "the run record says nothing of it");
});

// Issue #1704: a detail is a text or a table.
const TABLE = { columns: ["Issue", "It went to", "Fixed in"], rows: [[{ item: "github:acme/web#531" }, "web", 12], [{ item: "github:acme/web#524" }, "", { status: "failed", text: "not yet" }], [{ job: "gh-1" }, { time: "2026-12-30T14:31:00Z" }, { status: "ok" }]] };
const tabled = (table, over = {}) => requestFieldProblems({ details: [{ title: "The last five", table }] }, { kind: "question", forge: GITHUB, ...over });

test("issue #1704: a table in a detail: each bound has its sentence, and what holds passes and is handed over as it is", () => {
	assert.deepEqual(tabled(TABLE), []);
	assert.deepEqual(requestFieldProblems({ details: [{ title: "t", table: TABLE }] }, { kind: "approval", forge: GITHUB }), []);
	const wire = pickRequestFields({ details: [{ title: "t", table: TABLE, images: [] }] }, { kind: "question" });
	assert.deepEqual(wire, { details: [{ title: "t", table: TABLE }] });
	assert.deepEqual(requestWireProblems(wire, { kind: "question", forge: GITHUB }), []);
	for (const [table, said] of [
		[undefined, "details[0].body is missing."],
		["a | b", "details[0].table is { columns, rows }."],
		[{ ...TABLE, title: "x" }, "details[0].table is { columns, rows }."],
		[{ columns: [], rows: [["a"]] }, "details[0].table.columns holds 1 to 6."],
		[{ columns: Array(7).fill("c"), rows: [Array(7).fill("a")] }, "details[0].table.columns holds 1 to 6."],
		[{ columns: ["c".repeat(41)], rows: [["a"]] }, "details[0].table.columns[0] is longer than 40 characters."],
		[{ columns: [""], rows: [["a"]] }, "details[0].table.columns[0] is empty."],
		[{ columns: ["a"], rows: [] }, "details[0].table.rows holds 1 to 20."],
		[{ columns: ["a"], rows: Array(21).fill(["x"]) }, "details[0].table.rows holds 1 to 20."],
		[{ columns: ["a", "b"], rows: [["x", "y"], ["x"]] }, "details[0].table.rows[1] holds 2 cells, one for each column."],
		[{ columns: ["a"], rows: [["x".repeat(81)]] }, "details[0].table.rows[0][0] is longer than 80 characters."],
		[{ columns: ["a"], rows: [["one\ntwo"]] }, "details[0].table.rows[0][0] is one line, with no control characters."],
		[{ columns: ["a"], rows: [[1.5]] }, "details[0].table.rows[0][0] is text, a whole number, { item }, { job }, { time } or { status, text }."],
		[{ columns: ["a"], rows: [[{ item: "#12" }]] }, "details[0].table.rows[0][0].item names an item with its forge and repository, such as github:owner/repo#12."],
		[{ columns: ["a"], rows: [[{ job: "a b" }]] }, "details[0].table.rows[0][0].job is a run's id."],
		[{ columns: ["a"], rows: [[{ time: "2026-12-30 14:31" }]] }, "details[0].table.rows[0][0].time is a UTC time to the second, such as 2026-12-30T14:31:00Z."],
		[{ columns: ["a"], rows: [[{ status: "good" }]] }, "details[0].table.rows[0][0].status is one of ok, attention, failed, idle."],
		[{ columns: ["a"], rows: [[{ status: "ok", text: "x".repeat(41) }]] }, "details[0].table.rows[0][0].text is longer than 40 characters."],
	]) assert.deepEqual(tabled(table), [said], JSON.stringify(table)?.slice(0, 80));
});

test("issue #1704: a detail is a text or a table, not both; a request holds four tables and 6,000 characters of them", () => {
	assert.deepEqual(requestFieldProblems({ details: [{ title: "t", body: "b", table: TABLE }] }, { kind: "question", forge: GITHUB }), ["details[0] holds a body or a table, not both."]);
	const one = { columns: ["a"], rows: [["x"]] };
	assert.deepEqual(requestFieldProblems({ details: Array.from({ length: 5 }, () => ({ title: "t", table: one })) }, { kind: "question", forge: GITHUB }), ["details hold at most 4 tables in all."]);
	const wide = { columns: ["a", "b"], rows: Array.from({ length: 20 }, () => ["x".repeat(80), "y".repeat(80)]) };
	assert.deepEqual(tabled(wide), []);
	assert.deepEqual(requestFieldProblems({ details: [{ title: "t", table: wide }, { title: "u", table: wide }] }, { kind: "question", forge: GITHUB }), ["details hold tables of at most 6,000 characters in all."]);
	const q = (table) => ({ key: "k", name: "n", question: "q?", details: [{ title: "t", table }] });
	assert.deepEqual(requestFieldProblems({ questions: [q(wide), { ...q(wide), key: "l" }] }, { kind: "question", options: "free-text", forge: GITHUB }), ["questions show tables of at most 6,000 characters in all."]);
	const bad = { columns: ["a"], rows: Array.from({ length: 9 }, () => [null]) };
	assert.equal(tabled(bad).length, 5, "the first four cells by name, and how many more");
	assert.equal(tabled(bad).at(-1), "details[0].table has 5 more cells like these.");
});

test("issue #1704: a runner whose worker reads no table refuses one as any key it does not know", () => {
	assert.deepEqual(tabled(TABLE, { tables: false }), ["details[0] is { title, body, images }."]);
	assert.deepEqual(tabled(TABLE, { tables: false, images: false }), ["details[0] is { title, body }."]);
});

test("issue #1704: a table reads as plain lines, for whoever reads a detail as text", () => {
	assert.equal(worker.requestTableText(TABLE), "Issue | It went to | Fixed in\nacme/web#531 | web | 12\nacme/web#524 | - | not yet\ngh-1 | 2026-12-30 14:31 UTC | ok");
});

test("issue #1704: a cell is a page's own cell, by one verdict", async () => {
	const { judgeResidentPage } = await import("../src/resident-page.mjs");
	const onPage = (cell) => judgeResidentPage(Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-12-30T10:00:00Z", tone: "ok", summary: "s", blocks: [{ type: "table", title: "t", columns: ["a"], rows: [[cell]] }] }))).refused === undefined;
	for (const cell of ["", "x", "x".repeat(80), "x".repeat(81), "a\tb", 0, -4, 1.5, Number.MAX_SAFE_INTEGER, 2 ** 53, null, true, [], {}, { item: "github:acme/web#1" }, { item: "gitlab:a/b/c#9" }, { item: "acme/web#1" }, { item: "github:acme/web#0" }, { item: "github:acme/web#1", x: 1 }, { job: "gh-1" }, { job: "" }, { job: "-x" }, { time: "2026-12-30T14:31:00Z" }, { time: "2026-02-30T14:31:00Z" }, { time: "2026-12-30T14:31:00.000Z" }, { status: "ok" }, { status: "ok", text: "" }, { status: "ok", text: "x".repeat(40) }, { status: "ok", text: "x".repeat(41) }, { status: "bad" }, { text: "x" }]) assert.equal(tabled({ columns: ["a"], rows: [[cell]] }).length === 0, onPage(cell), JSON.stringify(cell));
});
