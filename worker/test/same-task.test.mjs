import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SAME_SEARCHERS } from "../src/same-task-forges.mjs";
import { SAME_TASKS_SHOWN, SAME_WORDS_ASKED, SAME_WORDS_MAX, askedOf, bothSay, commonWordsOf, sameTasksOf, sameTitle, saidLists, saidOf, saysEnough, stemOf, taskSaid, wordsOf } from "../src/same-task.mjs";
import { whyOf } from "../src/same-task-taker.mjs";

const lab = (name) => JSON.parse(readFileSync(new URL(`./fixtures/same-task-lab/${name}.json`, import.meta.url), "utf8")).answers;
const said = (body, title = "", common) => taskSaid({ title, body }, common);

test("a word in another form is the same word, and one that is not is another", () => {
	for (const forms of [["export", "exports", "exported", "exporting"], ["click", "clicks", "clicked", "clicking"], ["box", "boxes"], ["file", "files"], ["cache", "caches", "cached", "caching"], ["stop", "stopped", "stopping"]]) {
		assert.equal(new Set(forms.flatMap((w) => [...wordsOf(`${w} zebra`).words.keys()].filter((k) => k !== "zebra"))).size, 1, forms.join(" "));
	}
	for (const [a, b] of [["status", "stat"], ["access", "acces"], ["ring", "r"], ["string", "str"], ["bed", "b"], ["address", "addr"]]) assert.notEqual(stemOf(a), b);
	assert.notEqual(stemOf("class"), stemOf("clad"));
});

test("a text's words: no common ones, no number alone, no address, nothing as long as a key; a name written as one is its words, and a file is a file", () => {
	const got = wordsOf("The exportButton in src/export/ExportButton.tsx does nothing in Safari 18, see https://example.com/safari/bugs.html and ghp_0123456789abcdefghijklmnopqrstuvwxyzABCDEF.");
	assert.deepEqual([...got.files], [["exportbutton.tsx", "src/export/ExportButton.tsx"]]);
	assert.deepEqual([...got.words.values()].slice(0, 3), ["export", "button", "safari"]);
	assert.ok(![...got.words.values()].some((w) => /bug|example|18|nothing|does/.test(w)));
	assert.ok([...got.words.values()].every((w) => w.length <= 32));
	assert.deepEqual([...wordsOf("Done.It works at example.com, version 1.2.3 of node.js").files.values()], ["node.js"], "a sentence without its space, an address and a version are no file");
	assert.deepEqual(wordsOf(null), { words: new Map(), files: new Map() });
});

test("the words that say nothing in one project are those a tenth of its titles have, and never fewer than four", () => {
	const titles = [...Array.from({ length: 36 }, (_, i) => `Calmer pages ${"abcdefghijklmnopqrstuvwxyz"[i % 26].repeat(4)}`), "Console export", "Console import", "Console print"];
	const common = commonWordsOf(titles);
	assert.ok(common.has("pag") || common.has("page"));
	assert.ok(!common.has("consol") && !common.has("console"), "three of thirty-nine say something");
	assert.equal(bothSay(said("Calmer pages for the export", "", common), { title: "Calmer pages, once more" }, common), null);
});

test("two that say the same look the same, with what both say, and one word or one file is never enough", () => {
	const mine = said("The export button does nothing in Safari. Clicking it should download the file.");
	assert.deepEqual(bothSay(mine, { title: "Export button dead in Safari" })?.words, ["export", "button", "safari"]);
	assert.equal(bothSay(mine, { title: "Export limit of 100 rows for a free plan" }), null, "one word");
	assert.equal(bothSay(mine, { title: "Export" }), null, "one word that is the whole title");
	assert.equal(bothSay(said("Look at package.json"), { title: "Release 4.1.0", body: "It moves package.json and four others." }), null, "one file");
	const file = bothSay(said("ExportButton.tsx throws on the first click"), { title: "Second click throws", body: "In `src/export/ExportButton.tsx` the handler is gone." });
	assert.deepEqual([file.files, file.words], [["src/export/ExportButton.tsx"], ["throws", "click"]]);
	const long = `It is about ${Array.from({ length: 12 }, (_, i) => `src/file${i}.ts`).join(", ")} and ExportButton.tsx.`;
	assert.deepEqual(bothSay(said("ExportButton.tsx throws on a click"), { title: "Click throws", body: long })?.files, [], "an issue that names thirteen files is about none of them");
	assert.equal(bothSay(said("Make it work"), { title: "Make it work" }), null, "words that say nothing are no reason");
});

test("this repository's own: the same subject is found, another is not", () => {
	const photo = taskSaid({ title: "To do: a photo in the report of an always-on automation", body: "A task's To do can take a photo with the report." });
	assert.ok(bothSay(photo, { title: "To do: a photo in the report" }).score > 3);
	const role = taskSaid({ title: "The model role edit preview does not name queued jobs a role edit makes model-not-allowed" });
	assert.ok(bothSay(role, { title: "The model role edit preview does not name queued jobs the worker refuses" }) !== null);
	assert.equal(bothSay(role, { title: "Width check: a failing run can lose the lines that say which page failed" }), null);
	assert.equal(bothSay(photo, { title: "A run asks everything it needs in one set of questions, and each choice explains itself" }), null);
});

test("the closest first, of equals the open one, then the newest; at most three; never one a person said is not the same", () => {
	const mine = said("The export button does nothing in Safari");
	const task = (n, more = {}) => ({ ref: `github:acme/web#${n}`, title: "Export button dead in Safari", state: "closed", at: n, ...more });
	const rows = [task(1), task(2, { state: "open" }), task(3), task(4, { title: "Export button in Safari on a phone that is too old to say" }), task(5), { ref: "github:acme/web#9", title: "Dark mode", state: "open", at: 9 }];
	assert.deepEqual(sameTasksOf(mine, rows).map((t) => t.ref.split("#")[1]), ["2", "5", "3"]);
	assert.equal(SAME_TASKS_SHOWN, 3);
	assert.deepEqual(sameTasksOf(mine, rows, { not: ["GITHUB:acme/web#2", "github:acme/web#5"] }).map((t) => t.ref.split("#")[1]), ["3", "1", "4"]);
	assert.deepEqual(sameTasksOf(mine, rows, { most: 1 }).map((t) => t.state), ["open"]);
});

test("a forge is asked loose words, the strongest first, never a sentence, a common word or a key", () => {
	const mine = said("The export button in src/export/ExportButton.tsx does nothing in Safari. Our customer Jansen in Utrecht lost an afternoon over it, with key ghp_0123456789abcdefghijklmnopqrstuvwxyzABCDEF.");
	const asked = askedOf(mine);
	assert.deepEqual(asked.files, ["exportbutton.tsx"]);
	assert.deepEqual(asked.words.slice(0, 3), ["export", "button", "safari"]);
	assert.ok(asked.files.length + asked.words.length <= SAME_WORDS_ASKED);
	for (const word of asked.words) assert.match(word, /^[\p{L}\p{N}]{3,32}$/u);
	assert.equal(saysEnough(said("")), false);
	assert.equal(saysEnough(said("The button")), false);
	assert.equal(saysEnough(said("The export button")), true);
	assert.equal(said(Array.from({ length: 90 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`).join(" ")).words.size, SAME_WORDS_MAX);
});

test("what was compared comes back whole from the lists that go to a worker, so both sides judge alike", () => {
	const common = new Set(["page"]);
	const mine = said("The exports on the page in src/a/ExportButton.tsx stop. Clicking twice caches it.", "Exports stop on the page", common);
	const back = saidOf(JSON.parse(JSON.stringify(saidLists(mine, common))));
	assert.deepEqual([back.said.title, back.said.words, back.said.files, back.common], [mine.title, mine.words, mine.files, common]);
});

/** A request that answers what was recorded, and fails for anything nobody asked the real forge. */
const recorded = (answers, calls = []) => async (method, path) => {
	calls.push(`${method} ${path}`);
	const found = answers.find((a) => a.route === `${method} ${path}`);
	if (found === undefined) throw new Error(`never asked: ${method} ${path}`);
	return found.body;
};

test("GitHub as it answered: one question with every word, how each closed, and why one is not planned", async () => {
	const answers = lab("github");
	const seen = [];
	const request = async (route, params) => { seen.push({ route, ...params.variables }); return { data: answers.find((a) => a.variables.q === params.variables.q).body }; };
	const searcher = SAME_SEARCHERS.github({ request });
	const rows = await searcher.find("edgehero/pi-dispatch", { files: [], words: ["photo", "resident", "picture"] });
	assert.deepEqual(seen, [{ route: "POST /graphql", q: "repo:edgehero/pi-dispatch is:issue in:title,body (photo OR resident OR picture)", first: 10 }]);
	const of = (n) => rows.find((r) => r.number === n);
	assert.deepEqual([of(1653).state, of(1653).pr, of(1653).change, of(1653).by], ["fixed", 1827, "feat: a photo back to an always-on automation", "edgehero"]);
	assert.equal(of(1697).state, "open");
	assert.ok(rows.every((r) => Number.isSafeInteger(r.at)));
	const more = await searcher.find("edgehero/pi-dispatch", { files: [], words: ["gitops", "configuration"] });
	const no = more.find((r) => r.number === 1269);
	assert.deepEqual([no.state, no.why.startsWith("Declined on 5 Dec")], ["not-planned", true]);
	assert.ok(more.some((r) => r.state === "closed" && r.pr === undefined), "one closed without a change is closed, never fixed");
	assert.equal(await searcher.tell("edgehero/pi-dispatch", 1), null);
	// What GitHub says is left of the budget a search is counted with goes to who keeps it.
	const told = [];
	await SAME_SEARCHERS.github({ left: async (...at) => void told.push(at), request: async () => ({ data: { data: { rateLimit: { remaining: 4933, resetAt: "2026-12-31T06:10:56Z" }, search: { nodes: [] } } } }) }).find("a/b", { files: [], words: ["x"] });
	assert.deepEqual(told, [[4933, Date.parse("2026-12-31T06:10:56Z")]]);
	await assert.rejects(SAME_SEARCHERS.github({ request: async () => ({ data: { errors: [{ message: "x" }] } }) }).find("a/b", { files: [], words: ["x"] }), { code: "no-list" });
	await SAME_SEARCHERS.github({ request: async (_r, p) => { assert.match(p.variables.q, /\("button\.tsx" OR a OR b\)$/); return { data: { data: { search: { nodes: [] } } } }; } }).find("a/b", { files: ["button\".tsx"], words: ["a", "b"] });
});

test("GitLab as it answered: a question for each word, each issue once, and the merge request that closed one", async () => {
	const calls = [];
	const searcher = SAME_SEARCHERS.gitlab({ request: recorded(lab("gitlab"), calls) });
	const rows = await searcher.find("gitlab-org/cli", { files: [], words: ["hyperlinks", "pipeline"] });
	assert.equal(calls.length, 2);
	assert.equal(new Set(rows.map((r) => r.number)).size, rows.length);
	assert.deepEqual([rows.find((r) => r.number === 8874).state, rows.find((r) => r.number === 8874).by], ["closed", "person1"]);
	assert.deepEqual(await searcher.tell("gitlab-org/cli", 8874), { state: "fixed", pr: 4776, change: "fix(help): show link URLs when hyperlinks are off" });
	assert.equal(await searcher.tell("gitlab-org/cli", 8895), null, "closed by hand: it stays closed");
});

test("Forgejo as it answered: a question for each word, who closed it, and the pull request that did", async () => {
	const searcher = SAME_SEARCHERS.forgejo({ request: recorded(lab("forgejo")) });
	const rows = await searcher.find("drill/web", { files: [], words: ["export", "button"] });
	assert.deepEqual(rows.map((r) => [r.number, r.state]), [[4, "open"], [2, "open"], [1, "closed"]]);
	assert.deepEqual(await searcher.tell("drill/web", 1), { by: "drill", state: "fixed", pr: 5, change: "Fix the button" });
	assert.deepEqual(await searcher.tell("drill/web", 3), { by: "drill" });
	const calls = [];
	await SAME_SEARCHERS.forgejo({ request: async (m, p) => { calls.push(p); return []; } }).find("a b/c", { files: ["x.ts"], words: ["one", "two", "three", "four"] });
	assert.deepEqual([calls.length, calls[0].startsWith("/repos/a%20b/c/issues?type=issues&state=all&q=x.ts")], [3, true]);
});

test("a pull request of another repository may have closed one: it is fixed, and no number of another repository stands beside it", async () => {
	const pr = (nameWithOwner) => ({ number: 503, merged: true, repository: { nameWithOwner } });
	const node = (more) => ({ number: 4, title: "T", body: "", state: "CLOSED", stateReason: "COMPLETED", closedAt: "2026-12-01T00:00:00Z", timelineItems: { nodes: [{ actor: { login: "mona" }, closer: null }] }, closedByPullRequestsReferences: { nodes: [] }, ...more });
	const github = async (more) => { const [{ state, pr: n }] = await SAME_SEARCHERS.github({ request: async () => ({ data: { data: { search: { nodes: [node(more)] } } } }) }).find("acme/web", { files: [], words: ["x"] }); return [state, n]; };
	assert.deepEqual(await github({ timelineItems: { nodes: [{ actor: { login: "mona" }, closer: pr("acme/api") }] } }), ["fixed", undefined]);
	assert.deepEqual(await github({ closedByPullRequestsReferences: { nodes: [pr("acme/api")] } }), ["fixed", undefined]);
	assert.deepEqual(await github({ closedByPullRequestsReferences: { nodes: [pr("Acme/Web")] } }), ["fixed", 503]);
	const gitlab = (full) => SAME_SEARCHERS.gitlab({ request: async () => [{ iid: 9, state: "merged", ...(full && { references: { full } }) }] }).tell("grp/ui", 4);
	assert.deepEqual([await gitlab("grp/api!9"), await gitlab("grp/ui!9"), await gitlab(null)], [{ state: "fixed" }, { state: "fixed", pr: 9 }, { state: "fixed" }]);
	const forgejo = (html_url) => SAME_SEARCHERS.forgejo({ request: async () => [{ type: "pull_ref", ref_action: "closes", ref_issue: { number: 5, html_url, pull_request: { merged: true } } }] }).tell("drill/web", 1);
	assert.deepEqual([await forgejo("https://git.example.com/code/drill/api/pulls/5"), await forgejo("https://git.example.com/code/drill/web/pulls/5")], [{ state: "fixed" }, { state: "fixed", pr: 5 }]);
});

test("why GitHub closed one is its closer's own word, never anybody else's beside it", async () => {
	const comment = (login, bodyText) => ({ author: { login }, createdAt: "2026-12-01T00:00:30Z", bodyText });
	const node = (nodes) => ({ number: 4, title: "T", body: "", state: "CLOSED", stateReason: "NOT_PLANNED", closedAt: "2026-12-01T00:00:00Z", timelineItems: { nodes: [{ actor: { login: "mona" }, closer: null }] }, comments: { nodes } });
	const why = async (...nodes) => (await SAME_SEARCHERS.github({ request: async () => ({ data: { data: { search: { nodes: [node(nodes)] } } } }) }).find("acme/web", { files: [], words: ["x"] }))[0].why;
	assert.equal(await why(comment("mona", "Nobody asked for it."), comment("eve", "Because they are lazy.")), "Nobody asked for it.");
	assert.equal(await why(comment("eve", "Because they are lazy.")), undefined);
});

test("a title that says the same word for word is the same, however common its words, and the commonest words of other languages say nothing", () => {
	assert.equal(sameTitle({ title: "New task: add pictures" }, "new task, ADD pictures"), true);
	assert.equal(sameTitle({ body: "New task: add pictures. Four at most." }, "New task: add pictures"), true, "with no title yet, the first sentence is one");
	for (const [said, title] of [[{ title: "Pictures" }, "Pictures"], [{ title: "" }, ""], [{ title: "Add pictures" }, "Add two pictures"]]) assert.equal(sameTitle(said, title), false);
	const shown = (body, title) => sameTasksOf(taskSaid({ body }), [{ ref: "github:a/b#1", title, state: "open" }]).length;
	for (const [a, b] of [["Der Export funktioniert nicht mehr", "Die Suche funktioniert nicht mehr"], ["De knop werkt niet meer", "Het zoeken werkt niet meer"], ["Le bouton ne fonctionne pas", "La recherche ne fonctionne pas"]]) assert.equal(shown(a, b), 0, `${a} / ${b}`);
	assert.equal(shown("Der Export macht zwei Dateien", "Export erzeugt zwei Dateien"), 1);
	assert.deepEqual([...wordsOf("Note the date, wire the car").words.values()], ["note", "date", "wire", "car"], "a word is not taken for the shorter one it holds");
});

test("why one was closed as not planned: whole sentences where one ends in time, else cut at a word, with its secrets out", () => {
	assert.equal(whyOf("Safari 15 is too old: 1 in 400 visitors."), "Safari 15 is too old: 1 in 400 visitors.");
	const long = `${"We looked at this for a while. ".repeat(4)}${"and then more of it came without an end ".repeat(5)}`;
	assert.equal(whyOf(long), "We looked at this for a while. ".repeat(4).trim());
	const run = whyOf("word ".repeat(80));
	assert.ok(run.length <= 160 && run.endsWith("word\u2026"));
	assert.ok(!whyOf(`No, since ghp_${"a".repeat(36)} is out.`).includes("ghp_"));
	assert.equal(whyOf(null), null);
	assert.equal(whyOf(" \n "), null);
});
