/**
 * What the added lines of a protected file ask for that the file did not have (issue #1571): a permission, a secret, an action
 * from outside, an image. Worker code reads both versions of the file and says it, never pi, and says "not checked" of every
 * file it has no reader for. It is a help to the person who reads the lines and no gate: nothing is let through on it.
 *
 * WHAT IT CANNOT READ IT SAYS. A workflow that does not parse, or that builds a name as it runs, is `unchecked`, never "nothing
 * new". So `[]` with `checked: true` is the one answer that reads as nothing new.
 *
 * `reachOf(file)` answers `{ path, checked, items }`, an item `{ w, ...names }`: `w` one of `REACH_WORDS`, and the names the file's own,
 * each cut and plain. The sentences are the console's (admin/src/protected-change-words.mjs).
 */
import { isAlias, parseAllDocuments, visit } from "yaml";
import { protectedWord } from "./protected-paths.mjs";

export const REACH_WORDS = Object.freeze(["permission", "permission-default", "secret", "secret-more", "secrets-all", "secret-unknown", "action", "action-pinned", "action-local", "image", "trigger", "runner", "environment", "command", "review-rule", "reads-this", "removed", "other-letters"]);
/** The most of one kind a screen names; the rest is counted. */
export const REACH_NAMES_MAX = 20;

const WORKFLOW = /^\.(?:github|forgejo|gitea)\/workflows\/[^/]+\.ya?ml$/;
const RULES = /^(?:\.github\/|\.gitlab\/|docs\/)?CODEOWNERS$/;
const PINNED = /@(?:[0-9a-f]{40}|sha256:[0-9a-f]{64})$/;
const plain = (value) => { const text = String(value).replace(/[^\x21-\x7e ]/g, "?").trim(); return text.length > 100 ? `${text.slice(0, 97)}...` : text; };
const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

/** A file's data, or null where it is not one plain YAML document. An empty text is an empty workflow. */
function dataOf(text) {
	if (text.trim() === "") return {};
	try {
		const docs = parseAllDocuments(text, { strict: true, uniqueKeys: true, merge: true, logLevel: "silent" });
		const doc = docs[0];
		if (docs.length !== 1 || doc.errors.length > 0) return null;
		// An alias may stand for any of it and a merge key may hide a step: such a file is read by a person.
		let shared = false;
		visit(doc, (_, node) => { if (isAlias(node)) { shared = true; return visit.BREAK; } });
		if (shared) return null;
		const data = doc.toJS({ maxAliasCount: 0 });
		return isMap(data) ? data : null;
	} catch { return null; }
}

const LEVEL = { none: 0, read: 1, write: 2 };
/** Each place a token's rights are set, as `place` to `{ name: level }`; `null` where a job sets none. `*` stands for all of them. */
function rightsOf(data) {
	const one = (value) => (value === "write-all" ? { "*": "write" } : value === "read-all" ? { "*": "read" } : isMap(value) ? value : value === undefined ? null : { "?": "write" });
	const top = one(data.permissions);
	const places = new Map([["", top]]);
	for (const [id, job] of Object.entries(isMap(data.jobs) ? data.jobs : {})) places.set(id, isMap(job) && job.permissions !== undefined ? one(job.permissions) : top);
	return places;
}

/** Every text of the file, keys and values alike. */
function* texts(value) {
	if (typeof value === "string") yield value;
	else if (Array.isArray(value)) for (const v of value) yield* texts(v);
	else if (isMap(value)) for (const [k, v] of Object.entries(value)) { yield k; yield* texts(v); }
}

/** The secrets a workflow names, each with how often; `all` where it takes every one, `unknown` where it builds the name as it runs. */
function secretsOf(data) {
	const names = new Map();
	let all = 0;
	let unknown = 0;
	const add = (name) => names.set(name.toUpperCase(), (names.get(name.toUpperCase()) ?? 0) + 1);
	for (const text of texts(data)) {
		for (const m of text.matchAll(/\bsecrets\b\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_-]*)|\[\s*'([^']*)'\s*\]|(\.\s*\*|\[|\)))?/gi)) {
			if (m[1] !== undefined || m[2] !== undefined) add(m[1] ?? m[2]);
			else if (m[3] !== undefined && /[)*]/.test(m[3])) all += 1;
			else if (m[3] !== undefined) unknown += 1;
			else if (/\$\{\{/.test(text)) unknown += 1;
		}
		// The whole of `github`, or a part whose name is made while it runs, holds the token too.
		if (/\bgithub\s*(?:\.\s*(?:token\b|\*)|\[\s*(?:'token'\s*\]|(?!'[^']*'\s*\])))|\(\s*github\s*[,)]/i.test(text)) add("GITHUB_TOKEN");
	}
	for (const job of Object.values(isMap(data.jobs) ? data.jobs : {})) if (isMap(job) && job.secrets === "inherit") all += 1;
	return { names, all, unknown };
}

/** The parts of a workflow that start something, as lists of names. */
function startsOf(data) {
	const out = { uses: [], images: [], runners: [], environments: [], commands: [], triggers: [] };
	const on = data.on ?? data.true;
	out.triggers = typeof on === "string" ? [on] : Array.isArray(on) ? on.map(String) : isMap(on) ? Object.keys(on) : [];
	const image = (value) => { const name = isMap(value) ? value.image : value; if (typeof name === "string" && name !== "") out.images.push(name); };
	for (const job of Object.values(isMap(data.jobs) ? data.jobs : {})) {
		if (!isMap(job)) continue;
		if (typeof job.uses === "string") out.uses.push(job.uses);
		image(job.container);
		for (const service of Object.values(isMap(job.services) ? job.services : {})) image(service);
		for (const label of isMap(job["runs-on"]) ? [...list(job["runs-on"].group), ...list(job["runs-on"].labels)] : list(job["runs-on"])) out.runners.push(String(label));
		const environment = isMap(job.environment) ? job.environment.name : job.environment;
		if (environment !== undefined && environment !== null) out.environments.push(String(environment));
		for (const step of list(job.steps)) {
			if (!isMap(step)) continue;
			if (typeof step.uses === "string") out.uses.push(step.uses);
			if (step.run !== undefined) out.commands.push(JSON.stringify([step.run, step.shell ?? null, step["working-directory"] ?? null]));
		}
	}
	return out;
}

const fresh = (before, after) => [...new Set(after)].filter((name) => !before.includes(name));

function workflowReach(beforeText, afterText) {
	const before = dataOf(beforeText);
	const after = dataOf(afterText);
	if (before === null || after === null) return null;
	const items = [];
	const was = rightsOf(before);
	const now = rightsOf(after);
	const seen = new Set();
	for (const [place, rights] of now) {
		const had = was.has(place) ? was.get(place) : was.get("");
		// No word on its rights at all is the repository's own default, which may be anything: said where the file, or this job, had a limit or is new.
		if (rights === null) { if (place !== "" && (had !== null || !was.has(place))) seen.add("default"); continue; }
		for (const [name, level] of Object.entries(rights)) {
			const rank = LEVEL[String(level)] ?? 2;
			const old = had === null ? 0 : LEVEL[String(had[name] ?? had["*"] ?? "none")] ?? 2;
			if (rank > old) seen.add(`${rank === 2 ? "write" : "read"} ${name}`);
		}
	}
	for (const right of [...seen].sort((a, b) => Number(b.startsWith("write")) - Number(a.startsWith("write")))) items.push(right === "default" ? { w: "permission-default" } : { w: "permission", level: right.split(" ")[0], name: plain(right.slice(right.indexOf(" ") + 1)) });
	const had = secretsOf(before);
	const has = secretsOf(after);
	if (has.all > had.all) items.push({ w: "secrets-all" });
	if (has.unknown > had.unknown) items.push({ w: "secret-unknown" });
	for (const [name, times] of has.names) if (!had.names.has(name)) items.push({ w: "secret", name: plain(name) }); else if (times > had.names.get(name)) items.push({ w: "secret-more", name: plain(name) });
	const old = startsOf(before);
	const next = startsOf(after);
	for (const name of fresh(old.uses, next.uses)) items.push(name.startsWith("./") ? { w: "action-local", name: plain(name) } : name.startsWith("docker://") ? { w: "image", name: plain(name.slice(9)), pinned: PINNED.test(name) } : { w: PINNED.test(name) ? "action-pinned" : "action", name: plain(name) });
	for (const name of fresh(old.images, next.images)) items.push({ w: "image", name: plain(name), pinned: PINNED.test(name) });
	for (const name of fresh(old.triggers, next.triggers)) items.push({ w: "trigger", name: plain(name), ...(["pull_request_target", "workflow_run", "issue_comment"].includes(name) ? { outside: true } : {}) });
	for (const name of fresh(old.runners, next.runners)) items.push({ w: "runner", name: plain(name) });
	for (const name of fresh(old.environments, next.environments)) items.push({ w: "environment", name: plain(name) });
	const commands = fresh(old.commands, next.commands).length;
	if (commands > 0) items.push({ w: "command", count: commands });
	// What changed and is none of the above (a condition, an input of an action, a variable) is in the lines, and not judged here.
	return items;
}

const rulesOf = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));

export function reachOf({ path, beforeText, afterText, before, after }) {
	const items = [];
	let checked = true;
	if (after === null) items.push({ w: "removed" });
	if (protectedWord(path) === "trust-root") items.push({ w: "reads-this" });
	else if (RULES.test(path)) {
		const changed = [...fresh(rulesOf(beforeText), rulesOf(afterText)), ...fresh(rulesOf(afterText), rulesOf(beforeText))].map((l) => plain(l.split(/\s+/)[0]));
		for (const name of [...new Set(changed)]) items.push({ w: "review-rule", name });
	} else if (WORKFLOW.test(path)) {
		const found = after === null ? [] : workflowReach(before === null ? "" : beforeText, afterText);
		if (found === null) checked = false;
		else items.push(...found);
	} else checked = false;
	const had = new Set(beforeText.split("\n"));
	if (afterText.split("\n").some((line) => !had.has(line) && /[^\x00-\x7f]/.test(line))) items.push({ w: "other-letters" });
	const more = Math.max(0, items.length - REACH_NAMES_MAX);
	return { path, checked, items: items.slice(0, REACH_NAMES_MAX), ...(more > 0 ? { more } : {}) };
}
