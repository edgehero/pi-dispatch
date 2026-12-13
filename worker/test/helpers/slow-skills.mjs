/**
 * Skill files a repository's authors could write to hold whoever reads them (issue #1355), and how long a reader held this
 * process. Each stands for a cost no count of what is in a text shows: keys without end, a mistake on every character, a
 * line that nests with no mistake in it, and one long run of spaces in the middle of a step's name, which a regular
 * expression that looks for the spaces at a line's end tried from each of them.
 */
export const front = (...lines) => ["---", ...lines, "---", ""].join("\n");
export const SLOW = Object.freeze({
	"]": front(`a: [${"]".repeat(63_000)}`), "}": front(`a: {${"}".repeat(63_000)}`), "* ": front(`a: ${"* ".repeat(31_000)}`), "\\q": front(`a: "${"\\q".repeat(31_000)}"`), '""': front(`a: ${'""'.repeat(31_000)}`),
	"& ": front(`a: ${"& ".repeat(31_000)}`), "? - ": front(`description: d\na:\n  ${"? - ".repeat(300)}`), "- ? ": front("- ? ".repeat(300)),
	"a step's spaces": front("description: d", "steps:", "  - id: a", `    name: a${" ".repeat(62_000)}b`),
});

const RUNS = [" ", "\t", "\n", "\r", "\r\n", "-", ":", "#", "a", "_", "'", '"', "\\", ".", "é", "\u{1F600}", "\u{1F468}‍", "́", "- ", ": ", " #", "a ", "a-", "keep ", "keep aing ", "until ", "until x", "--", "\n---x", "ai-trigger:", "ai-trigger:\n", "name:", "name: ", "steps:", "steps :\n", "  - ", "outbox ", "fix ", `${"a".repeat(63)} `, "‏", "؀"];
const PLACES = [
	(x) => front("name: f", "description: d", "steps:", "  - id: a", `    name: a${x}b`), (x) => front("description: d", "steps:", "  - id: a", `    name: "${x}`), (x) => front(`steps:${x}b`), (x) => front(`steps${x}b`), (x) => front("steps:", `${x}b`), (x) => front("steps:", `  - ${x}b`),
	(x) => front(`ai-trigger:${x}b`), (x) => front(`ai-trigger: allow${x}b`), (x) => front(`description: ${x}b`), (x) => `---${x}b\n---\n`, (x) => `---\n${x}b`, (x) => `${front("description: d")}${x}b`, (x) => `${x}b`, (x) => `${front("a: b")}keep ${x}b`,
];
/** A file of 60,000 characters for each run in each place a SKILL.md's reader looks at: `[what, text]`. */
export const LONG_RUNS = Object.freeze(PLACES.flatMap((at, i) => RUNS.map((run) => [`${JSON.stringify(run)} in place ${i}`, at(run.repeat(Math.ceil(60_000 / run.length)))])));

/** How long `work` took, and the longest the event loop stood still meanwhile. */
export async function held(work) {
	let last = performance.now();
	let longest = 0;
	let on = true;
	const look = () => {
		const at = performance.now();
		longest = Math.max(longest, at - last);
		last = at;
		if (on) setImmediate(look);
	};
	setImmediate(look);
	const from = performance.now();
	const value = await work();
	on = false;
	return { value, ms: performance.now() - from, longest: Math.max(longest, performance.now() - last) };
}
