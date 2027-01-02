/**
 * The configuration an operator can discover (issue #282, `REQ-DEPLOYMENT-BOOTSTRAP`).
 *
 * `init` copies `.env.example` verbatim into a new deployment, so that file is the whole of what an
 * operator can learn this system accepts. A variable read by the code and absent from it is one nobody
 * can find: the refusal that eventually names it is met as an error rather than as documentation. The
 * rule this file enforces is therefore: every environment variable the three services and the runner
 * read is EITHER a key in `.env.example` (commented out is fine) OR carries `env-internal <NAME>:` at
 * its own read site, saying why it cannot be a key.
 *
 * Why a marker at the read site rather than a list here: a list is a second thing to keep true, and it
 * drifts from the code it describes. `worker/src/reserved-env.mjs` states that rule for the reserved
 * name sets ("imported by the validator beside this one, never copied into it") and it holds for the
 * same reason here. A marker cannot outlive the read it annotates without this file noticing.
 *
 * The scan is source TEXT, deliberately, and its limits are stated rather than hidden:
 *
 *   - It reads code with comments stripped, so a variable a comment merely MENTIONS is not treated as
 *     read. Measured when this landed: exactly two comment lines in the four trees carry an `env.NAME`
 *     form and both names are declared, so stripping changes no verdict today. It is about what the
 *     assertion MEANS, not about a live false positive.
 *   - It runs in ONE direction: a name read and not accounted for fails. The reverse (a key nothing
 *     reads) is NOT asserted, because some names genuinely reach the code by indirection this scan
 *     cannot follow. `env[patVar]` (`worker/src/config.mjs`) resolves `GITHUB_PAT` through a variable,
 *     and provider keys are resolved by pi at runtime through `findEnvKeys`. Asserting the reverse
 *     would fail on a correct tree.
 *   - It FAILS CLOSED on an unfamiliar RECEIVER: any identifier ending in `env` other than the known
 *     ones is a fourth way to read the environment, and the test says so instead of silently shrinking
 *     its own scope. Destructuring the environment is refused too, in its plain form: a default value
 *     holding braces, or a spread copy, still slips past that guard, and it is named here rather than
 *     implied to be covered.
 *   - It does NOT see a read through a NAME ARRAY. `["A","B"].filter((k) => env[k])` at
 *     `worker/src/doctor.mjs:567` and `:597` reads real variables this scan cannot attribute. Every
 *     name those two sites touch is covered from another file today, which is why nothing fails, and
 *     that is luck rather than design. It is stated here so the next person meets it as a known limit
 *     rather than as a surprise; closing it needs a parser, not a wider regex. There were three sites
 *     until issue #286: doctor's provider check read a hand-written provider->variable table, and now
 *     reads names pi supplies at runtime, which the bullet above already excuses for the same reason.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Every tree whose code runs in a deployment. `image/runner` rather than `image/runner/src`, because
// `run-job.mjs` sits beside `src/` and reads the environment too.
const TREES = ["worker/src", "receiver/src", "admin/src", "image/runner", "gateway/src"];
const SOURCE_EXTS = new Set([".mjs", ".js", ".cjs", ".ts", ".mts"]);
// admin/ is TypeScript and .mjs together; a `*.mjs` glob would silently drop six names.
const SKIP_DIRS = new Set(["test", "node_modules", "dist"]);

// The receivers an environment read is allowed to have. `process.env.X` presents as `env` too.
const ENV_RECEIVERS = new Set(["env", "hostEnv", "grantsEnv", "bootEnv", "shellEnv"]);
// grantsEnv is a captured allowlist of the real host process environment, never the deployment file.
// bootEnv is doctor's resolved environment with the five boot-file keys taken from the deployment `.env` where the shell
// sets none (issue #859, `bootFileEnv`), so a key read from it is a key read from the environment.
// shellEnv is the process environment a command was started with, before the deployment `.env` is laid under it.
// Names that END in "env" and are not one. Empty today, and a maintainer adding a `Env` enum or a
// `containerEnv` map they BUILD rather than read puts it here with the reason, which is the escape hatch
// that lets the check below stay loud instead of being loosened.
const NON_ENV_RECEIVERS = new Map();

// Words after which a `/` opens a regular expression rather than dividing. The character before is not
// enough on its own: `return /x/` ends in a letter, and so does `a / b`.
const REGEX_PRECEDING_WORDS = new Set(["return", "typeof", "instanceof", "in", "of", "case", "do", "else", "yield", "await", "new", "delete", "void", "throw"]);

/**
 * Strip line and block comments, keeping string and template literals (a name passed to a helper as
 * `positiveInt(env, "PI_DAILY_CAP", 25)` is a read and must survive). Newlines inside a stripped block
 * are kept so reported line numbers stay honest.
 *
 * Three things here exist because a simpler version was measured and found wrong, and every one of them
 * fails in the same direction: a quote the scanner misreads opens a string that never closes, every
 * later comment survives into the scanned text, and a variable some comment merely NAMES reads as a live
 * read. That is a red test on a correct tree, which is worse than a name slipping through.
 *
 *   - Template EXPRESSIONS are code. `${...}` returns to code state and the matching `}` returns to the
 *     template, tracked with a brace count per frame. Without it, a backtick inside a regex inside a
 *     `${}` closes the template early and the rest of the file cascades, and `/`/` is an ordinary
 *     escaping regex.
 *   - The `/` ambiguity is settled by CONTENT, not only by the preceding character. `)` is followed by
 *     division far more often than by a regex, so the heuristic says division, but a real division's
 *     operands cannot carry an unbalanced quote or a backtick. When the candidate span does, the regex
 *     reading is taken.
 *   - `word` resets at whitespace. Without that, `else return` concatenates to `elsereturn`, which is in
 *     no keyword set, so the regex after it reads as division. This one is also redundant with the
 *     content rule below, and kept for the same reason: it settles the case before a coarser layer has
 *     to. Reverting it leaves this file green.
 */
export function stripComments(src) {
	let out = "";
	let line = 0;
	const templateLines = new Set();
	const damagedLines = new Set(); // lines where a quote never closed, so the read of them is not trusted
	let state = "code";
	const frames = []; // one per open `${`, holding its brace depth
	let prevChar = ""; // last non-space character emitted in code state
	let word = ""; // and the identifier it belongs to, when it is one
	let afterSpace = false;
	for (let i = 0; i < src.length; ) {
		const c = src[i];
		const d = src[i + 1];
		if (state === "code") {
			if (c === "/" && d === "/") { state = "line"; i += 2; continue; }
			if (c === "/" && d === "*") { state = "block"; i += 2; continue; }
			if (c === "/") {
				const end = regexEnd(src, i);
				if (end > 0 && (startsRegex(prevChar, word) || ambiguousSpanIsRegex(src.slice(i, end)))) {
					out += src.slice(i, end);
					prevChar = "/"; word = ""; afterSpace = false;
					i = end; continue;
				}
			}
			if (c === "`") { state = "`"; frames.push({ braces: 0, template: true }); out += c; i++; continue; }
			if (c === '"' || c === "'") state = c;
			if (frames.length > 0 && frames[frames.length - 1].template === false) {
				if (c === "{") frames[frames.length - 1].braces++;
				else if (c === "}") {
					if (frames[frames.length - 1].braces === 0) { frames.pop(); state = "`"; out += c; i++; continue; }
					frames[frames.length - 1].braces--;
				}
			}
			out += c;
			if (c === "\n") line++;
			if (/\s/.test(c)) { afterSpace = true; } else {
				prevChar = c;
				word = /[\w$]/.test(c) ? (afterSpace ? c : word + c) : "";
				afterSpace = false;
			}
			i++; continue;
		}
		if (state === "line") { if (c === "\n") { state = "code"; out += c; line++; } i++; continue; }
		if (state === "block") { if (c === "*" && d === "/") { state = "code"; i += 2; } else { if (c === "\n") { out += c; line++; } i++; } continue; }
		if (c === "\\") { out += c + (d ?? ""); i += 2; continue; } // an escape cannot close the literal
		if (state === "`") {
			templateLines.add(line);
			if (c === "\n") line++;
			if (c === "$" && d === "{") { frames.push({ braces: 0, template: false }); state = "code"; out += "${"; i += 2; continue; }
			if (c === "`") { frames.pop(); state = frames.length > 0 && frames[frames.length - 1].template === false ? "code" : "code"; }
			out += c; i++; continue;
		}
		// A quoted string cannot span a line, so a newline inside one means the quote that opened it was
		// never a string quote. The bound on everything above: a misreading costs one line, not a file.
		if (c === "\n") { damagedLines.add(line); state = "code"; out += c; line++; i++; continue; }
		if (c === state) state = "code";
		out += c; i++;
	}
	return repairPerLine(out, templateLines, damagedLines);
}

/**
 * The last resort, applied ONLY to lines the pass above knows it misread: a quote that never closed
 * before the newline, which a real quoted string cannot do. Such a line is re-scanned on its own and cut
 * at the first `//`, because whatever the quote was, it was not a string, and the comment after it must
 * not survive. Scoping it to those lines is the point: a line the pass read correctly is left alone, so
 * a live read cannot be cut by a repair aimed at a line that did not need one.
 *
 * Lines written from inside a multi-line template are skipped as well: a `//` in template TEXT is content.
 */
function repairPerLine(text, templateLines, damagedLines) {
	return text
		.split("\n")
		.map((l, n) => {
			if (!damagedLines.has(n) || templateLines.has(n) || !l.includes("//")) return l;
			let quote = "";
			for (let i = 0; i < l.length; i++) {
				const c = l[i];
				if (c === "\\") { i++; continue; }
				if (quote) { if (c === quote) quote = ""; continue; }
				if (c === '"' || c === "'") { quote = c; continue; }
				if (c === "/" && l[i + 1] === "/") return l.slice(0, i);
			}
			// Reaching the end still inside a quote means this line's quoting does not balance, and a real
			// quoted string always balances within its line. So the quote was part of something else, a
			// regular expression being the case that put this whole function here, and the quote reading is
			// what to discard: cut at the first `//` and stop pretending to know where the strings were.
			if (quote) {
				const at = l.indexOf("//");
				return at === -1 ? l : l.slice(0, at);
			}
			return l;
		})
		.join("\n");
}

function startsRegex(prevChar, word) {
	if (prevChar === "") return true; // start of file
	if (/[\w$)\]]/.test(prevChar)) return REGEX_PRECEDING_WORDS.has(word);
	return true; // an operator, a comma, a brace: a value is expected, so this opens one
}

/**
 * Settle a `/` that the preceding character called division: a real division's operands carry no backtick
 * and no unbalanced quote, and a regular expression never opens with a space while `x / y` always does.
 *
 * Both rules are REDUNDANT with the per-line repair below, and deliberately kept. Reverting either one
 * leaves this file green, which was measured rather than assumed. They earn their place by keeping the
 * common cases from reaching the repair at all: the repair is a last resort that throws away everything
 * it knew about where the strings on that line were, so the fewer lines that need it, the less of the
 * file is read by a rule that coarse.
 */
function ambiguousSpanIsRegex(span) {
	if (/^\/\s/.test(span)) return false; // `/ y + ...` is division, whatever it contains
	const odd = (ch) => (span.split(ch).length - 1) % 2 === 1;
	return span.includes("`") || odd('"') || odd("'");
}

/** Index just past the closing `/` of the literal starting at `i`, or -1 when it does not terminate on
 *  its own line, which means it was a division after all. */
function regexEnd(src, i) {
	let inClass = false;
	for (let j = i + 1; j < src.length; j++) {
		const c = src[j];
		if (c === "\\") { j++; continue; }
		if (c === "\n") return -1;
		if (c === "[") inClass = true;
		else if (c === "]") inClass = false;
		else if (c === "/" && !inClass) return j + 1;
	}
	return -1;
}

export function sourceFiles(dir, acc = []) {
	for (const entry of readdirSync(dir)) {
		const p = join(dir, entry);
		if (statSync(p).isDirectory()) {
			if (!SKIP_DIRS.has(entry)) sourceFiles(p, acc);
		} else if (SOURCE_EXTS.has(extname(p))) {
			acc.push(p);
		}
	}
	return acc;
}

const allSources = () => TREES.flatMap((t) => sourceFiles(join(REPO_ROOT, t)));
const rel = (f) => f.slice(REPO_ROOT.length + 1);

const READ_PATTERNS = [
	/(?:^|[^\w$.])(?:process\.env|env|hostEnv|grantsEnv|bootEnv|shellEnv)\??\.([A-Z][A-Z0-9_]{2,})\b/g, // env.NAME
	/(?:^|[^\w$.])(?:process\.env|env|hostEnv|grantsEnv|bootEnv|shellEnv)\??\[\s*["']([A-Z][A-Z0-9_]{2,})["']\s*\]/g, // env["NAME"]
	/\(\s*(?:process\.env|env|hostEnv|grantsEnv|bootEnv|shellEnv)\s*,\s*["']([A-Z][A-Z0-9_]{2,})["']/g, // positiveInt(env, "NAME", 3)
];

/** Every environment variable name read in the deployment trees, mapped to the files reading it. */
export function scanEnvReads(files = allSources()) {
	const found = new Map();
	for (const f of files) {
		const code = stripComments(readFileSync(f, "utf8"));
		for (const re of READ_PATTERNS) {
			re.lastIndex = 0;
			for (let m; (m = re.exec(code)) !== null; ) {
				if (!found.has(m[1])) found.set(m[1], new Set());
				found.get(m[1]).add(rel(f));
			}
		}
	}
	return found;
}

/** Every name marked `env-internal <NAME>[, <NAME>]:` at a read site. Markers ARE comments, so this
 *  reads the raw source rather than the stripped copy. */
export function markedInternal(files = allSources()) {
	const marked = new Map();
	const re = /env-internal\s+([A-Z][A-Z0-9_,\s]*?)\s*:/g;
	for (const f of files) {
		const src = readFileSync(f, "utf8");
		re.lastIndex = 0;
		for (let m; (m = re.exec(src)) !== null; ) {
			for (const name of m[1].split(",").map((n) => n.trim()).filter(Boolean)) {
				if (!marked.has(name)) marked.set(name, new Set());
				marked.get(name).add(rel(f));
			}
		}
	}
	return marked;
}

/** Names `.env.example` declares. Pinned to column 0 to 2 (`NAME=` or `# NAME=`), so continuation
 *  prose such as "Prefer GITHUB_AUTH_SOURCE=app" cannot grant a variable false coverage. */
export function declaredInEnvExample() {
	const txt = readFileSync(join(REPO_ROOT, ".env.example"), "utf8");
	const names = new Set();
	for (const line of txt.split("\n")) {
		const m = /^#? ?([A-Z][A-Z0-9_]{2,})=/.exec(line);
		if (m) names.add(m[1]);
	}
	return names;
}

test("every environment variable the code reads is a documented key or is marked internal", () => {
	const read = scanEnvReads();
	const declared = declaredInEnvExample();
	const marked = markedInternal();

	// Per READING FILE, not per name: a marker in one file must not account for a read in another, or
	// deleting the marker beside a read would leave the read covered from somewhere else entirely. This
	// is what "at its own read site" means, and it is the difference between a marker and a list.
	const unaccounted = [];
	for (const [name, files] of read) {
		if (declared.has(name)) continue;
		for (const f of files) {
			if (!marked.get(name)?.has(f)) unaccounted.push(`${name} (read in ${f}, not marked there)`);
		}
	}

	assert.deepEqual(
		unaccounted.sort(),
		[],
		"an operator cannot discover these: add each to .env.example, or mark it `env-internal <NAME>: <why>` beside the read",
	);
});

test("the scan still reaches every tree it claims to cover", () => {
	// A single total was the wrong canary: measured, dropping `receiver/src`, `admin/src` or
	// `image/runner` from the walk still left over 90 names, so three of the four could fall out of the
	// scan (a rename, a moved file, a new SKIP_DIRS entry) with the check green.
	//
	// Iterating TREES was the wrong SECOND canary, and for the more instructive reason: a check derived
	// from the constant is correct at every value of it, so deleting a tree deleted its own assertion.
	// The list is pinned literally first. Adding a deployment tree is meant to be a deliberate edit here.
	assert.deepEqual(TREES, ["worker/src", "receiver/src", "admin/src", "image/runner", "gateway/src"], "the scanned trees changed");
	for (const tree of TREES) {
		const names = scanEnvReads(sourceFiles(join(REPO_ROOT, tree)));
		assert.ok(names.size > 0, `${tree} contributed no environment reads at all, so the walk is not reaching it`);
	}
	assert.ok(scanEnvReads().size > 90, "the whole scan collapsed");
});

test("a read shape the scan cannot see is refused rather than missed", () => {
	// `const { PI_A, PI_B } = process.env` is a real read that no pattern here matches, so it would be
	// invisible to BOTH halves of the accounting: not scanned, and therefore never demanding a marker.
	// The repo does not use it today. Refusing it keeps that true, rather than trusting that it stays so.
	const offenders = [];
	for (const f of allSources()) {
		const code = stripComments(readFileSync(f, "utf8"));
		for (const m of code.matchAll(/\{[^{}]*\}\s*=\s*(?:process\.env|env|hostEnv|grantsEnv|bootEnv)\b/g)) {
			offenders.push(`${rel(f)}: ${m[0].replace(/\s+/g, " ").slice(0, 60)}`);
		}
	}
	// Honest about its own reach: `const { A = {} } = process.env` and `{ ...process.env }` are NOT caught
	// by this pattern. Widening it needs a balanced-brace scan, and the plain form is what anyone writes.
	assert.deepEqual(offenders.sort(), [], "destructuring the environment hides the read from this scan: use env.NAME");
});

test("a name is documented or internal, never both", () => {
	// Both would mean the file offers a key the code overwrites or ignores: the believed-on-while-off
	// failure this rule exists to prevent, arrived at from the other side.
	const declared = declaredInEnvExample();
	const both = [...markedInternal().keys()].filter((n) => declared.has(n)).sort();
	assert.deepEqual(both, [], "these are declared in .env.example AND marked internal; pick one");
});

test("an internal marker sits beside a read of the variable it names", () => {
	// A marker outliving its read is a comment describing code that is gone, and it would keep a name
	// accounted for forever. A marker in a file that never reads the name is the same defect, moved.
	const read = scanEnvReads();
	const stale = [];
	for (const [name, files] of markedInternal()) {
		for (const f of files) {
			if (!read.get(name)?.has(f)) stale.push(`${name} (marked in ${f}, which does not read it)`);
		}
	}
	assert.deepEqual(stale.sort(), [], "these markers annotate a read that is not there: move or delete them");
});

test("no fourth way to read the environment slips past the scan", () => {
	// The scan knows `env`, `hostEnv` and `process.env`. A new holder, say `jobEnv.PI_THING`, would be
	// read by the code and invisible here, and the test would keep passing while its scope shrank. So
	// any receiver whose name ends in `env` and is not one of the known ones fails loudly.
	const offenders = [];
	for (const f of allSources()) {
		const code = stripComments(readFileSync(f, "utf8"));
		const re = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\??\.[A-Z][A-Z0-9_]{2,}\b/g;
		for (let m; (m = re.exec(code)) !== null; ) {
			const receiver = m[1];
			if (/env$/i.test(receiver) && !ENV_RECEIVERS.has(receiver) && !NON_ENV_RECEIVERS.has(receiver)) {
				offenders.push(`${rel(f)}: ${receiver}`);
			}
		}
	}
	assert.deepEqual(
		[...new Set(offenders)].sort(),
		[],
		"a new environment holder: teach READ_PATTERNS and ENV_RECEIVERS about it, or the scan silently stops covering it",
	);
});

test("the stripper survives the literal forms that would otherwise fake a read", () => {
	// Each of these leaked before regex state was tracked: a quote inside a regular expression opened a
	// string that never closed, so every comment after it in the file reached the scan and any variable
	// a comment merely named counted as read. The failure mode is a red test on a correct tree, which is
	// worse than a missed name, so it is pinned here rather than argued about in a header.
	const cases = [
		['const re = /^["\']$/;', "a regex holding both quote characters"],
		["const r = /don't/;", "a regex holding an apostrophe"],
		["const r = /`/;", "a regex holding a backtick"],
		["function f() { return /['\"]/; }", "a regex after `return`, which ends in a letter"],
		["const r = /[^\\s/]+\\/[^\\s/]+/;", "a regex with a slash inside a character class"],
		["const n = (a) / b / c;", "division, which must NOT be read as a regex"],
		["const n = total / count;", "division between two identifiers"],
		['const t = `a ${o["K"]} b`;', "a template literal with a quoted key inside its expression"],
		['if (a) /["]/.test(b);', "a regex after `)`, which the heuristic reads as division"],
		['const a = (x) / y + "a/b";', "division on a line that also holds a quoted slash"],
		["const t = `pre ${s.replace(/`/g, \"x\")} post`;", "a backtick regex inside a template expression"],
		["function f(s) { if (a) {} else return /[\"]/.test(s); }", "a regex after `else return`, two words deep"],
		["const t = `a ${ `inner ${x}` } b`;", "a template nested inside another template's expression"],
		["const t = `a ${ JSON.stringify({k: 1}) } b`;", "an object literal in an expression, whose braces must not close it"],
		["const t = `a ${ `i ${s.replace(/`/g, 1)}` } b`;", "a backtick regex inside a NESTED template expression"],
	];
	for (const [code, what] of cases) {
		// BOTH directions. Every case here used to append the comment on the NEXT line, which is the half
		// the line bound handles on its own, so three same-line leaks sat under a green test.
		const next = stripComments(`${code}\n// env.PI_GHOST_NAME\n`);
		assert.ok(!next.includes("PI_GHOST_NAME"), `a comment on the next line survived after ${what}: ${JSON.stringify(next)}`);
		const same = stripComments(`${code} // env.PI_GHOST_NAME\n`);
		assert.ok(!same.includes("PI_GHOST_NAME"), `a comment on the SAME line survived after ${what}: ${JSON.stringify(same)}`);
	}
	// And the other direction: a real read must never be stripped along with the comments.
	const kept = stripComments('const v = env.PI_REAL; // and a trailing note\n');
	assert.ok(kept.includes("env.PI_REAL"), "the stripper ate a real read");
	assert.ok(!kept.includes("trailing note"), "the stripper kept a comment");

	// The two cases above are handled by the line bound rather than by the regex heuristic, so pin the
	// bound itself: a quote the scanner misreads must cost the rest of ONE line and never cascade.
	const bounded = stripComments('const s = "unclosed\nconst v = env.PI_AFTER; // note\n');
	assert.ok(bounded.includes("env.PI_AFTER"), "a mis-read quote swallowed the following lines");
	assert.ok(!bounded.includes("note"), "a mis-read quote stopped comments being stripped after it");

	// The direction that loses a name rather than inventing one: a misread `/`, an odd quote, then a real
	// `//` inside a genuine string later on the same line. The phantom string closes on the real quote,
	// the `//` reads as a comment, and a live read after it is deleted silently.
	const survives = stripComments('if (a) /["]/.test(b) && f("x//y"); const v = env.PI_REAL_READ;\n');
	assert.ok(survives.includes("env.PI_REAL_READ"), "a real read was stripped as if it were a comment");

	// Reads inside a template EXPRESSION are code and must survive, including after nesting closes: the
	// frame stack is the newest part of this parser and has the most ways to go wrong.
	for (const [code, what] of [
		["const t = `a ${env.PI_INNER} b`;", "a read inside a template expression"],
		["const t = `a ${ `i` } b`;\nconst v = env.PI_INNER;", "a read after a nested template closes"],
		["const t = `${ {a:1} }`;\nconst v = env.PI_INNER;", "a read after an object literal inside an expression"],
	]) {
		assert.ok(stripComments(code).includes("env.PI_INNER"), `a read was lost: ${what}`);
	}

	// A template literal genuinely spans lines and must NOT be reset at the newline.
	const template = stripComments("const t = `one\n// still inside the template\ntwo`;\n// env.PI_TAIL\n");
	assert.ok(template.includes("still inside the template"), "a multiline template was cut at its first newline");
	assert.ok(!template.includes("PI_TAIL"), "the comment after the template survived");
});

/**
 * The parser above is hand written, and four rounds of fixes on it shared one property: every defect was
 * LATENT. The suite was green before and after each one, because nothing in this tree happened to use the
 * literal forms that broke it, so a green run was never evidence the parsing was right.
 *
 * This asks a real parser instead of arguing. Be precise about what it buys, because it does NOT close
 * that gap: a defect no file triggers is invisible here too. What it does is remove the need for anyone
 * to THINK of the case. The day a file arrives using a form the hand parser gets wrong, this fails on
 * that commit rather than years later, and it was measured: with template expressions broken, this test
 * passes on today's tree and fails the moment a file using `` /`/ `` inside a `${}` is added.
 *
 * esbuild is already installed for the admin bundle. When it cannot be resolved the check skips rather
 * than failing, on the same principle as the other conditional tests here.
 */
let esbuild = null;
try {
	esbuild = (await import("esbuild")).default;
} catch {
	// no esbuild in this install: the cross-check skips, the rest of the file still runs
}

test("the hand written stripper agrees with a real parser on every file in the tree", { skip: esbuild ? false : "esbuild is not installed" }, () => {
	const namesIn = (code) => {
		const found = new Set();
		for (const re of READ_PATTERNS) {
			re.lastIndex = 0;
			for (let m; (m = re.exec(code)) !== null; ) found.add(m[1]);
		}
		return found;
	};
	const invented = [];
	const missed = [];
	for (const f of allSources()) {
		const src = readFileSync(f, "utf8");
		let real;
		try {
			real = namesIn(esbuild.transformSync(src, { loader: f.endsWith(".ts") ? "ts" : "js", legalComments: "none" }).code);
		} catch {
			continue; // a file esbuild will not parse is not this test's business
		}
		const mine = namesIn(stripComments(src));
		for (const n of mine) if (!real.has(n)) invented.push(`${rel(f)}: ${n}`);
		for (const n of real) if (!mine.has(n)) missed.push(`${rel(f)}: ${n}`);
	}
	// Invented is the failure that matters: a name the stripper sees and a real parser does not is a
	// comment leaking into the scan, which fails this file's first test on a tree that is correct.
	assert.deepEqual(invented.sort(), [], "the stripper found reads a real parser does not: a comment is leaking");
	assert.deepEqual(missed.sort(), [], "a real parser found reads the stripper missed");
});

test("no .env example in the docs carries an inline comment either: a copied line would carry it into the value (#879)", () => {
	// The same hazard as the test below, one step away: an operator copies `KEY=value   # note` from a guide into `.env`,
	// and systemd's EnvironmentFile keeps everything after the `=` as the value, comment included. A copied
	// `GITHUB_INGEST=poll   # ...` from docs/polling.md made every receiver command refuse to start. So every assignment
	// line in a fenced block of the docs and the READMEs, live or commented out, keeps its comment on a line of its own.
	// The scan is of the shape the guides use (`KEY=value` then whitespace and `#`), not of every shell line: a command
	// with an environment prefix (`FOO=1 cmd  # note`) is not an assignment and is not matched.
	const files = [];
	const walk = (dir) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) walk(path);
			else if (name.endsWith(".md")) files.push(path);
		}
	};
	walk(join(REPO_ROOT, "docs"));
	for (const readme of ["README.md", "worker/README.md", "receiver/README.md", "admin/README.md", "gateway/README.md"]) {
		try { statSync(join(REPO_ROOT, readme)); files.push(join(REPO_ROOT, readme)); } catch {}
	}
	const offenders = [];
	let assignments = 0;
	for (const file of files) {
		let fenced = false;
		readFileSync(file, "utf8").split("\n").forEach((line, i) => {
			if (/^\s*```/.test(line)) { fenced = !fenced; return; }
			if (!fenced || !/^\s*(?:# )?[A-Z_][A-Z0-9_]*=/.test(line)) return;
			assignments += 1;
			if (/^\s*(?:# )?[A-Z_][A-Z0-9_]*=\S*\s+#/.test(line)) offenders.push(`${file.slice(REPO_ROOT.length + 1)}:${i + 1}`);
		});
	}
	assert.deepEqual(offenders, [], "put the comment on its own line above the key");
	assert.ok(assignments > 50, `the scan reaches the guides' examples (${assignments} assignment lines)`);
	assert.ok(/^\s*(?:# )?[A-Z_][A-Z0-9_]*=\S*\s+#/.test("GITHUB_INGEST=poll   # note"), "and the shape it refuses is the one that broke");
});

test("no assignment in .env.example carries an inline comment, live or commented out (#392)", () => {
	// `init` copies this file verbatim, `deploy/worker.service` and `deploy/receiver.service` read it with
	// `EnvironmentFile=`, and `deploy/docker-compose.yml` hands it to compose's `env_file`. THREE parsers,
	// and they disagree. Measured on systemd 252 and compose v2.31.0:
	//
	//   K=30        # comment      systemd "30        # comment"   compose "30"
	//   K=30<TAB>   # comment      systemd "30\t# comment"          compose "30\t# comment"
	//   K=30# comment              systemd "30# comment"            compose "30# comment"
	//
	// Only a shell sourcing the file (`deploy/worker-env-wrapper.sh`) reads `#` as a comment everywhere. So
	// five live values reached the worker with prose in them, four were refused by `loadConfig`, and the boot
	// exited 2 -- the code `RestartPreventExitStatus=2` deliberately leaves stopped.
	//
	// COMMENTED LINES ARE CHECKED TOO, and that is the half the first version of this rule got wrong. This
	// file is a scaffold an operator edits by uncommenting: eight commented keys shipped a ready-to-use value
	// with prose after it, seven of which refused the same boot, and `PI_AUTH_FROM_PI=0   # uncomment to force
	// env-only` silently kept the credential fallback the operator had just been told to turn off. The repo
	// already ruled on this shape once, at `REQ-DEPLOYMENT-BOOTSTRAP`: `PI_ENV_SETUP` deliberately ships NO
	// commented key, because a scaffold copied verbatim puts every commented line one keystroke from a
	// silent no-op.
	//
	// The rule is narrow on purpose, because a doc test that parses prose is an arms race the page wins: an
	// assignment is `NAME=` or `# NAME=`, INDENTED OR NOT, and its value may hold no whitespace, no `#` and no
	// trailing backslash. That is stricter than "no comment" and it is what the file satisfies today, so it
	// needs no judgement about where a comment starts.
	//
	// The leading-whitespace half is not hypothetical tidiness. Anchoring this at column 0 left an indented
	// assignment unscanned AND kept the count below at 95, so both halves of this test went blind together:
	// `  PI_WEEKLY_CAP=100   # optional weekly ceiling` reproduced the original boot refusal with the suite
	// green. The `export` assertion below already allowed for leading whitespace, which is how the gap got
	// past a round of review: the same file knew systemd tolerates it.
	//
	// The backslash half: systemd treats a trailing `\` as a line continuation and folds the NEXT line into
	// the value, which after this round's move is always a comment. Measured, `PI_JOB_IMAGE=pi-job:latest\`
	// yields `pi-job:latest# where per-job /job inputs live ...`, and `loadConfig` ACCEPTS it -- the quiet
	// half of this defect, where a job asks docker for an image with a sentence in its name.
	//
	// A value that genuinely needs a space is not refused by the three parsers above: systemd, compose and a
	// sourcing shell all agree on `'a b'` and `"a b"`. The one that does not is
	// `deploy/worker-env-wrapper.cmd`, which splits on the first `=` and keeps the quotes. So the no-whitespace
	// bound is about the scaffold staying legible to every reader it has, not about quoting being ambiguous.
	const txt = readFileSync(join(REPO_ROOT, ".env.example"), "utf8");
	const offenders = [];
	let scanned = 0;
	txt.split("\n").forEach((line, i) => {
		const m = /^\s*(# )?([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
		if (!m) return;
		scanned += 1;
		if (/[\s#\\]/.test(m[3])) offenders.push(`${i + 1}: ${m[2]}`);
	});
	assert.deepEqual(
		offenders,
		[],
		"an inline comment is part of the value to systemd and to compose: put the comment on its own line above the key",
	);
	// NON-VACUITY, the discipline this file already keeps for its other scans: a regex that matches nothing
	// passes every assertion above it. 125 is the count both mirrors carry today (VALKEY_PASSWORD and PI_VALKEY_PORT joined in issue #468,
	// PI_MODEL_ENDPOINTS_FILE in issue #503, PI_ALLOWED_MODELS in issue #502, the four PI_*_COST_USD dollar settings in issue #501,
	// PI_PROJECTS_FILE in issue #499, PI_ENVELOPE_FILE in issue #504, PI_JOB_MEMORY and PI_JOB_CPUS in issue #596, and the four
	// PI_HOST_* budget settings in its phase 2, FORGEJO_PERMISSION_TOKEN for OQ-043, the eight PI_CONSOLE_* keys of
	// issue #640, PI_LIVE_TRANSCRIPTS in issue #643, PI_RUN_PROGRESS in issue #644, PI_CHECKPOINTS_DIR in issue #645, and PI_OPENSHELL_ENGINE and PI_OPENSHELL_GATEWAY in issue #683, PI_SECRET_BUNDLES in issue #704, PI_DOCTOR_INTERVAL_HOURS in issue #712; PI_GRAPH_DIR left with the
	// insights move to the console).
	// PI_SANDBOX_HOSTS_FILE adds the operator-only Fleet opener mapping (#771).
	// PI_AUTH_CONNECTIONS_FILE and PI_AUTH_STORE_DIR add the host-owned subscription boundary (#781).
	// PI_SANDBOX_GATEWAYS_FILE adds the hand-owned browser gateway enrollment (#754).
	// PI_CONSOLE_AUDIT_RETENTION_DAYS and PI_RUN_MIRROR_MAX_RUNS add the audit trail's own retention and the run index cap (#761).
	// POLL_CATCHUP_MINUTES adds the poller's catch-up horizon (#880).
	// GITHUB_INGEST adds the GitHub transport (#879), commented out like GITHUB_AUTH_SOURCE beside it now is.
	// PI_CONSOLE_LAN and PI_CONSOLE_LAN_PORT add the console's opt-in listener on the local network (#882).
	// PI_PRIVATE_ENDPOINTS_FILE adds the declared private endpoints (#918).
	// PI_ARTIFACTS_DIR, _MAX_FILES, _MAX_FILE_MB, _MAX_RUN_MB and _RETENTION_DAYS add a forge job's kept artifacts (#920).
	// PI_CONSOLE_PUBLIC_URL adds the console's address for the artifacts comment's link (#920, part 3).
	// PI_QUOTA_RESERVE_PERCENT adds the Claude subscription quota reserve (#1008).
	// PI_DEFERRED_START_MAX_MS adds the dated request's horizon (#1126).
	// PI_LIFECYCLE_FEED adds the job lifecycle feed's switch (#1136).
	// PI_RESIDENTS_DIR, PI_RESIDENT_MAX_MEMORY and PI_RESIDENT_MAX_CPUS add the residents' host folders and size maxima (#1136).
	// PI_RENEWABLE_PROFILES adds a writer resident's renewable forge token resolvers (#1136).
	// PI_ARTIFACTS_RENDER_HTML adds the console host's switch for opening a kept HTML page as a page (#1162).
	// PI_ARTIFACTS_SCRIPTS adds its switch for running such a page's own scripts inside the console, sealed (#1192).
	// PI_MERGE_GATE adds the merge gate's switch (#834).
	// FORGEJO_MERGE_TOKEN adds Forgejo's merge identity (#1231).
	// PI_HOST_REQUESTS adds a host's opt-out from the console's host requests (#1293).
	// PI_LOCK_WAIT_MAX_MS adds how long a job may wait for a named lock (#1394).
	// PI_FAULT_RUNS, PI_FAULT_FIRST_TRY_MINUTES and PI_FAULT_TRY_EVERY_MINUTES add when stopped runs are one fault (#1580).
	// PI_TASK_DRAFT_COST_USD adds what one draft of a task may spend (#1358).
	// PI_LIFECYCLE_RECEIPTS adds the optional receipt mirror (#1136).
	// PI_DISK_LOW_PERCENT, PI_DISK_CRITICAL_PERCENT, their two GB and PI_BUILD_CACHE_KEEP_HOURS add the machine's own disk (#1422).
	// PI_VALKEY_LISTEN adds the address Valkey listens on besides 127.0.0.1 (#1361).
		// PI_HEALTH_PROBES adds the scripts a health target may measure with (#1316).
	// PI_MODEL_RELAY and PI_MODEL_RELAY_PORT add whether a job holds its model key, and where the relay listens (#1311).
	// PI_ON_NEEDS_PERSON and its deadline add the script for what waits for a person (#1326), PI_CUSTOM_VIEWS a console host's switch for custom views (#1329).
	// GITLAB_MERGE_TOKEN adds GitLab's merge identity (#1250).
	// PI_GOALS_LOOK_COST_USD adds what one look of pi at the goals may spend (#1674).
	// POLL_WITH_RECEIVER adds the receiver's own service polling GitHub too (#1762).
	// PI_ANTIGRAVITY_BIN adds where Google's own agent is, to read its limits (#1778).
	// PI_OPTIONAL_MODELS adds the helpers a job may go without (#1847).
	assert.equal(scanned, 193, "the scan must actually reach every assignment in the file");
	assert.match("  PI_X=1 # c", /^\s*(# )?([A-Z_][A-Z0-9_]*)=(.*)$/, "and the shape it scans for is the shape the file uses, indented or not");

	// systemd drops an `export` line entirely (measured: "Ignoring invalid environment assignment"), and a BOM
	// takes the first assignment with it. Neither is present; both are cheap to keep out while we are here.
	assert.equal(txt.startsWith("\ufeff"), false, "a BOM makes systemd drop the first assignment in the file");
	assert.deepEqual(
		txt.split("\n").filter((l) => /^\s*(# )?export\s/.test(l)),
		[],
		"systemd reads no `export` line: it logs `Ignoring invalid environment assignment` and the key is unset",
	);
});

test("the header states the `$` disagreement, because no reader covers every key (#394)", () => {
	// PINNED, and the reason is that this paragraph is the WHOLE fix for one half of issue #394. The reader
	// declines to vouch for a `$` value on both POSIX loaders, so doctor names the line -- but only for the
	// two boot keys it reads. Every other key in this file (the jobs dir, the sandbox dir, a folder path) is
	// covered by nothing but these lines, and a mutation deleting them left the whole suite green.
	//
	// The claim, not the wording: it must name the variable expansion, say systemd reads it literally, and
	// tell the operator what to do instead. Asserted on the mirror as well, because they are byte-identical
	// by a separate pin and this one would otherwise pass on a file nobody ships.
	for (const rel of ["../../.env.example", "../.env.example"]) {
		const text = readFileSync(new URL(rel, import.meta.url), "utf8");
		const header = text.slice(0, text.indexOf("# --- "));
		assert.match(header, /\$HOME/, `${rel}: the header names the shape an operator would write`);
		assert.match(header, /literal/i, `${rel}: and says systemd reads it literally`);
		assert.match(header, /systemd/, `${rel}: naming the loader that differs`);
		assert.match(header, /Write the path out in full/, `${rel}: and what to do instead`);
	}
});
