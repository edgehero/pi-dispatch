/**
 * What a run waited on as its idle or stall limit ended it (issue #1850, `REQ-JOB-ACTIVITY-LIMITS`): the worker's and the
 * console's half of image/runner/src/hung.mjs, which reads it in the job and puts it on the signed exit line. A LEAF with no
 * imports, since the console inlines it.
 *
 * The value is `{ tools, openS, programs }`: the names of the open tool calls, the whole seconds since the oldest of them
 * began, and `[name, waits]` for each program below them. Every word is of a closed list, rebuilt here and never copied: an
 * extension shares the runner's process and could put anything on the line, and a run record holds no string a job chose.
 * A name of a newer image that this release does not know is `other`.
 */

/** The runner's own lists, held equal by a test (the image's files are not in this package). */
export const HUNG_TOOLS = Object.freeze(["bash", "powershell", "read", "edit", "write", "grep", "find", "ls", "codemode", "subagent", "await_human_input", "report_progress"]);
export const HUNG_PROGRAMS = Object.freeze([
	"bash", "sh", "zsh", "node", "deno", "bun", "python", "ruby", "perl", "php", "java", "dotnet", "go", "rustc", "cargo", "gcc", "clang", "make", "cmake", "ninja", "esbuild",
	"gh", "git", "glab", "ssh", "curl", "wget", "rsync", "docker", "podman", "kubectl", "terraform",
	"cat", "head", "tail", "less", "more", "grep", "rg", "sed", "awk", "find", "fd", "sort", "xargs", "tee", "jq", "diff", "tar", "gzip", "unzip", "sleep", "flock", "timeout", "watch", "vim", "nano",
	"psql", "mysql", "sqlite3", "redis-cli", "valkey-cli", "chrome", "firefox", "ffmpeg", "convert",
]);
export const HUNG_WAITS = Object.freeze(["fifo", "terminal", "lock", "stopped", "disk", "network", "program", "event", "timer", "running", "pipe", "child", "sleeping"]);
export const HUNG_TOOLS_MAX = 4;
export const HUNG_PROGRAMS_MAX = 6;
/** More seconds than the longest limit there is. */
const OPEN_S_MAX = 10_000_000;

/** What a program did, after its name. */
const WAIT_WORDS = Object.freeze({
	fifo: "waited on a named pipe with nothing at its other end",
	terminal: "waited for someone to type",
	lock: "waited for a lock",
	stopped: "was paused",
	disk: "waited on the disk",
	network: "waited on the network",
	program: "waited for data from another program",
	event: "waited for a connection or an event",
	timer: "slept",
	running: "was still running",
	pipe: "waited on a pipe for another program",
	child: "waited for another program",
	sleeping: "waited, on what is not known",
});

/** The value rebuilt from its closed words, or null for anything that is not one. */
export function recordedHung(value) {
	if (value === null || typeof value !== "object" || !Array.isArray(value.tools) || !Array.isArray(value.programs)) return null;
	if (!Number.isSafeInteger(value.openS) || value.openS < 0 || value.openS > OPEN_S_MAX) return null;
	const named = (list, name) => (list.includes(name) ? name : "other");
	const programs = new Map();
	for (const pair of value.programs.slice(0, HUNG_PROGRAMS_MAX)) {
		if (!Array.isArray(pair)) return null;
		const clean = [named(HUNG_PROGRAMS, pair[0]), HUNG_WAITS.includes(pair[1]) ? pair[1] : "sleeping"];
		programs.set(clean.join(" "), clean);
	}
	return { tools: [...new Set(value.tools.slice(0, HUNG_TOOLS_MAX).map((name) => named(HUNG_TOOLS, name)))], openS: value.openS, programs: [...programs.values()] };
}

const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const coded = (names, other) => list([...names.filter((name) => name !== "other").map((name) => `\`${name}\``), ...(names.includes("other") ? [other] : [])]);
const spell = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h${Math.floor((s % 3600) / 60) > 0 ? ` ${Math.floor((s % 3600) / 60)} min` : ""}`);

/** "`cat` waited on a pipe, and `sleep` slept": what the programs did, those that did the same together; "" for none. */
export function hungProgramsText(programs) {
	const by = new Map();
	for (const [name, waits] of programs) by.set(waits, [...(by.get(waits) ?? []), name]);
	const parts = [...by].map(([waits, names]) => {
		const said = WAIT_WORDS[waits];
		return `${coded(names, "another program")} ${names.length > 1 ? said.replace(/^was /, "were ") : said}`;
	});
	return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;

/** The whole of it in one or two sentences, names in backticks; null where the record does not say. */
export function hungText(value) {
	const hung = recordedHung(value);
	if (hung === null) return null;
	if (hung.tools.length === 0) return "No tool was open: it waited for its model, for pi or for an extension.";
	const open = `${hung.tools.length === 1 ? "The open tool was" : "The open tools were"} ${coded(hung.tools, "another tool")}, for ${spell(hung.openS)}.`;
	const programs = hungProgramsText(hung.programs);
	return programs === "" ? open : `${open} ${sentence(programs)}`;
}

/** What a run that went on lost one call to (`limits.ended`), as `{ short, text }`: a line's words, and a sentence or two; null where its record does not say. */
export function endedCallText(value) {
	const ended = recordedHung(value);
	if (ended === null || ended.tools.length === 0) return null;
	const programs = hungProgramsText(ended.programs);
	const names = coded(ended.tools, "another tool");
	return {
		short: programs === "" ? `${names} hung for ${spell(ended.openS)}` : programs,
		text: `One time nothing happened for the idle limit, so ${names} ${ended.tools.length === 1 ? "was" : "were"} stopped after ${spell(ended.openS)} and the run went on.${programs === "" ? "" : ` ${sentence(programs)}`}`,
	};
}
