import { GIT_READ_FLAGS, gitReadEnv } from "./git-hardening.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * Read a flow's AI-trigger opt-in from the git OBJECT STORE at a pinned commit.
 *
 * A flow is AI-triggerable only if `.pi/skills/<flow>/SKILL.md` at `sha` carries `ai-trigger: allow`
 * in its YAML frontmatter. `sha` is a REQUIRED input captured BEFORE the in-container agent runs, so
 * it is agent-uninfluenceable: an agent cannot self-authorize by committing its own `SKILL.md`,
 * because any `allow` it writes lands in a commit later than the pinned `sha` and is never consulted.
 * This module therefore resolves NO ref — no HEAD, no rev-parse, no ref primitive of any kind — the
 * caller supplies the SHA. (DES-AI-TRIGGER-FLOW-GATE, INT-OUTBOX-CONTRACT.)
 *
 * The read is object-store-only, mirroring materialize.mjs's blob-only discipline: enumerate the one
 * exact path with `git ls-tree` at `sha`, require a single regular blob (type `blob`, mode `100644`
 * — rejecting a 120000 symlink or 160000 gitlink), then `git cat-file blob <oid>`. The working tree
 * is never read, so a frontmatter symlinked at a token file cannot escape the tree.
 *
 * Fail-closed everywhere — only an exact `ai-trigger: allow` yields `allow`:
 *   - missing/empty `sha`                         -> deny  (never falls back to HEAD)
 *   - `flow` failing the skill charset            -> deny  (never interpolated; traversal choke)
 *   - SKILL.md absent at that path/sha            -> no-skill
 *   - entry present but non-blob / wrong mode     -> deny
 *   - unparseable / absent `---` frontmatter      -> deny
 *   - empty frontmatter (`---` twice)             -> deny  (it declares nothing; the body is prose)
 *   - its closing line not exactly `---`          -> deny  (pi ends it there too; never read past it)
 *   - `ai-trigger` key absent                     -> deny
 *   - `ai-trigger` present but not exactly `allow`-> deny
 *   - git error / bad sha / binary failure        -> deny  (caught; this function never throws)
 */

// The skill name charset: lowercase kebab/underscore, 1-64 chars, no dots (so no "..") and no
// slashes. Validating `flow` against it BEFORE building any path is the traversal choke point: a
// bad name is denied, never interpolated into a git path. Exported as the single source of truth
// (issue #92): materialize.mjs imports it, and the admin's setup wizard lists a repo's .pi/skills
// through it — three keep-in-sync copies would drift exactly where a traversal guard cannot.
export const SKILL_NAME_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

export async function readFlowGate({ folder, flow, sha, git = defaultGit }) {
	// `sha` is REQUIRED and never defaulted: a missing SHA fails closed rather than resolving HEAD,
	// which would let a self-authored commit open the gate. See DES-AI-TRIGGER-FLOW-GATE.
	if (typeof sha !== "string" || sha.trim() === "") return { gate: "deny" };
	// Charset-guard `flow` BEFORE it reaches any git path (traversal choke point).
	if (typeof flow !== "string" || !SKILL_NAME_RE.test(flow)) return { gate: "deny" };

	const path = `.pi/skills/${flow}/SKILL.md`;
	try {
		const lsTreeZ = await git(folder, ["ls-tree", "-z", sha, path]);
		const record = lsTreeZ.split("\0").find((r) => r);
		if (!record) return { gate: "no-skill" }; // valid sha, path absent at that commit
		// "<mode> <type> <oid>\t<path>"
		const tab = record.indexOf("\t");
		if (tab === -1) return { gate: "deny" };
		const [mode, type, oid] = record.slice(0, tab).split(/\s+/);
		if (mode !== "100644" || type !== "blob") return { gate: "deny" }; // symlink/gitlink/exec
		const content = await git(folder, ["cat-file", "blob", oid], { raw: true });
		return { gate: aiTriggerAllows(content) ? "allow" : "deny" };
	} catch {
		// bad sha, git failure, binary error: fail closed, never crash the producer/collector.
		return { gate: "deny" };
	}
}

// Custom: no YAML parser in worker deps; a single ai-trigger boolean does not justify js-yaml.
// Strict leading-frontmatter scan: strip a BOM, normalise CRLF, isolate the leading `---`..`---`
// block, and require an exact `ai-trigger: allow` line (an optional surrounding double quote). An empty block declares
// nothing, and one whose closing line is not exactly `---` (a trailing space or tab, `----`, `--- end`) is a form this
// gate does not read: both are a no (issue #1427).
// The block ends at the FIRST later line that starts with `---`, whatever follows on it, as it does for pi
// (dist/utils/frontmatter.js `extractFrontmatter`), and nothing past that line may be read: it is the body. A carriage return
// alone ends a line for pi too, so it ends one here, and a closing line with one at either side is not the exact form.
// Exported (issue #54) so the admin's skill enumeration answers "chainable?" with THIS scanner and
// not a keep-in-sync copy -- the SKILL_NAME_RE lesson one export up, applied to the frontmatter test.
export function aiTriggerAllows(buf) {
	const text = buf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
	if (!text.startsWith("---\n")) return false; // no frontmatter, or not the exact form -> deny
	// From the opening line's own newline, so an empty block's closing line is found, and its block is empty.
	const close = /[\r\n]---.?/s.exec(text.slice(3));
	if (close === null || !/^\n---\n?$/.test(close[0])) return false; // no end, or another closing line -> deny
	return /^ai-trigger:\s*("?)allow\1\s*$/m.test(text.slice(4, close.index + 3));
}

/** The bounds of a declared step (issue #1355). The runner holds its own copy (image/runner/src/progress-steps.mjs), pinned to these by a test. */
export const STEPS_MAX = 12;
export const STEP_ID_RE = /^[a-z0-9-]{1,32}$/;
export const STEP_NAME_MAX = 64;

/**
 * What a step's name may not hold: every character `escapeControls` (projects.mjs) writes out, the repository's one rule
 * for text that would change what a reader sees, and U+FFFD, which is what a byte that is no UTF-8 decodes to. Restated
 * here, not imported, because triggers.mjs reads SKILL_NAME_RE off this module while projects.mjs reaches back to the
 * configuration; a test compares the two over every code point.
 */
const STEP_NAME_REFUSED_RE = /(?![ \u200c\u200d\u3000\u{e0100}-\u{e01ef}])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\u2800\u115f\u1160\u3164\uffa0\u2065\ufff0-\ufff8\ufffd\u{e0000}-\u{e0fff}]/u;

/** Whether a string is a step's name: 1 to 64 code points, no space at either end, nothing `STEP_NAME_REFUSED_RE` names. */
export function stepNameAllowed(name) {
	return typeof name === "string" && name !== "" && name.trim() === name && [...name].length <= STEP_NAME_MAX && !STEP_NAME_REFUSED_RE.test(name);
}

/**
 * Why declared steps could not be read, one closed word each, with the sentence a page or a log says beside the line: what
 * is wrong, and what to write instead where the two are not the same. A sentence never quotes the file: what it holds is
 * the reason it was refused.
 */
export const STEP_FAULTS = Object.freeze({
	"first-line": "write the first line of the file as three dashes and nothing else",
	"steps-line": "put steps: alone on its line, with the list under it",
	"repeated-steps": "steps is declared twice, keep one",
	"no-steps": "steps has no step under it, add one or take the key out",
	"too-many-steps": `there are more than ${STEPS_MAX} steps, join some`,
	comment: "a comment stands in the list, take it out",
	indent: "start each step with two spaces and a dash, then put its other fields at four spaces",
	"not-a-field": "write each line of a step as id, name or uses, a colon, a space and its text",
	"unknown-field": "a step has a field that is not id, name or uses, take it out",
	"repeated-field": "a step gives one field twice, keep one",
	"not-a-step": "a step has neither id nor name, give it both",
	"no-id": "a step has name but no id",
	"no-name": "a step has id but no name",
	"no-value": "a field has no text after its colon, write it or take the field out",
	value: "a text is not plain, put it in double quotes, with no quote or backslash inside",
	id: "write an id in a to z, 0 to 9 and dashes, up to 32 characters",
	"repeated-id": "two steps have the same id, give each its own",
	"name-length": `a name is longer than ${STEP_NAME_MAX} characters, shorten it`,
	"name-characters": "a name holds a tab, a character that does not show or a space at an end, type it again",
	uses: "write the name of one skill after uses, as its folder is named",
	file: "the file did not open here, or is larger than 1 MiB",
	busy: "the machine was too busy to read them",
});

/**
 * A SKILL.md's frontmatter as pi ends it (dist/utils/frontmatter.js `extractFrontmatter`): a carriage return alone ends a
 * line as a newline does, the file starts with `---`, and the first later line that does too is the end, whatever follows on
 * either. `{ lines, exact }`, the lines between the two and whether the first is exactly `---`, or null for a file with none.
 * So an empty one is empty, and no line of the body is ever among them.
 */
export function frontmatterOf(buf) {
	const head = frontmatterHead(buf)?.replace(/\r\n?/g, "\n") ?? null;
	if (head === null) return null;
	const first = head.indexOf("\n");
	return { lines: (first === -1 ? "" : head.slice(first + 1)).split("\n"), exact: head === "---" || head[3] === "\n" };
}

/** A file's text from its first character to its frontmatter's end, as the file has it, or null for one with none. Cut first, so the body's own lines, of which a megabyte holds a million, cost nothing. */
export function frontmatterHead(buf) {
	const text = buf.toString("utf8").replace(/^\uFEFF/, "");
	if (!text.startsWith("---")) return null;
	const closing = /[\r\n]---/g;
	closing.lastIndex = 3;
	const at = closing.exec(text)?.index;
	if (at === undefined) return null;
	return text.slice(0, text[at] === "\n" && text[at - 1] === "\r" ? at - 1 : at);
}

/** The lines that give the `steps` key. A quoted key or one with a space before its colon IS the key to YAML, so it is said to be unreadable, never absent. */
const stepsKeys = (lines) => lines.flatMap((line, i) => (/^(["']?)steps\1[ \t]*:/.test(line) ? [i] : []));
/** The next key of the frontmatter ends the list. A `- ` at the left edge does not: YAML reads it as this list's. */
const NEXT_KEY_RE = /^[^ \t#-]/;

/**
 * Which of a frontmatter's lines are its first `steps:` and what stands under it, `[from, to)`, or null where it has none:
 * the range `parseSkillSteps` reads, for a page that marks it. It says nothing of whether they read.
 */
export function stepsLines(lines) {
	const [from] = stepsKeys(lines);
	if (from === undefined) return null;
	const rest = lines.slice(from + 1).findIndex((line) => NEXT_KEY_RE.test(line));
	let to = rest === -1 ? lines.length : from + 1 + rest;
	while (to > from + 1 && /^ *$/.test(lines[to - 1])) to--;
	return [from, to];
}

/**
 * The steps a skill declares in its frontmatter (issue #1355), beside `ai-trigger`. One of:
 *
 *   { steps: [{ id, name, uses? }] }       1 to 12, in the file's order
 *   { none: true }                          no frontmatter, or no `steps` key in it
 *   { unreadable: { line, fault } }         the file's line, counted from 1, and a word of `STEP_FAULTS` (`file` and `busy`
 *                                           are a reader's words, for a file this was not given)
 *
 * STRICT, AND IT NEVER GUESSES. The one form it takes is the one docs/workflows.md shows: `steps:` alone on its line at
 * the left edge, each step as `  - ` and a field, its other fields under it at four spaces, and `id`, `name` and `uses` as
 * plain text or text in one pair of quotes. A blank line is nothing. Everything else YAML allows for the same list (a flow
 * list, another indent, a block scalar, an escape, a comment) is unreadable, not read some other way: a parser that takes
 * most of YAML is one that reads a file differently from the author now and then, and these names are shown to people as
 * the skill's own words. A value of which YAML would take only a part, or a structure (one holding ` #` or `: `, or starting
 * with an indicator character), is refused for the same reason and wants quotes. What is left is the text on the line,
 * whatever type YAML gives it: `null`, `~`, `true` and `007` are the names "null", "~", "true" and "007" here, where a YAML
 * reader has a null, a null, a boolean and the number 7.
 *
 * Unreadable steps are no steps: the run reports as the run of a skill that declares none does. They are not always all
 * that is wrong. Where the text is not valid YAML at all (`name: Fix: the bug`, a name starting with `@`, a tab, a key given
 * twice), pi drops the whole skill, which skill-steps-read.mjs looks out for and this does not say.
 */
export function parseSkillSteps(buf) {
	const front = frontmatterOf(buf);
	if (front === null) return { none: true };
	const { lines } = front;
	const bad = (index, fault) => ({ unreadable: { line: index + 2, fault } });
	const keys = stepsKeys(lines);
	if (keys.length === 0) return { none: true };
	// `--- ` or `----` opens it for pi, which loads the skill, and for the gate above it opens nothing: one form for both.
	if (!front.exact) return bad(-1, "first-line");
	if (keys.length > 1) return bad(keys[1], "repeated-steps");
	const at = keys[0];
	if (!/^steps: *$/.test(lines[at])) return bad(at, "steps-line");
	const steps = [];
	const ids = new Set();
	let step = null; // { at, fields } of the step being read
	// The step just ended, judged whole: its fields may come in any order, as a mapping's do.
	const close = () => {
		if (step === null) return null;
		const { id, name, uses } = step.fields;
		if (id === undefined && name === undefined) return bad(step.at, "not-a-step");
		if (id === undefined) return bad(step.at, "no-id");
		if (name === undefined) return bad(step.at, "no-name");
		if (ids.has(id.text)) return bad(id.at, "repeated-id");
		ids.add(id.text);
		steps.push({ id: id.text, name: name.text, ...(uses === undefined ? {} : { uses: uses.text }) });
		return null;
	};
	for (let i = at + 1; i < lines.length; i++) {
		const line = lines[i];
		if (/^ *$/.test(line)) continue;
		if (NEXT_KEY_RE.test(line)) break;
		if (/^[ \t]*#/.test(line)) return bad(i, "comment");
		const shape = /^(  - |    )(?=\S)(.*)$/s.exec(line);
		// A step's dash anywhere but at two spaces: the list at the left edge, or indented by four.
		if (shape === null || (shape[1] === "    " && /^-(?: |$)/.test(shape[2]))) return bad(i, "indent");
		const field = /^([A-Za-z0-9_-]+):(?: +(.*))?$/s.exec(shape[2]);
		if (field === null) return bad(i, "not-a-field");
		if (shape[1] === "  - ") {
			const ended = close();
			if (ended !== null) return ended;
			if (steps.length === STEPS_MAX) return bad(i, "too-many-steps");
			step = { at: i, fields: {} };
		} else if (step === null) return bad(i, "indent");
		const [, key, raw = ""] = field;
		if (key !== "id" && key !== "name" && key !== "uses") return bad(i, "unknown-field");
		if (step.fields[key] !== undefined) return bad(i, "repeated-field");
		// Only where a run of spaces starts: from each place in it, a long run in the middle of a line costs its length squared.
		const text = scalarOf(raw.replace(/(?<! ) +$/, ""));
		if (text === "") return bad(i, "no-value");
		if (text === null) return bad(i, "value");
		if (key === "id" && !STEP_ID_RE.test(text)) return bad(i, "id");
		if (key === "uses" && !SKILL_NAME_RE.test(text)) return bad(i, "uses");
		if (key === "name" && [...text].length > STEP_NAME_MAX) return bad(i, "name-length");
		if (key === "name" && !stepNameAllowed(text)) return bad(i, "name-characters");
		step.fields[key] = { at: i, text };
	}
	const ended = close();
	if (ended !== null) return ended;
	return steps.length === 0 ? bad(at, "no-steps") : { steps };
}

/**
 * One value's text: plain, or in one pair of quotes with no quote and no escape inside. Null for a value YAML reads as
 * something other than the text on the line (an indicator first, ` #` a comment, `: ` a mapping).
 */
function scalarOf(raw) {
	const quoted = /^"([^"\\]*)"$/s.exec(raw) ?? /^'([^']*)'$/s.exec(raw);
	if (quoted !== null) return quoted[1];
	if (/^[,[\]{}#&*!|>'"%@`]/.test(raw) || /^[-?:](?:\s|$)/.test(raw) || /\s#|:(?:\s|$)/.test(raw)) return null;
	return raw;
}

async function defaultGit(gitDir, args, { raw = false } = {}) {
	// No hooks, no fsmonitor, no pager, so a hostile repo config cannot run code or corrupt output during
	// a read. This said "mirror materialize.mjs -- keep in sync" until the copy that had NOT stayed in
	// sync was found (issue #286's sweep); it is an import now, so there is nothing left to remember.
	const hardened = [...GIT_READ_FLAGS, "-C", gitDir, ...args];
	const { stdout } = await exec("git", hardened, {
		encoding: raw ? "buffer" : "utf8",
		maxBuffer: 16 * 1024 * 1024,
		env: gitReadEnv(),
	});
	return stdout;
}
